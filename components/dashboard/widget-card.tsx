"use client";

import { useIntegrations } from "@/integrations/use-integrations";
import { salesSourceOptions } from "@/integrations/dashboard";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@/convex/_generated/api";

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import {
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  ChartNoAxesCombinedIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  MinusIcon,
  PencilIcon,
  Settings2Icon,
  TargetIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { defaultSalesSource, metricRegistry, supportsSalesSource, visualizationLabels } from "@/lib/dashboard/registry";
import { widgetSizeSpans } from "@/lib/dashboard/layout";
import { comparisonPeriodLabels, comparisonPeriods, widgetSizes, type ComparisonPeriod, type DashboardRange, type MetricResult, type SalesSource, type WidgetInstance, type WidgetRangePreset, type WidgetSize, type WidgetTarget, type VisualizationId } from "@/lib/dashboard/types";
import { visualizationRegistry } from "@/lib/dashboard/visualizations";
import { visualizationHasYAxis, YAxisSettings, type YAxisValues } from "./y-axis-settings";
import { TargetSettings } from "./target-settings";
import { supportsTarget, targetReached, targetVisualizations, widgetTarget, type ResolvedTarget } from "@/lib/dashboard/target";
import { comparisonPeriodText, completeDayTotals, formatMetricValue, previousTotal, total } from "./visualizations/utils";
import { isTargetWidget } from "@/lib/dashboard/target-dashboard";
import { LiveMetricContent, MetricSourceAttribution } from "./live-metric-content";
import type { LiveMetricState } from "./use-live-metrics";

type ResizeSession = {
  pointerId: number;
  startX: number;
  startY: number;
  width: number;
  height: number;
  cellWidth: number;
  rowHeight: number;
  columnGap: number;
  rowGap: number;
  columns: number;
  original: WidgetSize;
  current: WidgetSize;
};

export const widgetRangeOptions = [
  { value: "board", label: "Følg dashboard" },
  { value: "today", label: "I dag" },
  { value: "yesterday", label: "I går" },
  { value: "7days", label: "7 dage" },
  { value: "30days", label: "30 dage" },
  { value: "thisMonth", label: "Denne måned" },
];

export const widgetComparisonOptions = [
  { value: "board", label: "Sammenlign: dashboard" },
  ...comparisonPeriods.map((value) => ({ value, label: `Sammenlign: ${comparisonPeriodLabels[value].toLocaleLowerCase("da")}` })),
];

const freshnessDateTimeFormat = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "medium",
  timeStyle: "short",
});
const changePercentFormat = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 1,
});
const targetPercentFormat = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 0,
});

