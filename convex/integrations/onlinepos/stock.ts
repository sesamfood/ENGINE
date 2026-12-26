import { isIntegrationEnabled, requireIntegrationEnabled } from "../state";
import { getOnlinePosOrganizationSettings } from "./lib/connections";
import { ConvexError, v } from "convex/values";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "../../_generated/server";
import {
  requireAllLocationAccess,
  requireIntegrationManager,
  requireLocationAccess,
  requirePermission,
} from "../../lib/auth";
import { recordAudit } from "../../lib/audit";
import {
  createSalesStockResolver,
  stockApplication,
  stockSalesFingerprint,
  type StockSale,
} from "../../lib/salesStock";
import { findCountMovement, normalizeStock, toDefaultUnit } from "../../lib/stock";
import { dayStartOf, salesOrderExternalId } from "../../lib/salesRollup";
import { resolveTimeZone } from "../../lib/timeZone";
import { reconcileOnlinePosWaste } from "../../waste";

const STOCK_ORDERS_PAGE = 30;
const STOCK_REMOVED_PAGE = 75;
// Leave headroom inside Convex's 16k read / 8k write / 16 MiB transaction caps
// so processPage can still patch onlinePosStockSyncStatus on failure.
const STOCK_PAGE_LIMITS = {
  documentsRead: 14_000,
  documentsWritten: 6_000,
  bytesRead: 14 * 1024 * 1024,
  bytesWritten: 14 * 1024 * 1024,
};

const locationArgs = {
  organizationId: v.string(),
  locationId: v.id("locations"),
};
const pageArgs = {
  ...locationArgs,
  token: v.string(),
  salesToken: v.string(),
  activationAt: v.number(),
  salesRevision: v.optional(v.number()),
  orderRevisionsVersion: v.optional(v.literal(1)),
  afterRevision: v.optional(v.number()),
  checkRemoved: v.optional(v.boolean()),
  unmappedQuantity: v.optional(v.number()),
  mappingRevision: v.optional(v.number()),
  connectedAt: v.optional(v.number()),
  resetUnmapped: v.optional(v.boolean()),
  from: v.number(),
  removedFrom: v.optional(v.number()),
  // Set by a requested recalculation: every order is resolved again instead of reusing stored entries.
  recalculationRequestedAt: v.optional(v.number()),
  phase: v.union(v.literal("orders"), v.literal("removed")),
  cursor: v.union(v.string(), v.null()),
};


