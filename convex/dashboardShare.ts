import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { metricRegistry } from "../lib/dashboard/registry";
import { DEFAULT_COMPARISON_PERIOD } from "../lib/dashboard/types";
import { canBatchCustomMetric } from "../lib/dashboard/datasets";
import {
  dashboardConfigValidator,
  keyedMetricResultValidator,
  metricIdValidator,
  metricRequestValidator,
} from "./lib/dashboardValidators";
import {
  computeWithComparison,
  createMetricParamsResolver,
  queryMetricComputer,
  resolveBuiltinSalesSource,
  resolveDashboardRange,
} from "./lib/dashboardMetrics";
import { requestDashboardSummaryRebuild } from "./dashboardSummaries";
import {
  customMetricIsSensitive,
  executeCustomMetric,
  validateCustomMetricSpec,
} from "./lib/customMetricExecutor";
import { equalSecrets, hashDashboardPassword } from "./lib/dashboardShareCrypto";
import { rateLimiter } from "./lib/rateLimits";
import { getIntegrationState } from "./integrations/state";
import { combineDisabledFeatures, getEntitlements, getOrganizationDisabledFeatures } from "./lib/features";
import { customMetricAvailable, widgetAvailable } from "../integrations/dashboard";

const MAX_METRIC_BATCH = 6;

const unlockShareValidator = v.union(
  v.object({
    id: v.id("dashboardShares"),
    passwordHash: v.union(v.string(), v.null()),
    passwordSalt: v.union(v.string(), v.null()),
    unlockKey: v.string(),
    expiresAt: v.number(),
    revokedAt: v.union(v.number(), v.null()),
    requiresPassword: v.boolean(),
  }),
  v.null(),
);

function active(share: Doc<"dashboardShares">, now: number) {
  return !share.revokedAt && share.expiresAt > now;
}

export const expireShare = internalMutation({
  args: {
    shareId: v.id("dashboardShares"),
    expiresAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const share = await ctx.db.get("dashboardShares", args.shareId);
    if (share && !share.revokedAt && share.expiresAt === args.expiresAt) {
      await ctx.db.patch(share._id, { revokedAt: args.expiresAt });
    }
    return null;
  },
});

async function getShareOrganizationAccess(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
) {
  const [entitlements, organizationDisabled] = await Promise.all([
    getEntitlements(ctx, organizationId),
    getOrganizationDisabledFeatures(ctx, organizationId),
  ]);
  const disabledFeatures = combineDisabledFeatures(
    organizationDisabled,
    entitlements,
  );
  return {
    entitlements,
    disabledFeatures,
    available:
      entitlements?.status !== "suspended" &&
      !disabledFeatures.includes("dashboard"),
  };
}

// Shares stop working while the organization is suspended or Dashboard is off.
async function shareOrganizationAvailable(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
) {
  return (await getShareOrganizationAccess(ctx, organizationId)).available;
}

async function requireShare(
  ctx: QueryCtx | MutationCtx,
  token: string,
  accessKey: string,
) {
  const share = await ctx.db
    .query("dashboardShares")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique();
  if (
    !share ||
    !active(share, Date.now()) ||
    !equalSecrets(share.unlockKey, accessKey)
  ) {
    throw new ConvexError("Delingen er udløbet eller ikke tilgængelig");
  }
  const { entitlements, disabledFeatures, available } =
    await getShareOrganizationAccess(ctx, share.organizationId);
  if (!available) {
    throw new ConvexError("Delingen er udløbet eller ikke tilgængelig");
  }
  const integrations = await getIntegrationState(
    ctx,
    share.organizationId,
    entitlements,
  );
  return {
    ...share,
    widgets: share.widgets.filter((widget) => {
      if (!widgetAvailable(widget, integrations, disabledFeatures)) return false;
      if (widget.metric.kind !== "custom") return true;
      const snapshot = share.customMetricSnapshots.find((snapshot) => snapshot.id === widget.metric.id);
      return snapshot !== undefined && customMetricAvailable(snapshot.spec, integrations, disabledFeatures);
    }),
  };
}

