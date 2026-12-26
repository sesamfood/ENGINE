import { isIntegrationEnabled } from "../state";
import { getOnlinePosOrganizationSettings } from "./lib/connections";
import { addDays as addDateKey } from "../../../lib/date";
import { ConvexError, v } from "convex/values";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "../../_generated/server";
import { requireIntegrationEnabled } from "../state";
import {
  requireAllLocationAccess,
  requireIntegrationManager,
  requireLocationAccess,
} from "../../lib/auth";
import { recordAudit } from "../../lib/audit";
import {
  onlinePosErrorMessage,
  parseSaleLines,
  requestSales,
  type OnlinePosSaleLine,
} from "./lib/api";
import { dateKey, zonedStart } from "../../lib/dashboardMetrics";
import {
  applyOrderToPaymentTypes,
  computeDailySalesDeltas,
  computeProductDailyDeltas,
  dayStartOf,
  orderKey,
  salesOrderExternalId,
  type ExistingLineState,
} from "../../lib/salesRollup";
import { resolveTimeZone } from "../../lib/timeZone";
import { queueStockSync } from "./stock";
import { recordSoldProducts } from "./salesAlerts";
import { syncOnlinePosDashboardHealth } from "./lib/dashboardHealth";

const SOURCE = "onlinePos";
const STUCK_MS = 30 * 60 * 1_000;
const OVERLAP_MS = 2 * 60 * 60 * 1_000;
const LIVE_STOCK_OVERLAP_MS = 20 * 60 * 1_000;
const QUIET_SYNC_MAX_AGE_MS = 60 * 60 * 1_000;
const CHUNK_MS = 7 * 24 * 60 * 60 * 1_000;
const HISTORY_MS = 90 * 24 * 60 * 60 * 1_000;
const RETENTION_MS = 400 * 24 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const MIN_RETENTION_DAYS = 400;
const MAX_RETENTION_DAYS = 3650;
const MAX_LOCATIONS = 200;
const LINE_BATCH_SIZE = 250;
const DISPATCH_PAGE = 25;
const DELETE_PAGE = 40;
const LINE_DELETE_PAGE = 100;
const DELETE_WRITE_BUDGET = 500;
const PRUNE_PAGE = 50;
const PRUNE_LOCATIONS_PAGE = 25;
const RECONCILE_HASH_ORDERS_PAGE = 50;
const RECONCILE_HASH_MAX_PAGE_LINES = 4000;
const RECONCILE_TRAILING_DAYS = 1;
const RECONCILE_MAX_FAIL_RETRIES = 8;
const RECONCILE_RETRY_BASE_MS = 60_000;
const RECONCILE_RETRY_MAX_MS = 6 * 60 * 60 * 1_000;
const RESET_PAGE = 500;
const REROLL_PAGE = 10;
const rerollPhaseValidator = v.union(
  v.literal("orders"),
  v.literal("clearDaily"),
  v.literal("rebuildDaily"),
);

type SyncContext = {
  settings: { token: string; companyId: number };
  timeZone: string;
  state: Doc<"onlinePosSyncStatus">["state"] | null;
  runToken: string | null;
  syncedThroughAt: number | null;
  backfillThroughAt: number | null;
  reconcileHashes: Array<{ dayStart: number; hash: string }>;
  lineIdsScoped: boolean;
};

type SalesOrderState = Omit<
  Doc<"salesOrders">,
  "_creationTime" | "organizationId" | "source"
>;

const settingsValidator = v.object({
  token: v.string(),
  companyId: v.number(),
});

const reconcileHashValidator = v.object({
  dayStart: v.number(),
  hash: v.string(),
});

const syncContextValidator = v.union(
  v.object({
    settings: settingsValidator,
    timeZone: v.string(),
    state: v.union(
      v.literal("idle"),
      v.literal("queued"),
      v.literal("running"),
      v.literal("error"),
      v.null(),
    ),
    runToken: v.union(v.string(), v.null()),
    syncedThroughAt: v.union(v.number(), v.null()),
    backfillThroughAt: v.union(v.number(), v.null()),
    reconcileHashes: v.array(reconcileHashValidator),
    lineIdsScoped: v.boolean(),
  }),
  v.null(),
);

const saleLineValidator = v.object({
  externalId: v.string(),
  orderNumber: v.number(),
  occurredAt: v.number(),
  externalProductId: v.string(),
  productName: v.string(),
  quantity: v.number(),
  unitPrice: v.number(),
  revenue: v.number(),
  paymentType: v.string(),
  department: v.string(),
});

function makeRunToken(now: number) {
  return `sales:${now}:${crypto.randomUUID().slice(0, 8)}`;
}

function backfillCoversHistory(
  status: Pick<
    Doc<"onlinePosSyncStatus">,
    "syncedThroughAt" | "backfillThroughAt"
  >,
  now = Date.now(),
) {
  return (
    status.syncedThroughAt != null &&
    status.backfillThroughAt != null &&
    status.backfillThroughAt <= now - HISTORY_MS
  );
}

function scopedLineIdsReady(
  status: Pick<
    Doc<"onlinePosSyncStatus">,
    "lineIdsScoped" | "syncedThroughAt" | "backfillThroughAt"
  >,
) {
  // Older rows may already say true; history coverage is the safe reset gate.
  return status.lineIdsScoped === true && backfillCoversHistory(status);
}

function orderExternalId(
  locationId: Id<"locations">,
  dayStart: number,
  orderNumber: number,
  department: string,
) {
  return `${locationId}:${dayStart}:${orderNumber}:${department}`;
}

function lineExternalId(locationId: Id<"locations">, providerLineId: string) {
  return `${locationId}:${providerLineId}`;
}

function finiteSalesNumber(value: number) {
  if (!Number.isFinite(value)) {
    throw new ConvexError("OnlinePOS-salgstallene er for store");
  }
  return value;
}

function trailingReconcileDays(now: number, timeZone: string) {
  const today = dateKey(now, timeZone);
  const days: Array<{ dayStart: number; dayEnd: number }> = [];
  for (let offset = RECONCILE_TRAILING_DAYS; offset >= 1; offset -= 1) {
    const day = addDateKey(today, -offset);
    const next = addDateKey(today, -offset + 1);
    days.push({
      dayStart: zonedStart(day, timeZone),
      dayEnd: zonedStart(next, timeZone),
    });
  }
  return days;
}

function serializeSaleLineForHash(line: OnlinePosSaleLine) {
  return JSON.stringify([
    line.externalId,
    line.orderNumber,
    line.occurredAt,
    line.externalProductId,
    line.quantity,
    line.unitPrice,
    line.revenue,
    line.paymentType,
    line.department,
    line.productName,
  ]);
}

async function hashSerializedSaleLines(serialized: string[]) {
  const sorted = [...serialized].sort();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(["v1", sorted])),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `v1:${hex}`;
}

async function saleLinesHash(lines: OnlinePosSaleLine[]) {
  return await hashSerializedSaleLines(
    lines.map((line) => serializeSaleLineForHash(line)),
  );
}

function withReconcileHash(
  hashes: Array<{ dayStart: number; hash: string }> | undefined,
  dayStart: number,
  hash: string,
) {
  const next = [
    ...(hashes ?? []).filter((entry) => entry.dayStart !== dayStart),
    { dayStart, hash },
  ];
  next.sort((a, b) => b.dayStart - a.dayStart);
  return next.slice(0, RECONCILE_TRAILING_DAYS);
}

async function organizationTimeZone(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
) {
  return await resolveTimeZone(ctx, organizationId, locationId);
}

async function scheduleReconcileWindow(
  ctx: MutationCtx,
  args: {
    organizationId: string;
    locationId: Id<"locations">;
    runToken: string;
    timeZone: string;
    pendingDayStart: number | null;
    now: number;
  },
) {
  const days = trailingReconcileDays(args.now, args.timeZone);
  let queue = days;
  if (args.pendingDayStart != null) {
    const pendingIndex = days.findIndex(
      (day) => day.dayStart === args.pendingDayStart,
    );
    if (pendingIndex >= 0) {
      queue = days.slice(pendingIndex);
    } else {
      const pendingDate = dateKey(args.pendingDayStart, args.timeZone);
      queue = [
        {
          dayStart: args.pendingDayStart,
          dayEnd: zonedStart(addDateKey(pendingDate, 1), args.timeZone),
        },
        ...days,
      ];
    }
  }
  const first = queue[0];
  if (!first) return;
  await ctx.scheduler.runAfter(0, internal.onlinePosSync.reconcileDayWindow, {
    organizationId: args.organizationId,
    locationId: args.locationId,
    runToken: args.runToken,
    dayStart: first.dayStart,
    dayEnd: first.dayEnd,
    remainingDayStarts: queue.slice(1).map((day) => day.dayStart),
  });
}

async function getStatus(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
) {
  return await ctx.db
    .query("onlinePosSyncStatus")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .unique();
}

async function markStockChanged(
  ctx: MutationCtx,
  status: Doc<"onlinePosSyncStatus">,
  from: number | undefined,
  full = false,
  removed = false,
) {
  if (from === undefined) return;
  const nextRevision = (status.stockRevision ?? 0) + 1;
  await ctx.db.patch(status._id, {
    stockRevision: nextRevision,
    stockChangedFrom: Math.min(status.stockChangedFrom ?? from, from),
    ...(full ? { stockFullSyncRevision: nextRevision } : {}),
    ...(removed ? { stockRemovedRevision: nextRevision } : {}),
  });
}

async function isMasterEnabled(ctx: MutationCtx, organizationId: string) {
  const settings = await getOnlinePosOrganizationSettings(ctx, organizationId);
  return settings?.enabled === true && await isIntegrationEnabled(ctx, organizationId, "onlinepos");
}

// A stock run that failed or is still going keeps its changed day until it completes.
async function hasPendingStockChange(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
) {
  const stock = await ctx.db
    .query("onlinePosStockSyncStatus")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .unique();
  return stock?.changedFrom !== undefined;
}