export async function queueStockSync(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  reconcileFrom?: number,
  full = false,
) {
  if (!await isIntegrationEnabled(ctx, organizationId, "onlinepos")) return;
  const settings = await getOnlinePosOrganizationSettings(ctx, organizationId);
  if (
    !settings?.enabled ||
    !settings.stockSyncEnabled ||
    settings.stockSyncStartedAt === undefined
  )
    return;
  const [sales, connection, previous] = await Promise.all([
    ctx.db
      .query("onlinePosSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .unique(),
    ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .unique(),
    ctx.db
      .query("onlinePosStockSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .unique(),
  ]);
  if (
    !connection ||
    sales?.state !== "idle" ||
    sales.pendingReconcileDayStart !== undefined ||
    sales.dayStartRerollToken !== undefined ||
    !sales.runToken
  )
    return;
  const token = crypto.randomUUID();
  const now = Date.now();
  const activationAt = settings.stockSyncStartedAt;
  const salesRevision = sales.stockRevision ?? 0;
  const mappingRevision = settings.stockMappingRevision ?? 0;
  // A recalculation belongs to one stock sync activation.
  const recalculation =
    previous?.activationAt === activationAt &&
    previous.recalculation?.stockDoneAt === undefined
      ? previous.recalculation
      : undefined;
  // Legacy orders need one complete scan before their missing revisions can be skipped.
  const firstRun =
    full ||
    previous?.activationAt !== activationAt ||
    previous.salesStatusId !== sales._id ||
    previous.connectionId !== connection._id ||
    previous.connectedAt !== connection.connectedAt ||
    previous.salesRevision === undefined ||
    previous.orderRevisionsVersion !== 1 ||
    (sales.stockFullSyncRevision ?? 0) > (previous.salesRevision ?? 0) ||
    previous.syncedThroughAt === undefined ||
    previous.mappingRevision !== mappingRevision;
  if (
    !firstRun &&
    !recalculation &&
    previous.salesRevision === salesRevision &&
    previous.state !== "running"
  ) {
    if (previous.syncedThroughAt !== sales.syncedThroughAt) {
      await ctx.db.patch(previous._id, {
        syncedThroughAt: sales.syncedThroughAt,
        updatedAt: now,
        ...(previous.unmappedQuantity === 0 ? { lastSuccessAt: now } : {}),
      });
    }
    return;
  }
  const firstCounted = await ctx.db
    .query("locationStock")
    .withIndex("by_organizationId_and_locationId_and_lastCountedAt", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("locationId", locationId)
        .gte("lastCountedAt", 0),
    )
    .first();
  const earliestCount = Math.min(
    activationAt,
    firstCounted?.lastCountedAt ?? activationAt,
  );
  const historyStart = sales.backfillThroughAt ?? sales.syncedThroughAt ?? now;
  const error =
    settings.stockSyncSinceLastCount && earliestCount < historyStart
      ? "Salgshistorikken dækker ikke seneste Count for alle produkter. Registrér en ny Count, eller aktivér kun fremtidige salg."
      : undefined;
  const changedFrom = Math.min(
    sales.stockChangedFrom ?? Infinity,
    previous?.changedFrom ?? Infinity,
  );
  const value = {
    organizationId,
    locationId,
    runToken: token,
    activationAt,
    state: error ? ("error" as const) : ("running" as const),
    updatedAt: now,
    lastError: error,
    ...(error || changedFrom === Infinity ? {} : { changedFrom }),
    unmappedQuantity: firstRun ? 0 : previous.unmappedQuantity,
    ...(firstRun ? { salesRevision: undefined } : {}),
    ...(previous && previous.activationAt !== activationAt ? { recalculation: undefined } : {}),
  };
  if (previous) await ctx.db.patch(previous._id, value);
  else await ctx.db.insert("onlinePosStockSyncStatus", value);
  if (error) return;
  // Moved here so finishing the run does not write the sales status, which every sales dashboard reads.
  if (sales.stockChangedFrom !== undefined)
    await ctx.db.patch(sales._id, { stockChangedFrom: undefined });
  const earliestApplication = await ctx.db
    .query("salesStockApplications")
    .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .first();
  const stockHistoryStart = Math.min(
    earliestCount,
    settings.stockSyncHistoryStartAt ?? activationAt,
    earliestApplication?.dayStart ?? activationAt,
  );
  const since = firstRun
    ? stockHistoryStart
    : Math.min(
        previous.syncedThroughAt! -
          2 * 60 * 60 * 1_000,
        changedFrom,
        reconcileFrom ?? now,
        recalculation?.from ?? now,
      );
  const timeZone = await resolveTimeZone(ctx, organizationId, locationId);
  const requestedFrom = Math.max(historyStart, stockHistoryStart, since);
  const checkRemoved =
    !firstRun &&
    (reconcileFrom !== undefined ||
      (sales.stockRemovedRevision ?? 0) > (previous.salesRevision ?? 0));
  const initialUnmappedQuantity = firstRun ? 0 : previous.unmappedQuantity;
  await ctx.scheduler.runAfter(0, internal.onlinePosStock.processPage, {
    organizationId,
    locationId,
    token,
    salesToken: sales.runToken,
    activationAt: settings.stockSyncStartedAt,
    salesRevision,
    orderRevisionsVersion: 1,
    ...(firstRun || recalculation ? {} : { afterRevision: previous.salesRevision }),
    ...(checkRemoved ? { checkRemoved: true } : {}),
    unmappedQuantity: initialUnmappedQuantity,
    ...(recalculation ? { recalculationRequestedAt: recalculation.requestedAt } : {}),
    mappingRevision,
    connectedAt: connection.connectedAt,
    resetUnmapped: firstRun,
    from: dayStartOf(requestedFrom, timeZone),
    removedFrom: dayStartOf(requestedFrom, timeZone),
    phase: "orders",
    cursor: null,
  });
}

type SalesOrderKey = Pick<Doc<"salesOrders">, "organizationId" | "locationId" | "dayStart">;
type SalesLogRow = NonNullable<Doc<"salesStockApplications">["stockLog"]>[number];

// Sales are logged as one row per product and business day, split at the product's
// Counts so every row falls inside one Count period.
async function salesBucketAt(
  ctx: MutationCtx,
  order: SalesOrderKey,
  productId: Id<"products">,
  occurredAt: number,
) {
  const dayStart = Math.min(order.dayStart, occurredAt);
  const count = await findCountMovement(
    ctx,
    order.organizationId,
    order.locationId,
    productId,
    dayStart,
    occurredAt,
  );
  return count?.occurredAt ?? dayStart;
}

// Replaces an order's previous sales rows in stockMovements with its new ones.
// Sales change current stock through applyOrder's own rules, not addStock.
async function logSales(
  ctx: MutationCtx,
  order: SalesOrderKey,
  previous: SalesLogRow[],
  next: SalesLogRow[],
) {
  const deltas = new Map<string, SalesLogRow>();
  for (const [sign, rows] of [[-1, previous], [1, next]] as const) {
    for (const row of rows) {
      const key = `${row.productId}:${row.unitId}:${row.at}`;
      const delta = deltas.get(key) ?? { ...row, quantity: 0 };
      delta.quantity = normalizeStock(delta.quantity + sign * row.quantity);
      deltas.set(key, delta);
    }
  }
  for (const delta of deltas.values()) {
    if (delta.quantity === 0) continue;
    const rows = await ctx.db
      .query("stockMovements")
      .withIndex(
        "by_org_location_product_kind_occurredAt",
        (q) =>
          q
            .eq("organizationId", order.organizationId)
            .eq("locationId", order.locationId)
            .eq("productId", delta.productId)
            .eq("kind", "sale")
            .eq("occurredAt", delta.at),
      )
      .take(10);
    const current = rows.find((row) => row.unitId === delta.unitId);
    if (!current) {
      await ctx.db.insert("stockMovements", {
        organizationId: order.organizationId,
        locationId: order.locationId,
        productId: delta.productId,
        unitId: delta.unitId,
        kind: "sale",
        quantity: delta.quantity,
        occurredAt: delta.at,
      });
      continue;
    }
    const quantity = normalizeStock(current.quantity + delta.quantity);
    if (quantity === 0) await ctx.db.delete("stockMovements", current._id);
    else await ctx.db.patch("stockMovements", current._id, { quantity });
  }
}

async function applyOrder(
  ctx: MutationCtx,
  settings: Doc<"onlinePosIntegrations">,
  connection: Doc<"onlinePosLocationIntegrations">,
  order: Pick<
    Doc<"salesOrders">,
    | "organizationId"
    | "locationId"
    | "externalId"
    | "dayStart"
    | "orderNumber"
    | "department"
  >,
  previous: Doc<"salesStockApplications"> | null,
  entries: StockSale[],
  fingerprint: string,
  unmappedQuantity: number,
) {
  const activationAt = settings.stockSyncStartedAt;
  if (activationAt === undefined) return;
  const previousWaste: Doc<"wasteRegistrations">[] = [];
  for (const id of previous?.wasteRegistrationIds ?? []) {
    const row = await ctx.db.get("wasteRegistrations", id);
    if (!row || row.organizationId !== order.organizationId || row.locationId !== order.locationId || row.source !== "onlinePos")
      throw new ConvexError("Refunderingens Waste-registrering blev ikke fundet");
    previousWaste.push(row);
  }
  const refunds: Array<{ productId: Id<"products">; quantity: number; registeredAt: number }> = [];
  const previousRefundPolicy = new Map(previous?.entries.filter(entry => entry.isRefund !== false).map(entry => [entry.externalId, entry.refundToWaste ?? false]));
  const productIds = new Set([
    ...entries.map((entry) => entry.productId),
    ...previousWaste.map((entry) => entry.productId),
    ...(previous?.applied.map((entry) => entry.productId) ?? []),
  ]);
  const previousEligible = new Set(
    previous?.entries
      .filter((entry) => entry.eligible)
      .map((entry) => entry.externalId),
  );
  const nextEntries: Doc<"salesStockApplications">["entries"] = [];
  const applied: Doc<"salesStockApplications">["applied"] = [];
  const stockLog = new Map<string, NonNullable<Doc<"salesStockApplications">["stockLog"]>[number]>();
  for (const productId of productIds) {
    const [product, stock] = await Promise.all([
      ctx.db.get("products", productId),
      ctx.db
        .query("locationStock")
        .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
          q
            .eq("organizationId", order.organizationId)
            .eq("locationId", order.locationId)
            .eq("productId", productId),
        )
        .unique(),
    ]);
    if (!product || product.organizationId !== order.organizationId) {
      if (entries.some((entry) => entry.productId === productId))
        throw new ConvexError(
          "Et salgsprodukts lagerkobling findes ikke længere",
        );
      continue;
    }
    const countedAt = stock?.lastCountedAt ?? null;
    let before = 0;
    for (const entry of previous?.applied ?? []) {
      if (entry.productId !== productId || entry.countedAt !== countedAt)
        continue;
      const converted = await toDefaultUnit(
        ctx,
        order.organizationId,
        productId,
        entry.unitId,
        entry.quantity,
      );
      if (converted === null)
        throw new ConvexError("En tidligere lagerenhed mangler sin omregning");
      before += converted;
    }
    let after = 0;
    const refundQuantities = new Map<number, number>();
    for (const entry of entries) {
      if (entry.productId !== productId) continue;
      const start =
        settings.stockSyncSinceLastCount &&
        activationAt >= connection.connectedAt
          ? (countedAt ?? activationAt)
          : Math.max(activationAt, connection.connectedAt);
      const eligible =
        previousEligible.has(entry.externalId) || entry.occurredAt >= start;
      const refundToWaste = entry.isRefund === true &&
        (previousRefundPolicy.get(entry.externalId) ?? settings.stockRefundsToWaste ?? false);
      nextEntries.push({ ...entry, eligible, refundToWaste });
      // Since-last-Count mode moves `start` to each new Count, so a sale synced after the
      // Count it precedes is not eligible. The log still needs it for that period's svind.
      const logStart =
        settings.stockSyncSinceLastCount && activationAt >= connection.connectedAt
          ? Math.min(start, activationAt)
          : start;
      if (!eligible && entry.occurredAt < logStart) continue;
      const converted = await toDefaultUnit(
        ctx,
        order.organizationId,
        productId,
        entry.unitId,
        entry.quantity,
      );
      if (converted === null)
        throw new ConvexError("En lagerenhed mangler sin omregning");
      if (refundToWaste) {
        if (eligible) refundQuantities.set(entry.occurredAt,
          (refundQuantities.get(entry.occurredAt) ?? 0) - converted);
      }
      // A refund sent to Waste returns and removes the same stock, so it nets out of the log.
      else {
        const at = await salesBucketAt(ctx, order, productId, entry.occurredAt);
        const key = `${productId}:${product.defaultUnitId}:${at}`;
        const row = stockLog.get(key) ?? { productId, unitId: product.defaultUnitId, at, quantity: 0 };
        row.quantity = normalizeStock(row.quantity - converted);
        stockLog.set(key, row);
      }
      if (eligible && (countedAt === null || entry.occurredAt >= countedAt)) after += converted;
    }
    let wasteAfter = 0;
    let wasteBefore = 0;
    for (const [registeredAt, quantity] of refundQuantities) {
      const amount = Math.max(0, normalizeStock(quantity));
      if (amount === 0) continue;
      refunds.push({ productId, registeredAt, quantity: amount });
      if (countedAt === null || registeredAt >= countedAt) wasteAfter += amount;
    }
    for (const row of previousWaste) {
      if (row.productId !== productId || row.status !== "active" ||
        (countedAt !== null && row.registeredAt < countedAt)) continue;
      const converted = await toDefaultUnit(ctx, order.organizationId, productId, row.defaultUnitId, row.defaultQuantity);
      if (converted === null) throw new ConvexError("En tidligere Waste-enhed mangler sin omregning");
      wasteBefore += converted;
    }
    const wasteDelta = normalizeStock(wasteAfter - wasteBefore);
    after = normalizeStock(after);
    const delta = normalizeStock(after - before);
    if (delta !== 0 || wasteDelta !== 0) {
      const nextStock = {
        quantity: normalizeStock((stock?.quantity ?? 0) + (-delta - wasteDelta)),
        onlinePosSalesQuantity: normalizeStock(
          (stock?.onlinePosSalesQuantity ?? 0) + delta,
        ),
        updatedAt: Date.now(),
      };
      if (stock) await ctx.db.patch(stock._id, nextStock);
      else
        await ctx.db.insert("locationStock", {
          organizationId: order.organizationId,
          locationId: order.locationId,
          productId,
          ...nextStock,
        });
    }
    if (after !== 0)
      applied.push({
        productId,
        unitId: product.defaultUnitId,
        quantity: after,
        countedAt,
      });
  }
  const nextStockLog = [...stockLog.values()].filter((row) => row.quantity !== 0);
  await logSales(ctx, order, previous?.stockLog ?? [], nextStockLog);
  const wasteRegistrationIds = previousWaste.length || refunds.length
    ? await reconcileOnlinePosWaste(ctx, order.organizationId, order.locationId, previousWaste, refunds)
    : [];
  const value = {
    wasteRegistrationIds,
    organizationId: order.organizationId,
    locationId: order.locationId,
    source: "onlinePos" as const,
    connectionId: connection._id,
    integrationId: connection.masterIntegrationId,
    mappingRevision: settings.stockMappingRevision ?? 0,
    externalId:
      previous?.externalId ??
      `${connection.companyId}:${salesOrderExternalId(order)}`,
    dayStart: order.dayStart,
    orderNumber: order.orderNumber,
    department: order.department,
    fingerprint,
    activationAt,
    unmappedQuantity,
    entries: fingerprint === "" ? (previous?.entries ?? []) : nextEntries,
    applied,
    stockLog: nextStockLog,
  };
  if (previous) await ctx.db.replace(previous._id, value);
  else await ctx.db.insert("salesStockApplications", value);
}

export const applyPage = internalMutation({
  args: pageArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos")) return null;
    // Jobs scheduled before revision tracking leave the next sales sync to restart them.
    if (args.salesRevision === undefined || args.mappingRevision === undefined)
      return null;
    if (args.afterRevision !== undefined && args.orderRevisionsVersion !== 1)
      return null;
    const [settings, status, sales, location, connection] = await Promise.all([
      getOnlinePosOrganizationSettings(ctx, args.organizationId),
      ctx.db
        .query("onlinePosStockSyncStatus")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId),
        )
        .unique(),
      ctx.db
        .query("onlinePosSyncStatus")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId),
        )
        .unique(),
      ctx.db.get("locations", args.locationId),
      ctx.db
        .query("onlinePosLocationIntegrations")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId),
        )
        .unique(),
    ]);
    if (
      !settings?.enabled ||
      !settings.stockSyncEnabled ||
      settings.stockSyncStartedAt !== args.activationAt ||
      (settings.stockMappingRevision ?? 0) !== args.mappingRevision ||
      status?.runToken !== args.token ||
      !connection ||
      connection.connectedAt !== args.connectedAt ||
      location?.organizationId !== args.organizationId
    )
      return null;
    if (
      sales?.state !== "idle" ||
      sales.runToken !== args.salesToken ||
      (sales.stockRevision ?? 0) !== args.salesRevision ||
      sales.pendingReconcileDayStart !== undefined ||
      sales.dayStartRerollToken !== undefined
    )
      return null;
    let done: boolean;
    let cursor: string;
    let unmappedQuantity = args.unmappedQuantity ?? status.unmappedQuantity;
    if (args.phase === "orders") {
      const orders =
        args.afterRevision === undefined
          ? ctx.db
              .query("salesOrders")
              .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
                q
                  .eq("organizationId", args.organizationId)
                  .eq("locationId", args.locationId)
                  .gte("occurredAt", args.from),
              )
          : ctx.db
              .query("salesOrders")
              .withIndex("by_organizationId_and_locationId_and_stockRevision", (q) =>
                q
                  .eq("organizationId", args.organizationId)
                  .eq("locationId", args.locationId)
                  .gt("stockRevision", args.afterRevision)
                  .lte("stockRevision", args.salesRevision),
              );
      const page = await orders.paginate({
        numItems: STOCK_ORDERS_PAGE,
        cursor: args.cursor,
      });
      const resolve = createSalesStockResolver(
        ctx,
        args.organizationId,
        connection.masterIntegrationId,
        args.locationId,
      );
      for (const order of page.page) {
        if (order.occurredAt < args.from) continue;
        if (order.occurredAt < Date.now() - 400 * 86_400_000) continue;
        if (order.source !== "onlinePos") continue;
        const lines = await ctx.db
          .query("salesLines")
          .withIndex("by_organizationId_and_orderId", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("orderId", order._id),
          )
          .take(501);
        if (lines.length > 500)
          throw new ConvexError(
            "En salgsordre har for mange linjer til lagersynkronisering",
          );
        if (
          lines.some(
            (line) =>
              line.locationId !== args.locationId ||
              line.source !== "onlinePos",
          )
        )
          throw new ConvexError("Salgsordrens lagerlinjer er ugyldige");
        const previous = await stockApplication(
          ctx,
          order,
          connection.companyId,
        );
        const fingerprint = stockSalesFingerprint(lines);
        const recalculate = args.recalculationRequestedAt !== undefined;
        if (
          !recalculate &&
          previous?.fingerprint === fingerprint &&
          previous.integrationId === connection.masterIntegrationId &&
          previous.mappingRevision === args.mappingRevision &&
          previous.activationAt === args.activationAt &&
          previous.connectionId === connection._id &&
          previous.unmappedQuantity === 0
        )
          continue;
        const result =
          !recalculate &&
          previous?.fingerprint === fingerprint &&
          previous.integrationId === connection.masterIntegrationId &&
          previous.mappingRevision === args.mappingRevision &&
          previous.unmappedQuantity === 0
            ? { entries: previous.entries, unmappedQuantity: 0 }
            : await resolve(lines, order.paymentType);
        await applyOrder(
          ctx,
          settings,
          connection,
          order,
          previous,
          result.entries,
          fingerprint,
          result.unmappedQuantity,
        );
        unmappedQuantity +=
          result.unmappedQuantity -
          (args.resetUnmapped ? 0 : (previous?.unmappedQuantity ?? 0));
      }
      done = page.isDone;
      cursor = page.continueCursor;
    } else {
      const page = await ctx.db
        .query("salesStockApplications")
        .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId)
            .gte("dayStart", (args.removedFrom ?? args.from) - 86_400_000),
        )
        .paginate({ numItems: STOCK_REMOVED_PAGE, cursor: args.cursor });
      for (const previous of page.page) {
        if (previous.dayStart < Date.now() - 400 * 86_400_000) continue;
        if (
          (previous.applied.length === 0 &&
            !previous.wasteRegistrationIds?.length &&
            !previous.stockLog?.length &&
            previous.unmappedQuantity === 0) ||
          previous.connectionId !== connection._id
        )
          continue;
        const order = await ctx.db
          .query("salesOrders")
          .withIndex("by_org_location_day_order_department", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("locationId", args.locationId)
              .eq("dayStart", previous.dayStart)
              .eq("orderNumber", previous.orderNumber)
              .eq("department", previous.department),
          )
          .unique();
        if (!order) {
          await applyOrder(
            ctx,
            settings,
            connection,
            previous,
            previous,
            [],
            "",
            0,
          );
          if (!args.resetUnmapped) unmappedQuantity -= previous.unmappedQuantity;
        }
      }
      done = page.isDone;
      cursor = page.continueCursor;
    }
    unmappedQuantity = normalizeStock(unmappedQuantity);
    const needsRemovedPhase =
      args.afterRevision === undefined || args.checkRemoved === true;
    const complete =
      done && (args.phase === "removed" || !needsRemovedPhase);
    if (complete) {
      const now = Date.now();
      // Unmapped sales keep the recalculation pending until the mappings are fixed.
      const recalculation =
        unmappedQuantity === 0 &&
        args.recalculationRequestedAt !== undefined &&
        status.recalculation?.requestedAt === args.recalculationRequestedAt
          ? status.recalculation
          : undefined;
      await ctx.db.patch(status._id, {
        unmappedQuantity,
        updatedAt: now,
        ...(recalculation
          ? { recalculation: { ...recalculation, stockDoneAt: now } }
          : {}),
        state: unmappedQuantity ? ("error" as const) : ("idle" as const),
        lastError: unmappedQuantity
          ? `${unmappedQuantity} solgte enheder mangler en produktkobling. Tilføj koblingerne, og synkronisér igen.`
          : undefined,
        syncedThroughAt: sales.syncedThroughAt,
        salesStatusId: sales._id,
        salesRevision: args.salesRevision,
        ...(args.orderRevisionsVersion === 1
          ? { orderRevisionsVersion: args.orderRevisionsVersion }
          : {}),
        mappingRevision: args.mappingRevision,
        connectionId: connection._id,
        connectedAt: connection.connectedAt,
        changedFrom: undefined,
        ...(unmappedQuantity ? {} : { lastSuccessAt: now }),
      });
      if (recalculation)
        await ctx.scheduler.runAfter(
          0,
          internal.countSales.refreshRecalculatedCounts,
          {
            organizationId: args.organizationId,
            locationId: args.locationId,
            from: recalculation.from,
            requestedAt: recalculation.requestedAt,
            cursor: null,
          },
        );
      if (sales.stockChangedFrom !== undefined) {
        await ctx.db.patch(sales._id, { stockChangedFrom: undefined });
      }
      return null;
    }
    await ctx.scheduler.runAfter(0, internal.onlinePosStock.processPage, {
      ...args,
      unmappedQuantity,
      phase: done ? "removed" : args.phase,
      cursor: done ? null : cursor,
    });
    return null;
  },
});

