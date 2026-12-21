import { countSalesSourceValidator as salesSourceValidator } from "./lib/salesSources";
import { getIntegrationState, isIntegrationEnabled, requireIntegrationEnabled } from "./integrations/state";
import { getOnlinePosOrganizationSettings, getOnlinePosLocationMaster, onlinePosCatalogId } from "./integrations/onlinepos/lib/connections";
import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { requireLocationAccess, requirePermission } from "./lib/auth";
import {
  countCombinedWarning,
  resolveCountSalesSource,
} from "./lib/countSalesSource";
import { resolveWoltMapping } from "./integrations/wolt/lib/mappings";
import { normalizeStock, toDefaultUnit } from "./lib/stock";
import { createSalesStockResolver, stockApplication, stockSalesFingerprint } from "./lib/salesStock";
import { addDays, dateKey, zonedStart } from "../lib/date";
import { dayStartOf } from "./lib/salesRollup";
import { resolveTimeZone } from "./lib/timeZone";
import {
  woltConnectionStateValidator,
} from "./integrations/wolt/lib/validators";

const MAX_LOCATIONS = 200;
const MAX_MAPPINGS = 500;
const MAX_WASTE_SALES_LINES = 5_000;
const MAX_STOCK_MOVEMENT_SALES = 10_000;
const MAX_PRODUCT_DAILY_ROWS = 10_000;
const MAX_BOUNDARY_DAYS = 10;
const MAX_WOLT_SALES_LINES = 5_000;
const ORDER_PREFETCH_BATCH_SIZE = 25;
// All lines of an OnlinePOS order share its local calendar day (26h safely covers DST).
const MAX_ORDER_DAY_SPAN_MS = 26 * 60 * 60 * 1_000;
const SALES_BUDGET = {
  documentsRead: 20_000,
  databaseQueries: 3_000,
  bytesRead: 8 * 1024 * 1024,
};
const SALES_BUDGET_REASON = "rapporten indeholder for mange salgsdata til at beregne sikkert";

const onlinePosStateValidator = v.union(
  v.literal("idle"),
  v.literal("queued"),
  v.literal("running"),
  v.literal("error"),
);

const nullableNumber = v.union(v.number(), v.null());
const nullableString = v.union(v.string(), v.null());

const onlinePosHealthValidator = v.object({
  connected: v.boolean(),
  usable: v.boolean(),
  covered: v.boolean(),
  state: v.union(onlinePosStateValidator, v.null()),
  reason: nullableString,
  lastSuccessAt: nullableNumber,
  syncedThroughAt: nullableNumber,
  backfillThroughAt: nullableNumber,
  freshnessAt: nullableNumber,
});

const woltHealthValidator = v.object({
  connected: v.boolean(),
  usable: v.boolean(),
  covered: v.boolean(),
  state: v.union(woltConnectionStateValidator, v.null()),
  reason: nullableString,
  activatedAt: nullableNumber,
  lastWebhookAt: nullableNumber,
  lastSuccessAt: nullableNumber,
  freshnessAt: nullableNumber,
});

const sourceHealthValidator = v.object({
  onlinePos: onlinePosHealthValidator,
  wolt: woltHealthValidator,
});

const settingLocationValidator = v.object({
  id: v.id("locations"),
  name: v.string(),
  connected: v.object({
    onlinePos: v.boolean(),
    wolt: v.boolean(),
  }),
  onlinePosConnected: v.boolean(),
  stockSyncEnabled: v.boolean(),
  woltConnected: v.boolean(),
  savedSource: v.union(salesSourceValidator, v.null()),
  effectiveSource: salesSourceValidator,
  health: sourceHealthValidator,
});

const settingsResultValidator = v.object({
  locations: v.array(settingLocationValidator),
});

const wasteReportRowValidator = v.object({
  productName: v.string(),
  defaultUnitName: v.string(),
  expectedQuantity: v.number(),
  salesQuantity: v.number(),
  countedQuantity: v.number(),
  wasteQuantity: v.number(),
});

const wasteReportResultValidator = v.object({
  locationName: v.string(),
  submittedAt: v.number(),
  hasBaseline: v.boolean(),
  salesIncluded: v.boolean(),
  salesOmittedReason: nullableString,
  rows: v.array(wasteReportRowValidator),
  salesSource: salesSourceValidator,
  combinedWarning: nullableString,
  sourceHealth: sourceHealthValidator,
  unmappedSalesQuantity: v.number(),
});

type SalesSource = Doc<"countSalesSourceSettings">["salesSource"];
type ReportContext = {
  countId: Id<"counts">;
  organizationId: string;
  locationId: Id<"locations">;
  locationName: string;
  submittedAt: number;
  rows: Array<{
    productId: Id<"products">;
    productName: string;
    defaultUnitName: string;
    defaultUnitId?: Id<"units">;
    expectedQuantity: number;
    countedQuantity: number;
    expectedSinceAt: number;
    onlinePosStockAccounting?: boolean;
    onlinePosAppliedSalesQuantity?: number;
  }>;
};

type OnlinePosHealth = {
  connected: boolean;
  usable: boolean;
  covered: boolean;
  state: Doc<"onlinePosSyncStatus">["state"] | null;
  reason: string | null;
  lastSuccessAt: number | null;
  syncedThroughAt: number | null;
  backfillThroughAt: number | null;
  freshnessAt: number | null;
};

type WoltHealth = {
  connected: boolean;
  usable: boolean;
  covered: boolean;
  state: Doc<"woltVenueConnections">["state"] | null;
  reason: string | null;
  activatedAt: number | null;
  lastWebhookAt: number | null;
  lastSuccessAt: number | null;
  freshnessAt: number | null;
};

type SourceHealth = {
  onlinePos: OnlinePosHealth;
  wolt: WoltHealth;
};

type SalesByProduct = Map<Id<"products">, number>;

type ProviderLoad<Health extends OnlinePosHealth | WoltHealth> = {
  health: Health;
  salesByProduct: SalesByProduct;
  unmappedSalesQuantity: number;
};

function addQuantity(
  salesByProduct: SalesByProduct,
  productId: Id<"products">,
  quantity: number,
) {
  salesByProduct.set(
    productId,
    (salesByProduct.get(productId) ?? 0) + quantity,
  );
}