async function startSync(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  options: {
    mode?: "incremental" | "reconcile";
    stockOnly?: boolean;
    masterEnabled?: boolean;
    connection?: Doc<"onlinePosLocationIntegrations">;
  } = {},
) {
  const location = await ctx.db.get("locations", locationId);
  if (!location || location.organizationId !== organizationId) return false;
  const masterEnabled =
    options.masterEnabled ?? (await isMasterEnabled(ctx, organizationId));
  if (!masterEnabled) return false;

  const connection =
    options.connection ??
    (await ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .unique());
  if (!connection) return false;

  const reset = await ctx.db
    .query("onlinePosSalesResets")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .unique();
  if (reset) return false;

  const status = await getStatus(ctx, organizationId, locationId);
  const now = Date.now();
  if (status?.dayStartRerollToken) return false;
  // Prefer finishing a mid-reconcile hole (or a deferred nightly reconcile)
  // over a normal incremental window.
  const wantsReconcile =
    options.mode === "reconcile" || status?.pendingReconcileDayStart != null;

  if (
    status &&
    (status.state === "queued" || status.state === "running") &&
    now - status.updatedAt < STUCK_MS
  ) {
    if (wantsReconcile && status.pendingReconcileDayStart == null) {
      const timeZone = await organizationTimeZone(
        ctx,
        organizationId,
        locationId,
      );
      const days = trailingReconcileDays(now, timeZone);
      const first = days[0];
      if (first) {
        await ctx.db.patch("onlinePosSyncStatus", status._id, {
          pendingReconcileDayStart: first.dayStart,
          updatedAt: now,
        });
      }
    }
    return false;
  }

  // Frequent 10-minute live-stock ticks poll quietly without churning
  // onlinePosSyncStatus when the location is already healthy, idle, and
  // recently refreshed. Status is written only if new/changed lines arrive,
  // an error occurs, or freshness exceeds QUIET_SYNC_MAX_AGE_MS.
  const quiet =
    options.stockOnly === true &&
    !wantsReconcile &&
    status != null &&
    status.state === "idle" &&
    status.runToken != null &&
    status.syncedThroughAt != null &&
    status.lastSuccessAt != null &&
    status.stockChangedFrom === undefined &&
    backfillCoversHistory(status, now) &&
    now - status.lastSuccessAt < QUIET_SYNC_MAX_AGE_MS &&
    now - status.syncedThroughAt < QUIET_SYNC_MAX_AGE_MS &&
    !(await hasPendingStockChange(ctx, organizationId, locationId));

  const token = quiet ? status.runToken! : makeRunToken(now);
  if (!quiet) {
    if (status) {
      await ctx.db.patch("onlinePosSyncStatus", status._id, {
        state: "queued",
        runToken: token,
        lastAttemptAt: now,
        lastError: undefined,
        updatedAt: now,
      });
      if (status.state === "error" || Boolean(status.lastError)) {
        await syncOnlinePosDashboardHealth(ctx, {
          ...status,
          state: "queued",
          lastError: undefined,
        });
      }
    } else {
      await ctx.db.insert("onlinePosSyncStatus", {
        organizationId,
        locationId,
        state: "queued",
        runToken: token,
        lastAttemptAt: now,
        updatedAt: now,
      });
      await syncOnlinePosDashboardHealth(ctx, {
        organizationId,
        locationId,
        state: "queued",
      });
    }
  }

  if (wantsReconcile) {
    const timeZone = await organizationTimeZone(
      ctx,
      organizationId,
      locationId,
    );
    await scheduleReconcileWindow(ctx, {
      organizationId,
      locationId,
      runToken: token,
      timeZone,
      pendingDayStart: status?.pendingReconcileDayStart ?? null,
      now,
    });
    return true;
  }

  // Live-stock 10-minute polls use a tight 20-minute overlap so recent lines
  // aren't re-fetched 12x; the 4-hour/manual incremental sync keeps 2h overlap
  // to catch late-arriving lines.
  const overlapMs = options.stockOnly ? LIVE_STOCK_OVERLAP_MS : OVERLAP_MS;
  const from =
    status?.syncedThroughAt != null
      ? status.syncedThroughAt - overlapMs
      : now - OVERLAP_MS;
  const to = now;
  await ctx.scheduler.runAfter(0, internal.onlinePosSync.syncLocationWindow, {
    organizationId,
    locationId,
    runToken: token,
    from,
    to,
    ...(quiet ? { quiet: true } : {}),
  });
  return true;
}

async function scheduleBackfillIfNeeded(
  ctx: MutationCtx,
  status: Doc<"onlinePosSyncStatus">,
  runToken: string,
  targetAt?: number,
) {
  const now = Date.now();
  const target = targetAt ?? now - HISTORY_MS;
  const edge = status.backfillThroughAt ?? status.syncedThroughAt ?? now;
  if (edge <= target) {
    await ctx.db.patch("onlinePosSyncStatus", status._id, {
      state: "idle",
      lastError: undefined,
      updatedAt: now,
    });
    await queueStockSync(ctx, status.organizationId, status.locationId);
    return;
  }
  await ctx.db.patch("onlinePosSyncStatus", status._id, {
    state: "running",
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.onlinePosSync.backfillLocation, {
    organizationId: status.organizationId,
    locationId: status.locationId,
    runToken,
    throughAt: edge,
    targetAt,
  });
}

async function loadSyncContext(
  ctx: QueryCtx | MutationCtx,
  args: { organizationId: string; locationId: Id<"locations"> },
): Promise<SyncContext | null> {
  if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos")) return null;
  const [location, master, connection, status, reset, timeZone] =
    await Promise.all([
      ctx.db.get("locations", args.locationId),
      getOnlinePosOrganizationSettings(ctx, args.organizationId),
      ctx.db
        .query("onlinePosLocationIntegrations")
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
      ctx.db
        .query("onlinePosSalesResets")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId),
        )
        .unique(),
      resolveTimeZone(ctx, args.organizationId, args.locationId),
    ]);
  if (
    !location ||
    location.organizationId !== args.organizationId ||
    !master?.enabled ||
    !connection ||
    reset ||
    status?.dayStartRerollToken
  ) {
    return null;
  }
  return {
    settings: {
      token: connection.token,
      companyId: connection.companyId,
    },
    timeZone,
    state: status?.state ?? null,
    runToken: status?.runToken ?? null,
    syncedThroughAt: status?.syncedThroughAt ?? null,
    backfillThroughAt: status?.backfillThroughAt ?? null,
    reconcileHashes: status?.reconcileHashes ?? [],
    lineIdsScoped: status != null && scopedLineIdsReady(status),
  };
}

export const getLocationSyncContext = internalQuery({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
  },
  returns: syncContextValidator,
  handler: loadSyncContext,
});

const rerollArgs = {
  organizationId: v.string(),
  locationId: v.id("locations"),
  timeZone: v.string(),
  token: v.string(),
  phase: rerollPhaseValidator,
  cursor: v.optional(v.string()),
  retryCount: v.optional(v.number()),
  strategy: v.optional(v.literal("delta")),
};

export const rerollLocationDayStarts = internalMutation({
  args: rerollArgs,
  returns: v.object({ patched: v.number(), done: v.boolean() }),
  handler: async (ctx, args): Promise<{ patched: number; done: boolean }> => {
    try {
      // A failed page rolls back its contributions before the retry is queued.
      return await ctx.runMutation(
        internal.onlinePosSync.rerollLocationDayStartsPage,
        args,
        {
          transactionLimits: {
            documentsRead: 150,
            documentsWritten: 100,
            bytesRead: 12 * 1024 * 1024,
            bytesWritten: 12 * 1024 * 1024,
          },
        },
      );
    } catch (error) {
      const status = await getStatus(ctx, args.organizationId, args.locationId);
      if (status?.dayStartRerollToken !== args.token)
        return { patched: 0, done: true };
      const retryCount = (args.retryCount ?? 0) + 1;
      const message =
        error instanceof Error
          ? error.message
          : "Genopbygningen af salgsdata mislykkedes";
      await ctx.db.patch(status._id, {
        ...(retryCount > RECONCILE_MAX_FAIL_RETRIES
          ? { state: "error" as const, lastError: message }
          : {}),
        dayStartRerollRetryCount: retryCount,
        dayStartRerollError: message,
        updatedAt: Date.now(),
      });
      if (retryCount > RECONCILE_MAX_FAIL_RETRIES) {
        await syncOnlinePosDashboardHealth(ctx, {
          ...status,
          state: "error",
          lastError: message,
        });
      }
      if (retryCount <= RECONCILE_MAX_FAIL_RETRIES) {
        await ctx.scheduler.runAfter(
          Math.min(
            RECONCILE_RETRY_BASE_MS * 2 ** (retryCount - 1),
            RECONCILE_RETRY_MAX_MS,
          ),
          internal.onlinePosSync.rerollLocationDayStarts,
          { ...args, retryCount },
        );
      }
      return { patched: 0, done: false };
    }
  },
});

export const rerollLocationDayStartsPage = internalMutation({
  args: rerollArgs,
  returns: v.object({ patched: v.number(), done: v.boolean() }),
  handler: async (ctx, args): Promise<{ patched: number; done: boolean }> => {
    const [location, status] = await Promise.all([
      ctx.db.get("locations", args.locationId),
      getStatus(ctx, args.organizationId, args.locationId),
    ]);
    if (
      !location ||
      location.organizationId !== args.organizationId ||
      status?.dayStartRerollToken !== args.token ||
      status.dayStartRerollTimeZone !== args.timeZone
    ) {
      return { patched: 0, done: true };
    }
    const currentTimeZone = await resolveTimeZone(
      ctx,
      args.organizationId,
      args.locationId,
    );
    if (currentTimeZone !== args.timeZone) {
      return { patched: 0, done: true };
    }

    if (status.dailyHistoryFrom === undefined) {
      const dailyHistoryFrom = Math.max(
        status.backfillThroughAt ?? 0,
        Date.now() - RETENTION_MS + 2 * 86_400_000,
      );
      await ctx.db.patch(status._id, {
        dailyHistoryFrom,
      });
      await syncOnlinePosDashboardHealth(ctx, {
        ...status,
        dailyHistoryFrom,
      });
    }

    if (args.phase !== "orders" || (args.cursor !== undefined && args.strategy !== "delta")) {
      throw new ConvexError("En tidligere genopbygning af salgsdata skal afsluttes før opdateringen");
    }

    // Move only retained contributions. Rebuilding from retained orders would
    // erase archived revenue and truncate the oldest partially retained day.
    const page = await ctx.db
      .query("salesOrders")
      .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId),
      )
      .paginate({
        numItems: REROLL_PAGE,
        maximumRowsRead: REROLL_PAGE,
        cursor: args.cursor ?? null,
      });
    const connection = await ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId),
      )
      .unique();
    let patched = 0;
    let stockChangedFrom: number | undefined;
    for (const order of page.page) {
      const dayStart = dayStartOf(order.occurredAt, args.timeZone);
      if (dayStart === order.dayStart) {
        const daily = await ctx.db.query("salesDaily")
          .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
            q.eq("organizationId", args.organizationId).eq("locationId", args.locationId).eq("dayStart", dayStart),
          ).unique();
        const date = dateKey(dayStart, args.timeZone);
        if (daily && daily.date !== date) await ctx.db.patch(daily._id, { date });
        continue;
      }
      for (const [bucket, direction] of [
        [order.dayStart, -1],
        [dayStart, 1],
      ] as const) {
        const daily = await ctx.db
          .query("salesDaily")
          .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("locationId", args.locationId)
              .eq("dayStart", bucket),
          )
          .unique();
        // A missing old bucket is already lost history, not a negative sale.
        if (!daily && direction === -1) continue;
        const paymentTypes = daily
          ? daily.paymentTypes && applyOrderToPaymentTypes(daily.paymentTypes, order, direction)
          : applyOrderToPaymentTypes([], order, 1);
        const value = {
          paymentTypes,
          revenue: finiteSalesNumber(
            (daily?.revenue ?? 0) + direction * order.revenue,
          ),
          orderCount: (daily?.orderCount ?? 0) + direction,
          itemCount: finiteSalesNumber(
            (daily?.itemCount ?? 0) + direction * order.itemCount,
          ),
          updatedAt: Date.now(),
        };
        if (daily) await ctx.db.patch(daily._id, value);
        else
          await ctx.db.insert("salesDaily", {
            organizationId: args.organizationId,
            locationId: args.locationId,
            dayStart: bucket,
            date: dateKey(bucket, args.timeZone),
            ...value,
          });
      }
      if (connection) {
        const application = await ctx.db
          .query("salesStockApplications")
          .withIndex("by_organizationId_and_locationId_and_externalId", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("locationId", args.locationId)
              .eq(
                "externalId",
                `${connection.companyId}:${order.externalId ?? salesOrderExternalId(order)}`,
              ),
          )
          .unique();
        if (application)
          await ctx.db.patch(application._id, {
            dayStart,
            // Rekey to the derived id at the new dayStart; the order's stored
            // externalId is cleared below so lookups derive the same key.
            externalId: `${connection.companyId}:${orderExternalId(args.locationId, dayStart, order.orderNumber, order.department)}`,
          });
      }
      await ctx.db.patch(order._id, {
        dayStart,
        externalId: undefined,
        stockRevision: (status.stockRevision ?? 0) + 1,
      });
      stockChangedFrom = Math.min(
        stockChangedFrom ?? dayStart,
        order.dayStart,
        dayStart,
      );
      patched++;
    }
    await markStockChanged(ctx, status, stockChangedFrom, true);
    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.rerollLocationDayStarts,
        {
          ...args,
          phase: "orders",
          strategy: "delta",
          cursor: page.continueCursor,
          retryCount: undefined,
        },
      );
      return { patched, done: false };
    }
    const rerollFailed =
      status.dayStartRerollError !== undefined &&
      status.lastError === status.dayStartRerollError;
    await ctx.db.patch("onlinePosSyncStatus", status._id, {
      ...(rerollFailed ? { state: "idle" as const, lastError: undefined } : {}),
      dayStartRerollToken: undefined,
      dayStartRerollTimeZone: undefined,
      dayStartRerollRetryCount: undefined,
      dayStartRerollError: undefined,
      // Day buckets moved; the product rollup is rebuilt by forecast backfill.
      productDailyFrom: undefined,
      productDailyGeneration: (status.productDailyGeneration ?? 0) + 1,
      updatedAt: Date.now(),
    });
    await syncOnlinePosDashboardHealth(ctx, {
      ...status,
      ...(rerollFailed ? { state: "idle" as const, lastError: undefined } : {}),
      dayStartRerollToken: undefined,
      productDailyFrom: undefined,
    });
    await ctx.scheduler.runAfter(
      0,
      internal.onlinePosSync.clearProductDaily,
      {
        organizationId: args.organizationId,
        locationId: args.locationId,
        generation: (status.productDailyGeneration ?? 0) + 1,
      },
    );
    await ctx.scheduler.runAfter(
      0,
      internal.onlinePosSync.enqueueLocationSync,
      { organizationId: args.organizationId, locationId: args.locationId },
    );
    return { patched, done: true };
  },
});