export const processPage = internalMutation({
  args: pageArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      // Subtransaction rolls back partial stock writes if a page fails.
      await ctx.runMutation(internal.onlinePosStock.applyPage, args, {
        transactionLimits: STOCK_PAGE_LIMITS,
      });
    } catch (error) {
      const status = await ctx.db
        .query("onlinePosStockSyncStatus")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId),
        )
        .unique();
      if (status?.runToken === args.token) {
        const message =
          error instanceof ConvexError && typeof error.data === "string"
            ? error.data
            : "Lagersynkroniseringen mislykkedes. Prøv igen.";
        await ctx.db.patch(status._id, {
          state: "error",
          lastError: message.slice(0, 500),
          ...(args.unmappedQuantity !== undefined
            ? { unmappedQuantity: args.unmappedQuantity }
            : {}),
          updatedAt: Date.now(),
        });
      }
    }
    return null;
  },
});

// Kept exported while previously scheduled action jobs drain during deploy.
export const runPage = internalAction({
  args: pageArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.runMutation(internal.onlinePosStock.processPage, args);
    return null;
  },
});

export const fail = internalMutation({
  args: { ...locationArgs, token: v.string(), message: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const status = await ctx.db
      .query("onlinePosStockSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId),
      )
      .unique();
    if (status?.runToken === args.token)
      await ctx.db.patch(status._id, {
        state: "error",
        lastError: args.message.slice(0, 500),
        updatedAt: Date.now(),
      });
    return null;
  },
});