function reportSourceHealth(
  onlinePos: OnlinePosHealth,
  wolt: WoltHealth,
): SourceHealth {
  return { onlinePos, wolt };
}

async function loadOnlinePos(
  ctx: QueryCtx,
  report: ReportContext,
  from: number,
  to: number,
  omitSales = false,
): Promise<ProviderLoad<OnlinePosHealth>> {
  if (!await isIntegrationEnabled(ctx, report.organizationId, "onlinepos")) return {
    health: { connected: false, usable: false, covered: false, state: null, reason: "Salgsdata er ikke tilgængelige", lastSuccessAt: null, syncedThroughAt: null, backfillThroughAt: null, freshnessAt: null },
    salesByProduct: new Map(), unmappedSalesQuantity: 0,
  };
  const catalogMaster = await getOnlinePosLocationMaster(
    ctx, report.organizationId, report.locationId,
  );
  const [master, connection, status, stockStatus, mappings] = await Promise.all([
    getOnlinePosOrganizationSettings(ctx, report.organizationId),
    ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q
          .eq("organizationId", report.organizationId)
          .eq("locationId", report.locationId),
      )
      .unique(),
    ctx.db
      .query("onlinePosSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q
          .eq("organizationId", report.organizationId)
          .eq("locationId", report.locationId),
      )
      .unique(),
    ctx.db
      .query("onlinePosStockSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q
          .eq("organizationId", report.organizationId)
          .eq("locationId", report.locationId),
      )
      .unique(),
    ctx.db
      .query("onlinePosProductMappings")
      .withIndex("by_organizationId_and_integrationId", (q) =>
        q.eq("organizationId", report.organizationId)
          .eq("integrationId", onlinePosCatalogId(catalogMaster)),
      )
      .take(MAX_MAPPINGS + 1),
  ]);

  const historyStart =
    status?.backfillThroughAt ?? status?.syncedThroughAt ?? null;
  const connected = master?.enabled === true && connection !== null;
  const covered =
    connected &&
    status?.syncedThroughAt != null &&
    status.syncedThroughAt >= to &&
    historyStart != null &&
    historyStart <= from;
  const duplicateMappingCount =
    mappings.length > MAX_MAPPINGS
      ? 0
      : mappings.length -
        new Set(mappings.map((mapping) => mapping.onlinePosProductId)).size;
  const freshnessAt = status?.lastSuccessAt ?? null;
  let reason: string | null = null;
  if (!connected) {
    reason = "lokationen er ikke forbundet til OnlinePOS";
  } else if (!covered) {
    reason = "synkroniserede salg dækker ikke count-perioden";
  } else if (mappings.length > MAX_MAPPINGS) {
    reason = "der er for mange produktkoblinger til at beregne sikkert";
  } else if (duplicateMappingCount > 0) {
    reason = "et OnlinePOS-produkt er koblet til flere produkter";
  } else if (omitSales) {
    reason = SALES_BUDGET_REASON;
  }

  const health: OnlinePosHealth = {
    connected,
    usable: reason === null,
    covered,
    state: status?.state ?? null,
    reason,
    lastSuccessAt: freshnessAt,
    syncedThroughAt: status?.syncedThroughAt ?? null,
    backfillThroughAt: status?.backfillThroughAt ?? null,
    freshnessAt,
  };
  const salesByProduct: SalesByProduct = new Map();
  if (!health.usable) {
    return { health, salesByProduct, unmappedSalesQuantity: 0 };
  }

  const productByExternalId = new Map(
    mappings.map((mapping) => [
      String(mapping.onlinePosProductId),
      mapping.productId,
    ]),
  );
  const rowByProduct = new Map(report.rows.map((row) => [row.productId, row]));

  if (report.rows.some((row) => row.onlinePosStockAccounting)) {
    const factors = new Map<string, Promise<number | null>>();
    const toReportUnit = (
      productId: Id<"products">,
      unitId: Id<"units">,
      quantity: number,
    ) => {
      const key = `${productId}:${unitId}`;
      if (!factors.has(key))
        factors.set(
          key,
          toDefaultUnit(ctx, report.organizationId, productId, unitId, 1),
        );
      return factors
        .get(key)!
        .then((factor) =>
          factor === null ? null : normalizeStock(quantity * factor),
        );
    };

    // Fast path: when OnlinePOS stock sync is complete and up-to-date for this Count,
    // read pre-aggregated daily sale buckets from stockMovements instead of scanning raw salesLines.
    const stockLogCoveredFrom = Math.max(
      stockStatus?.activationAt ?? Infinity,
      connection?.connectedAt ?? Infinity,
    );
    const stockStatusCurrent =
      stockStatus !== null &&
      connection !== null &&
      master?.stockSyncEnabled === true &&
      stockStatus.activationAt === master.stockSyncStartedAt &&
      stockStatus.salesStatusId === status?._id &&
      stockStatus.orderRevisionsVersion === 1 &&
      stockStatus.connectionId === connection._id &&
      stockStatus.connectedAt === connection.connectedAt &&
      stockStatus.mappingRevision === (master.stockMappingRevision ?? 0) &&
      stockStatus.salesRevision === (status?.stockRevision ?? 0);
    const stockStatusReady =
      stockStatusCurrent &&
      stockStatus.state === "idle" &&
      stockStatus.unmappedQuantity === 0 &&
      !(
        stockStatus.recalculation &&
        stockStatus.recalculation.stockDoneAt === undefined
      ) &&
      status?.dayStartRerollToken === undefined &&
      status?.pendingReconcileDayStart === undefined &&
      stockStatus.syncedThroughAt !== undefined &&
      stockStatus.syncedThroughAt >= to &&
      stockLogCoveredFrom <= from;

    if (stockStatusReady) {
      const countMovements = await ctx.db
        .query("stockMovements")
        .withIndex("by_organizationId_and_sourceId", (q) =>
          q
            .eq("organizationId", report.organizationId)
            .eq("sourceId", report.countId),
        )
        .take(5_001);
      const countMovementByProduct = new Map<
        Id<"products">,
        Doc<"stockMovements">
      >();
      for (const movement of countMovements) {
        if (
          movement.kind === "count" &&
          movement.locationId === report.locationId
        ) {
          countMovementByProduct.set(movement.productId, movement);
        }
      }
      const allRowsLogged = report.rows.every((row) => {
        const logged = countMovementByProduct.get(row.productId);
        return (
          logged?.salesDeducted === true &&
          logged.occurredAt === report.submittedAt &&
          logged.previousCountAt !== undefined &&
          logged.previousCountAt === row.expectedSinceAt
        );
      });

      if (allRowsLogged) {
        const querySalesMovements = (
          row: ReportContext["rows"][number],
          limit: number,
        ) =>
          ctx.db
            .query("stockMovements")
            .withIndex("by_org_location_product_kind_occurredAt", (q) =>
              q
                .eq("organizationId", report.organizationId)
                .eq("locationId", report.locationId)
                .eq("productId", row.productId)
                .eq("kind", "sale")
                .gte("occurredAt", row.expectedSinceAt)
                .lt("occurredAt", report.submittedAt),
            )
            .take(limit);
        const share =
          Math.floor(
            MAX_STOCK_MOVEMENT_SALES / Math.max(report.rows.length, 1),
          ) + 1;
        const pages = await Promise.all(
          report.rows.map((row) => querySalesMovements(row, share)),
        );
        let movementsRead = 0;
        const movementsByProduct = new Map<
          Id<"products">,
          Doc<"stockMovements">[]
        >();
        const partial: ReportContext["rows"] = [];
        report.rows.forEach((row, index) => {
          const page = pages[index];
          if (page.length === share) {
            partial.push(row);
            return;
          }
          movementsRead += page.length;
          movementsByProduct.set(row.productId, page);
        });
        for (const row of partial) {
          const page = await querySalesMovements(
            row,
            MAX_STOCK_MOVEMENT_SALES - movementsRead + 1,
          );
          movementsRead += page.length;
          if (movementsRead > MAX_STOCK_MOVEMENT_SALES) {
            health.usable = false;
            health.reason = "der er for mange salgslinjer til at beregne sikkert";
            return { health, salesByProduct: new Map(), unmappedSalesQuantity: 0 };
          }
          movementsByProduct.set(row.productId, page);
        }

        for (const row of report.rows) {
          const reportUnitFactor = row.defaultUnitId
            ? await toReportUnit(row.productId, row.defaultUnitId, 1)
            : 1;
          if (!reportUnitFactor) {
            throw new ConvexError(
              "En lagerenhed mangler sin omregning i Count-rapporten",
            );
          }
          for (const movement of movementsByProduct.get(row.productId) ?? []) {
            const quantity = await toReportUnit(
              row.productId,
              movement.unitId,
              -movement.quantity,
            );
            if (quantity === null) {
              throw new ConvexError(
                "En lagerenhed mangler sin omregning i Count-rapporten",
              );
            }
            addQuantity(
              salesByProduct,
              row.productId,
              quantity / reportUnitFactor,
            );
          }
        }

        const refunds = await ctx.db
          .query("wasteRegistrations")
          .withIndex("by_org_location_source_time", (q) =>
            q
              .eq("organizationId", report.organizationId)
              .eq("locationId", report.locationId)
              .eq("source", "onlinePos")
              .gte("registeredAt", from)
              .lt("registeredAt", report.submittedAt),
          )
          .take(MAX_WASTE_SALES_LINES + 1);
        if (refunds.length > MAX_WASTE_SALES_LINES) {
          health.usable = false;
          health.reason = "der er for mange refunderinger til at beregne sikkert";
          return { health, salesByProduct: new Map(), unmappedSalesQuantity: 0 };
        }
        // Refund-to-waste orders are excluded from stockMovements(sale), while their
        // Waste was already subtracted from expectedQuantity when included at Count.
        for (const refund of refunds) {
          const row = rowByProduct.get(refund.productId);
          if (!row || refund.registeredAt < row.expectedSinceAt) continue;
          const includedAtCount =
            refund._creationTime <= report.submittedAt &&
            (refund.voidedAt === undefined ||
              refund.voidedAt > report.submittedAt);
          if (!includedAtCount) continue;
          const quantity = await toReportUnit(
            refund.productId,
            refund.defaultUnitId,
            refund.defaultQuantity,
          );
          const factor = row.defaultUnitId
            ? await toReportUnit(refund.productId, row.defaultUnitId, 1)
            : 1;
          if (quantity === null || !factor)
            throw new ConvexError(
              "En Waste-enhed mangler sin omregning i Count-rapporten",
            );
          addQuantity(salesByProduct, refund.productId, -quantity / factor);
        }
        return { health, salesByProduct, unmappedSalesQuantity: 0 };
      }
    }

    const lines = await ctx.db
      .query("salesLines")
      .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
        q
          .eq("organizationId", report.organizationId)
          .eq("locationId", report.locationId)
          .gte("occurredAt", from)
          .lte("occurredAt", to),
      )
      .take(MAX_WASTE_SALES_LINES + 1);
    if (lines.length > MAX_WASTE_SALES_LINES) {
      health.usable = false;
      if (stockStatusCurrent && stockStatus.unmappedQuantity > 0) {
        health.reason = "nogle OnlinePOS-salg mangler produktkoblinger";
        return {
          health,
          salesByProduct,
          unmappedSalesQuantity: stockStatus.unmappedQuantity,
        };
      }
      health.reason = "der er for mange salgslinjer til at beregne sikkert";
      return { health, salesByProduct, unmappedSalesQuantity: 0 };
    }

    const resolve = createSalesStockResolver(
      ctx,
      report.organizationId,
      catalogMaster?._id,
      report.locationId,
    );
    let unmappedSalesQuantity = 0;
    const fetchedByOrder = new Map<Id<"salesOrders">, Doc<"salesLines">[]>();
    for (const line of lines) {
      if (line.source !== "onlinePos") continue;
      const group = fetchedByOrder.get(line.orderId);
      if (group) group.push(line);
      else fetchedByOrder.set(line.orderId, [line]);
    }
    const orderEntries = [...fetchedByOrder.entries()];
    for (let offset = 0; offset < orderEntries.length; offset += ORDER_PREFETCH_BATCH_SIZE) {
      const batch = orderEntries.slice(offset, offset + ORDER_PREFETCH_BATCH_SIZE);
      const prefetched = await Promise.all(
        batch.map(async ([orderId, fetchedLines]) => {
          const order = await ctx.db.get("salesOrders", orderId);
          if (
            !order ||
            order.organizationId !== report.organizationId ||
            order.locationId !== report.locationId ||
            order.source !== "onlinePos"
          ) {
            return null;
          }
          const stored = connection
            ? await stockApplication(ctx, order, connection.companyId)
            : null;
          return { orderId, fetchedLines, order, stored };
        }),
      );
      for (const item of prefetched) {
        if (!item) continue;
        const { orderId, fetchedLines, order, stored } = item;
        const fetchedFingerprint = stockSalesFingerprint(fetchedLines);
        let fetchedItemCount = 0;
        let fetchedRevenue = 0;
        for (const line of fetchedLines) {
          fetchedItemCount += line.quantity;
          fetchedRevenue += line.revenue;
        }
        const totalsMatch =
          Math.abs(fetchedItemCount - order.itemCount) < 1e-6 &&
          fetchedRevenue === order.revenue;
        const startsInRange = order.occurredAt >= from;
        const storedMatchesFetched =
          stored !== null && stored.fingerprint === fetchedFingerprint;
        const endsBeforeBoundary = order.dayStart + MAX_ORDER_DAY_SPAN_MS <= to;
        // Reuse the already-fetched lines unless the order could have lines outside [from, to].
        const needsFullOrderRead =
          !startsInRange ||
          !totalsMatch ||
          (!storedMatchesFetched && !endsBeforeBoundary);
        const orderLines = needsFullOrderRead
          ? await ctx.db
              .query("salesLines")
              .withIndex("by_organizationId_and_orderId", (q) =>
                q
                  .eq("organizationId", report.organizationId)
                  .eq("orderId", orderId),
              )
              .take(501)
          : fetchedLines;
        if (orderLines.length > 500) {
          throw new ConvexError(
            "En salgsordre har for mange linjer til Count-rapporten",
          );
        }
        const fingerprint = needsFullOrderRead
          ? stockSalesFingerprint(orderLines)
          : fetchedFingerprint;
        const result =
          stored?.fingerprint === fingerprint &&
          stored.integrationId === onlinePosCatalogId(catalogMaster) &&
          stored.mappingRevision === (master?.stockMappingRevision ?? 0) &&
          stored.unmappedQuantity === 0
            ? { entries: stored.entries, unmappedQuantity: 0 }
            : await resolve(orderLines, order.paymentType);
        unmappedSalesQuantity += result.unmappedQuantity;
        for (const entry of result.entries) {
          const row = rowByProduct.get(entry.productId);
          if (
            !row ||
            entry.occurredAt < row.expectedSinceAt ||
            entry.occurredAt >= report.submittedAt
          ) {
            continue;
          }
          const quantity = await toReportUnit(
            entry.productId,
            entry.unitId,
            entry.quantity,
          );
          const reportUnitFactor = row.defaultUnitId
            ? await toReportUnit(entry.productId, row.defaultUnitId, 1)
            : 1;
          if (quantity === null || !reportUnitFactor) {
            throw new ConvexError(
              "En lagerenhed mangler sin omregning i Count-rapporten",
            );
          }
          addQuantity(salesByProduct, entry.productId, quantity / reportUnitFactor);
        }
      }
    }
    const refunds = await ctx.db.query("wasteRegistrations")
      .withIndex("by_org_location_source_time", q => q
        .eq("organizationId", report.organizationId)
        .eq("locationId", report.locationId)
        .eq("source", "onlinePos")
        .gte("registeredAt", from).lt("registeredAt", report.submittedAt))
      .take(MAX_WASTE_SALES_LINES + 1);
    if (refunds.length > MAX_WASTE_SALES_LINES) {
      health.usable = false;
      health.reason = "der er for mange refunderinger til at beregne sikkert";
      return { health, salesByProduct, unmappedSalesQuantity };
    }
    // The saved stock balance already includes Waste known when Count was submitted.
    for (const refund of refunds) {
      const row = rowByProduct.get(refund.productId);
      if (!row || refund.registeredAt < row.expectedSinceAt) continue;
      const includedAtCount = refund._creationTime <= report.submittedAt &&
        (refund.voidedAt === undefined || refund.voidedAt > report.submittedAt);
      const adjustment = Number(refund.status === "active") - Number(includedAtCount);
      if (adjustment === 0) continue;
      const quantity = await toReportUnit(refund.productId, refund.defaultUnitId, refund.defaultQuantity);
      const factor = row.defaultUnitId ? await toReportUnit(refund.productId, row.defaultUnitId, 1) : 1;
      if (quantity === null || !factor) throw new ConvexError("En Waste-enhed mangler sin omregning i Count-rapporten");
      addQuantity(salesByProduct, refund.productId, adjustment * quantity / factor);
    }
    if (unmappedSalesQuantity) {
      health.usable = false;
      health.reason = "nogle OnlinePOS-salg mangler produktkoblinger";
    }
    return { health, salesByProduct, unmappedSalesQuantity };
  }

  // Non-stock-accounting path: use salesProductDaily for full interior days when covered,
  // reading raw salesLines only for partial boundary days.
  const timeZone = await resolveTimeZone(
    ctx,
    report.organizationId,
    report.locationId,
  );
  const fromDayStart = dayStartOf(from, timeZone);
  const toDayStart = dayStartOf(to, timeZone);
  const boundaryDayStarts = new Set<number>([toDayStart]);
  for (const row of report.rows) {
    const rowDayStart = dayStartOf(row.expectedSinceAt, timeZone);
    if (row.expectedSinceAt > rowDayStart) {
      boundaryDayStarts.add(rowDayStart);
    }
  }
  if (
    status?.productDailyFrom !== undefined &&
    status.productDailyFrom <= fromDayStart &&
    status.dayStartRerollToken === undefined &&
    boundaryDayStarts.size <= MAX_BOUNDARY_DAYS
  ) {
    const dailyRows = await ctx.db
      .query("salesProductDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q
          .eq("organizationId", report.organizationId)
          .eq("locationId", report.locationId)
          .gte("dayStart", fromDayStart)
          .lte("dayStart", toDayStart),
      )
      .take(MAX_PRODUCT_DAILY_ROWS + 1);
    if (dailyRows.length <= MAX_PRODUCT_DAILY_ROWS) {
      for (const daily of dailyRows) {
        if (daily.source !== "onlinePos") continue;
        if (boundaryDayStarts.has(daily.dayStart)) continue;
        const productId = productByExternalId.get(daily.externalProductId);
        const row = productId ? rowByProduct.get(productId) : null;
        if (
          !productId ||
          !row ||
          daily.dayStart < row.expectedSinceAt ||
          daily.dayStart > report.submittedAt
        ) {
          continue;
        }
        addQuantity(salesByProduct, productId, daily.quantity);
      }
      let boundaryLinesRead = 0;
      for (const boundaryDay of boundaryDayStarts) {
        const nextDay = zonedStart(
          addDays(dateKey(boundaryDay, timeZone), 1),
          timeZone,
        );
        const windowFrom = Math.max(from, boundaryDay);
        const remaining = MAX_WASTE_SALES_LINES - boundaryLinesRead + 1;
        const boundaryLines = await ctx.db
          .query("salesLines")
          .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) => {
            const ranged = q
              .eq("organizationId", report.organizationId)
              .eq("locationId", report.locationId)
              .gte("occurredAt", windowFrom);
            return to < nextDay
              ? ranged.lte("occurredAt", to)
              : ranged.lt("occurredAt", nextDay);
          })
          .take(remaining);
        boundaryLinesRead += boundaryLines.length;
        if (boundaryLinesRead > MAX_WASTE_SALES_LINES) {
          health.usable = false;
          health.reason = "der er for mange salgslinjer til at beregne sikkert";
          return { health, salesByProduct: new Map(), unmappedSalesQuantity: 0 };
        }
        for (const line of boundaryLines) {
          if (line.source !== "onlinePos") continue;
          const productId = productByExternalId.get(line.externalProductId);
          const row = productId ? rowByProduct.get(productId) : null;
          if (
            !productId ||
            !row ||
            line.occurredAt < row.expectedSinceAt ||
            line.occurredAt > report.submittedAt
          ) {
            continue;
          }
          addQuantity(salesByProduct, productId, line.quantity);
        }
      }
      return { health, salesByProduct, unmappedSalesQuantity: 0 };
    }
  }

  const lines = await ctx.db
    .query("salesLines")
    .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
      q
        .eq("organizationId", report.organizationId)
        .eq("locationId", report.locationId)
        .gte("occurredAt", from)
        .lte("occurredAt", to),
    )
    .take(MAX_WASTE_SALES_LINES + 1);
  if (lines.length > MAX_WASTE_SALES_LINES) {
    health.usable = false;
    health.reason = "der er for mange salgslinjer til at beregne sikkert";
    return { health, salesByProduct, unmappedSalesQuantity: 0 };
  }

  for (const line of lines) {
    // salesLines is provider-agnostic. Count's OnlinePOS branch must not
    // consume rows written by another provider.
    if (line.source !== "onlinePos") continue;
    const productId = productByExternalId.get(line.externalProductId);
    const row = productId ? rowByProduct.get(productId) : null;
    if (
      !productId ||
      !row ||
      line.occurredAt < row.expectedSinceAt ||
      line.occurredAt > report.submittedAt
    ) {
      continue;
    }
    addQuantity(salesByProduct, productId, line.quantity);
  }
  return { health, salesByProduct, unmappedSalesQuantity: 0 };
}