function FreshnessNotice({
  freshness,
}: {
  freshness: NonNullable<MetricResult["freshness"]>;
}) {
  const hasError = freshness.errorLocationCount > 0;
  const isStale = freshness.staleLocationCount > 0;
  const label = hasError
    ? "Synkroniseringsfejl"
    : isStale
      ? "Data kan være forældede"
      : "Data opdateret";
  const affected = freshness.affectedLocationNames ?? [];
  return (
    <Popover>
      <PopoverTrigger openOnHover
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label={label}
          />
        }
      >
        {hasError || isStale ? (
          <CircleAlertIcon className={hasError ? "text-destructive" : "text-muted-foreground"} />
        ) : (
          <CircleCheckIcon className="text-primary" />
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverHeader>
          <PopoverTitle>{label}</PopoverTitle>
          <PopoverDescription>
            Senest gennemført: {freshness.lastSuccessAt === null ? "Aldrig" : freshnessDateTimeFormat.format(freshness.lastSuccessAt)}
          </PopoverDescription>
        </PopoverHeader>
        {isStale ? (
          <p className="text-sm text-muted-foreground">
            {freshness.staleLocationCount} {freshness.staleLocationCount === 1 ? "lokation har" : "lokationer har"} data, der kan være forældede.
          </p>
        ) : null}
        {freshness.errorLocationCount > 0 ? (
          <p className="text-sm text-destructive">
            {freshness.errorLocationCount} {freshness.errorLocationCount === 1 ? "lokation" : "lokationer"} har synkroniseringsfejl.
          </p>
        ) : null}
        {affected.length > 0 ? (
          <div className="text-sm">
            <p className="font-medium">Berørte lokationer</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {affected.slice(0, 10).map((name) => <li key={name}>{name}</li>)}
            </ul>
            {affected.length > 10 ? <p className="mt-1 text-muted-foreground">+ {affected.length - 10} flere</p> : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function TruncatedNotice() {
  return (
    <Popover>
      <PopoverTrigger openOnHover
        render={<button type="button" className="inline-flex min-h-11 shrink-0 items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label="Begrænset data: se forklaring" />}
      >
        <Badge variant="secondary">Begrænset data</Badge>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverHeader>
          <PopoverTitle>Begrænset data</PopoverTitle>
          <PopoverDescription>
            Ikke alle data i perioden er med i beregningen, så tallet kan være
            lavere end det faktiske.
          </PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  );
}

function WarningNotice({ warning }: { warning: NonNullable<MetricResult["warning"]> }) {
  return (
    <Popover>
      <PopoverTrigger openOnHover
        render={<Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label={warning.title} />}
      >
        <CircleAlertIcon className="text-warning" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverHeader>
          <PopoverTitle>{warning.title}</PopoverTitle>
        </PopoverHeader>
        <ul className="list-disc pl-5 text-sm text-muted-foreground">
          {warning.items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function nearestSize(session: ResizeSession, clientX: number, clientY: number) {
  const wantedWidth = Math.max(session.cellWidth, session.width + clientX - session.startX);
  const wantedHeight = Math.max(session.rowHeight, session.height + clientY - session.startY);
  return widgetSizes.reduce((best, size) => {
    const span = widgetSizeSpans[size];
    const columns = Math.min(span.columns, session.columns);
    const width = columns * session.cellWidth + (columns - 1) * session.columnGap;
    const height = span.rows * session.rowHeight + (span.rows - 1) * session.rowGap;
    const score = ((width - wantedWidth) / session.cellWidth) ** 2 + ((height - wantedHeight) / session.rowHeight) ** 2 - (size === session.current ? 0.01 : 0);
    return score < best.score ? { size, score } : best;
  }, { size: session.current, score: Number.POSITIVE_INFINITY }).size;
}

export function WidgetCard({
  widget,
  result,
  live,
  metricLabel: customMetricLabel,
  range,
  editable,
  resizing = false,
  onVisualizationChange,
  visualizations,
  onRangeChange,
  onComparisonChange,
  onSalesSourceChange,
  onYAxisChange,
  target,
  onTargetChange,
  onEditCustomMetric,
  onResize,
  onRemove,
  locked,
  now,
  children,
}: {
  widget: WidgetInstance;
  result?: MetricResult;
  live?: LiveMetricState;
  metricLabel?: string;
  range?: DashboardRange;
  editable: boolean;
  resizing?: boolean;
  onVisualizationChange?: (visualization: VisualizationId) => void;
  visualizations?: readonly VisualizationId[];
  onRangeChange?: (range: WidgetRangePreset | undefined) => void;
  onComparisonChange?: (comparison: ComparisonPeriod | undefined) => void;
  onSalesSourceChange?: (salesSource: SalesSource) => void;
  onYAxisChange?: (axis: YAxisValues) => void;
  target?: ResolvedTarget | null;
  onTargetChange?: (target: WidgetTarget | undefined) => void;
  onEditCustomMetric?: () => void;
  onResize?: (size: WidgetSize, complete: boolean) => void;
  onRemove?: () => void;
  /** Generated widgets keep their metric and target; only layout and chart type can change. */
  locked?: boolean;
  now?: number;
  children: ReactNode;
}) {
  const definition = widget.metric.kind === "builtin"
    ? metricRegistry[widget.metric.id]
    : undefined;
  const integrations = useIntegrations();
  const canChangeSalesSource =
    editable &&
    Boolean(definition && supportsSalesSource(definition.id) && onSalesSourceChange);
  const onlinePaymentTypes = useQuery(
    api.dashboard.listOnlinePaymentTypes,
    canChangeSalesSource && integrations?.onlinepos ? {} : "skip",
  );
  const sources = canChangeSalesSource ? salesSourceOptions(integrations, onlinePaymentTypes) : [];
  const financial = definition?.source === "monthlyReport";
  const financialRange = widget.range ? { preset: widget.range } : range;
  const availableRangeOptions = financial
    ? widgetRangeOptions.filter((option) => option.value === "board" || option.value === "thisMonth")
    : widgetRangeOptions;
  const metricLabel = customMetricLabel ?? definition?.label ?? "Tilpasset måling";
  const sourceSuffix = definition?.live ? ` (${definition.live.sourceLabel})` : "";
  const hasSourceSuffix = Boolean(sourceSuffix) && metricLabel.endsWith(sourceSuffix);
  const hasAttributions = live?.kind === "ready" && live.data.attributions.length > 0;
  const compactHeader = widgetSizeSpans[widget.size].rows === 1;
  const compactLive = Boolean(definition?.live) && compactHeader;
  const availableVisualizations = (definition?.visualizations ?? visualizations ?? [])
    .filter((visualization) => !locked || targetVisualizations.includes(visualization));
  const salesSource = definition && supportsSalesSource(definition.id)
    ? widget.options?.salesSource ?? defaultSalesSource(definition.id)
    : definition?.id === "woltCancellationRate"
      ? "wolt" as const
      : undefined;
  const current = result && result.emptyMessage === undefined && result.series.length > 0 ? total(result) : null;
  const previous = result && result.emptyMessage === undefined && result.series.length > 0 ? previousTotal(result) : null;
  const freshness = result?.freshness;
  const hasFreshness = Boolean(freshness && (freshness.errorLocationCount > 0 || freshness.staleLocationCount > 0));
  // Target widgets include today, so totals are compared over whole days only.
  const wholeDays = result && isTargetWidget(widget) && now !== undefined
    && result.headlineTotal === undefined && result.unit !== "percent";
  const changeBase = wholeDays
    ? completeDayTotals(result, now)
    : current !== null && previous !== null ? { current, previous } : null;
  const change = !definition?.live && widget.visualization !== "goal" && changeBase && (financial || changeBase.previous !== 0)
    ? financial ? changeBase.current - changeBase.previous : ((changeBase.current - changeBase.previous) / Math.abs(changeBase.previous)) * 100
    : null;

  const comparisonLabel = financial ? "den foregående måned"
    : `${comparisonPeriodText(result, range)}${wholeDays ? ", hele dage til og med i går" : ""}`;
  // Charts keep the target details in a header pill; KPI and goal widgets show them in the body.
  const chartTarget = target && current !== null && target.total > 0 && result?.series.length === 1
    && visualizationHasYAxis(widget.visualization) ? target : null;
  const [visualizationOpen, setVisualizationOpen] = useState(false);
  const [resizeActive, setResizeActive] = useState(false);
  const resizeSession = useRef<ResizeSession | null>(null);

  function startResize(event: PointerEvent<HTMLSpanElement>) {
    const card = event.currentTarget.closest<HTMLElement>("[data-dashboard-widget]");
    const grid = event.currentTarget.closest<HTMLElement>("[data-dashboard-grid]");
    if (!card || !grid) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    const gridStyle = window.getComputedStyle(grid);
    const columns = Math.max(1, gridStyle.gridTemplateColumns.split(" ").filter(Boolean).length);
    const columnGap = Number.parseFloat(gridStyle.columnGap) || 0;
    const rowGap = Number.parseFloat(gridStyle.rowGap) || 0;
    const cellWidth = (grid.clientWidth - columnGap * (columns - 1)) / columns;
    const rowHeight = Number.parseFloat(gridStyle.gridAutoRows) || cellWidth * 0.8;
    const rect = card.getBoundingClientRect();
    resizeSession.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      width: rect.width,
      height: rect.height,
      cellWidth,
      rowHeight,
      columnGap,
      rowGap,
      columns,
      original: widget.size,
      current: widget.size,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizeActive(true);
    onResize?.(widget.size, false);
  }

  function moveResize(event: PointerEvent<HTMLSpanElement>) {
    const session = resizeSession.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const size = nearestSize(session, event.clientX, event.clientY);
    if (size === session.current) return;
    session.current = size;
    onResize?.(size, false);
  }

  function finishResize(event: PointerEvent<HTMLSpanElement>, cancelled = false) {
    const session = resizeSession.current;
    if (!session || session.pointerId !== event.pointerId) return;
    resizeSession.current = null;
    setResizeActive(false);
    onResize?.(cancelled ? session.original : session.current, true);
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLSpanElement>) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const span = widgetSizeSpans[widget.size];
    const columns = span.columns + (event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0);
    const rows = span.rows + (event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0);
    const size = widgetSizes.find((item) => item === `${columns}x${rows}`);
    if (size && size !== widget.size) onResize?.(size, true);
  }

  function chooseVisualization(visualization: VisualizationId) {
    if (widget.visualization === visualization) return;
    onVisualizationChange?.(visualization);
    setVisualizationOpen(false);
  }

  return (
    <Card appearance="widget" compact={compactLive} highlight={resizing || resizeActive ? "resize" : undefined} className={cn("relative h-full overflow-hidden", editable && "select-none")}>
      <CardHeader appearance={compactLive ? "liveWidget" : "widget"} className="shrink-0">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <CardTitle title={metricLabel} role="heading" aria-level={2} appearance={compactHeader ? "widgetCompact" : hasSourceSuffix ? "widgetSource" : "widget"} className={cn("min-w-0 flex-1 basis-28", hasSourceSuffix && !compactHeader ? "flex flex-wrap items-baseline" : "")}>
              {hasSourceSuffix && !compactHeader ? <>
                <span className="line-clamp-2 max-w-full @max-xs/card-header:line-clamp-1">{metricLabel.slice(0, -sourceSuffix.length)}</span>{" "}
                <span translate="no" className="max-w-full truncate text-sm font-normal tracking-normal @max-xs/card-header:hidden">{sourceSuffix.trimStart()}</span>
              </> : metricLabel}
            </CardTitle>
            {change !== null || chartTarget || result?.truncated || hasFreshness || result?.warning ? (
              <CardDescription appearance="inline" className="flex min-w-0 max-w-full shrink-0 flex-wrap items-center overflow-hidden">
                {change !== null ? (
                  <Popover>
                    <PopoverTrigger openOnHover render={<button type="button" aria-label={`Ændring: ${change >= 0 ? "steget" : "faldet"} ${changePercentFormat.format(Math.abs(change))} ${financial ? "procentpoint" : "procent"} sammenlignet med ${comparisonLabel}`} className="inline-flex min-h-11 min-w-0 items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" />}>
                      <Badge
                        variant="secondary"
                        appearance={
                          change === 0
                            ? undefined
                            : definition?.direction === "up-good" || definition?.direction === "down-good"
                              ? (definition.direction === "down-good" ? change < 0 : change > 0)
                                ? "favorable"
                                : "negative"
                              : change >= 0
                                ? "positive"
                                : "negative"
                        }
                        className="max-w-full"
                      >
                        {change >= 0 ? <ArrowUpRightIcon /> : <ArrowDownRightIcon />}
                        <span className="truncate">{changePercentFormat.format(Math.abs(change))} {financial ? "procentpoint" : "%"}</span>
                      </Badge>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-auto max-w-64">
                      <p>Sammenlignet med {comparisonLabel}</p>
                    </PopoverContent>
                  </Popover>
                ) : null}
                {chartTarget && current !== null && result ? (
                  <Popover>
                    <PopoverTrigger openOnHover render={<button type="button" aria-label={`Mål: ${Math.round((current / chartTarget.total) * 100)} % af målet`} className="inline-flex min-h-11 min-w-0 items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" />}>
                      <Badge variant="secondary" appearance={targetReached(current, chartTarget) ? "favorable" : undefined} className="max-w-full">
                        <TargetIcon />
                        <span className="truncate tabular-nums">{targetPercentFormat.format((current / chartTarget.total) * 100)} %</span>
                      </Badge>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-auto max-w-64">
                      <p>{chartTarget.chart?.caption ?? chartTarget.description}</p>
                      <p className="text-muted-foreground tabular-nums">
                        {formatMetricValue(current, result)} {chartTarget.ceiling ? "– maks." : "af"} {formatMetricValue(chartTarget.total, result)}
                      </p>
                    </PopoverContent>
                  </Popover>
                ) : null}
                {result?.truncated ? <TruncatedNotice /> : null}
                {hasFreshness ? <FreshnessNotice freshness={freshness!} /> : null}
                {result?.warning ? <WarningNotice warning={result.warning} /> : null}
              </CardDescription>
            ) : null}
          </div>
          {editable ? (
            <div data-dashboard-no-drag className="shrink-0" onPointerDown={(event) => event.stopPropagation()}>
              <Popover>
                <PopoverTrigger render={<Button type="button" variant="ghost" size="icon-lg" className="size-11" aria-label={`Indstillinger for ${metricLabel}`} />}>
                  <Settings2Icon />
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 max-w-(--container-viewport-inset)" onPointerDown={(event) => event.stopPropagation()}>
                  <PopoverHeader>
                    <PopoverTitle>Indstillinger for {metricLabel}</PopoverTitle>
                  </PopoverHeader>
                  <div className="flex flex-wrap items-center gap-2">
                    {availableVisualizations.length ? (
                      <Dialog open={visualizationOpen} onOpenChange={setVisualizationOpen}>
                        <DialogTrigger render={<Button type="button" variant="ghost" size="icon-lg" className="size-11" aria-label={`Skift visualisering for ${metricLabel}`} />}>
                          <ChartNoAxesCombinedIcon />
                        </DialogTrigger>
                        <DialogContent className="max-h-(--spacing-viewport-inset) overflow-y-auto sm:max-w-5xl">
                          <DialogHeader>
                            <DialogTitle>Vælg visualisering</DialogTitle>
                            <DialogDescription>Samme data vist med alle kompatible visualiseringer.</DialogDescription>
                          </DialogHeader>
                          <ToggleGroup
                            value={[widget.visualization]}
                            onValueChange={(values) => {
                              const next = availableVisualizations.find(
                                (item) => item === values[0],
                              );
                              if (next) chooseVisualization(next);
                            }}
                            spacing={3}
                            aria-label="Visualisering"
                            appearance="cards"
                            className="grid w-full min-w-0 items-stretch md:grid-cols-2"
                          >
                            {availableVisualizations.map((visualization) => {
                              const Visualization = visualizationRegistry[visualization];
                              return (
                                <ToggleGroupItem
                                  key={visualization}
                                  value={visualization}
                                  nativeButton={false}
                                  render={(props) => (
                                    <Card
                                      {...props}
                                      size="sm"
                                      data-size="sm"
                                      data-slot="card"
                                      appearance="visualization"
                                      highlight={
                                        widget.visualization === visualization
                                          ? "visualization"
                                          : undefined
                                      }
                                      className="cursor-pointer"
                                    />
                                  )}
                                >
                                  <CardHeader>
                                    <CardTitle>{visualizationLabels[visualization]}</CardTitle>
                                  </CardHeader>
                                  <CardContent
                                    className="h-52 min-h-0 overflow-hidden"
                                    onKeyDown={(event) => {
                                      if (
                                        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) &&
                                        event.target instanceof Element &&
                                        event.target.closest('[role="application"]')
                                      ) {
                                        event.stopPropagation();
                                      }
                                    }}
                                  >
                                    {live ? <LiveMetricContent widget={{ ...widget, visualization }} state={live} compact /> : result ? <Visualization result={result} yAxisMin={widget.options?.yAxisMin} yAxisMax={widget.options?.yAxisMax} target={target} /> : <Skeleton className="size-full" />}
                                  </CardContent>
                                </ToggleGroupItem>
                              );
                            })}
                          </ToggleGroup>
                          {definition?.live ? <MetricSourceAttribution widget={widget} data={live?.kind === "ready" ? live.data : undefined} /> : null}
                          {visualizationHasYAxis(widget.visualization) && onYAxisChange ? (
                            <div className="mt-4 flex flex-col gap-3 border-t pt-4">
                              <div>
                                <h3 className="text-sm font-medium">Y-akse</h3>
                                <p className="text-sm text-muted-foreground">Angiv grænser eller brug automatisk skala.</p>
                              </div>
                              <YAxisSettings
                                idPrefix={`widget-${widget.key}-y-axis`}
                                min={widget.options?.yAxisMin}
                                max={widget.options?.yAxisMax}
                                onChange={onYAxisChange}
                              />
                            </div>
                          ) : null}
                        </DialogContent>
                      </Dialog>
                    ) : null}
                    {locked ? null : <>
                    {onEditCustomMetric ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-lg"
                        className="size-11"
                        aria-label={`Redigér ${metricLabel}`}
                        onClick={onEditCustomMetric}
                      >
                        <PencilIcon />
                      </Button>
                    ) : null}
                    {definition && supportsSalesSource(definition.id) && onSalesSourceChange ? (
                      <Select
                        items={sources}
                        value={sources.some((source) => source.value === salesSource) ? salesSource : "onlinePos"}
                        onValueChange={(value) => {
                          const source = sources.find((option) => option.value === value)?.value;
                          if (source) {
                            onSalesSourceChange(source);
                          }
                        }}
                      >
                        <SelectTrigger className="h-11 w-40" aria-label={`Salgskilde for ${metricLabel}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {sources.map(({ value, label }) => (
                              <SelectItem key={value} value={value}>{label}</SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    ) : null}
                    {!definition?.live ? <Select
                      items={availableRangeOptions}
                      value={widget.range ?? "board"}
                      onValueChange={(value) => onRangeChange?.(value === "board" ? undefined : value as WidgetRangePreset)}
                    >
                      <SelectTrigger className="h-11 w-36" aria-label={`Periode for ${metricLabel}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {availableRangeOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                        </SelectGroup>
                      </SelectContent>
                    </Select> : null}
                    {!definition?.live && !financial ? <Select
                      items={widgetComparisonOptions}
                      value={widget.comparison ?? "board"}
                      onValueChange={(value) => onComparisonChange?.(comparisonPeriods.find((period) => period === value))}
                    >
                      <SelectTrigger className="h-11 w-60" aria-label={`Sammenligning for ${metricLabel}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {widgetComparisonOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                        </SelectGroup>
                      </SelectContent>
                    </Select> : null}
                    {supportsTarget(widget) && onTargetChange ? (
                      <div className="w-full">
                        <TargetSettings
                          key={widget.visualization}
                          id={`widget-${widget.key}-target`}
                          metric={widget.metric}
                          value={widgetTarget(widget)}
                          required={widget.visualization === "goal"}
                          onChange={onTargetChange}
                        />
                      </div>
                    ) : null}
                    <Button type="button" variant="destructive" size="icon-lg" className="size-11" aria-label={`Fjern ${metricLabel}`} onClick={onRemove}>
                      <MinusIcon />
                    </Button>
                    </>}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          ) : null}
        </div>
        {definition?.live && !compactLive ? <CardDescription className="@max-xs/card-header:hidden">{definition.live.currentLabel}</CardDescription> : null}
        {financial ? <CardDescription>Månedsrapport · {financialRange?.preset === "thisMonth" ? "Denne måned"
          : financialRange?.preset === "custom" ? financialRange.from?.slice(0, 7) : "Vælg en kalendermåned"}</CardDescription> : null}
        {current !== null && result && visualizationHasYAxis(widget.visualization) ? (
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="text-2xl font-semibold tracking-tight">{formatMetricValue(current, result)}</span>
            {chartTarget ? (
              <span className="text-sm text-muted-foreground tabular-nums">
                {chartTarget.ceiling ? "maks." : "af"} {formatMetricValue(chartTarget.total, result)}
              </span>
            ) : null}
          </p>
        ) : null}
      </CardHeader>
      <CardContent data-widget-size={widget.size} appearance={editable && !definition?.live ? "editableWidget" : "widget"} attributed={hasAttributions} className={cn("min-h-0 min-w-0 flex-1 overflow-hidden", hasAttributions && "flex flex-col")}>
        {salesSource === "combined" ? (
          <Alert className="mb-3">
            <CircleAlertIcon />
            <AlertTitle>Mulige dubletter</AlertTitle>
            <AlertDescription>
              Kombinerede salgskilder kan indeholde de samme ordrer.
            </AlertDescription>
          </Alert>
        ) : null}
        {hasAttributions ? <>
          <div className="min-h-0 flex-1">{children}</div>
          <MetricSourceAttribution widget={widget} data={live.data} showSource={false} />
        </> : children}
      </CardContent>
      {editable ? (
        <span
          data-dashboard-no-drag
          role="slider"
          tabIndex={0}
          aria-label={`Tilpas størrelsen på ${metricLabel}`}
          aria-valuemin={0}
          aria-valuemax={widgetSizes.length - 1}
          aria-valuenow={widgetSizes.indexOf(widget.size)}
          aria-valuetext={`${widgetSizeSpans[widget.size].columns} × ${widgetSizeSpans[widget.size].rows}`}
          className="absolute right-0 bottom-0 size-11 touch-none cursor-nwse-resize rounded-br-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          onPointerDown={startResize}
          onPointerMove={moveResize}
          onPointerUp={(event) => finishResize(event)}
          onPointerCancel={(event) => finishResize(event, true)}
          onKeyDown={resizeWithKeyboard}
        >
          <span aria-hidden="true" className="absolute right-0 bottom-0 size-5 rounded-br-xl border-r-2 border-b-2 border-muted-foreground/60" />
          <span aria-hidden="true" className="absolute right-1.5 bottom-1.5 size-2 rounded-br-sm border-r border-b border-muted-foreground/45" />
        </span>
      ) : null}
    </Card>
  );
}