export const setEnabled = mutation({
  args: { enabled: v.boolean(), syncSinceLastCount: v.boolean(), refundsToWaste: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    requireAllLocationAccess(auth);
    const settings = await getOnlinePosOrganizationSettings(
      ctx,
      auth.organizationId,
    );
    if (!settings || (args.enabled && !settings.enabled))
      throw new ConvexError("Aktivér OnlinePOS-integrationen først");
    if ((settings.stockSyncEnabled ?? false) === args.enabled) return null;
    const now = Date.now();
    await ctx.db.patch(settings._id, {
      stockSyncEnabled: args.enabled,
      ...(args.enabled
        ? {
            stockRefundsToWaste: args.refundsToWaste ?? settings.stockRefundsToWaste ?? false,
            stockSyncStartedAt: now,
            stockSyncHistoryStartAt: settings.stockSyncHistoryStartAt ?? now,
            stockSyncSinceLastCount: args.syncSinceLastCount,
          }
        : {}),
      updatedAt: now,
    });
    if (args.enabled)
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.enqueueOrganizationSync,
        { organizationId: auth.organizationId },
      );
    await recordAudit(ctx, auth, {
      action: "integration.stockSyncChanged",
      entityTable: "onlinePosIntegrations",
      entityId: settings._id,
      summary: args.enabled
        ? args.syncSinceLastCount
          ? "OnlinePOS-lagersynkronisering aktiveret med salg siden seneste Count"
          : "OnlinePOS-lagersynkronisering aktiveret fra nu"
        : "OnlinePOS-lagersynkronisering deaktiveret",
    });
    return null;
  },
});