async function loadWolt(
  ctx: QueryCtx,
  report: ReportContext,
  from: number,
  to: number,
  omitSales = false,
): Promise<ProviderLoad<WoltHealth>> {
  if (!await isIntegrationEnabled(ctx, report.organizationId, "wolt")) return {
    health: { connected: false, usable: false, covered: false, state: null, reason: "Salgsdata er ikke tilgængelige", activatedAt: null, lastWebhookAt: null, lastSuccessAt: null, freshnessAt: null },
    salesByProduct: new Map(), unmappedSalesQuantity: 0,
  };
  const [connection, mappings, pendingEvent, processingEvent, deadLetterEvent] =
    await Promise.all([
      ctx.db
        .query("woltVenueConnections")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", report.organizationId)
            .eq("locationId", report.locationId),
        )
        .unique(),
      ctx.db
        .query("woltProductMappings")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", report.organizationId),
        )
        .take(MAX_MAPPINGS + 1),
      ...(["pending", "processing", "deadLetter"] as const).map((state) =>
        ctx.db
          .query("woltWebhookEvents")
          .withIndex("by_organizationId_and_locationId_and_state", (q) =>
            q
              .eq("organizationId", report.organizationId)
              .eq("locationId", report.locationId)
              .eq("state", state),
          )
          .first(),
      ),
    ]);

  const connected = connection?.state === "ready";
  const covered =
    connected &&
    connection.activatedAt <= from;
  const freshnessAt = connection?.lastSuccessAt ?? connection?.lastWebhookAt ?? null;
  let reason: string | null = null;
  if (!connected) {
    reason = "lokationen er ikke klar til Wolt-salg";
  } else if (!covered) {
    reason = "Wolt-data dækker ikke count-perioden";
  } else if (deadLetterEvent) {
    reason = "Wolt-events kræver manuel genkørsel";
  } else if (pendingEvent || processingEvent) {
    reason = "Wolt-events venter stadig på behandling";
  } else if (mappings.length > MAX_MAPPINGS) {
    reason = "der er for mange Wolt-produktkoblinger til at beregne sikkert";
  } else if (omitSales) {
    reason = SALES_BUDGET_REASON;
  }

  const health: WoltHealth = {
    connected,
    usable: reason === null,
    covered,
    state: connection?.state ?? null,
    reason,
    activatedAt: connection?.activatedAt ?? null,
    lastWebhookAt: connection?.lastWebhookAt ?? null,
    lastSuccessAt: connection?.lastSuccessAt ?? null,
    freshnessAt,
  };
  const salesByProduct: SalesByProduct = new Map();
  if (!health.usable) {
    return { health, salesByProduct, unmappedSalesQuantity: 0 };
  }

  const rowByProduct = new Map(report.rows.map((row) => [row.productId, row]));
  const items = await ctx.db
    .query("woltOrderItems")
    .withIndex("by_organizationId_and_locationId_and_status_and_occurredAt", (q) =>
      q
        .eq("organizationId", report.organizationId)
        .eq("locationId", report.locationId)
        .eq("status", "delivered")
        .gte("occurredAt", from)
        .lte("occurredAt", to),
    )
    .take(MAX_WOLT_SALES_LINES + 1);
  if (items.length > MAX_WOLT_SALES_LINES) {
    health.usable = false;
    health.reason = "der er for mange Wolt-ordrelinjer til at beregne sikkert";
    return { health, salesByProduct, unmappedSalesQuantity: 0 };
  }

  let unmappedSalesQuantity = 0;
  for (const item of items) {
    const resolution = resolveWoltMapping(mappings, report.locationId, item);
    if (resolution.kind !== "mapped") {
      // Keep unmapped and conflicting quantities visible. They are not
      // silently treated as a mapped zero.
      unmappedSalesQuantity += item.quantity;
      continue;
    }
    const row = rowByProduct.get(resolution.mapping.productId);
    if (!row || item.occurredAt < row.expectedSinceAt) continue;
    addQuantity(salesByProduct, resolution.mapping.productId, item.quantity);
  }
  return { health, salesByProduct, unmappedSalesQuantity };
}