export const clearProductDaily = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    generation: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    // A newer seed (or clear) superseded this one; deleting now could erase
    // rows that a completed seed just marked as covered.
    if (
      !status ||
      status.productDailyGeneration !== args.generation ||
      status.productDailyFrom !== undefined
    )
      return null;
    const rows = await ctx.db
      .query("salesProductDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId),
      )
      .take(RESET_PAGE);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === RESET_PAGE) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.clearProductDaily,
        args,
      );
    }
    return null;
  },
});

export const resetLocationSales = internalMutation({
  args: { resetId: v.id("onlinePosSalesResets") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const reset = await ctx.db.get("onlinePosSalesResets", args.resetId);
    if (!reset) return null;

    const lines = await ctx.db
      .query("salesLines")
      .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
        q
          .eq("organizationId", reset.organizationId)
          .eq("locationId", reset.locationId),
      )
      .take(RESET_PAGE);
    for (const line of lines) await ctx.db.delete(line._id);
    if (lines.length === RESET_PAGE) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.resetLocationSales,
        args,
      );
      return null;
    }

    const orders = await ctx.db
      .query("salesOrders")
      .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
        q
          .eq("organizationId", reset.organizationId)
          .eq("locationId", reset.locationId),
      )
      .take(RESET_PAGE);
    for (const order of orders) await ctx.db.delete(order._id);
    if (orders.length === RESET_PAGE) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.resetLocationSales,
        args,
      );
      return null;
    }

    const daily = await ctx.db
      .query("salesDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q
          .eq("organizationId", reset.organizationId)
          .eq("locationId", reset.locationId),
      )
      .take(RESET_PAGE);
    for (const row of daily) await ctx.db.delete(row._id);
    if (daily.length === RESET_PAGE) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.resetLocationSales,
        args,
      );
      return null;
    }

    // Clear coverage before deleting rows so forecasts never read a
    // half-deleted rollup as complete.
    const resetStatus = await getStatus(
      ctx,
      reset.organizationId,
      reset.locationId,
    );
    if (resetStatus && resetStatus.productDailyFrom !== undefined) {
      await ctx.db.patch("onlinePosSyncStatus", resetStatus._id, {
        productDailyFrom: undefined,
        productDailyGeneration:
          (resetStatus.productDailyGeneration ?? 0) + 1,
      });
      await syncOnlinePosDashboardHealth(ctx, {
        ...resetStatus,
        productDailyFrom: undefined,
      });
    }
    const productDaily = await ctx.db
      .query("salesProductDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q
          .eq("organizationId", reset.organizationId)
          .eq("locationId", reset.locationId),
      )
      .take(RESET_PAGE);
    for (const row of productDaily) await ctx.db.delete(row._id);
    if (productDaily.length === RESET_PAGE) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.resetLocationSales,
        args,
      );
      return null;
    }

    await ctx.db.delete(reset._id);
    const connection = await ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q
          .eq("organizationId", reset.organizationId)
          .eq("locationId", reset.locationId),
      )
      .unique();
    if (connection) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.enqueueLocationSync,
        {
          organizationId: reset.organizationId,
          locationId: reset.locationId,
        },
      );
    }
    return null;
  },
});

export const enqueueOrganizationSync = internalMutation({
  args: {
    organizationId: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!(await isMasterEnabled(ctx, args.organizationId))) return null;
    const result = await ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .paginate({ numItems: DISPATCH_PAGE, cursor: args.cursor ?? null });
    for (const connection of result.page) {
      await startSync(ctx, args.organizationId, connection.locationId, {
        masterEnabled: true,
        connection,
      });
    }
    if (!result.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.enqueueOrganizationSync,
        {
          organizationId: args.organizationId,
          cursor: result.continueCursor,
        },
      );
    }
    return null;
  },
});

export const enqueueLocationSync = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await startSync(ctx, args.organizationId, args.locationId);
    return null;
  },
});

export const dispatchEnabledLocations = internalMutation({
  args: {
    kind: v.union(v.literal("incremental"), v.literal("reconcile")),
    cursor: v.union(v.string(), v.null()),
    stockOnly: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("onlinePosLocationIntegrations")
      .paginate({ numItems: DISPATCH_PAGE, cursor: args.cursor });
    const orgStateByOrg = new Map<
      string,
      { enabled: boolean; stockSyncEnabled: boolean }
    >();
    for (const connection of result.page) {
      let orgState = orgStateByOrg.get(connection.organizationId);
      if (orgState === undefined) {
        const [settings, integrationEnabled] = await Promise.all([
          getOnlinePosOrganizationSettings(ctx, connection.organizationId),
          isIntegrationEnabled(ctx, connection.organizationId, "onlinepos"),
        ]);
        orgState = {
          enabled: settings?.enabled === true && integrationEnabled,
          stockSyncEnabled: settings?.stockSyncEnabled === true,
        };
        orgStateByOrg.set(connection.organizationId, orgState);
      }
      if (!orgState.enabled) continue;
      if (args.stockOnly && !orgState.stockSyncEnabled) continue;
      await startSync(ctx, connection.organizationId, connection.locationId, {
        mode: args.kind,
        stockOnly: args.stockOnly,
        masterEnabled: orgState.enabled,
        connection,
      });
    }
    if (!result.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.dispatchEnabledLocations,
        {
          kind: args.kind,
          cursor: result.continueCursor,
          stockOnly: args.stockOnly,
        },
      );
    }
    return null;
  },
});

export const markRunning = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
  },
  returns: syncContextValidator,
  handler: async (ctx, args) => {
    const context = await loadSyncContext(ctx, args);
    if (context?.runToken !== args.runToken || context.state === "running")
      return context;
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    if (status) {
      await ctx.db.patch("onlinePosSyncStatus", status._id, {
        state: "running",
        updatedAt: Date.now(),
      });
    }
    return context;
  },
});

async function completeWindow(
  ctx: MutationCtx,
  args: {
    organizationId: string;
    locationId: Id<"locations">;
    runToken: string;
    to: number;
    quiet?: boolean;
  },
) {
  if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos")) return;
  const status = await getStatus(ctx, args.organizationId, args.locationId);
  if (
    status?.runToken !== args.runToken ||
    status.dayStartRerollToken ||
    (args.quiet && status.state !== "idle")
  )
    return;
  const now = Date.now();
  const syncedThroughAt = Math.max(status.syncedThroughAt ?? 0, args.to);
  const nextRunToken = args.quiet ? makeRunToken(now) : args.runToken;
  const updatedStatus = {
    ...status,
    syncedThroughAt,
    runToken: nextRunToken,
  };

  if (status.pendingReconcileDayStart != null) {
    const token = makeRunToken(now);
    await ctx.db.patch("onlinePosSyncStatus", status._id, {
      syncedThroughAt,
      lastSuccessAt: now,
      lastError: undefined,
      updatedAt: now,
      state: "queued",
      runToken: token,
      lineIdsScoped: scopedLineIdsReady(updatedStatus),
    });
    await syncOnlinePosDashboardHealth(ctx, {
      ...updatedStatus,
      state: "queued",
      lastSuccessAt: now,
      lastError: undefined,
    });
    const timeZone = await organizationTimeZone(
      ctx,
      args.organizationId,
      args.locationId,
    );
    await scheduleReconcileWindow(ctx, {
      organizationId: args.organizationId,
      locationId: args.locationId,
      runToken: token,
      timeZone,
      pendingDayStart: status.pendingReconcileDayStart,
      now,
    });
    return;
  }

  const target = now - HISTORY_MS;
  const edge =
    updatedStatus.backfillThroughAt ?? updatedStatus.syncedThroughAt ?? now;
  if (edge <= target) {
    await ctx.db.patch("onlinePosSyncStatus", status._id, {
      syncedThroughAt,
      lastSuccessAt: now,
      lastError: undefined,
      updatedAt: now,
      state: "idle",
      runToken: nextRunToken,
      lineIdsScoped: scopedLineIdsReady(updatedStatus),
    });
    await syncOnlinePosDashboardHealth(ctx, {
      ...updatedStatus,
      state: "idle",
      lastSuccessAt: now,
      lastError: undefined,
    });
    await queueStockSync(ctx, status.organizationId, status.locationId);
    return;
  }

  await ctx.db.patch("onlinePosSyncStatus", status._id, {
    syncedThroughAt,
    lastSuccessAt: now,
    lastError: undefined,
    updatedAt: now,
    state: "running",
    runToken: nextRunToken,
    lineIdsScoped: scopedLineIdsReady(updatedStatus),
  });
  await syncOnlinePosDashboardHealth(ctx, {
    ...updatedStatus,
    state: "running",
    lastSuccessAt: now,
    lastError: undefined,
  });
  await ctx.scheduler.runAfter(0, internal.onlinePosSync.backfillLocation, {
    organizationId: status.organizationId,
    locationId: status.locationId,
    runToken: nextRunToken,
    throughAt: edge,
  });
}

