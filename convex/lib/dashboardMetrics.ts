import { getOnlinePosOrganizationSettings } from "../integrations/onlinepos/lib/connections";
import {
  dashboardHealthFromSyncStatus,
  type OnlinePosDashboardHealthSnapshot,
} from "../integrations/onlinepos/lib/dashboardHealth";
import { dateKey, addDays, daysBetween, zonedStart, DEFAULT_TIME_ZONE } from "../../lib/date";
export { dateKey, zonedStart } from "../../lib/date";
import { ConvexError } from "convex/values";
import { resolveLocationTimeZones } from "./timeZone";
import { splitPaymentTypes } from "./salesRollup";
import { getForecastOpeningHours } from "./forecastOpeningHours";
import { usesGoogleForecastLocation } from "./forecastValidators";
import { FORECAST_MODEL_VERSION } from "../../lib/sales-forecast";
import {
  DEFAULT_CURRENCY,
  type ComparisonPeriod,
  type DashboardRange,
  type DashboardScope,
  type MetricId,
  type MetricResult,
  type MetricUnit,
  type SalesSource,
  salesSourcePaymentType,
  salesSources,
} from "../../lib/dashboard/types";
import type { DataGranularity } from "../../lib/auth-permissions";
import {
  defaultSalesSource,
  metricRegistry,
  supportsSalesSource,
  type MetricSource,
} from "../../lib/dashboard/registry";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  DASHBOARD_SUMMARY_VERSION,
  type SummarySource,
} from "./dashboardSummaries";

const MAX_ROWS = 5_000;
const MAX_SUMMARY_ROWS_PER_SOURCE = MAX_ROWS;
const MAX_SCOPE_LOCATIONS = 200;
const MAX_TRANSFER_DETAILS = 500;
const LOCATION_BATCH_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1_000;
const INTEGRATION_FRESHNESS_INTERVAL_MS = 26 * 60 * 60 * 1_000;

type SummaryTimedRow = {
  timestamp: number;
  locationId: Id<"locations">;
  counterpartLocationId: Id<"locations"> | null;
  count: number;
  value: number;
};

type SummaryRowsResult = {
  rows: SummaryTimedRow[];
  truncated: boolean;
};

export type DashboardLocation = {
  id: Id<"locations">;
  name: string;
  currency: string;
};

export type DashboardComparisonGroup = {
  key: string;
  label: string;
  locationIds: readonly Id<"locations">[];
};

export type DashboardMetricParams = {
  organizationId: string;
  locations: DashboardLocation[];
  scopeSelectsAllLocations: boolean;
  canUseOrganizationSummaryRange: boolean;
  compare: boolean;
  comparisonGroups?: DashboardComparisonGroup[];
  anonymousLocations?: DashboardLocation[];
  anonymousComparisonGroups?: DashboardComparisonGroup[];
  scopeTruncated?: boolean;
  anonymousScopeTruncated?: boolean;
  accessGranularity: DataGranularity;
  salesDetailAllowed: boolean;
  anonymousSeed: string;
  ownLocationIds: ReadonlySet<Id<"locations">> | null;
  from: number;
  to: number;
  previousFrom: number;
  previousTo: number;
  granularity: "day";
  timeZone: string;
  now: number;
  cache: Map<string, Promise<unknown>>;
  sharedCache?: Map<string, Promise<unknown>>;
  skipFreshness?: boolean;
  skipBreakdown?: boolean;
  salesSource?: SalesSource;
};

type MetricComputer = (
  ctx: QueryCtx,
  params: DashboardMetricParams,
) => Promise<MetricResult>;

type ExternalMetricComputer = { kind: "external"; provider: "googleMaps" | "monthlyReport" };

export function queryMetricComputer(metricId: MetricId): MetricComputer {
  const computer = dashboardMetricComputers[metricId];
  if (typeof computer !== "function") {
    throw new ConvexError("Denne måling skal hentes via sin datakilde");
  }
  return computer;
}

export function salesSourceProviders(source: SalesSource): MetricSource[] {
  if (source === "combined") return ["onlinepos", "wolt"];
  return [source === "wolt" ? "wolt" : "onlinepos"];
}

export function resolveBuiltinSalesSource(
  metricId: MetricId,
  requested?: SalesSource,
): SalesSource | undefined {
  if (
    requested !== undefined &&
    !salesSources.some((source) => source === requested) &&
    !salesSourcePaymentType(requested)
  ) {
    throw new ConvexError("Ukendt salgskilde");
  }
  if (supportsSalesSource(metricId)) return requested ?? defaultSalesSource(metricId);
  if (metricId === "woltCancellationRate") {
    if (requested !== undefined && requested !== "wolt") {
      throw new ConvexError("Wolt-annulleringsrate kan kun bruge Wolt");
    }
    return "wolt";
  }
  if (requested !== undefined) {
    throw new ConvexError("Salgskilden kan kun bruges på salgsmålinger");
  }
  return undefined;
}

type TimedValue = {
  timestamp: number;
  locationId: Id<"locations">;
  value: number;
};

function validDate(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return (
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  );
}

export function resolveDashboardRange(
  range: DashboardRange,
  timeZone: string | undefined,
  now: number,
) {
  timeZone ??= DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format(now);
  } catch {
    timeZone = DEFAULT_TIME_ZONE;
  }

  const today = dateKey(now, timeZone);
  let fromDate = today;
  let toDate = today;
  if (range.preset === "yesterday") {
    fromDate = addDays(today, -1);
    toDate = fromDate;
  } else if (range.preset === "7days") {
    fromDate = addDays(today, -6);
  } else if (range.preset === "30days") {
    fromDate = addDays(today, -29);
  } else if (range.preset === "thisMonth") {
    fromDate = `${today.slice(0, 8)}01`;
  } else if (range.preset === "week") {
    // Weeks start on Monday.
    fromDate = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  } else if (range.preset === "month") {
    fromDate = `${today.slice(0, 8)}01`;
  } else if (range.preset === "custom") {
    if (
      !validDate(range.from) ||
      !validDate(range.to) ||
      range.from! > range.to!
    ) {
      throw new ConvexError("Vælg en gyldig periode");
    }
    fromDate = range.from!;
    toDate = range.to!;
  }

  const from = zonedStart(fromDate, timeZone);
  const to = zonedStart(addDays(toDate, 1), timeZone);
  const dayCount = daysBetween(fromDate, toDate) + 1;
  if (dayCount > 366) {
    throw new ConvexError("Overbliksperioden må højst være ét år");
  }
  return {
    from,
    to,
    previousFrom: zonedStart(addDays(fromDate, -dayCount), timeZone),
    previousTo: from,
    timeZone,
  };
}

type ResolvedMetricScope = {
  organizationId: string;
  locations: DashboardLocation[];
  scopeSelectsAllLocations: boolean;
  canUseOrganizationSummaryRange: boolean;
  compare: boolean;
  comparisonGroups?: DashboardComparisonGroup[];
  anonymousLocations?: DashboardLocation[];
  anonymousComparisonGroups?: DashboardComparisonGroup[];
  scopeTruncated?: boolean;
  anonymousScopeTruncated?: boolean;
  accessGranularity: DataGranularity;
  salesDetailAllowed: boolean;
  anonymousSeed: string;
  ownLocationIds: ReadonlySet<Id<"locations">> | null;
  scheduleTimeZone: string | undefined;
};