function availableSource(source: SalesSource | null, integrations: { onlinepos: boolean; wolt: boolean }) {
  if (source === "onlinePos" && !integrations.onlinepos) return null;
  if (source === "wolt" && !integrations.wolt) return null;
  if (source === "combined" && (!integrations.onlinepos || !integrations.wolt)) return null;
  return source;
}

function healthWarnings(
  source: SalesSource,
  health: SourceHealth,
): string[] {
  const providers: Array<[string, OnlinePosHealth | WoltHealth]> =
    source === "combined"
      ? [
          ["OnlinePOS", health.onlinePos],
          ["Wolt", health.wolt],
        ]
      : source === "onlinePos"
        ? [["OnlinePOS", health.onlinePos]]
        : [["Wolt", health.wolt]];
  return providers.flatMap(([name, provider]) =>
    provider.reason ? [`${name}: ${provider.reason}`] : [],
  );
}

function combineSales(
  source: SalesSource,
  onlinePos: ProviderLoad<OnlinePosHealth>,
  wolt: ProviderLoad<WoltHealth>,
): { salesByProduct: SalesByProduct; salesIncluded: boolean } {
  const selected =
    source === "combined"
      ? [onlinePos, wolt]
      : [source === "onlinePos" ? onlinePos : wolt];
  const salesIncluded = selected.every((provider) => provider.health.usable);
  if (!salesIncluded) return { salesByProduct: new Map(), salesIncluded };
  const salesByProduct: SalesByProduct = new Map();
  for (const provider of selected) {
    for (const [productId, quantity] of provider.salesByProduct) {
      addQuantity(salesByProduct, productId, quantity);
    }
  }
  return { salesByProduct, salesIncluded };
}