export const completeLocationWindow = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    to: v.number(),
    quiet: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await completeWindow(ctx, args);
    return null;
  },
});

export const completeBackfillChunk = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    backfillThroughAt: v.number(),
    targetAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos")) return null;
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    if (status?.runToken !== args.runToken || status.dayStartRerollToken)
      return null;
    const now = Date.now();
    // Completed backfill expands rebuilt history, never the archived window.
    const dailyHistoryFrom =
      status.dailyHistoryFrom !== undefined &&
      args.backfillThroughAt <
        (status.backfillThroughAt ?? status.syncedThroughAt ?? now)
        ? Math.min(
            status.dailyHistoryFrom,
            Math.max(
              args.backfillThroughAt,
              now - RETENTION_MS + 2 * 86_400_000,
            ),
          )
        : status.dailyHistoryFrom;
    const updatedStatus = {
      ...status,
      backfillThroughAt: args.backfillThroughAt,
      dailyHistoryFrom,
    };
    await ctx.db.patch("onlinePosSyncStatus", status._id, {
      backfillThroughAt: args.backfillThroughAt,
      dailyHistoryFrom,
      lineIdsScoped: backfillCoversHistory(updatedStatus, now),
      lastSuccessAt: now,
      lastError: undefined,
      updatedAt: now,
    });
    await syncOnlinePosDashboardHealth(ctx, {
      ...updatedStatus,
      lastSuccessAt: now,
      lastError: undefined,
    });
    await scheduleBackfillIfNeeded(
      ctx,
      updatedStatus,
      args.runToken,
      args.targetAt,
    );
    return null;
  },
});

