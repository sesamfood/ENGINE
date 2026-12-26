import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";

// Integration staleness is 26 hours, so updating lastSuccessAt at most every 6
// hours leaves 20 hours of headroom while eliminating routine sync churn on
// dashboard subscriptions.
export const DASHBOARD_HEALTH_SUCCESS_STEP_MS = 6 * 60 * 60 * 1_000;

export type OnlinePosDashboardHealthSnapshot = {
  hasError: boolean;
  lastSuccessAt: number | undefined;
  dailyHistoryFrom: number | undefined;
  rerollInProgress: boolean;
  productDailyFrom: number | undefined;
};

export type OnlinePosSyncStatusHealthSource = {
  organizationId: string;
  locationId: Id<"locations">;
  state: Doc<"onlinePosSyncStatus">["state"];
  lastError?: string;
  lastSuccessAt?: number;
  dailyHistoryFrom?: number;
  dayStartRerollToken?: string;
  productDailyFrom?: number;
};

export function dashboardHealthFromSyncStatus(
  status: Pick<
    OnlinePosSyncStatusHealthSource,
    | "state"
    | "lastError"
    | "lastSuccessAt"
    | "dailyHistoryFrom"
    | "dayStartRerollToken"
    | "productDailyFrom"
  >,
): OnlinePosDashboardHealthSnapshot {
  return {
    hasError: status.state === "error" || Boolean(status.lastError),
    lastSuccessAt: status.lastSuccessAt,
    dailyHistoryFrom: status.dailyHistoryFrom,
    rerollInProgress: Boolean(status.dayStartRerollToken),
    productDailyFrom: status.productDailyFrom,
  };
}

export async function syncOnlinePosDashboardHealth(
  ctx: MutationCtx,
  status: OnlinePosSyncStatusHealthSource,
): Promise<boolean> {
  const existing = await ctx.db
    .query("onlinePosDashboardHealth")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q
        .eq("organizationId", status.organizationId)
        .eq("locationId", status.locationId),
    )
    .unique();

  const desired = dashboardHealthFromSyncStatus(status);
  let lastSuccessAt = desired.lastSuccessAt;
  if (
    lastSuccessAt !== undefined &&
    existing?.lastSuccessAt !== undefined &&
    !existing.hasError &&
    !desired.hasError &&
    lastSuccessAt >= existing.lastSuccessAt &&
    lastSuccessAt - existing.lastSuccessAt < DASHBOARD_HEALTH_SUCCESS_STEP_MS
  ) {
    lastSuccessAt = existing.lastSuccessAt;
  }

  if (
    existing &&
    existing.hasError === desired.hasError &&
    existing.lastSuccessAt === lastSuccessAt &&
    existing.dailyHistoryFrom === desired.dailyHistoryFrom &&
    existing.rerollInProgress === desired.rerollInProgress &&
    existing.productDailyFrom === desired.productDailyFrom
  ) {
    return false;
  }

  const now = Date.now();
  if (existing) {
    await ctx.db.patch("onlinePosDashboardHealth", existing._id, {
      hasError: desired.hasError,
      lastSuccessAt,
      dailyHistoryFrom: desired.dailyHistoryFrom,
      rerollInProgress: desired.rerollInProgress,
      productDailyFrom: desired.productDailyFrom,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("onlinePosDashboardHealth", {
      organizationId: status.organizationId,
      locationId: status.locationId,
      hasError: desired.hasError,
      lastSuccessAt,
      dailyHistoryFrom: desired.dailyHistoryFrom,
      rerollInProgress: desired.rerollInProgress,
      productDailyFrom: desired.productDailyFrom,
      updatedAt: now,
    });
  }
  return true;
}
