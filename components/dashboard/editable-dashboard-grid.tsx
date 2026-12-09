"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import { createPortal } from "react-dom";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { isTargetWidget } from "@/lib/dashboard/target-dashboard";
import { metricRegistry } from "@/lib/dashboard/registry";
import {
  dashboardColumns,
  dashboardRowCount,
  layoutDashboardWidgets,
  moveDashboardWidget,
  widgetsOverlappingPosition,
  widgetSizeSpans,
} from "@/lib/dashboard/layout";
import type {
  DashboardRange,
  DashboardScope,
  MetricResult,
  VisualizationId,
  WidgetInstance,
  WidgetSize,
} from "@/lib/dashboard/types";
import {
  comparisonTooltipLabel,
  DashboardGridWidget,
  type WidgetUpdateFn,
} from "./dashboard-grid-widget";
import type { LiveMetricState } from "./use-live-metrics";

function dashboardCollision(widgets: WidgetInstance[]): CollisionDetection {
  return (args) => {
    const collisions = pointerWithin(args);
    const slot = collisions.find((collision) => String(collision.id).startsWith("dashboard-slot:"));
    const active = widgets.find((widget) => widget.key === args.active.id);
    const position = slot
      ? (args.droppableContainers.find((container) => container.id === slot.id)?.data.current?.position as
          | { column: number; row: number }
          | undefined)
      : undefined;

    if (slot && active && position) {
      const overlapping = widgetsOverlappingPosition(widgets, active.key, position, active.size);
      if (overlapping.length !== 1) return [slot];
      const widget = collisions.find((collision) => collision.id === overlapping[0].key);
      if (widget) return [widget];
    }

    const widget = collisions.find((collision) => !String(collision.id).startsWith("dashboard-slot:"));
    return widget ? [widget] : collisions.length ? collisions : closestCenter(args);
  };
}

function DragPreview({ widget, metricLabel }: { widget: WidgetInstance; metricLabel?: string }) {
  const label =
    metricLabel ??
    (widget.metric.kind === "builtin"
      ? (metricRegistry[widget.metric.id]?.label ?? "Måling")
      : "Tilpasset måling");
  return (
    <Card appearance="dragPreview" className="h-full">
      <CardHeader>
        <CardTitle appearance="widget">{label}</CardTitle>
      </CardHeader>
    </Card>
  );
}

const GridSlot = memo(function GridSlot({
  column,
  row,
  disabled,
}: {
  column: number;
  row: number;
  disabled: boolean;
}) {
  const { isOver, setNodeRef } = useDroppable({
    id: `dashboard-slot:${column}:${row}`,
    data: { kind: "slot", position: { column, row } },
    disabled,
  });
  return (
    <div
      ref={setNodeRef}
      aria-hidden="true"
      className={cn(
        "dashboard-grid-slot rounded-xl border border-dashed border-border bg-muted/25 transition-selection duration-150",
        isOver && "border-primary bg-primary/10 ring-2 ring-primary/20",
      )}
      style={
        {
          "--dashboard-column-start": column + 1,
          "--dashboard-row-start": row + 1,
        } as CSSProperties
      }
    />
  );
});

const GridSlots = memo(function GridSlots({
  rows,
  disabled,
}: {
  rows: number;
  disabled: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className="dashboard-grid pointer-events-none col-start-1 row-start-1 hidden xl:grid"
    >
      {Array.from({ length: rows * dashboardColumns }, (_, index) => {
        const column = index % dashboardColumns;
        const row = Math.floor(index / dashboardColumns);
        return (
          <GridSlot
            key={`${column}:${row}`}
            column={column}
            row={row}
            disabled={disabled}
          />
        );
      })}
    </div>
  );
});

function DropFootprint({
  widget,
  position,
}: {
  widget: WidgetInstance;
  position: { column: number; row: number };
}) {
  return (
    <div className="dashboard-grid pointer-events-none relative z-10 col-start-1 row-start-1 hidden xl:grid">
      <div
        aria-hidden="true"
        className="dashboard-grid-drop-preview rounded-xl border-2 border-primary bg-primary/15 shadow-sm ring-2 ring-primary/25"
        style={
          {
            "--dashboard-column-start": position.column + 1,
            "--dashboard-column-span": widgetSizeSpans[widget.size].columns,
            "--dashboard-row-start": position.row + 1,
            "--dashboard-row-span": widgetSizeSpans[widget.size].rows,
          } as CSSProperties
        }
      />
    </div>
  );
}

