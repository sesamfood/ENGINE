"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { useMutation, type RequestForQueries } from "convex/react";
import { useQueries, useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@/convex/_generated/api";
import { useActiveOrganization } from "@/lib/active-organization";
import {
  canBatchCustomMetric,
  customMetricVisualizations,
  ratioMetricVisualizations,
} from "@/lib/dashboard/datasets";
import { isTargetWidget } from "@/lib/dashboard/target-dashboard";
import { metricRegistry } from "@/lib/dashboard/registry";
import {
  dashboardMetricUsesSummary,
  dashboardSummarySourcesFor,
} from "@/lib/dashboard/summary-sources";
import { dashboardColumns, layoutDashboardWidgets, widgetSizeSpans } from "@/lib/dashboard/layout";
import type {
  ComparisonPeriod,
  CustomMetricSpec,
  DashboardRange,
  DashboardScope,
  MetricId,
  MetricResult,
  VisualizationId,
  WidgetInstance,
} from "@/lib/dashboard/types";
import {
  comparisonTooltipLabel,
  DashboardGridWidget,
} from "./dashboard-grid-widget";
import { useLiveMetrics } from "./use-live-metrics";
import { useFinancialMetrics } from "./use-financial-metrics";

const CustomMetricBuilder = dynamic(() =>
  import("./custom-metric-builder").then((module) => module.CustomMetricBuilder),
);
const EditableDashboardGrid = dynamic(() =>
  import("./editable-dashboard-grid").then((module) => module.EditableDashboardGrid),
);

const METRIC_BATCH_SIZE = 6;
const SUMMARY_REBUILD_CHECK_TTL_MS = 10 * 60 * 1_000;
const checkedSummarySources = new Map<string, number>();

function metricBatchKey(
  widget: WidgetInstance,
  defaultRange: DashboardRange,
  customMetrics: ReadonlyMap<string, { spec: CustomMetricSpec }>,
) {
  const range = widget.range
    ? `${widget.range}::`
    : `${defaultRange.preset}:${defaultRange.from ?? ""}:${defaultRange.to ?? ""}`;
  if (widget.metric.kind === "custom") {
    const spec = customMetrics.get(String(widget.metric.id))?.spec;
    if (spec && canBatchCustomMetric(spec)) return `custom:daily:${range}`;
    return `custom:${widget.key}`;
  }
  if (widget.metric.id === "predictedSalesRevenue") {
    return `${widget.metric.id}:${range}`;
  }
  const sourceTable = metricRegistry[widget.metric.id].sourceTables[0];
  if (sourceTable === "salesDaily") {
    const salesSource = widget.options?.salesSource ?? "onlinePos";
    const providerBucket = salesSource === "wolt" ? "wolt" : salesSource === "combined" ? "combined" : "onlinepos";
    return `${range}:${sourceTable}:${providerBucket}`;
  }
  return `${range}:${sourceTable}`;
}

function groupMetricBatches(
  widgets: WidgetInstance[],
  defaultRange: DashboardRange,
  customMetrics: ReadonlyMap<string, { spec: CustomMetricSpec }>,
  customMetricsLoading: boolean,
) {
  const groups = new Map<string, WidgetInstance[]>();
  for (const widget of widgets) {
    if (widget.metric.kind === "custom" && customMetricsLoading) continue;
    if (
      widget.metric.kind === "builtin" &&
      (metricRegistry[widget.metric.id].live ||
        metricRegistry[widget.metric.id].source === "monthlyReport")
    ) {
      continue;
    }
    const key = metricBatchKey(widget, defaultRange, customMetrics);
    groups.set(key, [...(groups.get(key) ?? []), widget]);
  }
  const grouped = [...groups.values()];
  return grouped.flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / METRIC_BATCH_SIZE) }, (_, index) =>
      group.slice(index * METRIC_BATCH_SIZE, (index + 1) * METRIC_BATCH_SIZE),
    ),
  );
}