export const ingestSalesBatch = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    timeZone: v.string(),
    lines: v.array(saleLineValidator),
    // Set on a window's last batch, so its result and status commit together.
    complete: v.optional(
      v.object({
        to: v.number(),
        // A quiet window is only completed when it changed something.
        quiet: v.optional(v.object({ changedBefore: v.boolean() })),
      }),
    ),
  },
  returns: v.object({ changed: v.boolean() }),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos"))
      return { changed: false };
    const location = await ctx.db.get("locations", args.locationId);
    if (!location || location.organizationId !== args.organizationId) {
      return { changed: false };
    }
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    if (status?.runToken !== args.runToken || status.dayStartRerollToken)
      return { changed: false };
    const timeZone = await resolveTimeZone(
      ctx,
      args.organizationId,
      args.locationId,
    );

    // Compose location-scoped ids at ingest so the parser stays a pure provider map.
    const lines = args.lines.map((line) => ({
      ...line,
      externalId: lineExternalId(args.locationId, line.externalId),
    }));
    for (const line of lines) {
      finiteSalesNumber(line.quantity);
      finiteSalesNumber(line.unitPrice);
      finiteSalesNumber(line.revenue);
      finiteSalesNumber(line.occurredAt);
      finiteSalesNumber(line.orderNumber);
    }

    const knownOrderKeys = new Set<string>();
    const existingLines = new Map<string, ExistingLineState>();
    const existingLineDocs = new Map<string, Doc<"salesLines">>();
    const orderCache = new Map<string, SalesOrderState | null>();
    // Order state before this batch, for the per-payment-type daily breakdown.
    const ordersBefore = new Map<Id<"salesOrders">, SalesOrderState>();

    const linesByOrderKey = new Map(
      lines.map((line) => [
        orderKey(
          args.locationId,
          dayStartOf(line.occurredAt, timeZone),
          line.orderNumber,
          line.department,
        ),
        line,
      ]),
    );
    const [storedOrders, storedLines] = await Promise.all([
      Promise.all(
        [...linesByOrderKey].map(
          async ([key, line]) =>
            [
              key,
              await ctx.db
                .query("salesOrders")
                .withIndex("by_org_location_day_order_department", (q) =>
                  q
                    .eq("organizationId", args.organizationId)
                    .eq("locationId", args.locationId)
                    .eq("dayStart", dayStartOf(line.occurredAt, timeZone))
                    .eq("orderNumber", line.orderNumber)
                    .eq("department", line.department),
                )
                .unique(),
            ] as const,
        ),
      ),
      Promise.all(
        [...new Set(lines.map((line) => line.externalId))].map(
          async (externalId) =>
            [
              externalId,
              await ctx.db
                .query("salesLines")
                .withIndex("by_organizationId_and_source_and_externalId", (q) =>
                  q
                    .eq("organizationId", args.organizationId)
                    .eq("source", SOURCE)
                    .eq("externalId", externalId),
                )
                .unique(),
            ] as const,
        ),
      ),
    ]);
    const orderByKey = new Map(storedOrders);
    const lineByExternalId = new Map(storedLines);
    const orderById = new Map(
      storedOrders.flatMap(([, order]) =>
        order ? [[order._id, order] as const] : [],
      ),
    );

    for (const line of lines) {
      const dayStart = dayStartOf(line.occurredAt, timeZone);
      const key = orderKey(
        args.locationId,
        dayStart,
        line.orderNumber,
        line.department,
      );
      if (!orderCache.has(key)) {
        const order = orderByKey.get(key) ?? null;
        orderCache.set(key, order);
        if (order) {
          knownOrderKeys.add(key);
          ordersBefore.set(order._id, order);
        }
      }
      if (!existingLines.has(line.externalId)) {
        let current = lineByExternalId.get(line.externalId) ?? null;
        // Migrate pre-scoped provider ids written before location composition.
        if (!current && !scopedLineIdsReady(status)) {
          const providerId = line.externalId.slice(args.locationId.length + 1);
          const legacy = await ctx.db
            .query("salesLines")
            .withIndex("by_organizationId_and_source_and_externalId", (q) =>
              q
                .eq("organizationId", args.organizationId)
                .eq("source", SOURCE)
                .eq("externalId", providerId),
            )
            .take(5);
          current =
            legacy.find((row) => row.locationId === args.locationId) ?? null;
        }
        if (current && current.locationId === args.locationId) {
          existingLineDocs.set(line.externalId, current);
          let currentOrder = orderById.get(current.orderId) ?? null;
          if (!currentOrder) {
            currentOrder = await ctx.db.get("salesOrders", current.orderId);
            if (currentOrder) orderById.set(currentOrder._id, currentOrder);
          }
          existingLines.set(line.externalId, {
            revenue: current.revenue,
            quantity: current.quantity,
            externalProductId: current.externalProductId,
            locationId: current.locationId,
            dayStart:
              currentOrder?.organizationId === args.organizationId
                ? currentOrder.dayStart
                : dayStartOf(current.occurredAt, timeZone),
            orderNumber:
              currentOrder?.organizationId === args.organizationId
                ? currentOrder.orderNumber
                : line.orderNumber,
            department:
              currentOrder?.organizationId === args.organizationId
                ? currentOrder.department
                : line.department,
          });
          if (
            currentOrder?.organizationId === args.organizationId &&
            currentOrder.locationId === args.locationId &&
            !ordersBefore.has(currentOrder._id)
          ) {
            ordersBefore.set(currentOrder._id, currentOrder);
          }
          if (currentOrder?.organizationId === args.organizationId) {
            const currentKey = orderKey(
              currentOrder.locationId,
              currentOrder.dayStart,
              currentOrder.orderNumber,
              currentOrder.department,
            );
            if (!orderCache.has(currentKey)) {
              orderCache.set(currentKey, currentOrder);
            }
            knownOrderKeys.add(currentKey);
          }
        }
      }
    }

    const incoming = lines.map((line) => {
      const dayStart = dayStartOf(line.occurredAt, timeZone);
      return {
        externalId: line.externalId,
        orderNumber: line.orderNumber,
        department: line.department,
        locationId: args.locationId as string,
        dayStart,
        revenue: line.revenue,
        quantity: line.quantity,
        externalProductId: line.externalProductId,
      };
    });
    const movingLineIdsByOrder = new Map<
      Id<"salesOrders">,
      Set<Id<"salesLines">>
    >();
    const oldOrderKeyById = new Map<Id<"salesOrders">, string>();
    for (const line of incoming) {
      const existing = existingLines.get(line.externalId);
      const existingDoc = existingLineDocs.get(line.externalId);
      if (!existing || !existingDoc) continue;
      const oldKey = orderKey(
        existing.locationId,
        existing.dayStart,
        existing.orderNumber,
        existing.department,
      );
      const nextKey = orderKey(
        line.locationId,
        line.dayStart,
        line.orderNumber,
        line.department,
      );
      if (oldKey === nextKey) continue;
      const ids = movingLineIdsByOrder.get(existingDoc.orderId) ?? new Set();
      ids.add(existingDoc._id);
      movingLineIdsByOrder.set(existingDoc.orderId, ids);
      oldOrderKeyById.set(existingDoc.orderId, oldKey);
    }
    const ordersWithOtherLines = new Set<string>();
    for (const [orderId, movingIds] of movingLineIdsByOrder) {
      const storedLines = await ctx.db
        .query("salesLines")
        .withIndex("by_organizationId_and_orderId", (q) =>
          q.eq("organizationId", args.organizationId).eq("orderId", orderId),
        )
        .take(movingIds.size + 1);
      if (storedLines.some((line) => !movingIds.has(line._id))) {
        ordersWithOtherLines.add(oldOrderKeyById.get(orderId)!);
      }
    }
    const deltas = computeDailySalesDeltas(
      incoming,
      knownOrderKeys,
      existingLines,
      ordersWithOtherLines,
    );
    // Only maintained once a forecast backfill has seeded complete coverage;
    // applying deltas to an unseeded rollup would fabricate partial buckets.
    const productDeltas =
      status.productDailyFrom !== undefined
        ? computeProductDailyDeltas(incoming, existingLines)
        : [];

    const now = Date.now();
    const maybeEmptyOrders = new Map<Id<"salesOrders">, string>();
    const changedOrderIds = new Set<Id<"salesOrders">>();
    const stockChangedOrders = new Set<Id<"salesOrders">>();
    const changedLines: Array<(typeof lines)[number] & { orderKey: string }> =
      [];
    const changedOrderKeys = new Set<string>();
    const batchLinesWithOrderKey: Array<
      (typeof lines)[number] & { orderKey: string }
    > = [];
    let fullStockSync = false;
    let stockChangedFrom: number | undefined;
    for (const line of lines) {
      const dayStart = dayStartOf(line.occurredAt, timeZone);
      const key = orderKey(
        args.locationId,
        dayStart,
        line.orderNumber,
        line.department,
      );
      const lineWithOrderKey = { ...line, orderKey: key };
      batchLinesWithOrderKey.push(lineWithOrderKey);
      let order = orderCache.get(key) ?? null;
      const existingLine = existingLineDocs.get(line.externalId);
      const stockChanged =
        !existingLine ||
        existingLine.orderId !== order?._id ||
        existingLine.occurredAt !== line.occurredAt ||
        existingLine.externalProductId !== line.externalProductId ||
        existingLine.quantity !== line.quantity ||
        existingLine.externalId !== line.externalId;
      if (stockChanged) {
        stockChangedFrom = Math.min(
          stockChangedFrom ?? dayStart,
          dayStart,
          existingLines.get(line.externalId)?.dayStart ?? dayStart,
        );
      }

      if (existingLine && existingLine.orderId !== order?._id) {
        fullStockSync = true;
        const oldOrder = await ctx.db.get("salesOrders", existingLine.orderId);
        if (
          oldOrder &&
          oldOrder.organizationId === args.organizationId &&
          oldOrder.locationId === args.locationId
        ) {
          stockChangedOrders.add(oldOrder._id);
          changedOrderIds.add(oldOrder._id);
          const nextRevenue = finiteSalesNumber(
            oldOrder.revenue - existingLine.revenue,
          );
          const nextItemCount = finiteSalesNumber(
            oldOrder.itemCount - existingLine.quantity,
          );
          const oldKey = orderKey(
            oldOrder.locationId,
            oldOrder.dayStart,
            oldOrder.orderNumber,
            oldOrder.department,
          );
          await ctx.db.patch("salesOrders", oldOrder._id, {
            revenue: nextRevenue,
            itemCount: nextItemCount,
            updatedAt: now,
          });
          maybeEmptyOrders.set(oldOrder._id, oldKey);
          const cached = orderCache.get(oldKey);
          if (cached) {
            orderCache.set(oldKey, {
              ...cached,
              revenue: nextRevenue,
              itemCount: nextItemCount,
              updatedAt: now,
            });
          }
        }
      }

      if (!order) {
        const orderId = await ctx.db.insert("salesOrders", {
          organizationId: args.organizationId,
          locationId: args.locationId,
          occurredAt: line.occurredAt,
          dayStart,
          orderNumber: line.orderNumber,
          revenue: line.revenue,
          itemCount: line.quantity,
          paymentType: line.paymentType,
          department: line.department,
          source: SOURCE,
          updatedAt: now,
        });
        changedOrderIds.add(orderId);
        order = {
          _id: orderId,
          locationId: args.locationId,
          occurredAt: line.occurredAt,
          dayStart,
          orderNumber: line.orderNumber,
          revenue: line.revenue,
          itemCount: line.quantity,
          paymentType: line.paymentType,
          department: line.department,
          updatedAt: now,
        };
        orderCache.set(key, order);
        knownOrderKeys.add(key);
      } else {
        let revenue = order.revenue;
        let itemCount = order.itemCount;
        if (existingLine && existingLine.orderId === order._id) {
          revenue = finiteSalesNumber(
            revenue + line.revenue - existingLine.revenue,
          );
          itemCount = finiteSalesNumber(
            itemCount + line.quantity - existingLine.quantity,
          );
        } else if (existingLine) {
          revenue = finiteSalesNumber(revenue + line.revenue);
          itemCount = finiteSalesNumber(itemCount + line.quantity);
        } else {
          revenue = finiteSalesNumber(revenue + line.revenue);
          itemCount = finiteSalesNumber(itemCount + line.quantity);
        }
        const nextOccurredAt = Math.min(order.occurredAt, line.occurredAt);
        const externalId = orderExternalId(
          args.locationId,
          dayStart,
          line.orderNumber,
          line.department,
        );
        // externalId is derived now; only a stored legacy value can disagree.
        const externalIdChanged =
          order.externalId !== undefined && order.externalId !== externalId;
        if (order.occurredAt !== nextOccurredAt || externalIdChanged) {
          stockChangedOrders.add(order._id);
          if (externalIdChanged) fullStockSync = true;
          stockChangedFrom = Math.min(stockChangedFrom ?? dayStart, dayStart);
        }
        if (
          order.revenue !== revenue ||
          order.itemCount !== itemCount ||
          order.occurredAt !== nextOccurredAt ||
          order.paymentType !== line.paymentType ||
          order.department !== line.department ||
          externalIdChanged
        ) {
          await ctx.db.patch("salesOrders", order._id, {
            revenue,
            itemCount,
            occurredAt: nextOccurredAt,
            paymentType: line.paymentType,
            department: line.department,
            externalId: undefined,
            updatedAt: now,
          });
          changedOrderIds.add(order._id);
          order = {
            ...order,
            revenue,
            itemCount,
            occurredAt: nextOccurredAt,
            paymentType: line.paymentType,
            department: line.department,
            externalId: undefined,
            updatedAt: now,
          };
          orderCache.set(key, order);
        }
      }

      const targetOrder = order;
      if (!targetOrder) {
        throw new ConvexError("Salgsordren kunne ikke gemmes");
      }
      if (stockChanged) stockChangedOrders.add(targetOrder._id);

      if (existingLine) {
        if (
          existingLine.orderId !== targetOrder._id ||
          existingLine.occurredAt !== line.occurredAt ||
          existingLine.externalProductId !== line.externalProductId ||
          existingLine.productName !== line.productName ||
          existingLine.quantity !== line.quantity ||
          existingLine.unitPrice !== line.unitPrice ||
          existingLine.revenue !== line.revenue ||
          existingLine.pricingVersion !== 1 ||
          existingLine.externalId !== line.externalId
        ) {
          await ctx.db.patch("salesLines", existingLine._id, {
            orderId: targetOrder._id,
            occurredAt: line.occurredAt,
            externalProductId: line.externalProductId,
            productName: line.productName,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            revenue: line.revenue,
            pricingVersion: 1,
            externalId: line.externalId,
          });
          existingLineDocs.set(line.externalId, {
            ...existingLine,
            orderId: targetOrder._id,
            occurredAt: line.occurredAt,
            externalProductId: line.externalProductId,
            productName: line.productName,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            revenue: line.revenue,
            pricingVersion: 1,
            externalId: line.externalId,
          });
          changedLines.push(lineWithOrderKey);
          changedOrderKeys.add(key);
        }
      } else {
        await ctx.db.insert("salesLines", {
          organizationId: args.organizationId,
          locationId: args.locationId,
          orderId: targetOrder._id,
          occurredAt: line.occurredAt,
          externalProductId: line.externalProductId,
          productName: line.productName,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          revenue: line.revenue,
          pricingVersion: 1,
          source: SOURCE,
          externalId: line.externalId,
        });
        changedLines.push(lineWithOrderKey);
        changedOrderKeys.add(key);
      }
      existingLines.set(line.externalId, {
        revenue: line.revenue,
        quantity: line.quantity,
        externalProductId: line.externalProductId,
        locationId: args.locationId,
        dayStart,
        orderNumber: line.orderNumber,
        department: line.department,
      });
    }

    for (const [orderId, key] of maybeEmptyOrders) {
      const remainingLine = await ctx.db
        .query("salesLines")
        .withIndex("by_organizationId_and_orderId", (q) =>
          q.eq("organizationId", args.organizationId).eq("orderId", orderId),
        )
        .first();
      if (remainingLine) continue;
      await ctx.db.delete("salesOrders", orderId);
      changedOrderIds.add(orderId);
      stockChangedOrders.delete(orderId);
      fullStockSync = true;
      orderCache.set(key, null);
      knownOrderKeys.delete(key);
    }

    const createdDays = new Set<number>();
    for (const [bucket, delta] of deltas) {
      finiteSalesNumber(delta.revenue);
      finiteSalesNumber(delta.orderCount);
      finiteSalesNumber(delta.itemCount);
      if (
        delta.revenue === 0 &&
        delta.orderCount === 0 &&
        delta.itemCount === 0
      ) {
        continue;
      }
      const separator = bucket.lastIndexOf(":");
      const locationId = bucket.slice(0, separator) as Id<"locations">;
      const dayStart = Number(bucket.slice(separator + 1));
      if (locationId !== args.locationId) continue;
      const daily = await ctx.db
        .query("salesDaily")
        .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId)
            .eq("dayStart", dayStart),
        )
        .unique();
      if (daily) {
        await ctx.db.patch("salesDaily", daily._id, {
          revenue: finiteSalesNumber(daily.revenue + delta.revenue),
          orderCount: finiteSalesNumber(daily.orderCount + delta.orderCount),
          itemCount: finiteSalesNumber(daily.itemCount + delta.itemCount),
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("salesDaily", {
          organizationId: args.organizationId,
          locationId: args.locationId,
          dayStart,
          date: dateKey(dayStart, timeZone),
          revenue: delta.revenue,
          orderCount: delta.orderCount,
          itemCount: delta.itemCount,
          updatedAt: now,
        });
        createdDays.add(dayStart);
      }
    }

    const paymentChanges = new Map<
      number,
      Array<{ order: SalesOrderState; direction: 1 | -1 }>
    >();
    for (const orderId of changedOrderIds) {
      const before = ordersBefore.get(orderId);
      const after = await ctx.db.get("salesOrders", orderId);
      if (
        before && after &&
        before.dayStart === after.dayStart &&
        before.paymentType === after.paymentType &&
        before.revenue === after.revenue &&
        before.itemCount === after.itemCount
      ) {
        continue;
      }
      for (const [order, direction] of [[before, -1], [after, 1]] as const) {
        if (!order) continue;
        const changes = paymentChanges.get(order.dayStart) ?? [];
        changes.push({ order, direction });
        paymentChanges.set(order.dayStart, changes);
      }
    }
    for (const [dayStart, changes] of paymentChanges) {
      const daily = await ctx.db
        .query("salesDaily")
        .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId)
            .eq("dayStart", dayStart),
        )
        .unique();
      // Unbackfilled days stay without a breakdown rather than a partial one.
      if (!daily || (daily.paymentTypes === undefined && !createdDays.has(dayStart))) continue;
      let paymentTypes = daily.paymentTypes ?? [];
      for (const { order, direction } of changes) {
        paymentTypes = applyOrderToPaymentTypes(paymentTypes, order, direction);
      }
      await ctx.db.patch("salesDaily", daily._id, { paymentTypes });
    }

    for (const delta of productDeltas) {
      if (delta.locationId !== args.locationId) continue;
      finiteSalesNumber(delta.quantity);
      finiteSalesNumber(delta.revenue);
      const row = await ctx.db
        .query("salesProductDaily")
        .withIndex(
          "by_org_location_dayStart_source_externalProductId",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("locationId", args.locationId)
              .eq("dayStart", delta.dayStart)
              .eq("source", SOURCE)
              .eq("externalProductId", delta.externalProductId),
        )
        .unique();
      const quantity = finiteSalesNumber(
        (row?.quantity ?? 0) + delta.quantity,
      );
      const revenue = finiteSalesNumber((row?.revenue ?? 0) + delta.revenue);
      if (row) {
        if (quantity === 0 && revenue === 0) {
          await ctx.db.delete("salesProductDaily", row._id);
        } else {
          await ctx.db.patch("salesProductDaily", row._id, {
            quantity,
            revenue,
            updatedAt: now,
          });
        }
      } else if (quantity !== 0 || revenue !== 0) {
        await ctx.db.insert("salesProductDaily", {
          organizationId: args.organizationId,
          locationId: args.locationId,
          dayStart: delta.dayStart,
          date: dateKey(delta.dayStart, timeZone),
          source: SOURCE,
          externalProductId: delta.externalProductId,
          quantity,
          revenue,
          updatedAt: now,
        });
      }
    }

    for (const orderId of stockChangedOrders) {
      await ctx.db.patch(orderId, {
        stockRevision: (status.stockRevision ?? 0) + 1,
      });
    }
    if (changedLines.length > 0) {
      const pairLines = batchLinesWithOrderKey.filter((line) =>
        changedOrderKeys.has(line.orderKey),
      );
      await recordSoldProducts(
        ctx,
        args.organizationId,
        args.locationId,
        changedLines,
        pairLines,
      );
    }
    await markStockChanged(ctx, status, stockChangedFrom, fullStockSync);
    const changed = changedLines.length > 0 || changedOrderIds.size > 0;
    const { complete } = args;
    if (
      complete &&
      (!complete.quiet || complete.quiet.changedBefore || changed)
    ) {
      await completeWindow(ctx, {
        organizationId: args.organizationId,
        locationId: args.locationId,
        runToken: args.runToken,
        to: complete.to,
        quiet: complete.quiet !== undefined,
      });
    }
    return { changed };
  },
});