async function settingsForLocation(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
) {
  return await ctx.db
    .query("countSalesSourceSettings")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .unique();
}

export const getSettings = query({
  args: {},
  returns: settingsResultValidator,
  handler: async (ctx) => {
    const auth = await requirePermission(ctx, "count.settings");
    const { organizationId } = auth;
    const integrations = await getIntegrationState(ctx, organizationId);
    const [locations, master, locationConnections, statuses, woltIntegration, woltConnections, saved] =
      await Promise.all([
        ctx.db
          .query("locations")
          .withIndex("by_organizationId_and_normalizedName", (q) =>
            q.eq("organizationId", organizationId),
          )
          .take(MAX_LOCATIONS + 1),
        getOnlinePosOrganizationSettings(ctx, organizationId),
        ctx.db
          .query("onlinePosLocationIntegrations")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", organizationId),
          )
          .take(MAX_LOCATIONS + 1),
        ctx.db
          .query("onlinePosSyncStatus")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", organizationId),
          )
          .take(MAX_LOCATIONS + 1),
        ctx.db
          .query("woltIntegrations")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", organizationId),
          )
          .unique(),
        ctx.db
          .query("woltVenueConnections")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", organizationId),
          )
          .take(MAX_LOCATIONS + 1),
        ctx.db
          .query("countSalesSourceSettings")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", organizationId),
          )
          .take(MAX_LOCATIONS + 1),
      ]);
    if (locations.length > MAX_LOCATIONS) {
      throw new ConvexError("Der er for mange lokationer til at vise Count-kilder");
    }
    if (
      locationConnections.length > MAX_LOCATIONS ||
      statuses.length > MAX_LOCATIONS ||
      woltConnections.length > MAX_LOCATIONS ||
      saved.length > MAX_LOCATIONS
    ) {
      throw new ConvexError("Der er for mange integrationer til at vise Count-kilder");
    }

    const visibleLocations = locations.filter(
      (location) =>
        auth.locationScope.all || auth.locationScope.ids.has(location._id),
    );
    const locationConnectionById = new Map(
      locationConnections.map((connection) => [connection.locationId, connection]),
    );
    const statusByLocationId = new Map(
      statuses.map((status) => [status.locationId, status]),
    );
    const woltByLocationId = new Map(
      woltConnections.map((connection) => [connection.locationId, connection]),
    );
    const savedByLocationId = new Map(
      saved.map((setting) => [setting.locationId, setting]),
    );

    return {
      locations: visibleLocations.map((location) => {
        const locationConnection = locationConnectionById.get(location._id);
        const status = statusByLocationId.get(location._id);
        const wolt = woltByLocationId.get(location._id);
        const onlinePosConnected = integrations.onlinepos && master?.enabled === true && Boolean(locationConnection);
        const woltConnected =
          integrations.wolt && woltIntegration?.enabled !== false && wolt?.state === "ready";
        const historyStart = status?.backfillThroughAt ?? status?.syncedThroughAt ?? null;
        const onlinePosHealth: OnlinePosHealth = {
          connected: onlinePosConnected,
          usable: onlinePosConnected && status?.syncedThroughAt != null,
          covered: onlinePosConnected && status?.syncedThroughAt != null && historyStart != null,
          state: status?.state ?? null,
          reason: onlinePosConnected ? null : "lokationen er ikke forbundet til OnlinePOS",
          lastSuccessAt: status?.lastSuccessAt ?? null,
          syncedThroughAt: status?.syncedThroughAt ?? null,
          backfillThroughAt: status?.backfillThroughAt ?? null,
          freshnessAt: status?.lastSuccessAt ?? null,
        };
        const woltHealth: WoltHealth = {
          connected: woltConnected,
          usable: woltConnected,
          covered: woltConnected,
          state: wolt?.state ?? null,
          reason: woltConnected ? null : "lokationen er ikke klar til Wolt-salg",
          activatedAt: wolt?.activatedAt ?? null,
          lastWebhookAt: wolt?.lastWebhookAt ?? null,
          lastSuccessAt: wolt?.lastSuccessAt ?? null,
          freshnessAt: wolt?.lastSuccessAt ?? wolt?.lastWebhookAt ?? null,
        };
        const savedSource = availableSource(savedByLocationId.get(location._id)?.salesSource ?? null, integrations);
        return {
          id: location._id,
          name: location.name,
          connected: { onlinePos: onlinePosConnected, wolt: woltConnected },
          onlinePosConnected,
          stockSyncEnabled: master?.stockSyncEnabled === true && onlinePosConnected,
          woltConnected,
          savedSource,
          effectiveSource: master?.stockSyncEnabled && onlinePosConnected ? "onlinePos" : resolveCountSalesSource(
            savedSource,
            onlinePosConnected,
            woltConnected,
          ),
          health: reportSourceHealth(onlinePosHealth, woltHealth),
        };
      }),
    };
  },
});