const DraggableWidget = memo(function DraggableWidget({
  displayWidget,
  contentWidget,
  resizing,
  result,
  live,
  metricLabel,
  tooltipLabel,
  range,
  scope,
  now,
  budgetAllowed,
  visualizations,
  canEditCustomMetric,
  onUpdateWidget,
  onEditCustomMetricByKey,
  onLiveRetry,
  onResizeWidget,
  onRemoveWidget,
  locked,
}: {
  displayWidget: WidgetInstance;
  contentWidget: WidgetInstance;
  resizing: boolean;
  result?: MetricResult | Error;
  live?: LiveMetricState;
  metricLabel?: string;
  tooltipLabel?: string;
  range: DashboardRange;
  scope: DashboardScope;
  now: number;
  budgetAllowed: boolean;
  visualizations?: readonly VisualizationId[];
  canEditCustomMetric: boolean;
  onUpdateWidget: WidgetUpdateFn;
  onEditCustomMetricByKey: (key: string) => void;
  onLiveRetry?: () => void;
  onResizeWidget: (key: string, size: WidgetSize, complete: boolean) => void;
  onRemoveWidget: (key: string) => void;
  locked?: boolean;
}) {
  const {
    attributes,
    listeners,
    isDragging,
    setNodeRef: setDraggableNodeRef,
    setActivatorNodeRef,
  } = useDraggable({ id: displayWidget.key, data: { kind: "widget" } });
  const { isOver, setNodeRef: setDroppableNodeRef } = useDroppable({
    id: displayWidget.key,
    data: { kind: "widget" },
  });
  const setNodeRef = useCallback(
    (node: HTMLDivElement | null) => {
      setDraggableNodeRef(node);
      setActivatorNodeRef(node);
      setDroppableNodeRef(node);
    },
    [setActivatorNodeRef, setDraggableNodeRef, setDroppableNodeRef],
  );

  return (
    <div
      ref={setNodeRef}
      data-dashboard-widget
      style={
                {
                  "--dashboard-column-start": (displayWidget.position?.column ?? 0) + 1,
                  "--dashboard-column-span": widgetSizeSpans[displayWidget.size].columns,
                  "--dashboard-row-start": (displayWidget.position?.row ?? 0) + 1,
                  "--dashboard-row-span": widgetSizeSpans[displayWidget.size].rows,
                } as CSSProperties
              }
      className={cn(
        "dashboard-grid-item min-w-0 rounded-xl transition-widget duration-150 touch-none cursor-grab active:cursor-grabbing",
        isDragging && "opacity-20",
        isOver &&
          !isDragging &&
          "bg-primary/5 ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
      {...attributes}
      {...listeners}
    >
      <DashboardGridWidget
        widget={contentWidget}
        result={result}
        live={live}
        metricLabel={metricLabel}
        tooltipLabel={tooltipLabel}
        range={range}
        scope={scope}
        now={now}
        budgetAllowed={budgetAllowed}
        editable
        resizing={resizing}
        visualizations={visualizations}
        canEditCustomMetric={canEditCustomMetric}
        onUpdateWidget={onUpdateWidget}
        onEditCustomMetricByKey={onEditCustomMetricByKey}
        onLiveRetry={onLiveRetry}
        onResizeWidget={onResizeWidget}
        onRemoveWidget={onRemoveWidget}
        locked={locked}
      />
    </div>
  );
});

export function EditableDashboardGrid({
  layout,
  scope,
  range,
  now,
  budgetAllowed,
  lockTargetWidgets,
  metricResults,
  liveByWidget,
  onLiveRetry,
  customMetricLabels,
  customVisualizationsById,
  onEditCustomMetricByKey,
  onChange,
}: {
  layout: WidgetInstance[];
  scope: DashboardScope;
  range: DashboardRange;
  now: number;
  budgetAllowed: boolean;
  lockTargetWidgets: boolean;
  metricResults: ReadonlyMap<string, MetricResult | Error>;
  liveByWidget: ReadonlyMap<string, LiveMetricState>;
  onLiveRetry?: () => void;
  customMetricLabels: ReadonlyMap<string, string>;
  customVisualizationsById: ReadonlyMap<string, readonly VisualizationId[]>;
  onEditCustomMetricByKey: (key: string) => void;
  onChange?: (widgets: WidgetInstance[]) => void;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    behavior: "move" | "swap";
    position: { column: number; row: number };
    targetKey?: string;
  } | null>(null);
  const [resizePreview, setResizePreview] = useState<{ key: string; size: WidgetSize } | null>(null);

  const layoutRef = useRef(layout);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    layoutRef.current = layout;
    onChangeRef.current = onChange;
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const layoutByKey = useMemo(
    () => new Map(layout.map((widget) => [widget.key, widget] as const)),
    [layout],
  );

  const resizedLayout = useMemo(() => {
    if (!resizePreview) return layout;
    return layoutDashboardWidgets(
      layout.map((widget) =>
        widget.key === resizePreview.key ? { ...widget, size: resizePreview.size } : widget,
      ),
      resizePreview.key,
    );
  }, [layout, resizePreview]);

  const projectedWidgets = useMemo(() => {
    if (!activeKey || !dropTarget) return resizedLayout;
    if (dropTarget.behavior === "move") {
      return moveDashboardWidget(resizedLayout, activeKey, dropTarget.position);
    }
    const active = resizedLayout.find((widget) => widget.key === activeKey);
    const target = resizedLayout.find((widget) => widget.key === dropTarget.targetKey);
    if (!active || !target) return resizedLayout;
    return resizedLayout.map((widget) => {
      if (widget.key === active.key) return { ...widget, position: target.position, size: target.size };
      if (widget.key === target.key) return { ...widget, position: active.position, size: active.size };
      return widget;
    });
  }, [activeKey, dropTarget, resizedLayout]);

  const displayedWidgets = useMemo(() => {
    if (!activeKey) return projectedWidgets;
    const active = resizedLayout.find((widget) => widget.key === activeKey);
    return projectedWidgets.map((widget) => (widget.key === activeKey && active ? active : widget));
  }, [activeKey, projectedWidgets, resizedLayout]);

  const sortedDisplayedWidgets = useMemo(
    () =>
      [...displayedWidgets].sort(
        (left, right) =>
          (left.position?.row ?? 0) - (right.position?.row ?? 0) ||
          (left.position?.column ?? 0) - (right.position?.column ?? 0),
      ),
    [displayedWidgets],
  );

  const activeWidget = useMemo(
    () => resizedLayout.find((widget) => widget.key === activeKey),
    [activeKey, resizedLayout],
  );
  const rows = dashboardRowCount(displayedWidgets) + 2;

  const collisionDetection = useMemo(() => dashboardCollision(resizedLayout), [resizedLayout]);

  const handleUpdateWidget = useCallback<WidgetUpdateFn>((key, updater) => {
    onChangeRef.current?.(
      layoutRef.current.map((item) => (item.key === key ? updater(item) : item)),
    );
  }, []);

  const handleRemoveWidget = useCallback((key: string) => {
    onChangeRef.current?.(layoutRef.current.filter((item) => item.key !== key));
  }, []);

  const handleResizeWidget = useCallback((key: string, size: WidgetSize, complete: boolean) => {
    if (!complete) {
      setResizePreview((current) =>
        current?.key === key && current.size === size ? current : { key, size },
      );
      return;
    }
    setResizePreview(null);
    const currentLayout = layoutRef.current;
    const source = currentLayout.find((item) => item.key === key);
    if (source && size !== source.size) {
      onChangeRef.current?.(
        layoutDashboardWidgets(
          currentLayout.map((item) => (item.key === key ? { ...item, size } : item)),
          key,
        ),
      );
    }
  }, []);

  const setTargetFromOver = useCallback(
    (event: DragOverEvent) => {
      const over = event.over;
      if (!over) {
        setDropTarget((current) => (current === null ? current : null));
        return;
      }
      const data = over.data.current;
      if (data?.kind === "slot") {
        const position = data.position as { column: number; row: number };
        setDropTarget((current) =>
          current?.behavior === "move" &&
          current.position.column === position.column &&
          current.position.row === position.row
            ? current
            : { behavior: "move", position },
        );
        return;
      }
      const target = resizedLayout.find((widget) => widget.key === over.id);
      if (target?.position) {
        const position = target.position;
        setDropTarget((current) =>
          current?.behavior === "swap" &&
          current.targetKey === target.key &&
          current.position.column === position.column &&
          current.position.row === position.row
            ? current
            : { behavior: "swap", position, targetKey: target.key },
        );
      }
    },
    [resizedLayout],
  );

  const dragEnd = useCallback((event: DragEndEvent) => {
    setActiveKey(null);
    setDropTarget(null);
    if (!event.over || event.active.id === event.over.id) return;
    const currentLayout = layoutRef.current;
    const active = currentLayout.find((widget) => widget.key === event.active.id);
    if (!active) return;
    const over = event.over.data.current;
    if (over?.kind === "slot") {
      const position = over.position as { column: number; row: number };
      onChangeRef.current?.(moveDashboardWidget(currentLayout, active.key, position));
      return;
    }
    const target = currentLayout.find((widget) => widget.key === event.over?.id);
    if (!target || !active.position || !target.position) return;
    onChangeRef.current?.(
      currentLayout.map((widget) => {
        if (widget.key === active.key) return { ...widget, position: target.position, size: target.size };
        if (widget.key === target.key) return { ...widget, position: active.position, size: active.size };
        return widget;
      }),
    );
  }, []);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={({ active }) => {
        setActiveKey(String(active.id));
        setDropTarget(null);
      }}
      onDragOver={setTargetFromOver}
      onDragCancel={() => {
        setActiveKey(null);
        setDropTarget(null);
      }}
      onDragEnd={dragEnd}
    >
      <div
        className="@container/dashboard grid"
        style={{ "--dashboard-columns": dashboardColumns } as CSSProperties}
      >
        <GridSlots rows={rows} disabled={!activeWidget} />
        <div
          data-dashboard-grid
          className={cn(
            "dashboard-grid col-start-1 row-start-1 grid grid-flow-row",
            activeKey && "cursor-grabbing",
          )}
        >
          {sortedDisplayedWidgets.map((widget) => {
            const source = layoutByKey.get(widget.key) ?? widget;
            const resizing = widget.size !== source.size;
            const contentWidget = resizing ? widget : source;
            const customId = widget.metric.kind === "custom" ? String(widget.metric.id) : null;
            const result = metricResults.get(widget.key);
            return (
              <DraggableWidget
                key={widget.key}
                displayWidget={widget}
                contentWidget={contentWidget}
                resizing={resizing}
                result={result}
                live={liveByWidget.get(widget.key)}
                onLiveRetry={onLiveRetry}
                metricLabel={
                  customId !== null
                    ? (customMetricLabels.get(customId) ?? "Tilpasset måling")
                    : metricRegistry[widget.metric.id as keyof typeof metricRegistry].label
                }
                tooltipLabel={comparisonTooltipLabel(scope, result)}
                range={range}
                scope={scope}
                now={now}
                budgetAllowed={budgetAllowed}
                visualizations={customId !== null ? customVisualizationsById.get(customId) : undefined}
                canEditCustomMetric={customId !== null && customVisualizationsById.has(customId)}
                onUpdateWidget={handleUpdateWidget}
                onEditCustomMetricByKey={onEditCustomMetricByKey}
                onResizeWidget={handleResizeWidget}
                onRemoveWidget={handleRemoveWidget}
                locked={lockTargetWidgets && isTargetWidget(source)}
              />
            );
          })}
        </div>
        {activeWidget && dropTarget ? (
          <DropFootprint widget={activeWidget} position={dropTarget.position} />
        ) : null}
      </div>
      {activeWidget && typeof document !== "undefined"
        ? createPortal(
            <DragOverlay dropAnimation={{ duration: 160, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}>
              <DragPreview
                widget={activeWidget}
                metricLabel={
                  activeWidget.metric.kind === "custom"
                    ? (customMetricLabels.get(String(activeWidget.metric.id)) ?? "Tilpasset måling")
                    : metricRegistry[activeWidget.metric.id].label
                }
              />
            </DragOverlay>,
            document.body,
          )
        : null}
    </DndContext>
  );
}