export const syncLocationWindow = internalAction({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    from: v.number(),
    to: v.number(),
    quiet: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const location = {
      organizationId: args.organizationId,
      locationId: args.locationId,
    };
    try {
      const context: SyncContext | null = args.quiet
        ? await ctx.runQuery(
            internal.onlinePosSync.getLocationSyncContext,
            location,
          )
        : await ctx.runMutation(internal.onlinePosSync.markRunning, {
            ...location,
            runToken: args.runToken,
          });
      if (
        !context ||
        context.runToken !== args.runToken ||
        (args.quiet && context.state !== "idle")
      ) {
        if (args.quiet) return null;
        throw new ConvexError("OnlinePOS-synkroniseringen er ikke aktiv");
      }
      const payload = await requestSales(context.settings, args.from, args.to);
      const lines = parseSaleLines(payload, context.timeZone);
      if (lines.length === 0) {
        if (args.quiet) return null;
        await ctx.runMutation(internal.onlinePosSync.completeLocationWindow, {
          ...location,
          runToken: args.runToken,
          to: args.to,
        });
        return null;
      }
      let anyChanged = false;
      for (let index = 0; index < lines.length; index += LINE_BATCH_SIZE) {
        const isLast = index + LINE_BATCH_SIZE >= lines.length;
        const result: { changed: boolean } = await ctx.runMutation(
          internal.onlinePosSync.ingestSalesBatch,
          {
            ...location,
            runToken: args.runToken,
            timeZone: context.timeZone,
            lines: lines.slice(index, index + LINE_BATCH_SIZE),
            ...(isLast
              ? {
                  complete: {
                    to: args.to,
                    ...(args.quiet
                      ? { quiet: { changedBefore: anyChanged } }
                      : {}),
                  },
                }
              : {}),
          },
        );
        if (result.changed) anyChanged = true;
      }
    } catch (error) {
      await ctx.runMutation(internal.onlinePosSync.failSync, {
        organizationId: args.organizationId,
        locationId: args.locationId,
        runToken: args.runToken,
        message: onlinePosErrorMessage(error),
      });
    }
    return null;
  },
});

export const backfillLocation = internalAction({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    throughAt: v.number(),
    targetAt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      const context: SyncContext | null = await ctx.runMutation(
        internal.onlinePosSync.markRunning,
        {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
        },
      );
      if (!context || context.runToken !== args.runToken) {
        throw new ConvexError("OnlinePOS-synkroniseringen er ikke aktiv");
      }
      const target = args.targetAt ?? Date.now() - HISTORY_MS;
      if (args.throughAt <= target) {
        await ctx.runMutation(internal.onlinePosSync.completeBackfillChunk, {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
          backfillThroughAt: args.throughAt,
          targetAt: args.targetAt,
        });
        return null;
      }
      const from = Math.max(args.throughAt - CHUNK_MS, target);
      const to = args.throughAt;
      const payload = await requestSales(context.settings, from, to);
      const lines = parseSaleLines(payload, context.timeZone);
      for (let index = 0; index < lines.length; index += LINE_BATCH_SIZE) {
        await ctx.runMutation(internal.onlinePosSync.ingestSalesBatch, {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
          timeZone: context.timeZone,
          lines: lines.slice(index, index + LINE_BATCH_SIZE),
        });
      }
      await ctx.runMutation(internal.onlinePosSync.completeBackfillChunk, {
        organizationId: args.organizationId,
        locationId: args.locationId,
        runToken: args.runToken,
        backfillThroughAt: from,
        targetAt: args.targetAt,
      });
    } catch (error) {
      await ctx.runMutation(internal.onlinePosSync.failSync, {
        organizationId: args.organizationId,
        locationId: args.locationId,
        runToken: args.runToken,
        message: onlinePosErrorMessage(error),
      });
    }
    return null;
  },
});

async function salesRetentionDays(ctx: MutationCtx, organizationId: string) {
  const settings = await getOnlinePosOrganizationSettings(ctx, organizationId);
  return settings?.salesRetentionDays ?? MIN_RETENTION_DAYS;
}

export const getSalesHistory = query({
  args: {},
  returns: v.object({
    retentionDays: v.number(),
    canManage: v.boolean(),
    locations: v.array(
      v.object({
        id: v.id("locations"),
        name: v.string(),
        state: v.union(
          v.literal("idle"),
          v.literal("queued"),
          v.literal("running"),
          v.literal("error"),
        ),
        historyFrom: v.union(v.number(), v.null()),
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
        .take(MAX_LOCATIONS + 1),
    ]);
    if (connections.length > MAX_LOCATIONS)
      throw new ConvexError("Der er for mange OnlinePOS-lokationer");
    let canManage = true;
    try {
      requireAllLocationAccess(auth);
    } catch {
      canManage = false;
    }
    const locations = [];
    for (const { locationId } of connections) {
      try {
        requireLocationAccess(auth, locationId);
      } catch {
        continue;
      }
      const [location, status] = await Promise.all([
        ctx.db.get("locations", locationId),
        ctx.db
          .query("onlinePosSyncStatus")
          .withIndex("by_organizationId_and_locationId", (q) =>
            q.eq("organizationId", auth.organizationId).eq("locationId", locationId),
          )
          .unique(),
      ]);
      if (location?.organizationId !== auth.organizationId) continue;
      locations.push({
        id: location._id,
        name: location.name,
        state: status?.state ?? ("idle" as const),
        historyFrom: status?.backfillThroughAt ?? status?.syncedThroughAt ?? null,
      });
    }
    return {
      retentionDays: settings?.salesRetentionDays ?? MIN_RETENTION_DAYS,
      canManage,
      locations,
    };
  },
});

export const setSalesRetentionDays = mutation({
  args: { days: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    requireAllLocationAccess(auth);
    if (
      !Number.isSafeInteger(args.days) ||
      args.days < MIN_RETENTION_DAYS ||
      args.days > MAX_RETENTION_DAYS
    ) {
      throw new ConvexError(
        `Angiv et antal dage mellem ${MIN_RETENTION_DAYS} og ${MAX_RETENTION_DAYS}`,
      );
    }
    const settings = await getOnlinePosOrganizationSettings(
      ctx,
      auth.organizationId,
    );
    if (!settings) throw new ConvexError("OnlinePOS er ikke forbundet");
    await ctx.db.patch(settings._id, {
      salesRetentionDays: args.days,
      updatedAt: Date.now(),
    });
    await recordAudit(ctx, auth, {
      action: "integration.salesRetentionChanged",
      entityTable: "onlinePosIntegrations",
      entityId: settings._id,
      summary: `OnlinePOS-salgslinjer gemmes nu i ${args.days} dage`,
    });
    return null;
  },
});

// One-time import of older sales. It extends the normal backfill past
// HISTORY_MS. backfillThroughAt only moves back, so re-running resumes a failed
// import and never re-reads covered days. Lines older than the retention are
// pruned later; salesDaily keeps them.
export const importSalesHistory = mutation({
  args: { from: v.string() },
  returns: v.object({
    started: v.number(),
    skipped: v.array(v.object({ name: v.string(), reason: v.string() })),
  }),
  handler: async (ctx, args) => {
    const auth = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    requireAllLocationAccess(auth);
    const { organizationId } = auth;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.from)) {
      throw new ConvexError("Vælg en gyldig dato");
    }
    const settings = await getOnlinePosOrganizationSettings(ctx, organizationId);
    if (!settings?.enabled) {
      throw new ConvexError("Aktivér OnlinePOS-integrationen først");
    }
    const connections = await ctx.db
      .query("onlinePosLocationIntegrations")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_LOCATIONS + 1);
    if (connections.length > MAX_LOCATIONS)
      throw new ConvexError("Der er for mange OnlinePOS-lokationer");
    let started = 0;
    const skipped: Array<{ name: string; reason: string }> = [];
    for (const { locationId } of connections) {
      const location = await ctx.db.get("locations", locationId);
      if (location?.organizationId !== organizationId) continue;
      const skip = (reason: string) =>
        skipped.push({ name: location.name, reason });
      const status = await getStatus(ctx, organizationId, locationId);
      const reset = await ctx.db
        .query("onlinePosSalesResets")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q.eq("organizationId", organizationId).eq("locationId", locationId),
        )
        .unique();
      const edge = status?.backfillThroughAt ?? status?.syncedThroughAt;
      if (!status || edge === undefined || reset) {
        skip("Den første synkronisering er ikke færdig");
        continue;
      }
      if (status.dayStartRerollToken) {
        skip("Salgsdata genopbygges efter skift af tidszone");
        continue;
      }
      if (status.dailyHistoryFrom !== undefined) {
        // Archived buckets from an earlier time zone would be counted twice.
        skip("Tidszonen er ændret, så ældre salg kan ikke hentes");
        continue;
      }
      const now = Date.now();
      if (
        (status.state === "queued" || status.state === "running") &&
        now - status.updatedAt < STUCK_MS
      ) {
        skip("Synkroniserer allerede. Prøv igen senere");
        continue;
      }
      const timeZone = await organizationTimeZone(
        ctx,
        organizationId,
        locationId,
      );
      const targetAt = zonedStart(args.from, timeZone);
      if (edge <= targetAt) {
        skip("Salg fra perioden er allerede hentet");
        continue;
      }
      const runToken = makeRunToken(now);
      await ctx.db.patch("onlinePosSyncStatus", status._id, {
        state: "running",
        runToken,
        lastAttemptAt: now,
        lastError: undefined,
        updatedAt: now,
      });
      if (status.state === "error" || Boolean(status.lastError)) {
        await syncOnlinePosDashboardHealth(ctx, {
          ...status,
          state: "running",
          lastError: undefined,
        });
      }
      await ctx.scheduler.runAfter(0, internal.onlinePosSync.backfillLocation, {
        organizationId,
        locationId,
        runToken,
        throughAt: edge,
        targetAt,
      });
      started++;
    }
    if (started > 0) {
      await recordAudit(ctx, auth, {
        action: "integration.salesHistoryImported",
        entityTable: "onlinePosIntegrations",
        entityId: settings._id,
        summary: `OnlinePOS-salg fra ${args.from} hentes for ${started} lokationer`,
      });
    }
    return { started, skipped };
  },
});