export const setSource = mutation({
  args: {
    locationId: v.id("locations"),
    salesSource: salesSourceValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.settings");
    if (auth.kioskModeEnabled) throw new ConvexError("Du har ikke adgang");
    requireLocationAccess(auth, args.locationId);
    const location = await ctx.db.get("locations", args.locationId);
    if (!location || location.organizationId !== auth.organizationId) {
      throw new ConvexError("Lokationen blev ikke fundet");
    }
    if (args.salesSource !== "wolt") await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    if (args.salesSource !== "onlinePos") await requireIntegrationEnabled(ctx, auth.organizationId, "wolt");
    const master = await getOnlinePosOrganizationSettings(ctx, auth.organizationId);
    const connection = await ctx.db.query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId_and_locationId", q => q.eq("organizationId", auth.organizationId).eq("locationId", args.locationId)).unique();
    if (master?.enabled && master.stockSyncEnabled && connection && args.salesSource !== "onlinePos") {
      throw new ConvexError("Count bruger OnlinePOS, mens lagersynkronisering er aktiveret");
    }
    const existing = await settingsForLocation(
      ctx,
      auth.organizationId,
      args.locationId,
    );
    if (existing) {
      await ctx.db.patch("countSalesSourceSettings", existing._id, {
        salesSource: args.salesSource,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("countSalesSourceSettings", {
        organizationId: auth.organizationId,
        locationId: args.locationId,
        salesSource: args.salesSource,
        updatedAt: Date.now(),
      });
    }
    return null;
  },
});

export const buildCountWasteReport = query({
  args: { countId: v.id("counts") },
  returns: wasteReportResultValidator,
  handler: async (ctx, args): Promise<Infer<typeof wasteReportResultValidator>> => {
    const before = await ctx.meta.getTransactionMetrics();
    try {
      return await ctx.runQuery(
        internal.countSales.buildCountWasteReportData,
        args,
        { transactionLimits: SALES_BUDGET },
      );
    } catch (error) {
      const after = await ctx.meta.getTransactionMetrics();
      const exceeded =
        after.documentsRead.used - before.documentsRead.used > SALES_BUDGET.documentsRead ||
        after.databaseQueries.used - before.databaseQueries.used > SALES_BUDGET.databaseQueries ||
        after.bytesRead.used - before.bytesRead.used > SALES_BUDGET.bytesRead;
      if (!exceeded) throw error;
      // The failed reads still count; the budget reserves room for this report.
      return await ctx.runQuery(internal.countSales.buildCountWasteReportData, {
        ...args,
        omitSales: true,
      });
    }
  },
});

export const buildCountWasteReportData = internalQuery({
  args: { countId: v.id("counts"), omitSales: v.optional(v.boolean()) },
  returns: wasteReportResultValidator,
  handler: async (ctx, args) => {
    const report: ReportContext = {
      countId: args.countId,
      ...(await ctx.runQuery(
        internal.count.getWasteReportContext,
        { countId: args.countId },
      )),
    };
    const saved = await settingsForLocation(
      ctx,
      report.organizationId,
      report.locationId,
    );
    const integrations = await getIntegrationState(ctx, report.organizationId);
    const [master, locationConnection, status, woltIntegration, woltConnection] = await Promise.all([
      getOnlinePosOrganizationSettings(ctx, report.organizationId),
      ctx.db
        .query("onlinePosLocationIntegrations")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", report.organizationId)
            .eq("locationId", report.locationId),
        )
        .unique(),
      ctx.db
        .query("onlinePosSyncStatus")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", report.organizationId)
            .eq("locationId", report.locationId),
        )
        .unique(),
      ctx.db
        .query("woltIntegrations")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", report.organizationId),
        )
        .unique(),
      ctx.db
        .query("woltVenueConnections")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", report.organizationId)
            .eq("locationId", report.locationId),
        )
        .unique(),
    ]);
    const onlinePosConnected = integrations.onlinepos && master?.enabled === true && Boolean(locationConnection);
    const woltConnected =
      integrations.wolt && woltIntegration?.enabled !== false && woltConnection?.state === "ready";
    const selectedSource = report.rows.some(row => row.onlinePosStockAccounting) ? "onlinePos" : resolveCountSalesSource(
      availableSource(saved?.salesSource ?? null, integrations),
      onlinePosConnected,
      woltConnected,
    );
    if (report.rows.length === 0) {
      const onlinePosHealth: OnlinePosHealth = {
        connected: onlinePosConnected,
        usable: false,
        covered: false,
        state: status?.state ?? null,
        reason: "Counten har ingen afstemningslinjer",
        lastSuccessAt: status?.lastSuccessAt ?? null,
        syncedThroughAt: status?.syncedThroughAt ?? null,
        backfillThroughAt: status?.backfillThroughAt ?? null,
        freshnessAt: status?.lastSuccessAt ?? null,
      };
      const woltHealth: WoltHealth = {
        connected: woltConnected,
        usable: false,
        covered: false,
        state: woltConnection?.state ?? null,
        reason: "Counten har ingen afstemningslinjer",
        activatedAt: woltConnection?.activatedAt ?? null,
        lastWebhookAt: woltConnection?.lastWebhookAt ?? null,
        lastSuccessAt: woltConnection?.lastSuccessAt ?? null,
        freshnessAt: woltConnection?.lastSuccessAt ?? woltConnection?.lastWebhookAt ?? null,
      };
      return {
        locationName: report.locationName,
        submittedAt: report.submittedAt,
        hasBaseline: false,
        salesIncluded: false,
        salesOmittedReason: null,
        rows: [],
        salesSource: selectedSource,
        combinedWarning: countCombinedWarning(selectedSource),
        sourceHealth: reportSourceHealth(onlinePosHealth, woltHealth),
        unmappedSalesQuantity: 0,
      };
    }

    const from = Math.min(...report.rows.map((row) => row.expectedSinceAt));
    const to = report.submittedAt;
    const [onlinePos, wolt] = await Promise.all([
      loadOnlinePos(ctx, report, from, to, args.omitSales),
      loadWolt(ctx, report, from, to, args.omitSales),
    ]);
    const sourceHealth = reportSourceHealth(onlinePos.health, wolt.health);
    const combined = combineSales(selectedSource, onlinePos, wolt);
    const warnings = healthWarnings(selectedSource, sourceHealth);
    const salesOmittedReason = combined.salesIncluded
      ? null
      : availableSource(selectedSource, integrations) === null
        ? "Salgsdata er ikke tilgængelige"
      : warnings.length > 0
        ? warnings.join("; ")
        : "salg fra den valgte kilde dækker ikke count-perioden";
    const unmappedSalesQuantity =
      selectedSource === "onlinePos" ? onlinePos.unmappedSalesQuantity : wolt.unmappedSalesQuantity;
    return {
      locationName: report.locationName,
      submittedAt: report.submittedAt,
      hasBaseline: true,
      salesIncluded: combined.salesIncluded,
      salesOmittedReason,
      rows: report.rows.flatMap((row) => {
        const salesQuantity = combined.salesIncluded
          ? normalizeStock(combined.salesByProduct.get(row.productId) ?? 0)
          : 0;
        const expectedQuantity = row.expectedQuantity - (combined.salesIncluded ? 0 : row.onlinePosAppliedSalesQuantity ?? 0);
        const wasteQuantity = normalizeStock(expectedQuantity - salesQuantity - row.countedQuantity);
        return Math.abs(wasteQuantity) < 1e-6
          ? []
          : [
              {
                productName: row.productName,
                defaultUnitName: row.defaultUnitName,
                expectedQuantity,
                salesQuantity,
                countedQuantity: row.countedQuantity,
                wasteQuantity,
              },
            ];
      }),
      salesSource: selectedSource,
      combinedWarning: countCombinedWarning(selectedSource),
      sourceHealth,
      unmappedSalesQuantity,
    };
  },
});