function useMetricBatches(
  batches: WidgetInstance[][],
  scope: DashboardScope,
  range: DashboardRange,
  comparison: ComparisonPeriod | undefined,
  now: number,
  publicAccess?: { token: string; accessKey: string },
) {
  const publicToken = publicAccess?.token;
  const publicAccessKey = publicAccess?.accessKey;
  const [failedBatches, setFailedBatches] = useState<string[]>([]);
  const groups = useMemo(
    () =>
      batches.map((widgets) => {
        const requests = widgets.map(
          ({ key, metric, visualization, range: widgetRange, comparison: widgetComparison, options }) => ({
            key,
            metric,
            visualization,
            range: widgetRange,
            ...(widgetComparison ? { comparison: widgetComparison } : {}),
            ...(options?.salesSource ? { salesSource: options.salesSource } : {}),
          }),
        );
        const request: RequestForQueries[string] =
          publicToken !== undefined && publicAccessKey !== undefined
            ? {
                query: api.dashboardShare.getSharedMetrics,
                args: { token: publicToken, accessKey: publicAccessKey, widgets: requests, now },
              }
            : {
                query: api.dashboard.getMetrics,
                args: {
                  widgets: requests,
                  scope,
                  range,
                  ...(comparison ? { comparison } : {}),
                  now,
                },
              };
        return {
          signature: JSON.stringify(request.args),
          request,
          widgets: requests,
          canSplit: widgets.length > 1,
        };
      }),
    [batches, scope, range, comparison, now, publicToken, publicAccessKey],
  );
  const requests = useMemo(
    () =>
      groups.flatMap((group) =>
        group.canSplit && failedBatches.includes(group.signature)
          ? group.widgets.map((widget) => ({
              signature: `${group.signature}:${widget.key}`,
              request: { ...group.request, args: { ...group.request.args, widgets: [widget] } },
              widgets: [widget],
              canSplit: false,
            }))
          : [group],
      ),
    [failedBatches, groups],
  );
  const queries = useMemo(
    () => Object.fromEntries(requests.map(({ signature, request }) => [signature, request])),
    [requests],
  );
  const results: Record<string, { key: string; result: MetricResult }[] | Error | undefined> =
    useQueries(queries);
  const failed = groups.flatMap((group) =>
    group.canSplit &&
    (failedBatches.includes(group.signature) || results[group.signature] instanceof Error)
      ? [group.signature]
      : [],
  );
  if (
    failed.length !== failedBatches.length ||
    failed.some((signature, index) => signature !== failedBatches[index])
  ) {
    setFailedBatches(failed);
  }
  return useMemo(() => {
    const byWidget = new Map<string, MetricResult | Error>();
    for (const { signature, widgets, canSplit } of requests) {
      const result = results[signature];
      if (result instanceof Error) {
        if (!canSplit) {
          for (const widget of widgets) byWidget.set(widget.key, result);
        }
      } else {
        for (const item of result ?? []) byWidget.set(item.key, item.result);
      }
    }
    return byWidget;
  }, [requests, results]);
}