export const resetDayRollup = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    dayStart: v.number(),
    timeZone: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos")) return false;
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    if (status?.runToken !== args.runToken || status.dayStartRerollToken)
      return false;
    const daily = await ctx.db
      .query("salesDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId)
          .eq("dayStart", args.dayStart),
      )
      .unique();
    const now = Date.now();
    // deleteDayOrdersPage already cleared the day's product rollup rows;
    // this bounded sweep only catches rows written since (none expected).
    const leftover = await ctx.db
      .query("salesProductDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId)
          .eq("dayStart", args.dayStart),
      )
      .take(DELETE_WRITE_BUDGET);
    for (const row of leftover) await ctx.db.delete(row._id);
    if (leftover.length === DELETE_WRITE_BUDGET) return false;
    if (daily) {
      await ctx.db.patch("salesDaily", daily._id, {
        revenue: 0,
        orderCount: 0,
        itemCount: 0,
        paymentTypes: [],
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("salesDaily", {
        organizationId: args.organizationId,
        locationId: args.locationId,
        dayStart: args.dayStart,
        date: dateKey(args.dayStart, args.timeZone),
        revenue: 0,
        orderCount: 0,
        itemCount: 0,
        paymentTypes: [],
        updatedAt: now,
      });
    }
    return true;
  },
});

export const markReconcilePending = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    dayStart: v.number(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos")) return false;
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    if (status?.runToken !== args.runToken || status.dayStartRerollToken)
      return false;
    await ctx.db.patch("onlinePosSyncStatus", status._id, {
      pendingReconcileDayStart: args.dayStart,
      state: "running",
      updatedAt: Date.now(),
    });
    return true;
  },
});

const deleteDayPageResultValidator = v.object({
  active: v.boolean(),
  isDone: v.boolean(),
  continueCursor: v.string(),
});

export const deleteDayOrdersPage = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    dayStart: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  returns: deleteDayPageResultValidator,
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos")) return { active: false, isDone: true, continueCursor: "" };
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    if (status?.runToken !== args.runToken || status.dayStartRerollToken) {
      return { active: false, isDone: true, continueCursor: "" };
    }

    const orders = await ctx.db
      .query("salesOrders")
      .withIndex("by_org_location_day_order_department", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId)
          .eq("dayStart", args.dayStart),
      )
      .take(DELETE_PAGE);
    let remaining = DELETE_WRITE_BUDGET - 1;
    let stockChangedFrom: number | undefined;
    let isDone = orders.length < DELETE_PAGE;
    for (const order of orders) {
      const limit = Math.min(LINE_DELETE_PAGE, remaining);
      const lines = await ctx.db
        .query("salesLines")
        .withIndex("by_organizationId_and_orderId", (q) =>
          q.eq("organizationId", args.organizationId).eq("orderId", order._id),
        )
        .take(limit);
      for (const line of lines) await ctx.db.delete(line._id);
      if (lines.length > 0) stockChangedFrom = args.dayStart;
      remaining -= lines.length;
      if (lines.length === limit || remaining === 0) {
        isDone = false;
        break;
      }
      await ctx.db.delete(order._id);
      stockChangedFrom = args.dayStart;
      remaining--;
      if (remaining === 0) {
        isDone = false;
        break;
      }
    }
    // Clear the day's product rollup in the same paging loop so resetDayRollup
    // never has to delete an unbounded day in one transaction.
    if (remaining > 0) {
      const rollupRows = await ctx.db
        .query("salesProductDaily")
        .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("locationId", args.locationId)
            .eq("dayStart", args.dayStart),
        )
        .take(remaining);
      for (const row of rollupRows) await ctx.db.delete(row._id);
      if (rollupRows.length === remaining) isDone = false;
      remaining -= rollupRows.length;
    }
    // Single-day reconcile only invalidates stock from args.dayStart onward
    // (including removal checks for deleted orders) instead of triggering a
    // full-history stock rescan back to stockHistoryStart.
    await markStockChanged(ctx, status, stockChangedFrom, false, true);

    return {
      active: true,
      isDone,
      continueCursor: "",
    };
  },
});

const storedDayHashPageResultValidator = v.object({
  eligible: v.boolean(),
  lines: v.array(v.string()),
  orderCount: v.number(),
  revenue: v.number(),
  itemCount: v.number(),
  dailySummary: v.union(
    v.object({
      revenue: v.number(),
      orderCount: v.number(),
      itemCount: v.number(),
    }),
    v.null(),
  ),
  isDone: v.boolean(),
  continueCursor: v.string(),
});

type StoredDayHashPageResult = typeof storedDayHashPageResultValidator.type;

export const getStoredDayHashPage = internalQuery({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    dayStart: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  returns: storedDayHashPageResultValidator,
  handler: async (ctx, args): Promise<StoredDayHashPageResult> => {
    const ineligible: StoredDayHashPageResult = {
      eligible: false,
      lines: [],
      orderCount: 0,
      revenue: 0,
      itemCount: 0,
      dailySummary: null,
      isDone: true,
      continueCursor: "",
    };
    let dailySummary: StoredDayHashPageResult["dailySummary"] = null;
    if (args.cursor === null) {
      const [status, daily] = await Promise.all([
        ctx.db
          .query("onlinePosSyncStatus")
          .withIndex("by_organizationId_and_locationId", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("locationId", args.locationId),
          )
          .unique(),
        ctx.db
          .query("salesDaily")
          .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("locationId", args.locationId)
              .eq("dayStart", args.dayStart),
          )
          .unique(),
      ]);
      if (
        status?.runToken !== args.runToken ||
        status.dayStartRerollToken ||
        status.pendingReconcileDayStart === args.dayStart
      ) {
        return ineligible;
      }
      if (daily) {
        dailySummary = {
          revenue: daily.revenue,
          orderCount: daily.orderCount,
          itemCount: daily.itemCount,
        };
      }
    }

    const page = await ctx.db
      .query("salesOrders")
      .withIndex("by_org_location_day_order_department", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("locationId", args.locationId)
          .eq("dayStart", args.dayStart),
      )
      .paginate({ numItems: RECONCILE_HASH_ORDERS_PAGE, cursor: args.cursor });

    const prefix = `${args.locationId}:`;
    const serialized: string[] = [];
    let orderCount = 0;
    let revenue = 0;
    let itemCount = 0;
    for (const order of page.page) {
      if (order.source !== SOURCE) return ineligible;
      const orderLines = await ctx.db
        .query("salesLines")
        .withIndex("by_organizationId_and_orderId", (q) =>
          q.eq("organizationId", args.organizationId).eq("orderId", order._id),
        )
        .take(501);
      if (orderLines.length === 0 || orderLines.length > 500) {
        return ineligible;
      }
      let orderLineRevenue = 0;
      let orderLineItems = 0;
      for (const line of orderLines) {
        if (
          line.source !== SOURCE ||
          line.locationId !== args.locationId ||
          line.pricingVersion !== 1 ||
          !line.externalId.startsWith(prefix)
        ) {
          return ineligible;
        }
        orderLineRevenue += line.revenue;
        orderLineItems += line.quantity;
        serialized.push(
          serializeSaleLineForHash({
            externalId: line.externalId.slice(prefix.length),
            orderNumber: order.orderNumber,
            occurredAt: line.occurredAt,
            externalProductId: line.externalProductId,
            productName: line.productName,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            revenue: line.revenue,
            paymentType: order.paymentType,
            department: order.department,
          }),
        );
        if (serialized.length > RECONCILE_HASH_MAX_PAGE_LINES) {
          return ineligible;
        }
      }
      if (
        orderLineRevenue !== order.revenue ||
        orderLineItems !== order.itemCount
      ) {
        return ineligible;
      }
      orderCount += 1;
      revenue += order.revenue;
      itemCount += order.itemCount;
    }

    return {
      eligible: true,
      lines: serialized,
      orderCount,
      revenue,
      itemCount,
      dailySummary,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export const completeReconcileDay = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    dayStart: v.number(),
    remainingDayStarts: v.array(v.number()),
    sourceHash: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "onlinepos")) return null;
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    if (status?.runToken !== args.runToken || status.dayStartRerollToken)
      return null;
    const now = Date.now();
    const timeZone = await organizationTimeZone(
      ctx,
      args.organizationId,
      args.locationId,
    );
    const nextDayStart = args.remainingDayStarts[0];
    const reconcileHashes =
      args.sourceHash !== undefined
        ? withReconcileHash(
            status.reconcileHashes,
            args.dayStart,
            args.sourceHash,
          )
        : status.reconcileHashes;

    if (nextDayStart !== undefined) {
      await ctx.db.patch("onlinePosSyncStatus", status._id, {
        pendingReconcileDayStart: nextDayStart,
        state: "queued",
        lastSuccessAt: now,
        lastError: undefined,
        reconcileFailCount: undefined,
        lineIdsScoped: scopedLineIdsReady(status),
        ...(reconcileHashes !== undefined ? { reconcileHashes } : {}),
        updatedAt: now,
      });
      await syncOnlinePosDashboardHealth(ctx, {
        ...status,
        state: "queued",
        lastSuccessAt: now,
        lastError: undefined,
      });
      const nextDate = dateKey(nextDayStart, timeZone);
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.reconcileDayWindow,
        {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
          dayStart: nextDayStart,
          dayEnd: zonedStart(addDateKey(nextDate, 1), timeZone),
          remainingDayStarts: args.remainingDayStarts.slice(1),
        },
      );
      return null;
    }

    const syncedThroughAt = Math.max(
      status.syncedThroughAt ?? 0,
      zonedStart(addDateKey(dateKey(args.dayStart, timeZone), 1), timeZone),
    );
    const updatedStatus = { ...status, syncedThroughAt };
    await ctx.db.patch("onlinePosSyncStatus", status._id, {
      pendingReconcileDayStart: undefined,
      state: "idle",
      lastSuccessAt: now,
      lastError: undefined,
      reconcileFailCount: undefined,
      lineIdsScoped: scopedLineIdsReady(updatedStatus),
      ...(reconcileHashes !== undefined ? { reconcileHashes } : {}),
      syncedThroughAt,
      updatedAt: now,
    });
    await syncOnlinePosDashboardHealth(ctx, {
      ...updatedStatus,
      state: "idle",
      lastSuccessAt: now,
      lastError: undefined,
    });
    await queueStockSync(
      ctx,
      args.organizationId,
      args.locationId,
      args.dayStart,
    );
    return null;
  },
});