export const setRefundsToWaste = mutation({
  args: { enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    requireAllLocationAccess(auth);
    const settings = await getOnlinePosOrganizationSettings(
      ctx,
      auth.organizationId,
    );
    if (!settings?.enabled || !settings.stockSyncEnabled)
      throw new ConvexError("Aktivér lagersynkronisering først");
    await ctx.db.patch(settings._id, { stockRefundsToWaste: args.enabled, updatedAt: Date.now() });
    await recordAudit(ctx, auth, {
      action: "integration.stockRefundsToWasteChanged",
      entityTable: "onlinePosIntegrations", entityId: settings._id,
      summary: args.enabled ? "Nye OnlinePOS-refunderinger registreres som Waste" : "Nye OnlinePOS-refunderinger føres tilbage på lageret",
    });
    return null;
  },
});

export const retry = mutation({
  args: { locationId: v.id("locations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    requireLocationAccess(auth, args.locationId);
    const status = await ctx.db
      .query("onlinePosStockSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", auth.organizationId).eq("locationId", args.locationId),
      )
      .unique();
    if (status) await ctx.db.patch(status._id, {
      salesRevision: undefined,
      runToken: crypto.randomUUID(),
    });
    await ctx.scheduler.runAfter(
      0,
      internal.onlinePosSync.enqueueLocationSync,
      { organizationId: auth.organizationId, locationId: args.locationId },
    );
    return null;
  },
});