export const getPublicMeta = query({
  args: { token: v.string() },
  returns: v.union(
    v.object({
      name: v.string(),
      requiresPassword: v.boolean(),
      expiresAt: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, args): Promise<{
    name: string;
    requiresPassword: boolean;
    expiresAt: number;
  } | null> => {
    const share = await ctx.db
      .query("dashboardShares")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();
    if (
      !share ||
      !active(share, Date.now()) ||
      !(await shareOrganizationAvailable(ctx, share.organizationId))
    ) {
      return null;
    }
    const requiresPassword =
      Boolean(share.passwordHash) ||
      share.widgets.some(
        (widget) =>
          widget.metric.kind === "custom"
            ? customMetricIsSensitive(
                share.customMetricSnapshots.find(
                  (snapshot) => snapshot.id === widget.metric.id,
                )!.spec,
              )
            : metricRegistry[widget.metric.id]?.sensitive,
      );
    return {
      name: share.name,
      requiresPassword,
      expiresAt: share.expiresAt,
    };
  },
});

export const getShareForUnlock = internalQuery({
  args: { token: v.string() },
  returns: unlockShareValidator,
  handler: async (ctx, args) => {
    const share = await ctx.db
      .query("dashboardShares")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();
    return share
      ? {
          id: share._id,
          passwordHash: share.passwordHash ?? null,
          passwordSalt: share.passwordSalt ?? null,
          unlockKey: share.unlockKey,
          expiresAt: share.expiresAt,
          revokedAt: share.revokedAt ?? null,
          requiresPassword: Boolean(share.passwordHash) ||
            share.widgets.some(
        (widget) =>
          widget.metric.kind === "custom"
            ? customMetricIsSensitive(
                share.customMetricSnapshots.find(
                  (snapshot) => snapshot.id === widget.metric.id,
                )!.spec,
              )
            : metricRegistry[widget.metric.id]?.sensitive,
            ),
        }
      : null;
  },
});

export const recordShareView = internalMutation({
  args: { shareId: v.id("dashboardShares") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const share = await ctx.db.get("dashboardShares", args.shareId);
    if (share) await ctx.db.patch(share._id, { lastViewedAt: Date.now() });
    return null;
  },
});

export const unlock = action({
  args: { token: v.string(), password: v.string() },
  returns: v.object({ unlockKey: v.string() }),
  handler: async (ctx, args): Promise<{ unlockKey: string }> => {
    const limit = await rateLimiter.limit(ctx, "dashboardShareUnlock", {
      key: args.token,
    });
    if (!limit.ok) {
      throw new ConvexError("For mange forsøg. Vent et øjeblik og prøv igen");
    }
    const share: {
      id: Id<"dashboardShares">;
      passwordHash: string | null;
      passwordSalt: string | null;
      unlockKey: string;
      expiresAt: number;
      revokedAt: number | null;
      requiresPassword: boolean;
    } | null = await ctx.runQuery(internal.dashboardShare.getShareForUnlock, {
      token: args.token,
    });
    if (!share || share.revokedAt || share.expiresAt <= Date.now()) {
      throw new ConvexError("Delingen er udløbet eller ikke tilgængelig");
    }
    if (share.requiresPassword) {
      if (!share.passwordHash || !share.passwordSalt) {
        // Legacy passwordless share that now includes admin-only metrics.
        throw new ConvexError(
          "Denne deling kræver en adgangskode. Opret et nyt delingslink",
        );
      }
      const hash = await hashDashboardPassword(args.password, share.passwordSalt);
      if (!equalSecrets(hash, share.passwordHash)) {
        throw new ConvexError("Adgangskoden er forkert");
      }
    }
    await ctx.runMutation(internal.dashboardShare.recordShareView, {
      shareId: share.id,
    });
    return { unlockKey: share.unlockKey };
  },
});

export const getSharedConfig = query({
  args: { token: v.string(), accessKey: v.string() },
  returns: dashboardConfigValidator,
  handler: async (ctx, args) => {
    const share = await requireShare(ctx, args.token, args.accessKey);
    return {
      widgets: share.widgets,
      scope: share.scope,
      range: share.range,
      updatedAt: share._creationTime,
    };
  },
});

export const requestSummaryRebuild = mutation({
  args: {
    token: v.string(),
    accessKey: v.string(),
    metricIds: v.array(metricIdValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const share = await requireShare(ctx, args.token, args.accessKey);
    const sharedMetricIds = new Set(
      share.widgets.flatMap((widget) =>
        widget.metric.kind === "builtin" ? [widget.metric.id] : [],
      ),
    );
    if (args.metricIds.some((metricId) => !sharedMetricIds.has(metricId))) {
      throw new ConvexError("Målingen er ikke en del af delingen");
    }
    await requestDashboardSummaryRebuild(
      ctx,
      share.organizationId,
      args.metricIds,
    );
    return null;
  },
});

export const getSharedMetrics = query({
  args: {
    token: v.string(),
    accessKey: v.string(),
    widgets: v.array(metricRequestValidator),
    now: v.number(),
  },
  returns: v.array(keyedMetricResultValidator),
  handler: async (ctx, args) => {
    const share = await requireShare(ctx, args.token, args.accessKey);
    if (
      args.widgets.length > MAX_METRIC_BATCH ||
      new Set(args.widgets.map((widget) => widget.key)).size !==
        args.widgets.length
    ) {
      throw new ConvexError("Widgetgruppen er ugyldig");
    }
    for (const requested of args.widgets) {
      const widget = share.widgets.find(
        (candidate) =>
          candidate.key === requested.key &&
          candidate.metric.kind === requested.metric.kind &&
          candidate.metric.id === requested.metric.id &&
          candidate.visualization === requested.visualization,
      );
      if (!widget) {
        throw new ConvexError("Målingen er ikke en del af delingen");
      }
      if (requested.range !== widget.range) {
        throw new ConvexError("Perioden matcher ikke delingen");
      }
      if (requested.metric.kind === "custom") {
        if (requested.salesSource !== undefined) {
          throw new ConvexError("Salgskilden kan kun bruges på salgsmålinger");
        }
        const snapshot = share.customMetricSnapshots.find(
          (candidate) => candidate.id === requested.metric.id,
        );
        if (
          !snapshot ||
          (customMetricIsSensitive(snapshot.spec) && !share.passwordHash) ||
          (requested.visualization === "donut" &&
            (snapshot.spec.kind === "ratio" || !snapshot.spec.dimension))
        ) {
          throw new ConvexError("Målingen er ikke en del af delingen");
        }
        validateCustomMetricSpec(snapshot.spec, share.granularity ?? "detail");
      } else {
        const definition = metricRegistry[requested.metric.id];
        if (
          definition.shareable === false ||
          (definition.sensitive && !share.passwordHash)
        ) {
          throw new ConvexError("Målingen er ikke en del af delingen");
        }
        const savedSalesSource = resolveBuiltinSalesSource(
          requested.metric.id,
          widget.options?.salesSource,
        );
        if (
          requested.salesSource !== undefined &&
          requested.salesSource !== savedSalesSource
        ) {
          throw new ConvexError("Salgskilden matcher ikke delingen");
        }
      }
    }
    const resolveParams = createMetricParamsResolver(
      ctx,
      share.organizationId,
      share.scope,
      args.now,
      undefined,
      {
        granularity: share.granularity ?? "detail",
        anonymousSeed: share.token,
        salesDetailAllowed: share.salesDetailAllowed ?? true,
      },
    );
    const customBatch = args.widgets.flatMap((widget) =>
      widget.metric.kind === "custom"
        ? [{
            widget,
            spec: share.customMetricSnapshots.find(
              (snapshot) => snapshot.id === widget.metric.id,
            )!.spec,
          }]
        : [],
    );
    const firstCustom = customBatch[0];
    if (firstCustom && args.widgets.length > 1) {
      if (
        customBatch.length !== args.widgets.length ||
        customBatch.some(({ spec }) => !canBatchCustomMetric(spec))
      ) {
        throw new ConvexError("Widgetgruppen er ugyldig");
      }
      const params = await resolveParams(
        firstCustom.widget.range ? { preset: firstCustom.widget.range } : share.range,
      );
      for (const { widget } of customBatch) {
        const range = resolveDashboardRange(
          widget.range ? { preset: widget.range } : share.range,
          params.timeZone,
          args.now,
        );
        if (range.from !== params.from || range.to !== params.to) {
          throw new ConvexError("Widgetgruppen er ugyldig");
        }
      }
      const results = await Promise.all(
        customBatch.map(async ({ widget, spec }) => {
          const savedWidget = share.widgets.find((candidate) => candidate.key === widget.key)!;
          return {
            key: widget.key,
            result: await computeWithComparison(
              params,
              savedWidget.comparison ?? share.comparison ?? DEFAULT_COMPARISON_PERIOD,
              (comparisonParams) => executeCustomMetric(ctx, spec, comparisonParams),
              { hasDynamicSeriesKeys: Boolean(spec.dimension) },
            ),
          };
        }),
      );
      return results;
    }
    return await Promise.all(
      args.widgets.map(async (widget) => {
        const savedWidget = share.widgets.find(
          (candidate) => candidate.key === widget.key,
        )!;
        const params = await resolveParams(
          savedWidget.range ? { preset: savedWidget.range } : share.range,
        );
        const savedSalesSource =
          widget.metric.kind === "builtin"
            ? resolveBuiltinSalesSource(widget.metric.id, savedWidget.options?.salesSource)
            : undefined;
        const customSpec =
          widget.metric.kind === "custom"
            ? share.customMetricSnapshots.find(
                (snapshot) => snapshot.id === widget.metric.id,
              )!.spec
            : null;
        return {
          key: widget.key,
          result: await computeWithComparison(
            savedSalesSource ? { ...params, salesSource: savedSalesSource } : params,
            savedWidget.comparison ?? share.comparison ?? DEFAULT_COMPARISON_PERIOD,
            (comparisonParams) =>
              widget.metric.kind === "builtin"
                ? queryMetricComputer(widget.metric.id)(ctx, comparisonParams)
                : executeCustomMetric(ctx, customSpec!, comparisonParams),
            {
              hasDynamicSeriesKeys: Boolean(customSpec?.dimension),
              comparable:
                widget.metric.kind !== "builtin" ||
                (widget.metric.id !== "headcountToday" &&
                  widget.metric.id !== "predictedSalesRevenue"),
            },
          ),
        };
      }),
    );
  },
});