export function DashboardGrid({
  widgets,
  scope,
  range,
  comparison,
  now,
  editable = false,
  publicAccess,
  lockTargetWidgets = false,
  onChange,
}: {
  widgets: WidgetInstance[];
  scope: DashboardScope;
  range: DashboardRange;
  comparison?: ComparisonPeriod;
  now: number;
  editable?: boolean;
  publicAccess?: { token: string; accessKey: string };
  lockTargetWidgets?: boolean;
  onChange?: (widgets: WidgetInstance[]) => void;
}) {
  const [editingWidgetKey, setEditingWidgetKey] = useState<string | null>(null);
  const activeOrganizationId = useActiveOrganization().data?.id;
  const customMetrics = useQuery(
    api.customMetrics.list,
    !publicAccess && widgets.some((widget) => widget.metric.kind === "custom") ? {} : "skip",
  );
  const requestSummaryRebuild = useMutation(api.dashboardSummaries.requestRebuild);
  const requestSharedSummaryRebuild = useMutation(api.dashboardShare.requestSummaryRebuild);
  const publicToken = publicAccess?.token;
  const publicAccessKey = publicAccess?.accessKey;
  const summaryScopeKey =
    publicToken !== undefined
      ? `share:${publicToken}`
      : activeOrganizationId
        ? `org:${activeOrganizationId}`
        : null;
  const summaryMetricKey = [
    ...new Set(
      widgets.flatMap((widget) =>
        widget.metric.kind === "builtin" && dashboardMetricUsesSummary(widget.metric.id)
          ? [widget.metric.id]
          : [],
      ),
    ),
  ]
    .sort()
    .join(",");

  useEffect(() => {
    if (!summaryMetricKey) return;
    const metricIds = summaryMetricKey.split(",") as MetricId[];
    const checkedAt = Date.now();
    const pendingMetricIds = summaryScopeKey
      ? metricIds.filter((metricId) =>
          dashboardSummarySourcesFor([metricId]).some((source) => {
            const lastChecked = checkedSummarySources.get(`${summaryScopeKey}:${source}`);
            return (
              lastChecked === undefined || checkedAt - lastChecked >= SUMMARY_REBUILD_CHECK_TTL_MS
            );
          }),
        )
      : metricIds;
    if (pendingMetricIds.length === 0) return;

    const markedKeys = summaryScopeKey
      ? dashboardSummarySourcesFor(pendingMetricIds).map(
          (source) => `${summaryScopeKey}:${source}`,
        )
      : [];
    for (const key of markedKeys) {
      checkedSummarySources.set(key, checkedAt);
    }

    const request =
      publicToken !== undefined && publicAccessKey !== undefined
        ? requestSharedSummaryRebuild({
            token: publicToken,
            accessKey: publicAccessKey,
            metricIds: pendingMetricIds,
          })
        : requestSummaryRebuild({ metricIds: pendingMetricIds });
    void request.catch(() => {
      for (const key of markedKeys) {
        if (checkedSummarySources.get(key) === checkedAt) {
          checkedSummarySources.delete(key);
        }
      }
      // Summary preparation is intentionally best effort. Metrics fall back to raw data.
    });
  }, [
    publicAccessKey,
    publicToken,
    requestSharedSummaryRebuild,
    requestSummaryRebuild,
    summaryMetricKey,
    summaryScopeKey,
  ]);

  const customMetricLabels = useMemo(
    () => new Map((customMetrics ?? []).map((metric) => [String(metric.id), metric.name] as const)),
    [customMetrics],
  );
  const customMetricsById = useMemo(
    () => new Map((customMetrics ?? []).map((metric) => [String(metric.id), metric] as const)),
    [customMetrics],
  );
  const customVisualizationsById = useMemo(
    () =>
      new Map<string, readonly VisualizationId[]>(
        (customMetrics ?? []).map((metric) => [
          String(metric.id),
          (metric.spec.kind === "ratio" ? ratioMetricVisualizations : customMetricVisualizations).filter(
            (value) =>
              Boolean(metric.spec.dimension) ||
              (value !== "donut" && value !== "list" && value !== "table"),
          ),
        ]),
      ),
    [customMetrics],
  );
  const customMetricsLoading = !publicAccess && customMetrics === undefined;
  const metricBatches = useMemo(
    () => groupMetricBatches(widgets, range, customMetricsById, customMetricsLoading),
    [customMetricsById, customMetricsLoading, range, widgets],
  );
  const batchMetricResults = useMetricBatches(
    metricBatches,
    scope,
    range,
    comparison,
    now,
    publicAccess,
  );
  const financialMetrics = useFinancialMetrics(widgets, scope, range, now, !publicAccess);
  const metricResults = useMemo(() => {
    if (financialMetrics.size === 0) return batchMetricResults;
    const merged = new Map(batchMetricResults);
    for (const [key, result] of financialMetrics) merged.set(key, result);
    return merged;
  }, [batchMetricResults, financialMetrics]);
  const liveMetrics = useLiveMetrics(widgets, scope, !publicAccess);

  const layout = useMemo(() => layoutDashboardWidgets(widgets), [widgets]);
  const sortedLayout = useMemo(
    () =>
      [...layout].sort(
        (left, right) =>
          (left.position?.row ?? 0) - (right.position?.row ?? 0) ||
          (left.position?.column ?? 0) - (right.position?.column ?? 0),
      ),
    [layout],
  );
  const handleEditCustomMetricByKey = useCallback((key: string) => {
    setEditingWidgetKey(key);
  }, []);

  const editingWidget = layout.find((widget) => widget.key === editingWidgetKey);
  const editingMetric =
    editingWidget?.metric.kind === "custom"
      ? customMetricsById.get(String(editingWidget.metric.id))
      : undefined;

  return (
    <>
      {editable ? (
        <EditableDashboardGrid
          layout={layout}
          scope={scope}
          range={range}
          now={now}
          budgetAllowed={!publicAccess}
          lockTargetWidgets={lockTargetWidgets}
          metricResults={metricResults}
          liveByWidget={liveMetrics.byWidget}
          onLiveRetry={liveMetrics.retry}
          customMetricLabels={customMetricLabels}
          customVisualizationsById={customVisualizationsById}
          onEditCustomMetricByKey={handleEditCustomMetricByKey}
          onChange={onChange}
        />
      ) : (
        <div
          className="@container/dashboard grid"
          style={{ "--dashboard-columns": dashboardColumns } as CSSProperties}
        >
          <div data-dashboard-grid className="dashboard-grid col-start-1 row-start-1 grid grid-flow-row">
            {sortedLayout.map((widget) => {
              const customId = widget.metric.kind === "custom" ? String(widget.metric.id) : null;
              const result = metricResults.get(widget.key);
              return (
                <div
                  key={widget.key}
                  data-dashboard-widget
                  style={
                {
                  "--dashboard-column-start": (widget.position?.column ?? 0) + 1,
                  "--dashboard-column-span": widgetSizeSpans[widget.size].columns,
                  "--dashboard-row-start": (widget.position?.row ?? 0) + 1,
                  "--dashboard-row-span": widgetSizeSpans[widget.size].rows,
                } as CSSProperties
              }
                  className="dashboard-grid-item min-w-0 rounded-xl transition-widget duration-150"
                >
                  <DashboardGridWidget
                    widget={widget}
                    result={result}
                    live={liveMetrics.byWidget.get(widget.key)}
                    onLiveRetry={liveMetrics.retry}
                    metricLabel={
                      customId !== null
                        ? (customMetricLabels.get(customId) ?? "Tilpasset måling")
                        : metricRegistry[widget.metric.id as keyof typeof metricRegistry].label
                    }
                    tooltipLabel={comparisonTooltipLabel(scope, result)}
                    range={range}
                    scope={scope}
                    now={now}
                    budgetAllowed={!publicAccess}
                    editable={false}
                    visualizations={
                      customId !== null ? customVisualizationsById.get(customId) : undefined
                    }
                    locked={lockTargetWidgets && isTargetWidget(widget)}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
      {editingWidget && editingMetric ? (
        <CustomMetricBuilder
          key={`${editingWidget.key}:${editingMetric.updatedAt}`}
          open
          onOpenChange={(open) => {
            if (!open) setEditingWidgetKey(null);
          }}
          scope={scope}
          range={range}
          now={now}
          metric={editingMetric}
          initialVisualization={editingWidget.visualization}
          mode="widget"
          onSaved={() => setEditingWidgetKey(null)}
        />
      ) : null}
    </>
  );
}
