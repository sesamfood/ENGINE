import { requireOrganizationLocation } from "./locations";
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import { syncOnlinePosDashboardHealth } from "../integrations/onlinepos/lib/dashboardHealth";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { DEFAULT_TIME_ZONE } from "../../lib/date";
export { DEFAULT_TIME_ZONE } from "../../lib/date";

export async function scheduleLocationDayStartReroll(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  timeZone: string,
) {
  const token = crypto.randomUUID();
  const syncStatus = await ctx.db
    .query("onlinePosSyncStatus")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .unique();
  if (syncStatus?.pendingReconcileDayStart !== undefined) {
    throw new ConvexError(
      "Vent på, at salgsdata er synkroniseret, før du ændrer tidszonen",
    );
  }
  // Keep archived buckets, but do not present them as rebuilt in the new zone.
  const dailyHistoryFrom = Math.max(
    syncStatus?.dailyHistoryFrom ?? 0,
    syncStatus?.backfillThroughAt ?? 0,
    Date.now() - 398 * 86_400_000,
  );
  if (syncStatus) {
    const rerollFailed =
      syncStatus.dayStartRerollError !== undefined &&
      syncStatus.lastError === syncStatus.dayStartRerollError;
    await ctx.db.patch("onlinePosSyncStatus", syncStatus._id, {
      ...(rerollFailed ? { lastError: undefined } : {}),
      state: "idle",
      runToken: undefined,
      dailyHistoryFrom,
      dayStartRerollToken: token,
      dayStartRerollTimeZone: timeZone,
      dayStartRerollRetryCount: undefined,
      dayStartRerollError: undefined,
      updatedAt: Date.now(),
    });
    await syncOnlinePosDashboardHealth(ctx, {
      ...syncStatus,
      ...(rerollFailed ? { lastError: undefined } : {}),
      state: "idle",
      dailyHistoryFrom,
      dayStartRerollToken: token,
    });
  } else {
    await ctx.db.insert("onlinePosSyncStatus", {
      organizationId,
      locationId,
      state: "idle",
      dailyHistoryFrom,
      dayStartRerollToken: token,
      dayStartRerollTimeZone: timeZone,
      updatedAt: Date.now(),
    });
    await syncOnlinePosDashboardHealth(ctx, {
      organizationId,
      locationId,
      state: "idle",
      dailyHistoryFrom,
      dayStartRerollToken: token,
    });
  }
  await ctx.scheduler.runAfter(
    0,
    internal.onlinePosSync.rerollLocationDayStarts,
    {
      organizationId,
      locationId,
      timeZone,
      token,
      phase: "orders",
      strategy: "delta",
    },
  );
  await ctx.scheduler.runAfter(0, internal.woltSync.rerollLocationDays, {
    organizationId,
    locationId,
    timeZone,
    cursor: null,
  });
}

export function requireTimeZone(value: string): string;
export function requireTimeZone(value: null | undefined): undefined;
export function requireTimeZone(
  value: string | null | undefined,
): string | undefined;
export function requireTimeZone(value: string | null | undefined) {
  if (!value) return undefined;
  const timeZone = value.trim();
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format();
  } catch {
    throw new ConvexError("Tidszonen er ugyldig");
  }
  return timeZone;
}

export async function resolveTimeZone(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  locationOrId?:
    | Id<"locations">
    | Pick<Doc<"locations">, "_id" | "organizationId" | "timeZone" | "marketId">,
) {
  if (locationOrId) {
    const location =
      typeof locationOrId === "string"
        ? await requireOrganizationLocation(ctx, organizationId, locationOrId)
        : locationOrId;
    if (location.organizationId !== organizationId) {
      throw new ConvexError("Lokationen blev ikke fundet");
    }
    if (location.timeZone) return location.timeZone;
    if (location.marketId) {
      const market = await ctx.db.get("markets", location.marketId);
      if (market?.organizationId === organizationId && market.timeZone) {
        return market.timeZone;
      }
    }
  }
  const settings = await ctx.db
    .query("organizationScheduleSettings")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .unique();
  return settings?.timeZone ?? DEFAULT_TIME_ZONE;
}

export async function resolveLocationTimeZones(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  locations: ReadonlyArray<Pick<Doc<"locations">, "_id" | "timeZone" | "marketId">>,
  options?: {
    marketsById?: ReadonlyMap<Id<"markets">, Doc<"markets">>;
    fallbackTimeZone?: string;
  },
) {
  const marketIds = [
    ...new Set(
      locations.flatMap((location) =>
        !location.timeZone &&
        location.marketId &&
        !options?.marketsById?.has(location.marketId)
          ? [location.marketId]
          : [],
      ),
    ),
  ];
  const needsFallback =
    options?.fallbackTimeZone === undefined &&
    locations.some((location) => !location.timeZone);
  const [settings, fetchedMarkets] = await Promise.all([
    needsFallback
      ? ctx.db
          .query("organizationScheduleSettings")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", organizationId),
          )
          .unique()
      : null,
    Promise.all(marketIds.map((marketId) => ctx.db.get("markets", marketId))),
  ]);
  const marketTimeZones = new Map<Id<"markets">, string>();
  if (options?.marketsById) {
    for (const [id, market] of options.marketsById) {
      if (market.organizationId === organizationId && market.timeZone) {
        marketTimeZones.set(id, market.timeZone);
      }
    }
  }
  for (const market of fetchedMarkets) {
    if (market?.organizationId === organizationId && market.timeZone) {
      marketTimeZones.set(market._id, market.timeZone);
    }
  }
  const fallback =
    options?.fallbackTimeZone ?? settings?.timeZone ?? DEFAULT_TIME_ZONE;
  return new Map(
    locations.map((location) => [
      location._id,
      location.timeZone ??
        (location.marketId ? marketTimeZones.get(location.marketId) : undefined) ??
        fallback,
    ]),
  );
}