const RECALCULATION_MAX_AGE_MS = 400 * 86_400_000;
const MAX_RECALCULATION_LOCATIONS = 200;

// Counts stay the truth: only sales after each product's latest Count change its stock.
export const requestRecalculation = mutation({
  args: { locationId: v.optional(v.id("locations")), from: v.number() },
  returns: v.number(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.settings");
    if (auth.kioskModeEnabled) throw new ConvexError("Du har ikke adgang");
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    const now = Date.now();
    if (!Number.isFinite(args.from) || args.from > now)
      throw new ConvexError("Vælg en dato, der ikke ligger i fremtiden");
    if (args.from < now - RECALCULATION_MAX_AGE_MS)
      throw new ConvexError("Lagerfradraget kan højst genberegnes 400 dage tilbage");
    const settings = await getOnlinePosOrganizationSettings(ctx, auth.organizationId);
    if (!settings?.enabled || !settings.stockSyncEnabled)
      throw new ConvexError("Aktivér OnlinePOS-lagersynkronisering først");
    if (args.locationId) requireLocationAccess(auth, args.locationId);
    const connections = await ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId_and_locationId", (q) =>
        args.locationId
          ? q.eq("organizationId", auth.organizationId).eq("locationId", args.locationId)
          : q.eq("organizationId", auth.organizationId),
      )
      .take(MAX_RECALCULATION_LOCATIONS + 1);
    if (connections.length > MAX_RECALCULATION_LOCATIONS)
      throw new ConvexError("Der er for mange OnlinePOS-lokationer");
    let requested = 0;
    for (const connection of connections) {
      if (!auth.locationScope.all && !auth.locationScope.ids.has(connection.locationId)) continue;
      const [status, sales] = await Promise.all([
        ctx.db
          .query("onlinePosStockSyncStatus")
          .withIndex("by_organizationId_and_locationId", (q) =>
            q.eq("organizationId", auth.organizationId).eq("locationId", connection.locationId),
          )
          .unique(),
        ctx.db
          .query("onlinePosSyncStatus")
          .withIndex("by_organizationId_and_locationId", (q) =>
            q.eq("organizationId", auth.organizationId).eq("locationId", connection.locationId),
          )
          .unique(),
      ]);
      if (!status || status.activationAt !== settings.stockSyncStartedAt) continue;
      const pending = status.recalculation?.completedAt === undefined ? status.recalculation : undefined;
      await ctx.db.patch(status._id, {
        recalculation: {
          from: Math.min(args.from, pending?.from ?? args.from),
          requestedAt: now,
        },
      });
      // Synced sales are recalculated locally; otherwise the next sales sync starts the stock run.
      if (sales?.state === "idle") await queueStockSync(ctx, auth.organizationId, connection.locationId);
      else
        await ctx.scheduler.runAfter(0, internal.onlinePosSync.enqueueLocationSync, {
          organizationId: auth.organizationId,
          locationId: connection.locationId,
        });
      requested++;
    }
    if (requested === 0)
      throw new ConvexError("Lagersynkroniseringen er ikke startet for lokationen endnu");
    await recordAudit(ctx, auth, {
      action: "count.stockRecalculationRequested",
      entityTable: "onlinePosIntegrations",
      entityId: settings._id,
      ...(args.locationId ? { locationId: args.locationId } : {}),
      summary: `Genberegning af lagerfradrag bestilt fra ${new Intl.DateTimeFormat("da-DK", { dateStyle: "short", timeZone: await resolveTimeZone(ctx, auth.organizationId, args.locationId) }).format(args.from)} for ${requested} ${requested === 1 ? "lokation" : "lokationer"}`,
    });
    return requested;
  },
});