export const reconcileDayWindow = internalAction({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    dayStart: v.number(),
    dayEnd: v.number(),
    remainingDayStarts: v.array(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      const context: SyncContext | null = await ctx.runMutation(
        internal.onlinePosSync.markRunning,
        {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
        },
      );
      if (!context || context.runToken !== args.runToken) {
        throw new ConvexError("OnlinePOS-synkroniseringen er ikke aktiv");
      }

      // Fetch before destroying the day so an unreachable API leaves data intact.
      const payload = await requestSales(
        context.settings,
        args.dayStart,
        args.dayEnd,
      );
      const lines = parseSaleLines(payload, context.timeZone);
      const sourceHash = await saleLinesHash(lines);
      const storedHash = context.reconcileHashes.find(
        (entry) => entry.dayStart === args.dayStart,
      )?.hash;
      if (storedHash === sourceHash) {
        await ctx.runMutation(internal.onlinePosSync.completeReconcileDay, {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
          dayStart: args.dayStart,
          remainingDayStarts: args.remainingDayStarts,
          sourceHash,
        });
        return null;
      }

      // First reconcile of a day has no storedHash yet; hash the stored day
      // orders/lines so matching days skip destructive delete+reinsert.
      if (storedHash === undefined) {
        let hashCursor: string | null = null;
        let eligible = true;
        let totalOrders = 0;
        let totalRevenue = 0;
        let totalItems = 0;
        let dailySummary: StoredDayHashPageResult["dailySummary"] = null;
        const storedLines: string[] = [];
        for (;;) {
          const page: StoredDayHashPageResult = await ctx.runQuery(
            internal.onlinePosSync.getStoredDayHashPage,
            {
              organizationId: args.organizationId,
              locationId: args.locationId,
              runToken: args.runToken,
              dayStart: args.dayStart,
              cursor: hashCursor,
            },
          );
          if (!page.eligible) {
            eligible = false;
            break;
          }
          if (hashCursor === null) {
            dailySummary = page.dailySummary;
          }
          totalOrders += page.orderCount;
          totalRevenue += page.revenue;
          totalItems += page.itemCount;
          for (const entry of page.lines) storedLines.push(entry);
          if (storedLines.length > lines.length) {
            eligible = false;
            break;
          }
          if (page.isDone) break;
          hashCursor = page.continueCursor;
        }
        const dailyMatches =
          totalOrders > 0
            ? dailySummary !== null &&
              dailySummary.orderCount === totalOrders &&
              dailySummary.revenue === totalRevenue &&
              dailySummary.itemCount === totalItems
            : dailySummary === null ||
              (dailySummary.orderCount === 0 &&
                dailySummary.revenue === 0 &&
                dailySummary.itemCount === 0);
        if (
          eligible &&
          dailyMatches &&
          storedLines.length === lines.length &&
          (await hashSerializedSaleLines(storedLines)) === sourceHash
        ) {
          await ctx.runMutation(internal.onlinePosSync.completeReconcileDay, {
            organizationId: args.organizationId,
            locationId: args.locationId,
            runToken: args.runToken,
            dayStart: args.dayStart,
            remainingDayStarts: args.remainingDayStarts,
            sourceHash,
          });
          return null;
        }
      }

      const active: boolean = await ctx.runMutation(
        internal.onlinePosSync.markReconcilePending,
        {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
          dayStart: args.dayStart,
        },
      );
      if (!active) return null;

      let cursor: string | null = null;
      for (;;) {
        const page: {
          active: boolean;
          isDone: boolean;
          continueCursor: string;
        } = await ctx.runMutation(internal.onlinePosSync.deleteDayOrdersPage, {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
          dayStart: args.dayStart,
          cursor,
        });
        if (!page.active) return null;
        if (page.isDone) break;
        cursor = page.continueCursor;
      }

      const reset: boolean = await ctx.runMutation(
        internal.onlinePosSync.resetDayRollup,
        {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
          dayStart: args.dayStart,
          timeZone: context.timeZone,
        },
      );
      if (!reset) return null;

      for (let index = 0; index < lines.length; index += LINE_BATCH_SIZE) {
        const batch: OnlinePosSaleLine[] = lines.slice(
          index,
          index + LINE_BATCH_SIZE,
        );
        await ctx.runMutation(internal.onlinePosSync.ingestSalesBatch, {
          organizationId: args.organizationId,
          locationId: args.locationId,
          runToken: args.runToken,
          timeZone: context.timeZone,
          lines: batch,
        });
      }

      await ctx.runMutation(internal.onlinePosSync.completeReconcileDay, {
        organizationId: args.organizationId,
        locationId: args.locationId,
        runToken: args.runToken,
        dayStart: args.dayStart,
        remainingDayStarts: args.remainingDayStarts,
        sourceHash,
      });
    } catch (error) {
      await ctx.runMutation(internal.onlinePosSync.failSync, {
        organizationId: args.organizationId,
        locationId: args.locationId,
        runToken: args.runToken,
        message: onlinePosErrorMessage(error),
      });
    }
    return null;
  },
});

export const failSync = internalMutation({
  args: {
    organizationId: v.string(),
    locationId: v.id("locations"),
    runToken: v.string(),
    message: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const status = await getStatus(ctx, args.organizationId, args.locationId);
    if (status?.runToken === args.runToken && !status.dayStartRerollToken) {
      const now = Date.now();
      const midReconcile = status.pendingReconcileDayStart != null;
      const reconcileFailCount = midReconcile
        ? (status.reconcileFailCount ?? 0) + 1
        : status.reconcileFailCount;
      const lastError = args.message.slice(0, 300);
      await ctx.db.patch("onlinePosSyncStatus", status._id, {
        state: "error",
        lastError,
        updatedAt: now,
        ...(midReconcile ? { reconcileFailCount } : {}),
      });
      await syncOnlinePosDashboardHealth(ctx, {
        ...status,
        state: "error",
        lastError,
      });
      // Mid-reconcile holes must not wait for the next cron — retry with backoff.
      if (
        midReconcile &&
        reconcileFailCount != null &&
        reconcileFailCount <= RECONCILE_MAX_FAIL_RETRIES
      ) {
        const delay = Math.min(
          RECONCILE_RETRY_BASE_MS * 2 ** (reconcileFailCount - 1),
          RECONCILE_RETRY_MAX_MS,
        );
        await ctx.scheduler.runAfter(
          delay,
          internal.onlinePosSync.enqueueLocationSync,
          {
            organizationId: args.organizationId,
            locationId: args.locationId,
          },
        );
      }
    }
    return null;
  },
});

// Deletes one location's expired lines, orders and product rollups using the
// shared mutation write budget. Returns false when more work remains.
async function pruneLocationSales(
  ctx: MutationCtx,
  status: Doc<"onlinePosSyncStatus">,
  cutoff: number,
  budget: { remaining: number },
) {
  if (budget.remaining <= 0) return false;
  const { organizationId, locationId } = status;
  const orders = await ctx.db
    .query("salesOrders")
    .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("locationId", locationId)
        .lt("occurredAt", cutoff),
    )
    .take(PRUNE_PAGE);
  for (const order of orders) {
    const limit = Math.min(LINE_DELETE_PAGE, budget.remaining);
    const lines = await ctx.db
      .query("salesLines")
      .withIndex("by_organizationId_and_orderId", (q) =>
        q.eq("organizationId", organizationId).eq("orderId", order._id),
      )
      .take(limit);
    for (const line of lines) await ctx.db.delete(line._id);
    budget.remaining -= lines.length;
    if (lines.length === limit || budget.remaining === 0) return false;
    await ctx.db.delete(order._id);
    budget.remaining--;
    if (budget.remaining === 0) return false;
  }
  if (orders.length === PRUNE_PAGE) return false;

  // Rollup rows follow the same retention as the lines they aggregate.
  const rollupLimit = Math.min(200, budget.remaining);
  const staleRollup = await ctx.db
    .query("salesProductDaily")
    .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("locationId", locationId)
        .lt("dayStart", cutoff),
    )
    .take(rollupLimit);
  for (const row of staleRollup) await ctx.db.delete(row._id);
  budget.remaining -= staleRollup.length;
  return staleRollup.length < rollupLimit;
}

export const pruneSales = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    // salesDaily is kept forever so dashboard history survives while line-level
    // storage stays bounded by each organization's retention.
    const result = await ctx.db
      .query("onlinePosSyncStatus")
      .paginate({ numItems: PRUNE_LOCATIONS_PAGE, cursor: args.cursor });
    const now = Date.now();
    const retentionByOrg = new Map<string, number>();
    const budget = { remaining: DELETE_WRITE_BUDGET };
    for (const status of result.page) {
      if (status.dayStartRerollToken) continue;
      let days = retentionByOrg.get(status.organizationId);
      if (days === undefined) {
        days = await salesRetentionDays(ctx, status.organizationId);
        retentionByOrg.set(status.organizationId, days);
      }
      if (!(await pruneLocationSales(ctx, status, now - days * DAY_MS, budget))) {
        await ctx.scheduler.runAfter(0, internal.onlinePosSync.pruneSales, {
          cursor: args.cursor,
        });
        return null;
      }
    }
    if (result.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.pruneOrphanSalesLines,
        {},
      );
    } else {
      await ctx.scheduler.runAfter(0, internal.onlinePosSync.pruneSales, {
        cursor: result.continueCursor,
      });
    }
    return null;
  },
});

export const pruneOrphanSalesLines = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    // Catch orphaned lines whose orders were already removed. Creation time
    // lags occurredAt for backfilled lines, so orphans are caught late, which
    // is fine for a safety sweep and avoids a dedicated index.
    const orphanLines = await ctx.db
      .query("salesLines")
      .withIndex("by_creation_time", (q) =>
        q.lt("_creationTime", Date.now() - RETENTION_MS),
      )
      .take(PRUNE_PAGE);
    let removed = 0;
    for (const line of orphanLines) {
      if (await ctx.db.get(line.orderId)) continue;
      await ctx.db.delete("salesLines", line._id);
      removed++;
    }
    if (removed > 0 && orphanLines.length === PRUNE_PAGE) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.pruneOrphanSalesLines,
        {},
      );
    }
    return null;
  },
});

export const backfillOnlinePosDashboardHealth = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({
    processed: v.number(),
    written: v.number(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("onlinePosSyncStatus")
      .paginate({ numItems: 100, cursor: args.cursor ?? null });
    let written = 0;
    for (const status of result.page) {
      if (await syncOnlinePosDashboardHealth(ctx, status)) {
        written += 1;
      }
    }
    if (!result.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.onlinePosSync.backfillOnlinePosDashboardHealth,
        { cursor: result.continueCursor },
      );
    }
    return {
      processed: result.page.length,
      written,
      isDone: result.isDone,
    };
  },
});