// Recomputes the sales deduction stored on one Count's reconciliation rows. Counted quantities stay untouched.
export const refreshCountSales = internalMutation({
  args: { organizationId: v.string(), countId: v.id("counts") },
  // True when the Count has a sales deduction that could not be recalculated.
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const count = await ctx.db.get("counts", args.countId);
    if (!count || count.organizationId !== args.organizationId || count.status !== "submitted" || !count.submittedAt)
      return false;
    const rows = await ctx.db
      .query("countReconciliationItems")
      .withIndex("by_organizationId_and_countId", (q) =>
        q.eq("organizationId", args.organizationId).eq("countId", count._id),
      )
      .take(5_001);
    if (!rows.some((row) => row.onlinePosStockAccounting)) return false;
    if (rows.length > 5_000) return true;
    const location = await ctx.db.get("locations", count.locationId);
    if (location?.organizationId !== args.organizationId) return false;
    const report: ReportContext = {
      countId: count._id,
      organizationId: args.organizationId,
      locationId: count.locationId,
      locationName: location.name,
      submittedAt: count.submittedAt,
      rows,
    };
    const from = Math.min(...rows.map((row) => row.expectedSinceAt));
    const sales = await loadOnlinePos(ctx, report, from, count.submittedAt);
    if (!sales.health.usable) return true;
    for (const row of rows) {
      if (!row.onlinePosStockAccounting) continue;
      const quantity = normalizeStock(sales.salesByProduct.get(row.productId) ?? 0);
      if (quantity !== row.onlinePosAppliedSalesQuantity)
        await ctx.db.patch("countReconciliationItems", row._id, { onlinePosAppliedSalesQuantity: quantity });
    }
    return false;
  },
});

