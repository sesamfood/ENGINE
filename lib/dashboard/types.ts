import type { Id } from "@/convex/_generated/dataModel";

export const DEFAULT_CURRENCY = "DKK";

export const metricIds = [
  "wasteQuantity",
  "wasteRegistrations",
  "topWastedProducts",
  "wasteByCategory",
  "badDeliveries",
  "countCompliance",
  "openCounts",
  "transfers",
  "itemsMoved",
  "topTransferredProducts",
  "staffFoodRegistrations",
  "staffFoodPerEmployee",
  "scheduledHours",
  "headcountToday",
  "locationComparison",
  "salesRevenue",
  "predictedSalesRevenue",
  "salesOrderCount",
  "averageBasket",
  "onlineSalesRevenue",
  "onlineSalesOrderCount",
  "onlineAverageBasket",
  "storeSalesRevenue",
  "storeSalesOrderCount",
  "storeAverageBasket",
  "woltCancellationRate",
  "googleRating",
  "cogsPercent",
  "labourPercent",
  "grossMarginPercent",
  "wastePercent",
  "rentPercent",
  "utilitiesPercent",
  "primeCostPercent",
  "ebitdaPercent",
] as const;

export const visualizationIds = [
  "kpi",
  "line",
  "bar",
  "area",
  "donut",
  "gauge",
  "list",
  "table",
  "goal",
] as const;

export const DEFAULT_GOAL_PERCENT = 10;

export const targetPeriods = ["day", "week", "month"] as const;
export type TargetPeriod = (typeof targetPeriods)[number];
export type WidgetTarget =
  | { kind: "comparison"; percent: number; period?: TargetPeriod }
  | { kind: "manual"; amount: number; period: TargetPeriod }
  | { kind: "budget" }
  /** Follows the target a manager set for the selected locations. */
  | { kind: "location" }
  /** Opts a widget out of the automatic location target. */
  | { kind: "none" };

const widgetColumnSpans = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const widgetRowSpans = [1, 2, 3, 4] as const;

export type WidgetSize = `${(typeof widgetColumnSpans)[number]}x${(typeof widgetRowSpans)[number]}`;

export const widgetSizes = widgetRowSpans.flatMap((rows) => widgetColumnSpans.map((columns): WidgetSize => `${columns}x${rows}`));

export const rangePresets = [
  "today",
  "yesterday",
  "7days",
  "30days",
  "thisMonth",
  // The calendar period so far, measured against the whole period's target. Used by target widgets.
  "week",
  "month",
  "custom",
] as const;

export type MetricId = (typeof metricIds)[number];
export type VisualizationId = (typeof visualizationIds)[number];
export type RangePreset = (typeof rangePresets)[number];
export type WidgetRangePreset = Exclude<RangePreset, "custom">;
export const comparisonPeriods = ["lastYear", "previousPeriod"] as const;
export type ComparisonPeriod = (typeof comparisonPeriods)[number];
export const DEFAULT_COMPARISON_PERIOD: ComparisonPeriod = "lastYear";
export const comparisonPeriodLabels: Record<ComparisonPeriod, string> = {
  lastYear: "Sidste år",
  previousPeriod: "Forrige periode",
};
export const salesSources = ["onlinePos", "onlinePosStore", "onlinePosOnline", "wolt", "combined"] as const;
// "onlinePos:<payment type>" limits OnlinePOS sales to one payment type.
export type SalesSource = (typeof salesSources)[number] | `onlinePos:${string}`;

export function salesSourcePaymentType(source: SalesSource) {
  return source.startsWith("onlinePos:") ? source.slice("onlinePos:".length) : null;
}

export type CustomMetricDatasetId =
  | "waste"
  | "badDelivery"
  | "transfers"
  | "staffFood"
  | "shifts"
  | "counts"
  | "salesDaily"
  | "salesOrders"
  | "salesLines"
  | "woltOrders"
  | "woltOrderItems";
export type CustomMetricFilter = {
  field: string;
  op: "in" | "notIn";
  values: string[];
};
export type CustomMetricQuerySpec = {
  dataset: CustomMetricDatasetId;
  measure: string;
  filters: CustomMetricFilter[];
};
export type CustomMetricDimensionFilter = {
  op: "in" | "notIn";
  values: string[];
  namePatterns?: string[];
};
export type CustomMetricSpec =
  | {
      kind: "single";
      query: CustomMetricQuerySpec;
      dimension?: string;
      dimensionFilter?: CustomMetricDimensionFilter;
      bucket: "day" | "week" | "month";
      limit?: number;
    }
  | {
      kind: "ratio";
      numerator: CustomMetricQuerySpec;
      denominator: CustomMetricQuerySpec;
      dimension?: string;
      dimensionFilter?: CustomMetricDimensionFilter;
      bucket: "day" | "week" | "month";
      limit?: number;
    };
export type MetricUnit =
  "count" | "currency" | "percent" | "quantity" | "hours";

export type MetricSeries = {
  key: string;
  label: string;
  points: { t: number; value: number }[];
  total: number;
  previousTotal: number | null;
  /** Last year's daily values moved onto this year's dates, so daily targets can follow them. */
  previousPoints?: { t: number; value: number }[];
};

export type MetricResult = {
  unit: MetricUnit;
  series: MetricSeries[];
  emptyMessage?: string;
  partialMessage?: string;
  warning?: { title: string; items: string[] };
  breakdown?: { key: string; label: string; value: number }[];
  target?: number;
  scaleMax?: number;
  truncated?: boolean;
  currency?: string;
  mixedCurrency?: boolean;
  freshness?: {
    lastSuccessAt: number | null;
    staleLocationCount: number;
    errorLocationCount: number;
    affectedLocationNames?: string[];
  };
  // Optional weighted headline for ratio metrics. KPI/%-change prefer this over
  // summing series totals, which is wrong for averages in compare scope.
  headlineTotal?: number;
  headlinePrevious?: number | null;
  /** The comparison actually used; last year falls back to the previous period without data. */
  comparison?: ComparisonPeriod;
};

export type LiveMetricResult = {
  result: MetricResult;
  retrievedAt: number;
  locations: {
    key: string;
    label: string;
    state: "ready" | "unlinked" | "unrated" | "reconnect" | "notConfigured" | "rateLimited" | "unavailable";
  }[];
  attributions: { provider: string; providerUri?: string }[];
};

export type WidgetInstance = {
  key: string;
  metric:
    | { kind: "builtin"; id: MetricId }
    | { kind: "custom"; id: Id<"customMetrics"> };
  visualization: VisualizationId;
  size: WidgetSize;
  position?: { column: number; row: number };
  range?: WidgetRangePreset;
  comparison?: ComparisonPeriod;
  options?: {
    limit?: number;
    yAxisMin?: number;
    yAxisMax?: number;
    /** Sales widgets default to OnlinePOS for backwards compatibility. */
    salesSource?: SalesSource;
    /** Legacy goal percentage, read only when `target` is missing. */
    goalPercent?: number;
    target?: WidgetTarget;
  };
};

export type DashboardScope = {
  mode: "aggregate" | "compare";
  locationIds: Id<"locations">[] | null;
  level?: "organization" | "market" | "operator" | "location";
  parentId?: string;
};

export type DashboardRange = {
  preset: RangePreset;
  from?: string;
  to?: string;
};

export type DashboardConfig = {
  widgets: WidgetInstance[];
  scope: DashboardScope;
  range: DashboardRange;
  updatedAt: number | null;
};