export const getRecalculationStatus = query({
  args: {},
  returns: v.union(
    v.null(),
    v.array(
      v.object({
        id: v.id("locations"),
        name: v.string(),
        state: v.union(v.literal("waiting"), v.literal("running"), v.literal("idle"), v.literal("error")),
        lastError: v.union(v.string(), v.null()),
        recalculation: v.union(
          v.null(),
          v.object({
            from: v.number(),
            requestedAt: v.number(),
            completedAt: v.union(v.number(), v.null()),
            skippedCounts: v.number(),
          }),
        ),
      }),
    ),
  ),
  handler: async (ctx) => {
    const auth = await requirePermission(ctx, "count.settings");
    if (!await isIntegrationEnabled(ctx, auth.organizationId, "onlinepos")) return null;
    const settings = await getOnlinePosOrganizationSettings(ctx, auth.organizationId);
    if (!settings?.enabled || !settings.stockSyncEnabled) return null;
    const connections = await ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .take(MAX_RECALCULATION_LOCATIONS + 1);
    if (connections.length > MAX_RECALCULATION_LOCATIONS)
      throw new ConvexError("Der er for mange OnlinePOS-lokationer");
    const locations = [];
    for (const connection of connections) {
      if (!auth.locationScope.all && !auth.locationScope.ids.has(connection.locationId)) continue;
      const [location, status, sales] = await Promise.all([
        ctx.db.get("locations", connection.locationId),
        ctx.db
          .query("onlinePosStockSyncStatus")
          .withIndex("by_organizationId_and_locationId", (q) =>
            q.eq("organizationId", auth.organizationId).eq("locationId", connection.locationId),
          )
          .unique(),
        ctx.db
          .query("onlinePosSyncStatus")
          .withIndex("by_organizationId_and_locationId", (q) =>
            q.eq("organizationId", auth.organizationId).eq("locationId", connection.locationId),
          )
          .unique(),
      ]);
      if (location?.organizationId !== auth.organizationId) continue;
      const current = status?.activationAt === settings.stockSyncStartedAt ? status : null;
      const recalculation = current?.recalculation;
      // A failed sales sync blocks a pending recalculation, so show its error too.
      const salesError =
        recalculation && recalculation.completedAt === undefined && sales?.state === "error"
          ? (sales.lastError ?? "Salgssynkroniseringen fra OnlinePOS mislykkedes")
          : null;
      locations.push({
        id: location._id,
        name: location.name,
        state: salesError ? ("error" as const) : (current?.state ?? ("waiting" as const)),
        lastError: current?.state === "error" ? (current.lastError ?? null) : salesError,
        recalculation: recalculation
          ? {
              from: recalculation.from,
              requestedAt: recalculation.requestedAt,
              completedAt: recalculation.completedAt ?? null,
              skippedCounts: recalculation.skippedCounts ?? 0,
            }
          : null,
      });
    }
    return locations.sort((a, b) => a.name.localeCompare(b.name, "da"));
  },
});