export const refreshRecalculatedCounts = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    from: v.number(),
    requestedAt: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const status = await ctx.db
      .query("onlinePosStockSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", args.organizationId).eq("locationId", args.locationId),
      )
      .unique();
    if (!status?.recalculation || status.recalculation.requestedAt !== args.requestedAt) return null;
    const page = await ctx.db
      .query("counts")
      .withIndex("by_organizationId_and_locationId_and_submittedAt", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId)
          .gte("submittedAt", args.from),
      )
      .paginate({ numItems: 1, cursor: args.cursor });
    let skipped = 0;
    for (const count of page.page) {
      try {
        const result: boolean = await ctx.runMutation(
          internal.countSales.refreshCountSales,
          { organizationId: args.organizationId, countId: count._id },
          { transactionLimits: SALES_BUDGET },
        );
        if (result) skipped++;
      } catch {
        // A Count with too much sales data keeps its previous deduction.
        skipped++;
      }
    }
    if (skipped || page.isDone)
      await ctx.db.patch(status._id, {
        recalculation: {
          ...status.recalculation,
          skippedCounts: (status.recalculation.skippedCounts ?? 0) + skipped,
          ...(page.isDone ? { completedAt: Date.now() } : {}),
        },
      });
    if (page.isDone) return null;
    await ctx.scheduler.runAfter(0, internal.countSales.refreshRecalculatedCounts, {
      ...args,
      cursor: page.continueCursor,
    });
    return null;
  },
});
