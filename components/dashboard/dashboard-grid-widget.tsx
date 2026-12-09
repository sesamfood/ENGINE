"use client";

import { memo, useCallback } from "react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@/convex/_generated/api";
import { getUserErrorMessage } from "@/lib/user-errors";
import { supportsTarget, widgetTarget } from "@/lib/dashboard/target";
import type {
  ComparisonPeriod,
  DashboardRange,
  DashboardScope,
  MetricResult,
  SalesSource,
  VisualizationId,
  WidgetInstance,
  WidgetRangePreset,
  WidgetSize,
  WidgetTarget,
} from "@/lib/dashboard/types";
import { DashboardWidget } from "./dashboard-widget";
import type { LiveMetricState } from "./use-live-metrics";
import type { YAxisValues } from "./y-axis-settings";

export function comparisonTooltipLabel(
  scope: DashboardScope,
  result?: MetricResult | Error,
) {
  if (!result || result instanceof Error || result.series.length <= 1) return undefined;
  return scope.locationIds === null
    ? "Alle lokationer"
    : `${scope.locationIds.length} lokationer`;
}

export type WidgetUpdateFn = (
  key: string,
  updater: (widget: WidgetInstance) => WidgetInstance,
) => void;

export const DashboardGridWidget = memo(function DashboardGridWidget({
  widget,
  result,
  live,
  metricLabel,
  tooltipLabel,
  range,
  scope,
  now,
  budgetAllowed,
  editable,
  resizing = false,
  visualizations,
  canEditCustomMetric = false,
  onUpdateWidget,
  onEditCustomMetricByKey,
  onLiveRetry,
  onResizeWidget,
  onRemoveWidget,
  locked,
}: {
  widget: WidgetInstance;
  result?: MetricResult | Error;
  live?: LiveMetricState;
  metricLabel?: string;
  tooltipLabel?: string;
  range: DashboardRange;
  scope: DashboardScope;
  now: number;
  budgetAllowed: boolean;
  editable: boolean;
  resizing?: boolean;
  visualizations?: readonly VisualizationId[];
  canEditCustomMetric?: boolean;
  onUpdateWidget?: WidgetUpdateFn;
  onEditCustomMetricByKey?: (key: string) => void;
  onLiveRetry?: () => void;
  onResizeWidget?: (key: string, size: WidgetSize, complete: boolean) => void;
  onRemoveWidget?: (key: string) => void;
  locked?: boolean;
}) {
  const widgetKey = widget.key;
  const budget = useQuery(
    api.dashboard.getBudgetTarget,
    budgetAllowed && widgetTarget(widget)?.kind === "budget"
      ? { scope, range: widget.range ? { preset: widget.range } : range, now }
      : "skip",
  );
  const locationTarget = useQuery(
    api.locationTargets.getForScope,
    budgetAllowed && widget.metric.kind === "builtin" && widgetTarget(widget)?.kind === "location"
      ? {
          metricId: widget.metric.id,
          scope,
          range: widget.range ? { preset: widget.range } : range,
          now,
          ...(widget.options?.salesSource ? { salesSource: widget.options.salesSource } : {}),
        }
      : "skip",
  );

  const handleVisualizationChange = useCallback(
    (visualization: VisualizationId) => {
      onUpdateWidget?.(widgetKey, (current) => {
        const next = { ...current, visualization };
        if (!next.options?.target || supportsTarget(next)) return next;
        const options = { ...next.options };
        delete options.target;
        return { ...next, options: Object.keys(options).length ? options : undefined };
      });
    },
    [onUpdateWidget, widgetKey],
  );

  const handleRangeChange = useCallback(
    (nextRange: WidgetRangePreset | undefined) => {
      onUpdateWidget?.(widgetKey, (current) => ({ ...current, range: nextRange }));
    },
    [onUpdateWidget, widgetKey],
  );

  const handleComparisonChange = useCallback(
    (nextComparison: ComparisonPeriod | undefined) => {
      onUpdateWidget?.(widgetKey, (current) => ({ ...current, comparison: nextComparison }));
    },
    [onUpdateWidget, widgetKey],
  );

  const handleSalesSourceChange = useCallback(
    (salesSource: SalesSource) => {
      onUpdateWidget?.(widgetKey, (current) => ({
        ...current,
        options: { ...current.options, salesSource },
      }));
    },
    [onUpdateWidget, widgetKey],
  );

  const handleYAxisChange = useCallback(
    (axis: YAxisValues) => {
      onUpdateWidget?.(widgetKey, (current) => {
        const options = { ...current.options };
        if (axis.min === undefined) delete options.yAxisMin;
        else options.yAxisMin = axis.min;
        if (axis.max === undefined) delete options.yAxisMax;
        else options.yAxisMax = axis.max;
        return { ...current, options: Object.keys(options).length ? options : undefined };
      });
    },
    [onUpdateWidget, widgetKey],
  );

  const handleTargetChange = useCallback(
    (target: WidgetTarget | undefined) => {
      onUpdateWidget?.(widgetKey, (current) => {
        const options = { ...current.options };
        delete options.goalPercent;
        if (target) options.target = target;
        else delete options.target;
        return { ...current, options: Object.keys(options).length ? options : undefined };
      });
    },
    [onUpdateWidget, widgetKey],
  );

  const handleEditCustomMetric = useCallback(() => {
    onEditCustomMetricByKey?.(widgetKey);
  }, [onEditCustomMetricByKey, widgetKey]);

  const handleResize = useCallback(
    (size: WidgetSize, complete: boolean) => {
      onResizeWidget?.(widgetKey, size, complete);
    },
    [onResizeWidget, widgetKey],
  );

  const handleRemove = useCallback(() => {
    onRemoveWidget?.(widgetKey);
  }, [onRemoveWidget, widgetKey]);

  return (
    <DashboardWidget
      widget={widget}
      result={result instanceof Error ? undefined : result}
      live={live}
      error={
        result instanceof Error
          ? getUserErrorMessage(result, "Målingen kunne ikke indlæses. Prøv en kortere periode.")
          : undefined
      }
      metricLabel={metricLabel}
      tooltipLabel={tooltipLabel}
      range={range}
      now={now}
      budget={budget}
      locationTarget={locationTarget}
      editable={editable}
      resizing={resizing}
      onVisualizationChange={editable ? handleVisualizationChange : undefined}
      visualizations={visualizations}
      onRangeChange={editable ? handleRangeChange : undefined}
      onComparisonChange={editable ? handleComparisonChange : undefined}
      onSalesSourceChange={editable ? handleSalesSourceChange : undefined}
      onYAxisChange={editable ? handleYAxisChange : undefined}
      onTargetChange={editable ? handleTargetChange : undefined}
      onEditCustomMetric={editable && canEditCustomMetric ? handleEditCustomMetric : undefined}
      onLiveRetry={live ? onLiveRetry : undefined}
      onResize={editable ? handleResize : undefined}
      onRemove={editable ? handleRemove : undefined}
      locked={locked}
    />
  );
});