export const getSettings = query({
  args: {},
  returns: v.object({
    enabled: v.boolean(),
    integrationEnabled: v.boolean(),
    refundsToWaste: v.boolean(),
    canManage: v.boolean(),
    locations: v.array(
      v.object({
        id: v.id("locations"),
        name: v.string(),
        state: v.union(
          v.literal("waiting"),
          v.literal("running"),
          v.literal("idle"),
          v.literal("error"),
        ),
        lastSuccessAt: v.union(v.number(), v.null()),
        lastError: v.union(v.string(), v.null()),
      }),
    ),
  }),
  handler: async (ctx) => {
    const auth = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    const [settings, connections] = await Promise.all([
      getOnlinePosOrganizationSettings(ctx, auth.organizationId),
      ctx.db
        .query("onlinePosLocationIntegrations")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .take(201),
    ]);
    if (connections.length > 200)
      throw new ConvexError("Der er for mange OnlinePOS-lokationer");
    let canManage = true;
    try {
      requireAllLocationAccess(auth);
    } catch {
      canManage = false;
    }
    const locations = [];
    for (const connection of connections) {
      try {
        requireLocationAccess(auth, connection.locationId);
      } catch {
        continue;
      }
      const [location, status] = await Promise.all([
        ctx.db.get("locations", connection.locationId),
        ctx.db
          .query("onlinePosStockSyncStatus")
          .withIndex("by_organizationId_and_locationId", (q) =>
            q
              .eq("organizationId", auth.organizationId)
              .eq("locationId", connection.locationId),
          )
          .unique(),
      ]);
      if (location?.organizationId !== auth.organizationId) continue;
      const current =
        status?.activationAt === settings?.stockSyncStartedAt ? status : null;
      locations.push({
        id: location._id,
        name: location.name,
        state: current?.state ?? ("waiting" as const),
        lastSuccessAt: current?.lastSuccessAt ?? null,
        lastError: current?.lastError ?? null,
      });
    }
    return {
      enabled: settings?.stockSyncEnabled ?? false,
      integrationEnabled: settings?.enabled ?? false,
      refundsToWaste: settings?.stockRefundsToWaste ?? false,
      canManage,
      locations,
    };
  },
});

export const prune = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - 400 * 86_400_000;
    const rows = await ctx.db
      .query("salesStockApplications")
      .withIndex("by_dayStart", (q) => q.lt("dayStart", cutoff))
      .take(100);
    const invalidated = new Set<string>();
    for (const row of rows) {
      await ctx.db.delete(row._id);
      if (row.unmappedQuantity === 0) continue;
      const key = `${row.organizationId}:${row.locationId}`;
      if (invalidated.has(key)) continue;
      invalidated.add(key);
      const status = await ctx.db
        .query("onlinePosStockSyncStatus")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q.eq("organizationId", row.organizationId).eq("locationId", row.locationId),
        )
        .unique();
      if (status) await ctx.db.patch(status._id, {
        salesRevision: undefined,
        runToken: crypto.randomUUID(),
      });
    }
    if (rows.length === 100)
      await ctx.scheduler.runAfter(0, internal.onlinePosStock.prune, {});
    return null;
  },
});