async function resolveMetricScope(
  ctx: QueryCtx,
  organizationId: string,
  scope: DashboardScope,
  allowedLocationScope?: { all: boolean; ids: ReadonlySet<Id<"locations">> },
  access?: {
    granularity: DataGranularity;
    anonymousSeed: string;
    salesDetailAllowed?: boolean;
  },
): Promise<ResolvedMetricScope> {
  const anonymousAccess = access?.granularity === "anonymous";
  const widenAnonymousScope =
    anonymousAccess && scope.locationIds === null && scope.level !== "location";
  const uniqueRequestedIds =
    scope.locationIds === null ? null : [...new Set(scope.locationIds)];
  const parentIdInRequested =
    scope.level === "location" &&
    Boolean(scope.parentId) &&
    uniqueRequestedIds !== null &&
    uniqueRequestedIds.includes(scope.parentId as Id<"locations">);

  const [
    requestedLocations,
    scheduleSettings,
    parentMarket,
    parentOperator,
    parentLocation,
    scopedCandidates,
  ] = await Promise.all([
    uniqueRequestedIds === null
      ? null
      : Promise.all(
          uniqueRequestedIds.map((locationId) =>
            ctx.db.get("locations", locationId),
          ),
        ),
    ctx.db
      .query("organizationScheduleSettings")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique(),
    scope.level === "market" && scope.parentId
      ? ctx.db.get("markets", scope.parentId as Id<"markets">)
      : null,
    scope.level === "operator" && scope.parentId
      ? ctx.db.get("operators", scope.parentId as Id<"operators">)
      : null,
    scope.level === "location" && scope.parentId && !parentIdInRequested
      ? ctx.db.get("locations", scope.parentId as Id<"locations">)
      : null,
    scope.level === "market" && scope.parentId
      ? ctx.db
          .query("locations")
          .withIndex("by_organizationId_and_marketId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("marketId", scope.parentId as Id<"markets">),
          )
          .take(MAX_SCOPE_LOCATIONS + 1)
      : scope.level === "operator" && scope.parentId
        ? ctx.db
            .query("locations")
            .withIndex("by_organizationId_and_operatorId", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("operatorId", scope.parentId as Id<"operators">),
            )
            .take(MAX_SCOPE_LOCATIONS + 1)
        : scope.level === "location" && scope.parentId
          ? null
          : uniqueRequestedIds !== null
            ? null
            : allowedLocationScope &&
                !allowedLocationScope.all &&
                !widenAnonymousScope
              ? Promise.all(
                  [...allowedLocationScope.ids]
                    .slice(0, MAX_SCOPE_LOCATIONS + 1)
                    .map((locationId) => ctx.db.get("locations", locationId)),
                )
              : ctx.db
                  .query("locations")
                  .withIndex("by_organizationId_and_normalizedName", (q) =>
                    q.eq("organizationId", organizationId),
                  )
                  .take(MAX_SCOPE_LOCATIONS + 1),
  ]);

  if (
    requestedLocations?.some(
      (location) => !location || location.organizationId !== organizationId,
    )
  ) {
    throw new ConvexError("Lokationen blev ikke fundet");
  }
  const requestedRows =
    requestedLocations?.filter(
      (location): location is NonNullable<typeof location> => Boolean(location),
    ) ?? null;

  let candidateLocations: Doc<"locations">[];
  let validatedParentMarket: Doc<"markets"> | null = null;
  if (scope.level === "market") {
    if (!scope.parentId) throw new ConvexError("Vælg et marked");
    if (!parentMarket || parentMarket.organizationId !== organizationId) {
      throw new ConvexError("Markedet blev ikke fundet");
    }
    validatedParentMarket = parentMarket;
    candidateLocations = (scopedCandidates ?? []).filter(
      (location): location is NonNullable<typeof location> => Boolean(location),
    );
  } else if (scope.level === "operator") {
    if (!scope.parentId) throw new ConvexError("Vælg en operatør");
    if (!parentOperator || parentOperator.organizationId !== organizationId) {
      throw new ConvexError("Operatøren blev ikke fundet");
    }
    candidateLocations = (scopedCandidates ?? []).filter(
      (location): location is NonNullable<typeof location> => Boolean(location),
    );
  } else if (scope.level === "location" && scope.parentId) {
    const location = parentIdInRequested
      ? (requestedRows?.find((row) => row._id === scope.parentId) ?? null)
      : parentLocation;
    if (!location || location.organizationId !== organizationId) {
      throw new ConvexError("Lokationen blev ikke fundet");
    }
    candidateLocations = [location];
  } else if (requestedRows) {
    candidateLocations = requestedRows;
  } else {
    candidateLocations = (scopedCandidates ?? []).filter(
      (location): location is NonNullable<typeof location> =>
        Boolean(location && location.organizationId === organizationId),
    );
  }
  const lookupLocations = [
    ...new Map(
      [...candidateLocations, ...(requestedRows ?? [])].map((location) => [
        location._id,
        location,
      ]),
    ).values(),
  ];

  const needMarketNames = scope.level === "organization";
  const marketIds = [
    ...new Set(
      lookupLocations.flatMap((location) =>
        location.marketId &&
        location.marketId !== validatedParentMarket?._id &&
        (needMarketNames || !location.currency)
          ? [location.marketId]
          : [],
      ),
    ),
  ];
  const needOperators = scope.level === "market" && Boolean(scope.parentId);
  const operatorIds = needOperators
    ? [
        ...new Set(
          lookupLocations.flatMap((location) =>
            location.operatorId ? [location.operatorId] : [],
          ),
        ),
      ]
    : [];

  const [markets, operators] = await Promise.all([
    marketIds.length
      ? Promise.all(marketIds.map((marketId) => ctx.db.get("markets", marketId)))
      : [],
    operatorIds.length
      ? Promise.all(
          operatorIds.map((operatorId) => ctx.db.get("operators", operatorId)),
        )
      : [],
  ]);

  const marketById = new Map<Id<"markets">, Doc<"markets">>(
    markets.flatMap((market) =>
      market?.organizationId === organizationId
        ? [[market._id, market] as const]
        : [],
    ),
  );
  if (validatedParentMarket) {
    marketById.set(validatedParentMarket._id, validatedParentMarket);
  }

  const operatorById = new Map(
    operators.flatMap((operator) =>
      operator?.organizationId === organizationId
        ? [[operator._id, operator] as const]
        : [],
    ),
  );

  const byId = new Map(
    lookupLocations.map((location) => [location._id, location]),
  );
  const candidateIds = new Set(
    candidateLocations.map((location) => location._id),
  );
  if (
    scope.locationIds !== null &&
    scope.locationIds.some((locationId) => !candidateIds.has(locationId))
  ) {
    throw new ConvexError("Lokationsvalget indeholder en ugyldig lokation");
  }
  const hasAccess = (locationId: Id<"locations">) =>
    !allowedLocationScope ||
    allowedLocationScope.all ||
    allowedLocationScope.ids.has(locationId);
  if (scope.locationIds?.some((locationId) => !hasAccess(locationId))) {
    throw new ConvexError("Du har ikke adgang til en eller flere lokationer");
  }
  const shownOnDashboards = (locationId: Id<"locations">) =>
    !byId.get(locationId)?.hiddenFromDashboards;
  const selectedIds = (
    scope.locationIds === null
      ? candidateLocations
          .filter((location) => hasAccess(location._id))
          .map((location) => location._id)
      : [...new Set(scope.locationIds)]
  ).filter(shownOnDashboards);
  const anonymousExpansion = widenAnonymousScope && selectedIds.length > 0;
  const anonymousSelectedIds = anonymousExpansion
    ? candidateLocations
        .map((location) => location._id)
        .filter(shownOnDashboards)
    : selectedIds;
  const scopeTruncated =
    selectedIds.length > MAX_SCOPE_LOCATIONS;
  const anonymousScopeTruncated =
    anonymousExpansion && anonymousSelectedIds.length > MAX_SCOPE_LOCATIONS;
  const resolvedIds = selectedIds.slice(0, MAX_SCOPE_LOCATIONS);
  const anonymousResolvedIds = anonymousSelectedIds.slice(
    0,
    MAX_SCOPE_LOCATIONS,
  );
  const dashboardLocationsFor = (
    ids: readonly Id<"locations">[],
  ): DashboardLocation[] =>
    ids.flatMap((id) => {
      const location = byId.get(id);
      if (!location) return [];
      const marketCurrency = location.marketId
        ? marketById.get(location.marketId)?.currency
        : undefined;
      return [
        {
          id: location._id,
          name: location.name,
          currency: location.currency || marketCurrency || DEFAULT_CURRENCY,
        },
      ];
    });
  const locations = dashboardLocationsFor(resolvedIds);
  const anonymousLocations = anonymousExpansion
    ? dashboardLocationsFor(anonymousResolvedIds)
    : undefined;

  const comparisonGroupsFor = (
    ids: readonly Id<"locations">[],
    rows: DashboardLocation[],
  ): DashboardComparisonGroup[] | undefined => {
    if (scope.level === "organization") {
      const byMarket = new Map<string, DashboardComparisonGroup>();
      for (const location of ids.flatMap((id) => byId.get(id) ?? [])) {
        const key = location.marketId ?? "unassigned-market";
        const group = byMarket.get(key) ?? {
          key,
          label: location.marketId
            ? (marketById.get(location.marketId)?.name ?? "Ukendt marked")
            : "Uden marked",
          locationIds: [],
        };
        byMarket.set(key, {
          ...group,
          locationIds: [...group.locationIds, location._id],
        });
      }
      return [...byMarket.values()];
    }
    if (scope.level === "market" && scope.parentId) {
      const byOperator = new Map<string, DashboardComparisonGroup>();
      for (const location of ids.flatMap((id) => byId.get(id) ?? [])) {
        const key = location.operatorId ?? "unassigned-operator";
        const group = byOperator.get(key) ?? {
          key,
          label: location.operatorId
            ? (operatorById.get(location.operatorId)?.name ??
              "Ukendt operatør")
            : "Uden operatør",
          locationIds: [],
        };
        byOperator.set(key, {
          ...group,
          locationIds: [...group.locationIds, location._id],
        });
      }
      return [...byOperator.values()];
    }
    if (scope.level === "operator" && scope.parentId) {
      return rows.map((location) => ({
        key: location.id,
        label: location.name,
        locationIds: [location.id],
      }));
    }
    if (scope.level === "location") {
      return rows.map((location) => ({
        key: location.id,
        label: location.name,
        locationIds: [location.id],
      }));
    }
    return undefined;
  };
  const comparisonGroups = comparisonGroupsFor(resolvedIds, locations);
  const anonymousComparisonGroups = anonymousLocations
    ? comparisonGroupsFor(anonymousResolvedIds, anonymousLocations)
    : undefined;

  return {
    organizationId,
    locations,
    scopeSelectsAllLocations: scope.locationIds === null,
    canUseOrganizationSummaryRange:
      (scope.level === undefined || scope.level === "organization") &&
      scope.locationIds === null &&
      (!allowedLocationScope || allowedLocationScope.all) &&
      !scopeTruncated,
    compare: scope.mode === "compare" && locations.length >= 2,
    comparisonGroups,
    anonymousLocations,
    anonymousComparisonGroups,
    anonymousScopeTruncated: anonymousScopeTruncated || undefined,
    scopeTruncated:
      scopeTruncated || undefined,
    accessGranularity: access?.granularity ?? "detail",
    salesDetailAllowed: access?.salesDetailAllowed ?? true,
    anonymousSeed: access?.anonymousSeed ?? "shared-dashboard",
    ownLocationIds:
      anonymousAccess && !allowedLocationScope
        ? new Set<Id<"locations">>()
        : allowedLocationScope?.all
          ? null
          : (allowedLocationScope?.ids ?? null),
    scheduleTimeZone: scheduleSettings?.timeZone,
  };
}

function buildMetricParams(
  resolved: ResolvedMetricScope,
  range: DashboardRange,
  now: number,
  sharedCache: Map<string, Promise<unknown>>,
): DashboardMetricParams {
  const { scheduleTimeZone, ...rest } = resolved;
  return {
    ...rest,
    granularity: "day" as const,
    now,
    cache: new Map<string, Promise<unknown>>(),
    sharedCache,
    ...resolveDashboardRange(range, scheduleTimeZone, now),
  };
}

export async function resolveMetricParams(
  ctx: QueryCtx,
  organizationId: string,
  scope: DashboardScope,
  range: DashboardRange,
  now: number,
  allowedLocationScope?: { all: boolean; ids: ReadonlySet<Id<"locations">> },
  access?: {
    granularity: DataGranularity;
    anonymousSeed: string;
    salesDetailAllowed?: boolean;
  },
) {
  if (!Number.isFinite(now)) throw new ConvexError("Tidspunktet er ugyldigt");
  const resolved = await resolveMetricScope(
    ctx,
    organizationId,
    scope,
    allowedLocationScope,
    access,
  );
  return buildMetricParams(
    resolved,
    range,
    now,
    new Map<string, Promise<unknown>>(),
  );
}

export function createMetricParamsResolver(
  ctx: QueryCtx,
  organizationId: string,
  scope: DashboardScope,
  now: number,
  allowedLocationScope:
    | {
        all: boolean;
        ids: ReadonlySet<Id<"locations">>;
      }
    | undefined,
  access: {
    granularity: DataGranularity;
    anonymousSeed: string;
    salesDetailAllowed?: boolean;
  },
) {
  const paramsByRange = new Map<string, Promise<DashboardMetricParams>>();
  const sharedCache = new Map<string, Promise<unknown>>();
  let resolvedScope: Promise<ResolvedMetricScope> | null = null;
  return (range: DashboardRange) => {
    const key = `${range.preset}:${range.from ?? ""}:${range.to ?? ""}`;
    const existing = paramsByRange.get(key);
    if (existing) return existing;
    const params = (async () => {
      if (!Number.isFinite(now)) throw new ConvexError("Tidspunktet er ugyldigt");
      if (!resolvedScope) {
        resolvedScope = resolveMetricScope(
          ctx,
          organizationId,
          scope,
          allowedLocationScope,
          access,
        );
      }
      return buildMetricParams(await resolvedScope, range, now, sharedCache);
    })();
    paramsByRange.set(key, params);
    return params;
  };
}

const lastYearCaches = new WeakMap<DashboardMetricParams["cache"], DashboardMetricParams["cache"]>();
const previousPeriodCaches = new WeakMap<DashboardMetricParams["cache"], DashboardMetricParams["cache"]>();

function subCache(
  store: WeakMap<DashboardMetricParams["cache"], DashboardMetricParams["cache"]>,
  base: DashboardMetricParams["cache"],
) {
  let cache = store.get(base);
  if (!cache) {
    cache = new Map();
    store.set(base, cache);
  }
  return cache;
}

// Same weekdays last year: 52 weeks back. Falls back to the previous period when last year has no data.
export async function computeWithComparison(
  params: DashboardMetricParams,
  comparison: ComparisonPeriod,
  compute: (params: DashboardMetricParams) => Promise<MetricResult>,
  options?: { hasDynamicSeriesKeys?: boolean; comparable?: boolean },
): Promise<MetricResult> {
  if (comparison === "previousPeriod" || options?.comparable === false) {
    const current = await compute(params);
    return { ...current, comparison: "previousPeriod" };
  }
  // Compute only the current period first so we avoid reading previousPeriod
  // whenever lastYear has data (the common path for default lastYear comparison).
  const current = await compute({
    ...params,
    previousFrom: params.from,
    previousTo: params.from,
  });
  if (current.emptyMessage !== undefined) {
    return { ...current, comparison: "previousPeriod" };
  }
  const shift = (time: number) =>
    zonedStart(addDays(dateKey(time, params.timeZone), -364), params.timeZone);
  const from = shift(params.from);
  const to = shift(params.to);
  const lastYear = await compute({
    ...params,
    from,
    to,
    previousFrom: from,
    previousTo: from,
    cache: subCache(lastYearCaches, params.cache),
    sharedCache: params.sharedCache ?? params.cache,
    skipFreshness: true,
    skipBreakdown: true,
  }).catch(() => null);
  if (
    lastYear &&
    lastYear.emptyMessage === undefined &&
    !lastYear.series.every((series) => series.total === 0)
  ) {
    const lastYearByKey = new Map(lastYear.series.map((series) => [series.key, series]));
    const unshift = (time: number) =>
      zonedStart(addDays(dateKey(time, params.timeZone), 364), params.timeZone);
    return {
      ...current,
      series: current.series.map((series) => {
        const previous = lastYearByKey.get(series.key);
        return {
          ...series,
          previousTotal: previous?.total ?? null,
          ...(previous
            ? { previousPoints: previous.points.map((point) => ({ t: unshift(point.t), value: point.value })) }
            : {}),
        };
      }),
      ...(current.headlinePrevious !== undefined
        ? { headlinePrevious: lastYear.headlineTotal ?? null }
        : {}),
      comparison: "lastYear",
    };
  }
  // Last year had no data: fall back to previousPeriod.
  if (options?.hasDynamicSeriesKeys) {
    const fallback = await compute(params);
    return { ...fallback, comparison: "previousPeriod" };
  }
  const previousPeriod = await compute({
    ...params,
    from: params.previousFrom,
    to: params.previousTo,
    previousFrom: params.previousFrom,
    previousTo: params.previousFrom,
    cache: subCache(previousPeriodCaches, params.cache),
    sharedCache: params.sharedCache ?? params.cache,
    skipFreshness: true,
    skipBreakdown: true,
  }).catch(() => null);
  if (!previousPeriod || previousPeriod.emptyMessage !== undefined) {
    return {
      ...current,
      series: current.series.map((series) => ({ ...series, previousTotal: null })),
      ...(current.headlinePrevious !== undefined ? { headlinePrevious: null } : {}),
      comparison: "previousPeriod",
    };
  }
  const previousByKey = new Map(previousPeriod.series.map((series) => [series.key, series]));
  return {
    ...current,
    series: current.series.map((series) => {
      const previous = previousByKey.get(series.key);
      return {
        ...series,
        previousTotal: previous?.total ?? null,
      };
    }),
    ...(current.headlinePrevious !== undefined
      ? { headlinePrevious: previousPeriod.headlineTotal ?? null }
      : {}),
    truncated: current.truncated || previousPeriod.truncated || undefined,
    comparison: "previousPeriod",
  };
}

export function cached<T>(
  params: DashboardMetricParams,
  key: string,
  load: () => Promise<T>,
) {
  const existing = params.cache.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const result = load();
  params.cache.set(key, result);
  return result;
}

export function cachedShared<T>(
  params: DashboardMetricParams,
  key: string,
  load: () => Promise<T>,
) {
  const store = params.sharedCache ?? params.cache;
  const existing = store.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const result = load();
  store.set(key, result);
  return result;
}

export async function getOnlinePosSyncStatus(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  cache?: Map<string, Promise<unknown>>,
): Promise<Doc<"onlinePosSyncStatus"> | null> {
  const load = () =>
    ctx.db
      .query("onlinePosSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .unique();
  if (!cache) return await load();
  const key = `onlinepos-sync-status:${organizationId}:${locationId}`;
  const existing = cache.get(key) as
    | Promise<Doc<"onlinePosSyncStatus"> | null>
    | undefined;
  if (existing) return await existing;
  const promise = load();
  cache.set(key, promise);
  return await promise;
}

export async function getOnlinePosDashboardHealth(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  cache?: Map<string, Promise<unknown>>,
): Promise<OnlinePosDashboardHealthSnapshot | null> {
  const load = async (): Promise<OnlinePosDashboardHealthSnapshot | null> => {
    const health = await ctx.db
      .query("onlinePosDashboardHealth")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .unique();
    if (health) {
      return {
        hasError: health.hasError,
        lastSuccessAt: health.lastSuccessAt,
        dailyHistoryFrom: health.dailyHistoryFrom,
        rerollInProgress: health.rerollInProgress,
        productDailyFrom: health.productDailyFrom,
      };
    }
    const status = await getOnlinePosSyncStatus(
      ctx,
      organizationId,
      locationId,
      cache,
    );
    return status ? dashboardHealthFromSyncStatus(status) : null;
  };
  if (!cache) return await load();
  const key = `onlinepos-dashboard-health:${organizationId}:${locationId}`;
  const existing = cache.get(key) as
    | Promise<OnlinePosDashboardHealthSnapshot | null>
    | undefined;
  if (existing) return await existing;
  const promise = load();
  cache.set(key, promise);
  return await promise;
}

export async function dashboardSummaryReady(
  ctx: QueryCtx,
  params: DashboardMetricParams,
  source: SummarySource,
) {
  return await cachedShared(
    params,
    `summary-status:${params.organizationId}:${params.timeZone}:${source}`,
    async () => {
      const status = await ctx.db
        .query("dashboardSummaryStatuses")
        .withIndex("by_organizationId_and_source", (q) =>
          q.eq("organizationId", params.organizationId).eq("source", source),
        )
        .unique();
      return (
        status?.state === "ready" &&
        status.timeZone === params.timeZone &&
        status.version === DASHBOARD_SUMMARY_VERSION
      );
    },
  );
}

function mapSummaryRows(
  rows: Doc<"dashboardDailySummaries">[],
): SummaryTimedRow[] {
  return rows.map((row) => ({
    timestamp: row.dayStart,
    locationId: row.locationId,
    counterpartLocationId: row.counterpartLocationId,
    count: row.count,
    value: row.value,
  }));
}

export async function dashboardSummaryRows(
  ctx: QueryCtx,
  params: DashboardMetricParams,
  source: SummarySource,
): Promise<SummaryRowsResult | null> {
  if (!(await dashboardSummaryReady(ctx, params, source))) return null;
  return await cached(params, `summary-rows:${source}:${params.previousFrom}:${params.to}`, async () => {
    if (!params.locations.length) {
      return { rows: [], truncated: false };
    }
    if (params.canUseOrganizationSummaryRange) {
      const allRows = await ctx.db
        .query("dashboardDailySummaries")
        .withIndex("by_org_source_timeZone_dayStart", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("source", source)
            .eq("timeZone", params.timeZone)
            .gte("dayStart", params.previousFrom)
            .lt("dayStart", params.to),
        )
        .take(MAX_SUMMARY_ROWS_PER_SOURCE + 1);
      const selectedLocationIds = new Set(
        params.locations.map((location) => location.id),
      );
      const selectedRows = allRows
        .slice(0, MAX_SUMMARY_ROWS_PER_SOURCE)
        .filter(
          (row) =>
            selectedLocationIds.has(row.locationId) ||
            (source === "transfers" &&
              row.counterpartLocationId !== null &&
              selectedLocationIds.has(row.counterpartLocationId)),
        );
      return {
        rows: mapSummaryRows(selectedRows),
        truncated: allRows.length > MAX_SUMMARY_ROWS_PER_SOURCE,
      };
    }
    const rows: Doc<"dashboardDailySummaries">[] = [];
    const seen = new Set<Id<"dashboardDailySummaries">>();
    let truncated = false;
    let documentsRead = 0;
    const maxDocs = MAX_SUMMARY_ROWS_PER_SOURCE + 1;
    const append = (part: Doc<"dashboardDailySummaries">[]) => {
      documentsRead += part.length;
      for (const row of part) {
        if (seen.has(row._id)) continue;
        if (rows.length >= MAX_SUMMARY_ROWS_PER_SOURCE) {
          truncated = true;
          break;
        }
        seen.add(row._id);
        rows.push(row);
      }
    };
    const tasks: Array<(limit: number) => Promise<Doc<"dashboardDailySummaries">[]>> =
      source === "transfers"
        ? params.locations.flatMap((location) => [
            (limit: number) =>
              ctx.db
                .query("dashboardDailySummaries")
                .withIndex("by_org_source_timeZone_locationId_dayStart", (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("source", source)
                    .eq("timeZone", params.timeZone)
                    .eq("locationId", location.id)
                    .gte("dayStart", params.previousFrom)
                    .lt("dayStart", params.to),
                )
                .take(limit),
            (limit: number) =>
              ctx.db
                .query("dashboardDailySummaries")
                .withIndex(
                  "by_org_source_timeZone_counterpartLocationId_dayStart",
                  (q) =>
                    q
                      .eq("organizationId", params.organizationId)
                      .eq("source", source)
                      .eq("timeZone", params.timeZone)
                      .eq("counterpartLocationId", location.id)
                      .gte("dayStart", params.previousFrom)
                      .lt("dayStart", params.to),
                )
                .take(limit),
          ])
        : params.locations.map(
            (location) => (limit: number) =>
              ctx.db
                .query("dashboardDailySummaries")
                .withIndex("by_org_source_timeZone_locationId_dayStart", (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("source", source)
                    .eq("timeZone", params.timeZone)
                    .eq("locationId", location.id)
                    .gte("dayStart", params.previousFrom)
                    .lt("dayStart", params.to),
                )
                .take(limit),
          );

    for (let start = 0; start < tasks.length; start += LOCATION_BATCH_SIZE) {
      if (rows.length >= MAX_SUMMARY_ROWS_PER_SOURCE || documentsRead >= maxDocs) {
        truncated = true;
        break;
      }
      const batch = tasks.slice(start, start + LOCATION_BATCH_SIZE);
      const remainingRows = MAX_SUMMARY_ROWS_PER_SOURCE - rows.length;
      const budget = Math.min(remainingRows + 1, maxDocs - documentsRead);
      const cap = Math.max(1, Math.ceil(budget / batch.length));
      const parts = await Promise.all(batch.map((run) => run(cap)));
      if (batch.length === 1) {
        const part = parts[0];
        append(part);
        if (
          part.length > remainingRows ||
          (budget < remainingRows + 1 && part.length === budget)
        ) {
          truncated = true;
        }
        continue;
      }
      const batchDocs = parts.reduce((sum, part) => sum + part.length, 0);
      const hasSaturated = parts.some((part) => part.length >= cap);
      if (!hasSaturated) {
        for (const part of parts) append(part);
        continue;
      }
      if (documentsRead + batchDocs >= maxDocs) {
        for (const part of parts) append(part);
        truncated = true;
        break;
      }
      const saturated: typeof batch = [];
      for (let index = 0; index < batch.length; index += 1) {
        if (parts[index].length >= cap) {
          saturated.push(batch[index]);
        } else {
          append(parts[index]);
        }
      }
      for (const run of saturated) {
        if (rows.length >= MAX_SUMMARY_ROWS_PER_SOURCE || documentsRead >= maxDocs) {
          truncated = true;
          break;
        }
        const rem = MAX_SUMMARY_ROWS_PER_SOURCE - rows.length;
        const limit = Math.min(rem + 1, maxDocs - documentsRead);
        const part = await run(limit);
        append(part);
        if (part.length > rem || (limit < rem + 1 && part.length === limit)) {
          truncated = true;
        }
      }
    }
    return { rows: mapSummaryRows(rows), truncated };
  });
}

type Freshness = NonNullable<MetricResult["freshness"]>;

function withAffectedNames(
  params: DashboardMetricParams,
  names: string[],
  freshness: Omit<Freshness, "affectedLocationNames">,
): Freshness {
  return params.accessGranularity === "detail"
    ? { ...freshness, affectedLocationNames: names }
    : freshness;
}

type ProviderHealth = {
  locationId: Id<"locations">;
  locationName: string;
  configured: boolean;
  lastSuccessAt: number | null;
  stale: boolean;
  error: boolean;
};

function freshnessFromHealth(
  params: DashboardMetricParams,
  health: ProviderHealth[],
): Freshness {
  const configured = health.filter((item) => item.configured);
  const stale = configured.filter((item) => item.stale);
  const errors = configured.filter((item) => item.error);
  const successful = configured.flatMap((item) =>
    item.lastSuccessAt === null ? [] : [item.lastSuccessAt],
  );
  const affectedNames = [
    ...new Set([...stale, ...errors].map((item) => item.locationName)),
  ];
  return withAffectedNames(params, affectedNames, {
    lastSuccessAt:
      configured.length > 0 && successful.length === configured.length
        ? Math.min(...successful)
        : null,
    staleLocationCount: stale.length,
    errorLocationCount: errors.length,
  });
}

async function onlinePosHealth(
  ctx: QueryCtx,
  params: DashboardMetricParams,
): Promise<ProviderHealth[]> {
  const locationKey = params.locations.map((location) => location.id).join(",");
  return await cachedShared(params, `health:onlinepos:${locationKey}`, async () => {
    const statusCache = params.sharedCache ?? params.cache;
    const [master, connections, statuses] = await Promise.all([
      cachedShared(
        params,
        `onlinepos-org-settings:${params.organizationId}`,
        () => getOnlinePosOrganizationSettings(ctx, params.organizationId),
      ),
      Promise.all(
        params.locations.map((location) =>
          ctx.db
            .query("onlinePosLocationIntegrations")
            .withIndex("by_organizationId_and_locationId", (q) =>
              q
                .eq("organizationId", params.organizationId)
                .eq("locationId", location.id),
            )
            .unique(),
        ),
      ),
      Promise.all(
        params.locations.map((location) =>
          getOnlinePosDashboardHealth(
            ctx,
            params.organizationId,
            location.id,
            statusCache,
          ),
        ),
      ),
    ]);
    const staleBefore = params.now - INTEGRATION_FRESHNESS_INTERVAL_MS;
    return params.locations.map((location, index) => {
      const health = statuses[index];
      const configured = master?.enabled === true && Boolean(connections[index]);
      const lastSuccessAt = health?.lastSuccessAt ?? null;
      return {
        locationId: location.id,
        locationName: location.name,
        configured,
        lastSuccessAt,
        stale:
          configured &&
          (lastSuccessAt === null || lastSuccessAt < staleBefore),
        error: configured && Boolean(health?.hasError),
      };
    });
  });
}

async function woltHealth(
  ctx: QueryCtx,
  params: DashboardMetricParams,
): Promise<ProviderHealth[]> {
  const locationKey = params.locations.map((location) => location.id).join(",");
  return await cachedShared(params, `health:wolt:${locationKey}`, async () => {
    const rows = await Promise.all(
      params.locations.map(async (location) => {
        const [connection, pending, processing, deadLetter] = await Promise.all(
          [
            ctx.db
              .query("woltVenueConnections")
              .withIndex("by_organizationId_and_locationId", (q) =>
                q
                  .eq("organizationId", params.organizationId)
                  .eq("locationId", location.id),
              )
              .unique(),
            ...(["pending", "processing", "deadLetter"] as const).map((state) =>
              ctx.db
                .query("woltWebhookEvents")
                .withIndex("by_organizationId_and_locationId_and_state", (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("locationId", location.id)
                    .eq("state", state),
                )
                .first(),
            ),
          ],
        );
        const lastSuccessAt = connection?.lastSuccessAt ?? null;
        const hasBacklog = Boolean(pending || processing || deadLetter);
        const configured = Boolean(connection);
        return {
          locationId: location.id,
          locationName: location.name,
          configured,
          lastSuccessAt,
          stale:
            configured &&
            (connection?.state !== "ready" ||
              lastSuccessAt === null ||
              lastSuccessAt < params.now - INTEGRATION_FRESHNESS_INTERVAL_MS ||
              hasBacklog),
          error:
            configured &&
            (connection?.state === "error" ||
              connection?.state === "reauthorizationRequired" ||
              Boolean(deadLetter) ||
              Boolean(connection?.lastError)),
        };
      }),
    );
    return rows;
  });
}

async function workfeedFreshness(
  ctx: QueryCtx,
  params: DashboardMetricParams,
): Promise<Freshness> {
  const locationKey = params.locations.map((location) => location.id).join(",");
  return await cachedShared(params, `freshness:workfeed:${locationKey}`, async () => {
    const status = await cachedShared(
      params,
      `workfeed-sync-status:${params.organizationId}`,
      () =>
        ctx.db
          .query("workfeedSyncStatus")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", params.organizationId),
          )
          .unique(),
    );
    const lastSuccessAt = status?.lastShiftSuccessAt ?? null;
    const stale =
      lastSuccessAt === null ||
      lastSuccessAt < params.now - INTEGRATION_FRESHNESS_INTERVAL_MS;
    const error = status?.state === "error" || Boolean(status?.lastError);
    const names =
      stale || error ? params.locations.map((location) => location.name) : [];
    return withAffectedNames(params, names, {
      lastSuccessAt,
      staleLocationCount: stale ? params.locations.length : 0,
      errorLocationCount: error ? params.locations.length : 0,
    });
  });
}

async function integrationFreshness(
  ctx: QueryCtx,
  params: DashboardMetricParams,
  sources: readonly MetricSource[],
): Promise<Freshness> {
  if (sources.length === 1 && sources[0] === "workfeed") {
    return await workfeedFreshness(ctx, params);
  }
  const health = await Promise.all(
    sources.map(async (source) => {
      if (source === "onlinepos") return await onlinePosHealth(ctx, params);
      if (source === "wolt") return await woltHealth(ctx, params);
      return null;
    }),
  );
  const byLocation = new Map<Id<"locations">, ProviderHealth[]>();
  for (const providerHealth of health) {
    for (const item of providerHealth ?? []) {
      byLocation.set(item.locationId, [
        ...(byLocation.get(item.locationId) ?? []),
        item,
      ]);
    }
  }
  const combined: ProviderHealth[] = [...byLocation].flatMap(
    ([locationId, items]) => {
      const configured = items.filter((item) => item.configured);
      if (!configured.length) return [];
      const locationName = configured[0].locationName;
      const successes = configured.flatMap((item) =>
        item.lastSuccessAt === null ? [] : [item.lastSuccessAt],
      );
      return [
        {
          locationId,
          locationName,
          configured: true,
          lastSuccessAt:
            successes.length === configured.length
              ? Math.min(...successes)
              : null,
          stale: configured.some((item) => item.stale),
          error: configured.some((item) => item.error),
        },
      ];
    },
  );
  return freshnessFromHealth(params, combined);
}

function rounded(value: number) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function dayStarts(from: number, to: number, timeZone: string) {
  const starts: number[] = [];
  let key = dateKey(from, timeZone);
  while (true) {
    const start = zonedStart(key, timeZone);
    if (start >= to) break;
    starts.push(start);
    key = addDays(key, 1);
  }
  return starts;
}

export function aggregateLocationLabel(params: DashboardMetricParams) {
  if (params.locations.length === 1) return params.locations[0].name;
  if (!params.scopeSelectsAllLocations) {
    return `${params.locations.length} lokationer`;
  }
  return "Alle lokationer";
}

function seriesResult(
  unit: MetricUnit,
  rows: TimedValue[],
  params: DashboardMetricParams,
  options?: Pick<
    MetricResult,
    "breakdown" | "target" | "truncated" | "currency" | "mixedCurrency"
  >,
  groupOverride?: DashboardComparisonGroup[],
): MetricResult {
  const groups: Array<{
    key: string;
    label: string;
    locationIds?: readonly Id<"locations">[];
  }> = groupOverride?.length
    ? groupOverride
    : params.compare
      ? params.locations.map((location) => ({
          key: location.id,
          label: location.name,
          locationIds: [location.id],
        }))
      : [{ key: "all", label: aggregateLocationLabel(params) }];
  const days = dayStarts(params.from, params.to, params.timeZone);
  const series = groups.map((group) => {
    const relevant = groupOverride?.length
      ? rows.filter((row) => group.locationIds?.includes(row.locationId))
      : params.compare
        ? rows.filter((row) => row.locationId === group.key)
        : rows;
    const current = relevant.filter(
      (row) => row.timestamp >= params.from && row.timestamp < params.to,
    );
    const previous = relevant.filter(
      (row) =>
        row.timestamp >= params.previousFrom &&
        row.timestamp < params.previousTo,
    );
    const byDay = new Map<number, number>();
    for (const row of current) {
      const start = zonedStart(
        dateKey(row.timestamp, params.timeZone),
        params.timeZone,
      );
      byDay.set(start, (byDay.get(start) ?? 0) + row.value);
    }
    return {
      key: String(group.key),
      label: group.label,
      points: days.map((t) => ({ t, value: rounded(byDay.get(t) ?? 0) })),
      total: rounded(current.reduce((sum, row) => sum + row.value, 0)),
      previousTotal: rounded(previous.reduce((sum, row) => sum + row.value, 0)),
    };
  });
  return { unit, series, ...options };
}

type SalesDailyMetricRow = {
  locationId: Id<"locations">;
  dayStart: number;
  currency: string;
  revenue: number;
  orderCount: number;
  itemCount: number;
  canceledCount: number;
  totalCount: number;
};

function currencyOptions(
  params: DashboardMetricParams,
  rows?: readonly Pick<SalesDailyMetricRow, "locationId" | "currency">[],
): Pick<MetricResult, "currency" | "mixedCurrency"> {
  const locationCurrencies = new Map(
    params.locations.map((location) => [
      location.id,
      location.currency || DEFAULT_CURRENCY,
    ]),
  );
  const currencies = new Set(
    params.locations.map((location) => location.currency || DEFAULT_CURRENCY),
  );
  for (const row of rows ?? []) {
    currencies.add(
      row.currency ||
        locationCurrencies.get(row.locationId) ||
        DEFAULT_CURRENCY,
    );
  }
  if (currencies.size > 1) return { mixedCurrency: true };
  return { currency: [...currencies][0] ?? DEFAULT_CURRENCY };
}

async function readSelectedLocationRows<T>(
  params: DashboardMetricParams,
  read: (locationId: Id<"locations">, limit: number) => Promise<T[]>,
) {
  const rows: T[] = [];
  const target = MAX_ROWS + 1;
  for (let start = 0; start < params.locations.length; start += LOCATION_BATCH_SIZE) {
    const remaining = target - rows.length;
    if (remaining <= 0) break;
    const batch = params.locations.slice(start, start + LOCATION_BATCH_SIZE);
    const cap = Math.ceil(remaining / batch.length);
    const parts = await Promise.all(
      batch.map((location) => read(location.id, cap)),
    );
    if (batch.length === 1) {
      rows.push(...parts[0].slice(0, remaining));
      if (rows.length >= target) break;
      continue;
    }
    const batchTotal = parts.reduce((sum, part) => sum + part.length, 0);
    if (rows.length + batchTotal >= target) {
      for (const part of parts) {
        const left = target - rows.length;
        if (left <= 0) break;
        rows.push(...part.slice(0, left));
      }
      break;
    }
    const saturated: Id<"locations">[] = [];
    for (let index = 0; index < batch.length; index += 1) {
      if (parts[index].length >= cap) {
        saturated.push(batch[index].id);
      } else {
        rows.push(...parts[index]);
      }
    }
    for (const locationId of saturated) {
      const left = target - rows.length;
      if (left <= 0) break;
      rows.push(...(await read(locationId, left)));
    }
  }
  return rows;
}

async function wasteRows(ctx: QueryCtx, params: DashboardMetricParams) {
  return await cached(params, `waste:${params.previousFrom}:${params.to}`, async () => {
    const selected = new Set(params.locations.map((location) => location.id));
    const rows = !params.canUseOrganizationSummaryRange || params.locations.length <= 1
      ? await readSelectedLocationRows(params, (locationId, limit) => ctx.db
          .query("wasteRegistrations")
          .withIndex("by_org_location_status_time", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("locationId", locationId)
              .eq("status", "active")
              .gte("registeredAt", params.previousFrom)
              .lt("registeredAt", params.to),
          )
          .take(limit))
      : await ctx.db
          .query("wasteRegistrations")
          .withIndex("by_org_status_time", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("status", "active")
              .gte("registeredAt", params.previousFrom)
              .lt("registeredAt", params.to),
          )
          .take(MAX_ROWS + 1);
    return {
      rows: rows
        .filter((row) => selected.has(row.locationId))
        .sort((left, right) => left.registeredAt - right.registeredAt || left._creationTime - right._creationTime)
        .slice(0, MAX_ROWS),
      truncated: rows.length > MAX_ROWS,
    };
  });
}

const wasteQuantity: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "waste");
  if (summary) {
    return seriesResult(
      "quantity",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.value,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const result = await wasteRows(ctx, params);
  return seriesResult(
    "quantity",
    result.rows.map((row) => ({
      timestamp: row.registeredAt,
      locationId: row.locationId,
      value: row.defaultQuantity,
    })),
    params,
    { truncated: result.truncated || undefined },
  );
};

const wasteRegistrations: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "waste");
  if (summary) {
    return seriesResult(
      "count",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.count,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const result = await wasteRows(ctx, params);
  return seriesResult(
    "count",
    result.rows.map((row) => ({
      timestamp: row.registeredAt,
      locationId: row.locationId,
      value: 1,
    })),
    params,
    { truncated: result.truncated || undefined },
  );
};

const topWastedProducts: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "waste");
  if (summary) {
    const baseSeries = summary.rows.map((row) => ({
      timestamp: row.timestamp,
      locationId: row.locationId,
      value: row.count,
    }));
    if (params.skipBreakdown) {
      return seriesResult("count", baseSeries, params, {
        truncated: summary.truncated || undefined,
      });
    }
    const currentResult = await wasteRows(ctx, {
      ...params,
      previousFrom: params.from,
      previousTo: params.from,
    });
    const products = new Map<string, { label: string; value: number }>();
    for (const row of currentResult.rows) {
      if (row.registeredAt < params.from) continue;
      const item = products.get(row.productId) ?? {
        label: row.productName,
        value: 0,
      };
      item.value += 1;
      products.set(row.productId, item);
    }
    return seriesResult("count", baseSeries, params, {
      breakdown: [...products.entries()]
        .map(([key, item]) => ({ key, ...item }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
      truncated: summary.truncated || currentResult.truncated || undefined,
    });
  }
  const result = await wasteRows(ctx, params);
  const current = result.rows.filter((row) => row.registeredAt >= params.from);
  const products = new Map<string, { label: string; value: number }>();
  for (const row of current) {
    const item = products.get(row.productId) ?? {
      label: row.productName,
      value: 0,
    };
    item.value += 1;
    products.set(row.productId, item);
  }
  return seriesResult(
    "count",
    result.rows.map((row) => ({
      timestamp: row.registeredAt,
      locationId: row.locationId,
      value: 1,
    })),
    params,
    {
      breakdown: [...products.entries()]
        .map(([key, item]) => ({ key, ...item }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
      truncated: result.truncated || undefined,
    },
  );
};

const wasteByCategory: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "waste");
  if (summary && params.skipBreakdown) {
    return seriesResult(
      "count",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.count,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const result = await wasteRows(
    ctx,
    summary
      ? { ...params, previousFrom: params.from, previousTo: params.from }
      : params,
  );
  const current = result.rows.filter((row) => row.registeredAt >= params.from);
  const productIds = [...new Set(current.map((row) => row.productId))];
  const products = await Promise.all(
    productIds.map((id) => ctx.db.get("products", id)),
  );
  const categoryIds = [
    ...new Set(
      products.flatMap((product) =>
        product?.categoryId ? [product.categoryId] : [],
      ),
    ),
  ];
  const categories = await Promise.all(
    categoryIds.map((id) => ctx.db.get("categories", id)),
  );
  const categoryNames = new Map(
    categories.flatMap((category) =>
      category ? [[category._id, category.name] as const] : [],
    ),
  );
  const categoryByProduct = new Map(
    products.flatMap((product) =>
      product ? [[product._id, product.categoryId] as const] : [],
    ),
  );
  const values = new Map<string, { label: string; value: number }>();
  for (const row of current) {
    const categoryId = categoryByProduct.get(row.productId);
    const key = categoryId ?? "uncategorized";
    const item = values.get(key) ?? {
      label: categoryId
        ? (categoryNames.get(categoryId) ?? "Ukendt kategori")
        : "Uden kategori",
      value: 0,
    };
    item.value += 1;
    values.set(key, item);
  }
  return seriesResult(
    "count",
    summary
      ? summary.rows.map((row) => ({
          timestamp: row.timestamp,
          locationId: row.locationId,
          value: row.count,
        }))
      : result.rows.map((row) => ({
          timestamp: row.registeredAt,
          locationId: row.locationId,
          value: 1,
        })),
    params,
    {
      breakdown: [...values.entries()]
        .map(([key, item]) => ({ key, ...item }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
      truncated: summary?.truncated || result.truncated || undefined,
    },
  );
};

async function badDeliveryRows(ctx: QueryCtx, params: DashboardMetricParams) {
  return await cached(params, `bad-deliveries:${params.previousFrom}:${params.to}`, async () => {
    const selected = new Set(params.locations.map((location) => location.id));
    const rows = !params.canUseOrganizationSummaryRange || params.locations.length <= 1
      ? await readSelectedLocationRows(params, (locationId, limit) => ctx.db
          .query("badDeliveries")
          .withIndex(
            "by_organizationId_and_locationId_and_registeredAt",
            (q) =>
              q
                .eq("organizationId", params.organizationId)
                .eq("locationId", locationId)
                .gte("registeredAt", params.previousFrom)
                .lt("registeredAt", params.to),
          )
          .take(limit))
      : await ctx.db
          .query("badDeliveries")
          .withIndex("by_organizationId_and_status_and_registeredAt", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("status", "active")
              .gte("registeredAt", params.previousFrom)
              .lt("registeredAt", params.to),
          )
          .take(MAX_ROWS + 1);
    return {
      rows: rows
        .filter((row) => row.status === "active" && selected.has(row.locationId))
        .sort((left, right) => left.registeredAt - right.registeredAt || left._creationTime - right._creationTime)
        .slice(0, MAX_ROWS),
      truncated: rows.length > MAX_ROWS,
    };
  });
}

const badDeliveries: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "badDeliveries");
  if (summary) {
    return seriesResult(
      "count",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.count,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const result = await badDeliveryRows(ctx, params);
  return seriesResult(
    "count",
    result.rows.map((row) => ({
      timestamp: row.registeredAt,
      locationId: row.locationId,
      value: 1,
    })),
    params,
    { truncated: result.truncated || undefined },
  );
};

async function countRows(ctx: QueryCtx, params: DashboardMetricParams) {
  const locationKey = params.locations.map((location) => location.id).join(",");
  return await cachedShared(params, `counts:${params.organizationId}:${locationKey}`, async () => {
    const parts = await Promise.all(
      params.locations.map((location) =>
        ctx.db
          .query("counts")
          .withIndex("by_organizationId_and_locationId_and_periodKey", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("locationId", location.id),
          )
          .order("desc")
          .take(101),
      ),
    );
    return {
      rows: parts.flat().slice(0, MAX_ROWS),
      truncated:
        parts.some((part) => part.length > 100) ||
        parts.flat().length > MAX_ROWS,
    };
  });
}

const countCompliance: MetricComputer = async (ctx, params) => {
  const result = await countRows(ctx, params);
  const timed = result.rows.map((row) => ({
    timestamp: row.submittedAt ?? row._creationTime,
    locationId: row.locationId,
    submitted: row.status === "submitted",
  }));
  const groups = params.compare
    ? params.locations
    : [{ id: "all" as const, name: aggregateLocationLabel(params) }];
  const series = groups.map((group) => {
    const relevant = params.compare
      ? timed.filter((row) => row.locationId === group.id)
      : timed;
    const current = relevant.filter(
      (row) => row.timestamp >= params.from && row.timestamp < params.to,
    );
    const previous = relevant.filter(
      (row) =>
        row.timestamp >= params.previousFrom &&
        row.timestamp < params.previousTo,
    );
    const percent = (rows: typeof relevant) =>
      rows.length
        ? rounded(
            (rows.filter((row) => row.submitted).length / rows.length) * 100,
          )
        : 0;
    return {
      key: String(group.id),
      label: group.name,
      points: [{ t: params.from, value: percent(current) }],
      total: percent(current),
      previousTotal: percent(previous),
    };
  });
  return {
    unit: "percent",
    series,
    target: 100,
    truncated: result.truncated || undefined,
  };
};

const openCounts: MetricComputer = async (ctx, params) => {
  const result = await countRows(ctx, params);
  const snapshots = (locationId: Id<"locations"> | null, at: number) =>
    result.rows.filter(
      (row) =>
        (!locationId || row.locationId === locationId) &&
        row._creationTime < at &&
        (!row.submittedAt || row.submittedAt >= at),
    ).length;
  const groups = params.compare
    ? params.locations
    : [{ id: null, name: aggregateLocationLabel(params) }];
  return {
    unit: "count",
    series: groups.map((group) => ({
      key: group.id ?? "all",
      label: group.name,
      points: [
        {
          t: params.from,
          value: snapshots(group.id, Math.min(params.to, params.now + 1)),
        },
      ],
      total: snapshots(group.id, Math.min(params.to, params.now + 1)),
      previousTotal: snapshots(group.id, params.previousTo),
    })),
    truncated: result.truncated || undefined,
  };
};

async function transferRows(ctx: QueryCtx, params: DashboardMetricParams) {
  return await cached(params, `transfers:${params.previousFrom}:${params.to}`, async () => {
    const selected = new Set(params.locations.map((location) => location.id));
    const rows = !params.canUseOrganizationSummaryRange || params.locations.length <= 1
      ? await readSelectedLocationRows(params, async (locationId, limit) => {
          const [sent, received] = await Promise.all([
            ctx.db
              .query("transfers")
              .withIndex(
                "by_organizationId_and_fromLocationId_and_transferredAt",
                (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("fromLocationId", locationId)
                    .gte("transferredAt", params.previousFrom)
                    .lt("transferredAt", params.to),
              )
              .take(limit),
            ctx.db
              .query("transfers")
              .withIndex(
                "by_organizationId_and_toLocationId_and_transferredAt",
                (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("toLocationId", locationId)
                    .gte("transferredAt", params.previousFrom)
                    .lt("transferredAt", params.to),
              )
              .take(limit),
          ]);
          return [...sent, ...received].slice(0, limit);
        })
      : await ctx.db
          .query("transfers")
          .withIndex("by_organizationId_and_transferredAt", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .gte("transferredAt", params.previousFrom)
              .lt("transferredAt", params.to),
          )
          .take(MAX_ROWS + 1);
    return {
      rows: [...new Map(rows.map((row) => [row._id, row])).values()]
        .filter(
          (row) =>
            selected.has(row.fromLocationId) || selected.has(row.toLocationId),
        )
        .sort((left, right) => left.transferredAt - right.transferredAt || left._creationTime - right._creationTime)
        .slice(0, MAX_ROWS),
      truncated: rows.length > MAX_ROWS,
    };
  });
}

const transfers: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "transfers");
  if (summary) {
    return seriesResult(
      "count",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.count,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const result = await transferRows(ctx, params);
  return seriesResult(
    "count",
    result.rows.map((row) => ({
      timestamp: row.transferredAt,
      locationId: row.fromLocationId,
      value: 1,
    })),
    params,
    { truncated: result.truncated || undefined },
  );
};

async function transferItems(
  ctx: QueryCtx,
  params: DashboardMetricParams,
  transfers: Doc<"transfers">[],
) {
  return await cached(params, `transfer-items:${params.previousFrom}:${params.to}`, async () => {
    const selected = transfers.slice(0, MAX_TRANSFER_DETAILS);
    const parts = await Promise.all(
      selected.map((transfer) =>
        ctx.db
          .query("transferItems")
          .withIndex("by_organizationId_and_transferId", (q) =>
            q
              .eq("organizationId", transfer.organizationId)
              .eq("transferId", transfer._id),
          )
          .take(201),
      ),
    );
    const rows = parts.flat();
    return {
      rows: rows.slice(0, MAX_ROWS),
      truncated:
        transfers.length > selected.length ||
        parts.some((part) => part.length > 200) ||
        rows.length > MAX_ROWS,
    };
  });
}

const itemsMoved: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "transfers");
  if (summary) {
    return seriesResult(
      "quantity",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.value,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const transferResult = await transferRows(ctx, params);
  const itemResult = await transferItems(ctx, params, transferResult.rows);
  const byTransfer = new Map(transferResult.rows.map((row) => [row._id, row]));
  const rows = itemResult.rows.flatMap((item) => {
    const transfer = byTransfer.get(item.transferId);
    return transfer
      ? [
          {
            timestamp: transfer.transferredAt,
            locationId: transfer.fromLocationId,
            value: item.quantity * (item.factorToDefault ?? 1),
          },
        ]
      : [];
  });
  return seriesResult("quantity", rows, params, {
    truncated: transferResult.truncated || itemResult.truncated || undefined,
  });
};

const topTransferredProducts: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "transfers");
  if (summary && params.skipBreakdown) {
    return seriesResult(
      "quantity",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.value,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const rawParams = summary
    ? { ...params, previousFrom: params.from, previousTo: params.from }
    : params;
  const transferResult = await transferRows(ctx, rawParams);
  const itemResult = await transferItems(ctx, rawParams, transferResult.rows);
  const byTransfer = new Map(transferResult.rows.map((row) => [row._id, row]));
  const values = new Map<string, { label: string; value: number }>();
  const rows: TimedValue[] = [];
  for (const item of itemResult.rows) {
    const transfer = byTransfer.get(item.transferId);
    if (!transfer) continue;
    const value = item.quantity * (item.factorToDefault ?? 1);
    if (!summary) {
      rows.push({
        timestamp: transfer.transferredAt,
        locationId: transfer.fromLocationId,
        value,
      });
    }
    if (transfer.transferredAt >= params.from) {
      const entry = values.get(item.productId) ?? {
        label: item.productName,
        value: 0,
      };
      entry.value += value;
      values.set(item.productId, entry);
    }
  }
  return seriesResult(
    "quantity",
    summary
      ? summary.rows.map((row) => ({
          timestamp: row.timestamp,
          locationId: row.locationId,
          value: row.value,
        }))
      : rows,
    params,
    {
      breakdown: [...values.entries()]
        .map(([key, item]) => ({
          key,
          label: item.label,
          value: rounded(item.value),
        }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
      truncated:
        summary?.truncated ||
        transferResult.truncated ||
        itemResult.truncated ||
        undefined,
    },
  );
};

async function staffFoodRows(ctx: QueryCtx, params: DashboardMetricParams) {
  return await cached(params, `staff-food:${params.previousFrom}:${params.to}`, async () => {
    const selected = new Set(params.locations.map((location) => location.id));
    const rows = !params.canUseOrganizationSummaryRange || params.locations.length <= 1
      ? await readSelectedLocationRows(params, (locationId, limit) => ctx.db
          .query("staffFoodRegistrations")
          .withIndex(
            "by_organizationId_and_locationId_and_registeredAt",
            (q) =>
              q
                .eq("organizationId", params.organizationId)
                .eq("locationId", locationId)
                .gte("registeredAt", params.previousFrom)
                .lt("registeredAt", params.to),
          )
          .take(limit))
      : await ctx.db
          .query("staffFoodRegistrations")
          .withIndex("by_organizationId_and_registeredAt", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .gte("registeredAt", params.previousFrom)
              .lt("registeredAt", params.to),
          )
          .take(MAX_ROWS + 1);
    return {
      rows: rows
        .filter(
          (row) => row.status === "active" && selected.has(row.locationId),
        )
        .sort((left, right) => left.registeredAt - right.registeredAt || left._creationTime - right._creationTime)
        .slice(0, MAX_ROWS),
      truncated: rows.length > MAX_ROWS,
    };
  });
}

const staffFoodRegistrations: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "staffFood");
  if (summary) {
    return seriesResult(
      "count",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.count,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const result = await staffFoodRows(ctx, params);
  return seriesResult(
    "count",
    result.rows.map((row) => ({
      timestamp: row.registeredAt,
      locationId: row.locationId,
      value: 1,
    })),
    params,
    { truncated: result.truncated || undefined },
  );
};

const staffFoodPerEmployee: MetricComputer = async (ctx, params) => {
  const summary = await dashboardSummaryRows(ctx, params, "staffFood");
  if (summary && params.skipBreakdown) {
    return seriesResult(
      "count",
      summary.rows.map((row) => ({
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: row.count,
      })),
      params,
      { truncated: summary.truncated || undefined },
    );
  }
  const result = await staffFoodRows(
    ctx,
    summary
      ? { ...params, previousFrom: params.from, previousTo: params.from }
      : params,
  );
  const values = new Map<string, { label: string; value: number }>();
  for (const row of result.rows.filter(
    (row) => row.registeredAt >= params.from,
  )) {
    const item = values.get(row.employeeId) ?? {
      label: row.employeeName,
      value: 0,
    };
    item.value += 1;
    values.set(row.employeeId, item);
  }
  return seriesResult(
    "count",
    summary
      ? summary.rows.map((row) => ({
          timestamp: row.timestamp,
          locationId: row.locationId,
          value: row.count,
        }))
      : result.rows.map((row) => ({
          timestamp: row.registeredAt,
          locationId: row.locationId,
          value: 1,
        })),
    params,
    {
      breakdown: [...values.entries()]
        .map(([key, item]) => ({ key, ...item }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
      truncated: summary?.truncated || result.truncated || undefined,
    },
  );
};

async function shiftRows(
  ctx: QueryCtx,
  params: DashboardMetricParams,
  from = params.previousFrom,
  to = params.to,
) {
  return await cached(params, `shifts:${from}:${to}`, async () => {
    const selected = new Set(params.locations.map((location) => location.id));
    const rows = !params.canUseOrganizationSummaryRange || params.locations.length <= 1
      ? await readSelectedLocationRows(params, (locationId, limit) => ctx.db
          .query("scheduledShifts")
          .withIndex(
            "by_organizationId_and_locationId_and_startsAt",
            (q) =>
              q
                .eq("organizationId", params.organizationId)
                .eq("locationId", locationId)
                .gte("startsAt", from)
                .lt("startsAt", to),
          )
          .take(limit))
      : await ctx.db
          .query("scheduledShifts")
          .withIndex("by_organizationId_and_startsAt", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .gte("startsAt", from)
              .lt("startsAt", to),
          )
          .take(MAX_ROWS + 1);
    return {
      rows: rows
        .filter((row) => selected.has(row.locationId))
        .sort((left, right) => left.startsAt - right.startsAt || left._creationTime - right._creationTime)
        .slice(0, MAX_ROWS),
      truncated: rows.length > MAX_ROWS,
    };
  });
}

export async function workfeedMetricCoverage(
  ctx: QueryCtx,
  params: {
    organizationId: string;
    timeZone: string;
    summaryReady: boolean;
    sharedCache?: Map<string, Promise<unknown>>;
    cache?: Map<string, Promise<unknown>>;
  },
): Promise<{ from: number; through: number } | null> {
  const { summaryReady } = params;
  const cache = params.sharedCache ?? params.cache;
  const loadCached = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    if (!cache) return load();
    const existing = cache.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const promise = load();
    cache.set(key, promise);
    return promise;
  };
  const [status, settings] = await Promise.all([
    loadCached(`workfeed-sync-status:${params.organizationId}`, () =>
      ctx.db
        .query("workfeedSyncStatus")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", params.organizationId),
        )
        .unique(),
    ),
    loadCached(`workfeed-integrations:${params.organizationId}`, () =>
      ctx.db
        .query("workfeedIntegrations")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", params.organizationId),
        )
        .unique(),
    ),
  ]);
  if (status || settings) {
    let coverageFrom = status?.shiftCoverageFrom;
    const coverageThrough = status?.shiftCoverageThrough;
    if (!summaryReady && coverageFrom !== undefined) {
      // Raw shifts only cover the latest retained snapshot.
      coverageFrom = Math.max(
        coverageFrom,
        Math.floor((status?.lastShiftSuccessAt ?? 0) / DAY_MS) * DAY_MS -
          30 * DAY_MS,
      );
    }
    // A daily bucket straddling the snapshot edge is incomplete.
    if (coverageFrom !== undefined && summaryReady) {
      const start = zonedStart(
        dateKey(coverageFrom, params.timeZone),
        params.timeZone,
      );
      if (start < coverageFrom)
        coverageFrom = zonedStart(
          addDays(dateKey(coverageFrom, params.timeZone), 1),
          params.timeZone,
        );
    }
    if (
      coverageFrom === undefined ||
      coverageThrough === undefined ||
      status?.shiftCoverageCompanyId !==
        (settings?.companyId ?? status?.shiftCoverageCompanyId) ||
      status?.shiftCoverageTimeZone !== params.timeZone
    ) {
      throw new ConvexError(
        "Workfeed-data dækker ikke hele den valgte periode",
      );
    }
    return { from: coverageFrom, through: coverageThrough };
  }
  return null;
}

const scheduledHours: MetricComputer = async (ctx, params) => {
  const summaryReady = await dashboardSummaryReady(ctx, params, "scheduledShifts");
  const coverage = await workfeedMetricCoverage(ctx, { ...params, summaryReady });
  if (coverage && (params.from < coverage.from || params.to > coverage.through)) {
    throw new ConvexError("Workfeed-data dækker ikke hele den valgte periode");
  }
  const previousAvailable = !coverage || (params.previousFrom >= coverage.from && params.previousTo <= coverage.through);
  const coveredParams = previousAvailable
    ? params
    : { ...params, previousFrom: params.from, previousTo: params.from };
  const summary = summaryReady
    ? await dashboardSummaryRows(ctx, coveredParams, "scheduledShifts")
    : null;
  const raw = summary ? null : await shiftRows(ctx, coveredParams);
  const result = seriesResult(
    "hours",
    summary
      ? summary.rows.map((row) => ({
          timestamp: row.timestamp,
          locationId: row.locationId,
          value: row.value,
        }))
      : (raw?.rows ?? []).map((row) => ({
          timestamp: row.startsAt,
          locationId: row.locationId,
          value: Math.max(0, row.endsAt - row.startsAt) / 3_600_000,
        })),
    coveredParams,
    { truncated: (summary?.truncated ?? raw?.truncated) || undefined },
  );
  if (!previousAvailable) {
    for (const series of result.series) series.previousTotal = null;
  }
  return result;
};

const headcountToday: MetricComputer = async (ctx, params) => {
  const today = dateKey(params.now, params.timeZone);
  const from = zonedStart(today, params.timeZone);
  const to = zonedStart(addDays(today, 1), params.timeZone);
  const result = await shiftRows(ctx, params, from - DAY_MS * 2, to);
  const groups = params.compare
    ? params.locations
    : [{ id: "all" as const, name: aggregateLocationLabel(params) }];
  const active = result.rows.filter(
    (row) => row.startsAt < to && row.endsAt > from,
  );
  const listedIds = [...new Set(active.map((row) => row.employeeId))].slice(0, 10);
  const employees = await Promise.all(
    listedIds.map((id) => ctx.db.get("employees", id)),
  );
  const names = new Map(
    employees.flatMap((employee) =>
      employee ? [[employee._id, employee.displayName] as const] : [],
    ),
  );
  return {
    unit: "count",
    series: groups.map((group) => {
      const rows = params.compare
        ? active.filter((row) => row.locationId === group.id)
        : active;
      const total = new Set(rows.map((row) => row.employeeId)).size;
      return {
        key: String(group.id),
        label: group.name,
        points: [{ t: from, value: total }],
        total,
        previousTotal: null,
      };
    }),
    breakdown: listedIds.map((id) => ({
      key: id,
      label: names.get(id) ?? "Ukendt medarbejder",
      value: 1,
    })),
    truncated: result.truncated || undefined,
  };
};

const locationComparison: MetricComputer = async (ctx, params) => {
  const comparisonParams =
    params.accessGranularity === "anonymous" && params.anonymousLocations
      ? {
          ...params,
          locations: params.anonymousLocations,
          comparisonGroups: params.anonymousComparisonGroups,
          compare: true,
          cache: new Map<string, Promise<unknown>>(),
        }
      : { ...params, compare: true };
  const [wasteSummary, deliveriesSummary, transfersSummary, staffFoodSummary] =
    await Promise.all([
      dashboardSummaryRows(ctx, comparisonParams, "waste"),
      dashboardSummaryRows(ctx, comparisonParams, "badDeliveries"),
      dashboardSummaryRows(ctx, comparisonParams, "transfers"),
      dashboardSummaryRows(ctx, comparisonParams, "staffFood"),
    ]);
  const [waste, deliveries, transferResult, staffFood] = await Promise.all([
    wasteSummary
      ? Promise.resolve(null)
      : wasteRows(ctx, comparisonParams),
    deliveriesSummary
      ? Promise.resolve(null)
      : badDeliveryRows(ctx, comparisonParams),
    transfersSummary
      ? Promise.resolve(null)
      : transferRows(ctx, comparisonParams),
    staffFoodSummary
      ? Promise.resolve(null)
      : staffFoodRows(ctx, comparisonParams),
  ]);
  const rows: TimedValue[] = [
    ...(wasteSummary?.rows.map((row) => ({
      timestamp: row.timestamp,
      locationId: row.locationId,
      value: row.count,
    })) ??
      waste?.rows.map((row) => ({
        timestamp: row.registeredAt,
        locationId: row.locationId,
        value: 1,
      })) ??
      []),
    ...(deliveriesSummary?.rows.map((row) => ({
      timestamp: row.timestamp,
      locationId: row.locationId,
      value: row.count,
    })) ??
      deliveries?.rows.map((row) => ({
        timestamp: row.registeredAt,
        locationId: row.locationId,
        value: 1,
      })) ??
      []),
    ...(transfersSummary?.rows.map((row) => ({
      timestamp: row.timestamp,
      locationId: row.locationId,
      value: row.count,
    })) ??
      transferResult?.rows.map((row) => ({
        timestamp: row.transferredAt,
        locationId: row.fromLocationId,
        value: 1,
      })) ??
      []),
    ...(staffFoodSummary?.rows.map((row) => ({
      timestamp: row.timestamp,
      locationId: row.locationId,
      value: row.count,
    })) ??
      staffFood?.rows.map((row) => ({
        timestamp: row.registeredAt,
        locationId: row.locationId,
        value: 1,
      })) ??
      []),
  ];
  const compared = seriesResult(
    "count",
    rows,
    comparisonParams,
    {
      truncated:
        wasteSummary?.truncated ||
        deliveriesSummary?.truncated ||
        transfersSummary?.truncated ||
        staffFoodSummary?.truncated ||
        waste?.truncated ||
        deliveries?.truncated ||
        transferResult?.truncated ||
        staffFood?.truncated ||
        comparisonParams.anonymousScopeTruncated ||
        undefined,
    },
    comparisonParams.comparisonGroups,
  );
  return {
    ...compared,
    breakdown: compared.series
      .map((series) => ({
        key: series.key,
        label: series.label,
        value: series.total,
      }))
      .sort((a, b) => b.value - a.value),
  };
};

export async function onlinePosDailyCoverage(
  ctx: QueryCtx,
  params: {
    organizationId: string;
    locationId: Id<"locations">;
    cache?: Map<string, Promise<unknown>>;
  },
): Promise<{ from: number; through: number }> {
  const health = await getOnlinePosDashboardHealth(
    ctx,
    params.organizationId,
    params.locationId,
    params.cache,
  );
  if (health?.rerollInProgress) {
    throw new ConvexError("Salgsdata i den valgte tidszone er ved at blive genopbygget");
  }
  return { from: health?.dailyHistoryFrom ?? -Infinity, through: Infinity };
}

type RawOnlinePosDailyBatch = {
  rows: Doc<"salesDaily">[];
  truncated: boolean;
  previousAvailable: boolean;
};

type RawWoltDailyBatch = {
  rows: Doc<"woltSalesDaily">[];
  truncated: boolean;
};

async function readRawOnlinePosDaily(
  ctx: QueryCtx,
  params: DashboardMetricParams,
): Promise<RawOnlinePosDailyBatch> {
  const locationKey = params.locations.map((location) => location.id).join(",");
  return await cached(
    params,
    `raw-sales-daily:onlinepos:${locationKey}:${params.previousFrom}:${params.to}`,
    async () => {
      const rows: Doc<"salesDaily">[] = [];
      let truncated = false;
      let previousAvailable = true;
      const statusCache = params.sharedCache ?? params.cache;
      const fetchLocation = async (
        location: DashboardLocation,
        limit: number,
      ) => {
        const coverage = await onlinePosDailyCoverage(ctx, {
          organizationId: params.organizationId,
          locationId: location.id,
          cache: statusCache,
        });
        if (params.from < coverage.from) {
          throw new ConvexError(
            "Salgsdata i den valgte tidszone dækker ikke hele perioden",
          );
        }
        const locationPreviousAvailable = params.previousFrom >= coverage.from;
        const locationRows = await ctx.db
          .query("salesDaily")
          .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("locationId", location.id)
              .gte("dayStart", Math.max(params.previousFrom, coverage.from))
              .lt("dayStart", params.to),
          )
          .take(limit);
        return {
          rows: locationRows,
          fetchedLength: locationRows.length,
          previousAvailable: locationPreviousAvailable,
        };
      };
      for (
        let start = 0;
        start < params.locations.length;
        start += LOCATION_BATCH_SIZE
      ) {
        const remaining = MAX_ROWS - rows.length;
        if (remaining <= 0) {
          truncated = true;
          break;
        }
        const batch = params.locations.slice(start, start + LOCATION_BATCH_SIZE);
        const cap = Math.ceil((remaining + 1) / batch.length);
        const parts = await Promise.all(
          batch.map((location) => fetchLocation(location, cap)),
        );
        for (const part of parts) {
          if (!part.previousAvailable) previousAvailable = false;
        }
        if (batch.length === 1) {
          const part = parts[0];
          rows.push(...part.rows.slice(0, remaining));
          if (part.fetchedLength > remaining) {
            truncated = true;
            break;
          }
          continue;
        }
        const batchTotal = parts.reduce((sum, part) => sum + part.rows.length, 0);
        if (rows.length + batchTotal > MAX_ROWS) {
          for (const part of parts) {
            const left = MAX_ROWS - rows.length;
            if (left <= 0) break;
            rows.push(...part.rows.slice(0, left));
          }
          truncated = true;
          break;
        }
        const saturated: DashboardLocation[] = [];
        for (let index = 0; index < batch.length; index += 1) {
          if (parts[index].fetchedLength >= cap) {
            saturated.push(batch[index]);
          } else {
            rows.push(...parts[index].rows);
          }
        }
        for (const location of saturated) {
          const left = MAX_ROWS - rows.length;
          if (left <= 0) {
            truncated = true;
            break;
          }
          const part = await fetchLocation(location, left + 1);
          if (!part.previousAvailable) previousAvailable = false;
          rows.push(...part.rows.slice(0, left));
          if (part.fetchedLength > left) {
            truncated = true;
            break;
          }
        }
        if (truncated) break;
      }
      return { rows, truncated, previousAvailable };
    },
  );
}

async function readRawWoltDaily(
  ctx: QueryCtx,
  params: DashboardMetricParams,
): Promise<RawWoltDailyBatch> {
  const locationKey = params.locations.map((location) => location.id).join(",");
  return await cached(
    params,
    `raw-sales-daily:wolt:${locationKey}:${params.previousFrom}:${params.to}`,
    async () => {
      const rows = await readSelectedLocationRows(params, (locationId, limit) =>
        ctx.db
          .query("woltSalesDaily")
          .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("locationId", locationId)
              .gte("dayStart", params.previousFrom)
              .lt("dayStart", params.to),
          )
          .take(limit),
      );
      return {
        rows: rows.slice(0, MAX_ROWS),
        truncated: rows.length > MAX_ROWS,
      };
    },
  );
}

async function salesDailyRows(
  ctx: QueryCtx,
  params: DashboardMetricParams,
): Promise<{
  rows: SalesDailyMetricRow[];
  truncated: boolean;
  previousAvailable: boolean;
}> {
  const source = params.salesSource ?? "onlinePos";
  return await cached(params, `sales-daily:${source}:${params.previousFrom}:${params.to}`, async () => {
    const paymentType = salesSourcePaymentType(source);
    const channel = paymentType
      ? "online"
      : source === "onlinePosOnline" ? "online" : source === "onlinePosStore" ? "store" : null;
    // A payment type source counts that one type as "online".
    let onlinePaymentTypes = new Set(paymentType ? [paymentType] : []);
    if (channel && !paymentType) {
      const settings = await cachedShared(
        params,
        `onlinepos-org-settings:${params.organizationId}`,
        () => getOnlinePosOrganizationSettings(ctx, params.organizationId),
      );
      onlinePaymentTypes = new Set(settings?.onlinePaymentTypes ?? []);
      if (onlinePaymentTypes.size === 0) {
        throw new ConvexError("Vælg online betalingstyper i OnlinePOS-indstillingerne");
      }
    }
    const locationCurrencies = new Map(
      params.locations.map((location) => [
        location.id,
        location.currency || DEFAULT_CURRENCY,
      ]),
    );
    const providers = salesSourceProviders(source);
    const [onlinePosRaw, woltRaw] = await Promise.all([
      providers.includes("onlinepos") ? readRawOnlinePosDaily(ctx, params) : null,
      providers.includes("wolt") ? readRawWoltDaily(ctx, params) : null,
    ]);
    const rows: SalesDailyMetricRow[] = [];
    if (onlinePosRaw) {
      for (const row of onlinePosRaw.rows) {
        // Days without a breakdown predate retained orders and cannot be split.
        if (channel && !row.paymentTypes) continue;
        const totals = channel
          ? splitPaymentTypes(row.paymentTypes!, onlinePaymentTypes)[channel]
          : row;
        rows.push({
          locationId: row.locationId,
          dayStart: row.dayStart,
          currency: locationCurrencies.get(row.locationId) ?? DEFAULT_CURRENCY,
          revenue: totals.revenue,
          orderCount: totals.orderCount,
          itemCount: totals.itemCount,
          canceledCount: 0,
          totalCount: totals.orderCount,
        });
      }
    }
    if (woltRaw) {
      for (const row of woltRaw.rows) {
        rows.push({
          locationId: row.locationId,
          dayStart: row.dayStart,
          currency:
            row.currency ||
            locationCurrencies.get(row.locationId) ||
            DEFAULT_CURRENCY,
          revenue: row.revenue,
          orderCount: row.orderCount,
          itemCount: row.itemCount,
          canceledCount: row.canceledCount,
          totalCount: row.totalCount,
        });
      }
    }
    const truncated =
      Boolean(onlinePosRaw?.truncated || woltRaw?.truncated) ||
      rows.length > MAX_ROWS;
    return {
      rows: rows.slice(0, MAX_ROWS),
      truncated,
      previousAvailable: onlinePosRaw ? onlinePosRaw.previousAvailable : true,
    };
  });
}

const salesRevenue: MetricComputer = async (ctx, params) => {
  const result = await salesDailyRows(ctx, params);
  const metric = seriesResult(
    "currency",
    result.rows.map((row) => ({
      timestamp: row.dayStart,
      locationId: row.locationId,
      value: row.revenue / 100,
    })),
    params,
    {
      ...currencyOptions(params, result.rows),
      truncated: result.truncated || undefined,
    },
  );
  if (!result.previousAvailable) {
    for (const series of metric.series) series.previousTotal = null;
  }
  return metric;
};

const salesOrderCount: MetricComputer = async (ctx, params) => {
  const result = await salesDailyRows(ctx, params);
  const metric = seriesResult(
    "count",
    result.rows.map((row) => ({
      timestamp: row.dayStart,
      locationId: row.locationId,
      value: row.orderCount,
    })),
    params,
    { truncated: result.truncated || undefined },
  );
  if (!result.previousAvailable) {
    for (const series of metric.series) series.previousTotal = null;
  }
  return metric;
};

const averageBasket: MetricComputer = async (ctx, params) => {
  const result = await salesDailyRows(ctx, params);
  const currencies = currencyOptions(params, result.rows);
  const groups = params.compare
    ? params.locations.map((location) => ({
        key: location.id,
        label: location.name,
      }))
    : [{ key: "all" as const, label: aggregateLocationLabel(params) }];
  const days = dayStarts(params.from, params.to, params.timeZone);
  let headlineRevenue = 0;
  let headlineOrders = 0;
  let headlinePreviousRevenue = 0;
  let headlinePreviousOrders = 0;
  const series = groups.map((group) => {
    const relevant = params.compare
      ? result.rows.filter((row) => row.locationId === group.key)
      : result.rows;
    const current = relevant.filter(
      (row) => row.dayStart >= params.from && row.dayStart < params.to,
    );
    const previous = relevant.filter(
      (row) =>
        row.dayStart >= params.previousFrom && row.dayStart < params.previousTo,
    );
    const byDay = new Map<number, { revenue: number; orders: number }>();
    for (const row of current) {
      const entry = byDay.get(row.dayStart) ?? { revenue: 0, orders: 0 };
      entry.revenue += row.revenue;
      entry.orders += row.orderCount;
      byDay.set(row.dayStart, entry);
    }
    const periodRevenue = current.reduce((sum, row) => sum + row.revenue, 0);
    const periodOrders = current.reduce((sum, row) => sum + row.orderCount, 0);
    const previousRevenue = previous.reduce((sum, row) => sum + row.revenue, 0);
    const previousOrders = previous.reduce(
      (sum, row) => sum + row.orderCount,
      0,
    );
    headlineRevenue += periodRevenue;
    headlineOrders += periodOrders;
    headlinePreviousRevenue += previousRevenue;
    headlinePreviousOrders += previousOrders;
    return {
      key: String(group.key),
      label: group.label,
      points: days.map((t) => {
        const entry = byDay.get(t);
        return {
          t,
          value: rounded(
            entry && entry.orders > 0 ? entry.revenue / 100 / entry.orders : 0,
          ),
        };
      }),
      total: rounded(periodOrders > 0 ? periodRevenue / 100 / periodOrders : 0),
      previousTotal: !result.previousAvailable
        ? null
        : rounded(
            previousOrders > 0 ? previousRevenue / 100 / previousOrders : 0,
          ),
    };
  });
  return {
    unit: "currency",
    series,
    ...currencies,
    truncated: result.truncated || undefined,
    ...(currencies.mixedCurrency
      ? {}
      : {
          headlineTotal: rounded(
            headlineOrders > 0 ? headlineRevenue / 100 / headlineOrders : 0,
          ),
          headlinePrevious: !result.previousAvailable
            ? null
            : rounded(
                headlinePreviousOrders > 0
                  ? headlinePreviousRevenue / 100 / headlinePreviousOrders
                  : 0,
              ),
        }),
  };
};

const woltCancellationRate: MetricComputer = async (ctx, params) => {
  const result = await salesDailyRows(ctx, {
    ...params,
    salesSource: "wolt",
  });
  const groups = params.compare
    ? params.locations.map((location) => ({
        key: location.id,
        label: location.name,
      }))
    : [{ key: "all" as const, label: aggregateLocationLabel(params) }];
  const days = dayStarts(params.from, params.to, params.timeZone);
  let headlineCanceled = 0;
  let headlineDelivered = 0;
  let headlinePreviousCanceled = 0;
  let headlinePreviousDelivered = 0;
  const series = groups.map((group) => {
    const relevant = params.compare
      ? result.rows.filter((row) => row.locationId === group.key)
      : result.rows;
    const current = relevant.filter(
      (row) => row.dayStart >= params.from && row.dayStart < params.to,
    );
    const previous = relevant.filter(
      (row) =>
        row.dayStart >= params.previousFrom && row.dayStart < params.previousTo,
    );
    const byDay = new Map<number, { canceled: number; delivered: number }>();
    for (const row of current) {
      const entry = byDay.get(row.dayStart) ?? { canceled: 0, delivered: 0 };
      entry.canceled += row.canceledCount;
      entry.delivered += row.orderCount;
      byDay.set(row.dayStart, entry);
    }
    const canceled = current.reduce((sum, row) => sum + row.canceledCount, 0);
    const delivered = current.reduce((sum, row) => sum + row.orderCount, 0);
    const previousCanceled = previous.reduce(
      (sum, row) => sum + row.canceledCount,
      0,
    );
    const previousDelivered = previous.reduce(
      (sum, row) => sum + row.orderCount,
      0,
    );
    headlineCanceled += canceled;
    headlineDelivered += delivered;
    headlinePreviousCanceled += previousCanceled;
    headlinePreviousDelivered += previousDelivered;
    const ratio = (canceledCount: number, deliveredCount: number) => {
      const denominator = deliveredCount + canceledCount;
      return denominator > 0 ? (canceledCount / denominator) * 100 : 0;
    };
    return {
      key: String(group.key),
      label: group.label,
      points: days.map((t) => {
        const entry = byDay.get(t);
        return {
          t,
          value: rounded(entry ? ratio(entry.canceled, entry.delivered) : 0),
        };
      }),
      total: rounded(ratio(canceled, delivered)),
      previousTotal: rounded(ratio(previousCanceled, previousDelivered)),
    };
  });
  const currentDenominator = headlineDelivered + headlineCanceled;
  const previousDenominator =
    headlinePreviousDelivered + headlinePreviousCanceled;
  return {
    unit: "percent",
    series,
    truncated: result.truncated || undefined,
    headlineTotal:
      currentDenominator > 0
        ? rounded((headlineCanceled / currentDenominator) * 100)
        : 0,
    headlinePrevious:
      previousDenominator > 0
        ? rounded((headlinePreviousCanceled / previousDenominator) * 100)
        : null,
  };
};

function nonLocationBreakdown(result: MetricResult) {
  const seriesKeys = new Set(result.series.map((series) => series.key));
  return result.breakdown?.filter((item) => !seriesKeys.has(item.key));
}

function aggregateResult(
  result: MetricResult,
  params: DashboardMetricParams,
): MetricResult {
  if (result.series.length <= 1) {
    return { ...result, breakdown: nonLocationBreakdown(result) };
  }
  const total =
    result.headlineTotal ??
    result.series.reduce((sum, series) => sum + series.total, 0);
  const previousValues = result.series.map((series) => series.previousTotal);
  const previousTotal =
    result.headlinePrevious !== undefined
      ? result.headlinePrevious
      : previousValues.some((value) => value === null)
        ? null
        : previousValues.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const byTime = new Map<number, number>();
  if (result.headlineTotal === undefined) {
    for (const series of result.series) {
      for (const point of series.points) {
        byTime.set(point.t, (byTime.get(point.t) ?? 0) + point.value);
      }
    }
  }
  return {
    ...result,
    breakdown: nonLocationBreakdown(result),
    series: [
      {
        key: "all",
        label: aggregateLocationLabel(params),
        points: [...byTime.entries()]
          .sort(([left], [right]) => left - right)
          .map(([t, value]) => ({ t, value: rounded(value) })),
        total: rounded(total),
        previousTotal: previousTotal === null ? null : rounded(previousTotal),
      },
    ],
  };
}

function restaurantLabel(index: number) {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return `Lokation ${label}`;
}

async function anonymousAliases(params: DashboardMetricParams) {
  if (params.ownLocationIds === null)
    return new Map<string, { key: string; label: string }>();
  const locations = params.anonymousLocations ?? params.locations;
  const comparisonGroups =
    params.anonymousComparisonGroups ?? params.comparisonGroups;
  const keys = new Set<string>();
  for (const location of locations) {
    if (!params.ownLocationIds.has(location.id)) keys.add(location.id);
  }
  for (const group of comparisonGroups ?? []) {
    if (group.locationIds.some((id) => !params.ownLocationIds?.has(id))) {
      keys.add(group.key);
    }
  }
  const scored = await Promise.all(
    [...keys].map(async (key) => {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`${params.anonymousSeed}:${key}`),
      );
      return { key, score: [...new Uint8Array(digest)].join(":") };
    }),
  );
  scored.sort((left, right) => left.score.localeCompare(right.score));
  return new Map(
    scored.map(({ key }, index) => [
      key,
      { key: `restaurant-${index + 1}`, label: restaurantLabel(index) },
    ]),
  );
}

async function applyAccessGranularity(
  result: MetricResult,
  params: DashboardMetricParams,
) {
  if (params.accessGranularity === "detail") return result;
  if (params.accessGranularity === "aggregate") {
    return aggregateResult(result, params);
  }
  const aliases = await anonymousAliases(params);
  if (!aliases.size) return result;
  return {
    ...result,
    series: result.series.map((series) => {
      const alias = aliases.get(series.key);
      return alias ? { ...series, ...alias } : series;
    }),
    breakdown: result.breakdown?.map((item) => {
      const alias = aliases.get(item.key);
      return alias ? { ...item, ...alias } : item;
    }),
  };
}

function withAccessGranularity(
  metricId: MetricId,
  computer: MetricComputer,
): MetricComputer {
  return async (ctx, params) => {
    const effectiveParams =
      metricRegistry[metricId].sensitive && !params.salesDetailAllowed
        ? { ...params, accessGranularity: "aggregate" as const }
        : params;
    return await applyAccessGranularity(
      await computer(ctx, effectiveParams),
      effectiveParams,
    );
  };
}

function withMetricMetadata(
  metricId: MetricId,
  computer: MetricComputer,
): MetricComputer {
  const accessAware = withAccessGranularity(metricId, computer);
  const configuredSource = metricRegistry[metricId].source;
  if (configuredSource === "internal") return accessAware;
  return async (ctx, params) => {
    const selectedSalesSource = resolveBuiltinSalesSource(
      metricId,
      params.salesSource,
    );
    const effectiveParams = selectedSalesSource
      ? { ...params, salesSource: selectedSalesSource }
      : params;
    if (effectiveParams.skipFreshness) {
      return await accessAware(ctx, effectiveParams);
    }
    const freshnessSources = selectedSalesSource
      ? salesSourceProviders(selectedSalesSource)
      : [configuredSource];
    const [result, freshness] = await Promise.all([
      accessAware(ctx, effectiveParams),
      integrationFreshness(ctx, effectiveParams, freshnessSources),
    ]);
    return { ...result, freshness };
  };
}

const predictedSalesRevenue: MetricComputer = async (ctx, params) => {
  if (params.scopeTruncated) {
    return {
      unit: "currency",
      series: [],
      emptyMessage: "Vælg færre lokationer for at se en samlet prognose",
    };
  }
  const now = params.now;
  const tomorrow = addDays(dateKey(now, params.timeZone), 1);
  const through = addDays(tomorrow, 7);
  const [storedLocationsRaw, forecastRows] = await Promise.all([
    Promise.all(
      params.locations.map((location) => ctx.db.get("locations", location.id)),
    ),
    Promise.all(
      params.locations.map((location) =>
        ctx.db
          .query("locationForecasts")
          .withIndex("by_organizationId_and_locationId", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("locationId", location.id),
          )
          .unique(),
      ),
    ),
  ]);
  const storedLocations: Doc<"locations">[] = storedLocationsRaw.map(
    (storedLocation) => {
      if (
        !storedLocation ||
        storedLocation.organizationId !== params.organizationId
      ) {
        throw new ConvexError("Lokationen findes ikke længere");
      }
      return storedLocation;
    },
  );
  const timeZones = await resolveLocationTimeZones(
    ctx,
    params.organizationId,
    storedLocations,
    { fallbackTimeZone: params.timeZone },
  );
  const selectedForecasts = await Promise.all(
    storedLocations.map(async (storedLocation, index) => {
      const forecast = forecastRows[index];
      const timeZone = timeZones.get(storedLocation._id) ?? params.timeZone;
      const points =
        forecast?.snapshot?.points.filter(
          (point) => point.date >= tomorrow && point.date < through,
        ) ?? [];
      if (
        !forecast ||
        !storedLocation.googlePlaceId ||
        !usesGoogleForecastLocation(forecast.profile) ||
        forecast.timeZone !== timeZone ||
        !forecast.updatedAt ||
        now - forecast.updatedAt > 26 * 3_600_000 ||
        points.length !== 7 ||
        forecast.snapshot?.modelVersion !== FORECAST_MODEL_VERSION
      ) {
        return null;
      }
      const opening = await getForecastOpeningHours(
        ctx,
        storedLocation,
        dateKey(now, timeZone),
        tomorrow,
        through,
      );
      if (forecast.snapshot.openingHoursKey !== opening.key) {
        return null;
      }
      return { forecast, points };
    }),
  );
  const forecasts = selectedForecasts.filter((forecast) => forecast !== null);
  if (!forecasts.length) {
    return {
      unit: "currency",
      series: [],
      emptyMessage:
        "Prognosen er ikke klar endnu. Tjek prognoseopsætningen i lokationens oplysninger, eller afvent opdaterede data.",
    };
  }
  const availableIds = new Set(forecasts.map(({ forecast }) => forecast.locationId));
  const partial = forecasts.length < params.locations.length;
  const availableParams = {
    ...params,
    locations: params.locations.filter((location) => availableIds.has(location.id)),
    scopeSelectsAllLocations: params.scopeSelectsAllLocations && !partial,
    from: zonedStart(tomorrow, params.timeZone),
    to: zonedStart(through, params.timeZone),
    previousFrom: 0,
    previousTo: 0,
  };
  const comparisonGroups = params.accessGranularity === "aggregate" ||
    (partial && !params.compare && !params.comparisonGroups?.length)
    ? [{
        key: "all",
        label: partial ? "Tilgængelige lokationer" : aggregateLocationLabel(params),
        locationIds: [...availableIds],
      }]
    : params.comparisonGroups?.flatMap((group) => {
        const locationIds = group.locationIds.filter((id) => availableIds.has(id));
        return locationIds.length ? [{ ...group, locationIds }] : [];
      });
  const result = seriesResult(
    "currency",
    forecasts.flatMap(({ forecast, points }) =>
      points.map((point) => ({
        timestamp: zonedStart(point.date, params.timeZone),
        locationId: forecast.locationId,
        value: point.value / 100,
      })),
    ),
    availableParams,
    currencyOptions(availableParams),
    comparisonGroups,
  );
  return {
    ...result,
    ...(partial ? {
      partialMessage: `Viser prognose for ${forecasts.length} af ${params.locations.length} lokationer`,
    } : {}),
    series: result.series.map((series) => ({ ...series, previousTotal: null })),
    truncated: partial ||
      forecasts.some(
        ({ forecast, points }) =>
          !forecast.snapshot?.productMixApplied ||
          points.some(
            (point) =>
              point.openMinutes !== 0 &&
              (!point.weatherApplied || !point.holidayApplied),
          ),
      ) || undefined,
    freshness: {
      lastSuccessAt: forecasts.length
        ? Math.min(...forecasts.map(({ forecast }) => forecast.updatedAt!))
        : null,
      staleLocationCount: forecasts.filter(
        ({ forecast }) => now - forecast.updatedAt! > 18 * 3_600_000,
      ).length,
      errorLocationCount: forecasts.filter(({ forecast }) =>
        Boolean(forecast.warning),
      ).length,
    },
  };
};

const withSalesSource = (computer: MetricComputer, salesSource: SalesSource): MetricComputer =>
  (ctx, params) => computer(ctx, { ...params, salesSource });

export const dashboardMetricComputers: Record<MetricId, MetricComputer | ExternalMetricComputer> = {
  cogsPercent: { kind: "external", provider: "monthlyReport" },
  labourPercent: { kind: "external", provider: "monthlyReport" },
  grossMarginPercent: { kind: "external", provider: "monthlyReport" },
  wastePercent: { kind: "external", provider: "monthlyReport" },
  rentPercent: { kind: "external", provider: "monthlyReport" },
  utilitiesPercent: { kind: "external", provider: "monthlyReport" },
  primeCostPercent: { kind: "external", provider: "monthlyReport" },
  ebitdaPercent: { kind: "external", provider: "monthlyReport" },
  googleRating: { kind: "external", provider: "googleMaps" },
  predictedSalesRevenue: withMetricMetadata("predictedSalesRevenue", predictedSalesRevenue),
  wasteQuantity: withMetricMetadata("wasteQuantity", wasteQuantity),
  wasteRegistrations: withMetricMetadata(
    "wasteRegistrations",
    wasteRegistrations,
  ),
  topWastedProducts: withMetricMetadata("topWastedProducts", topWastedProducts),
  wasteByCategory: withMetricMetadata("wasteByCategory", wasteByCategory),
  badDeliveries: withMetricMetadata("badDeliveries", badDeliveries),
  countCompliance: withMetricMetadata("countCompliance", countCompliance),
  openCounts: withMetricMetadata("openCounts", openCounts),
  transfers: withMetricMetadata("transfers", transfers),
  itemsMoved: withMetricMetadata("itemsMoved", itemsMoved),
  topTransferredProducts: withMetricMetadata(
    "topTransferredProducts",
    topTransferredProducts,
  ),
  staffFoodRegistrations: withMetricMetadata(
    "staffFoodRegistrations",
    staffFoodRegistrations,
  ),
  staffFoodPerEmployee: withMetricMetadata(
    "staffFoodPerEmployee",
    staffFoodPerEmployee,
  ),
  scheduledHours: withMetricMetadata("scheduledHours", scheduledHours),
  headcountToday: withMetricMetadata("headcountToday", headcountToday),
  locationComparison: withMetricMetadata(
    "locationComparison",
    locationComparison,
  ),
  salesRevenue: withMetricMetadata("salesRevenue", salesRevenue),
  salesOrderCount: withMetricMetadata("salesOrderCount", salesOrderCount),
  averageBasket: withMetricMetadata("averageBasket", averageBasket),
  onlineSalesRevenue: withMetricMetadata(
    "onlineSalesRevenue",
    withSalesSource(salesRevenue, "onlinePosOnline"),
  ),
  onlineSalesOrderCount: withMetricMetadata(
    "onlineSalesOrderCount",
    withSalesSource(salesOrderCount, "onlinePosOnline"),
  ),
  onlineAverageBasket: withMetricMetadata(
    "onlineAverageBasket",
    withSalesSource(averageBasket, "onlinePosOnline"),
  ),
  storeSalesRevenue: withMetricMetadata(
    "storeSalesRevenue",
    withSalesSource(salesRevenue, "onlinePosStore"),
  ),
  storeSalesOrderCount: withMetricMetadata(
    "storeSalesOrderCount",
    withSalesSource(salesOrderCount, "onlinePosStore"),
  ),
  storeAverageBasket: withMetricMetadata(
    "storeAverageBasket",
    withSalesSource(averageBasket, "onlinePosStore"),
  ),
  woltCancellationRate: withMetricMetadata(
    "woltCancellationRate",
    woltCancellationRate,
  ),
};
