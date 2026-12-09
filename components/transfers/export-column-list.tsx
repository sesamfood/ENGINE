"use client";

import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  type Announcements,
  type ScreenReaderInstructions,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

type ColumnZone = "included" | "excluded";
type ExportColumnLists = Record<ColumnZone, string[]>;
type ExportColumnDropPreview = {
  columnKey: string;
  index: number;
  zone: ColumnZone;
};

const exportScreenReaderInstructions: ScreenReaderInstructions = {
  draggable:
    "Tryk på mellemrum for at vælge kolonnen. Flyt den med piletasterne. Tryk på mellemrum igen for at placere den, eller Escape for at annullere.",
};

function isColumnZone(value: unknown): value is ColumnZone {
  return value === "included" || value === "excluded";
}

function sameColumnKeys(first: string[], second: string[]) {
  return (
    first.length === second.length &&
    first.every((key, index) => key === second[index])
  );
}

function ExportColumnDragPreview({
  columnKey,
  columnLabels,
}: {
  columnKey: string;
  columnLabels: Record<string, string>;
}) {
  const label = columnLabels[columnKey];
  if (!label) return null;

  return (
    <div className="flex min-h-11 w-full cursor-grabbing items-center gap-2 rounded-lg border border-primary bg-background px-2 text-left shadow-xl ring-2 ring-primary/20">
      <span className="flex size-11 shrink-0 items-center justify-center text-muted-foreground">
        <GripVerticalIcon aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
    </div>
  );
}

function ExportColumnDropPlaceholder({
  columnKey,
  columnLabels,
}: {
  columnKey: string;
  columnLabels: Record<string, string>;
}) {
  const label = columnLabels[columnKey];
  if (!label) return null;

  return (
    <li aria-hidden="true">
      <div className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-dashed border-primary bg-primary/5 px-2 text-left text-primary/70">
        <span className="flex size-11 shrink-0 items-center justify-center">
          <GripVerticalIcon />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      </div>
    </li>
  );
}

function ExportColumnRow({
  columnKey,
  columnLabels,
  dragActive,
  index,
  zone,
}: {
  columnKey: string;
  columnLabels: Record<string, string>;
  dragActive: boolean;
  index: number;
  zone: ColumnZone;
}) {
  const label = columnLabels[columnKey];
  const {
    attributes,
    isDragging,
    isOver,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
  } = useSortable({
    id: columnKey,
    data: { index, zone },
  });

  if (!label) return null;

  return (
    <li
      ref={setNodeRef}
      className={cn(
        transform && "transform-(--drag-transform)",
        transition && "transition-drag!",
        isDragging && "z-1",
      )}
      style={
        {
          "--drag-transform": CSS.Transform.toString(transform),
          "--drag-transition": transition,
        } as React.CSSProperties
      }
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        className={cn(
          "flex min-h-11 w-full touch-none items-center gap-2 rounded-lg border bg-background px-2 text-left shadow-sm transition-card duration-150 select-none",
          dragActive ? "cursor-grabbing" : "cursor-grab active:cursor-grabbing",
          isDragging && "opacity-30",
          isOver &&
            !isDragging &&
            "border-primary bg-primary/5 ring-2 ring-primary/20",
        )}
        aria-label={`Flyt ${label}`}
        aria-roledescription="kolonne, der kan flyttes"
      >
        <span className="flex size-11 shrink-0 items-center justify-center text-muted-foreground">
          <GripVerticalIcon aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      </button>
    </li>
  );
}

function ExportColumnZone({
  columnLabels,
  dragActive,
  dropPreview,
  zone,
  keys,
  title,
  emptyLabel,
}: {
  columnLabels: Record<string, string>;
  dragActive: boolean;
  dropPreview: ExportColumnDropPreview | null;
  zone: ColumnZone;
  keys: string[];
  title: string;
  emptyLabel: string;
}) {
  const preview = dropPreview?.zone === zone ? dropPreview : null;
  const { isOver, setNodeRef } = useDroppable({
    id: `export-zone-${zone}`,
    data: { zone },
  });

  return (
    <section
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl border p-2.5 transition-colors",
        dragActive && "cursor-grabbing",
        isOver
          ? "border-primary bg-primary/5 ring-2 ring-primary/20"
          : "border-border bg-muted/20",
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-xs text-muted-foreground">
          {`${keys.length} ${keys.length === 1 ? "kolonne" : "kolonner"}`}
        </p>
      </div>
      <SortableContext items={keys} strategy={verticalListSortingStrategy}>
        <ul
          ref={setNodeRef}
          className={cn(
            "flex min-h-16 flex-col gap-1.5",
            keys.length === 0 &&
              !preview &&
              "items-center justify-center rounded-lg border border-dashed border-border px-3 py-5 text-center text-sm text-muted-foreground",
          )}
          aria-label={title}
        >
          {keys.length === 0 && !preview
            ? emptyLabel
            : keys.flatMap((key, index) => [
                preview?.index === index ? (
                  <ExportColumnDropPlaceholder
                    key={`${preview.columnKey}-placeholder`}
                    columnKey={preview.columnKey}
                    columnLabels={columnLabels}
                  />
                ) : null,
                <ExportColumnRow
                  key={key}
                  columnKey={key}
                  columnLabels={columnLabels}
                  dragActive={dragActive}
                  index={index}
                  zone={zone}
                />,
              ])}
          {preview && preview.index >= keys.length ? (
            <ExportColumnDropPlaceholder
              columnKey={preview.columnKey}
              columnLabels={columnLabels}
            />
          ) : null}
        </ul>
      </SortableContext>
    </section>
  );
}

export function ExportColumnList({
  columnLabels,
  order,
  enabled,
  onChange,
}: {
  columnLabels: Record<string, string>;
  order: string[];
  enabled: string[];
  onChange: (next: { order: string[]; enabled: string[] }) => void;
}) {
  const [lists, setLists] = useState<ExportColumnLists>(() => ({
    included: order.filter((key) => enabled.includes(key)),
    excluded: order.filter((key) => !enabled.includes(key)),
  }));
  const pendingChange = useRef<ExportColumnLists | null>(null);
  const [activeColumnKey, setActiveColumnKey] = useState<string | null>(null);
  const [dropPreview, setDropPreview] =
    useState<ExportColumnDropPreview | null>(null);
  const included = lists.included;
  const excluded = lists.excluded;
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 4 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const exportAnnouncements = useMemo<Announcements>(
    () => ({
      onDragStart({ active }) {
        return `${columnLabels[String(active.id)] ?? active.id} er valgt.`;
      },
      onDragOver({ active, over }) {
        if (!over) return;
        const sourceLabel = columnLabels[String(active.id)] ?? active.id;
        const targetLabel =
          columnLabels[String(over.id)] ??
          (over.data.current?.zone === "included"
            ? "Med i eksporten"
            : "Ikke med i eksporten");
        return `${sourceLabel} flyttes til ${targetLabel}.`;
      },
      onDragEnd({ active }) {
        return `${columnLabels[String(active.id)] ?? active.id} er placeret.`;
      },
      onDragCancel({ active }) {
        return `Flytning af ${columnLabels[String(active.id)] ?? active.id} blev annulleret.`;
      },
    }),
    [columnLabels],
  );

  useEffect(() => {
    if (pendingChange.current) return;

    const next = {
      included: order.filter((key) => enabled.includes(key)),
      excluded: order.filter((key) => !enabled.includes(key)),
    };
    setLists((current) =>
      sameColumnKeys(current.included, next.included) &&
      sameColumnKeys(current.excluded, next.excluded)
        ? current
        : next,
    );
  }, [enabled, order]);

  useEffect(() => {
    const next = pendingChange.current;
    if (!next) return;

    pendingChange.current = null;
    onChange({
      order: [...next.included, ...next.excluded],
      enabled: next.included,
    });
  }, [lists, onChange]);

  return (
    <DndContext
      accessibility={{
        announcements: exportAnnouncements,
        screenReaderInstructions: exportScreenReaderInstructions,
      }}
      collisionDetection={closestCorners}
      sensors={sensors}
      onDragStart={({ active }) => {
        setDropPreview(null);
        setActiveColumnKey(String(active.id));
      }}
      onDragOver={({ active, over }) => {
        if (!over) {
          setDropPreview(null);
          return;
        }

        const activeKey = String(active.id);
        const initialGroup = active.data.current?.zone;
        const group = over.data.current?.zone;
        if (
          !isColumnZone(initialGroup) ||
          !isColumnZone(group) ||
          initialGroup === group
        ) {
          setDropPreview(null);
          return;
        }

        const overIndex = lists[group].indexOf(String(over.id));
        const isBelowOver =
          overIndex >= 0 &&
          active.rect.current.translated &&
          active.rect.current.translated.top > over.rect.top + over.rect.height;
        const index =
          overIndex < 0
            ? lists[group].length
            : overIndex + (isBelowOver ? 1 : 0);
        setDropPreview((current) =>
          current?.columnKey === activeKey &&
          current.zone === group &&
          current.index === index
            ? current
            : { columnKey: activeKey, index, zone: group },
        );
      }}
      onDragCancel={() => {
        setActiveColumnKey(null);
        setDropPreview(null);
      }}
      onDragEnd={({ active, over }) => {
        setActiveColumnKey(null);
        const preview = dropPreview;
        setDropPreview(null);
        if (!over) return;

        const initialGroup = active.data.current?.zone;
        const group = over.data.current?.zone;
        const activeKey = String(active.id);
        if (!isColumnZone(initialGroup) || !isColumnZone(group)) return;

        const initialIndex = lists[initialGroup].indexOf(activeKey);
        if (initialIndex < 0) return;

        const overIndex = lists[group].indexOf(String(over.id));
        const index =
          preview?.columnKey === activeKey && preview.zone === group
            ? preview.index
            : overIndex < 0
              ? lists[group].length
              : overIndex;

        const next = {
          included: [...included],
          excluded: [...excluded],
        };
        const [moved] = next[initialGroup].splice(initialIndex, 1);
        if (!moved) return;
        next[group].splice(index, 0, moved);
        pendingChange.current = next;
        setLists(next);
      }}
    >
      <div
        className={cn(
          "grid items-start gap-3 sm:grid-cols-2",
          activeColumnKey && "cursor-grabbing",
        )}
      >
        <ExportColumnZone
          columnLabels={columnLabels}
          dragActive={Boolean(activeColumnKey)}
          dropPreview={dropPreview}
          zone="included"
          keys={included}
          title="Med i eksporten"
          emptyLabel="Træk kolonner hertil"
        />
        <ExportColumnZone
          columnLabels={columnLabels}
          dragActive={Boolean(activeColumnKey)}
          dropPreview={dropPreview}
          zone="excluded"
          keys={excluded}
          title="Ikke med i eksporten"
          emptyLabel="Træk kolonner hertil for at skjule dem"
        />
      </div>
      {activeColumnKey
        ? createPortal(
            <DragOverlay dropAnimation={null} zIndex={100}>
              <ExportColumnDragPreview
                columnKey={activeColumnKey}
                columnLabels={columnLabels}
              />
            </DragOverlay>,
            document.body,
          )
        : null}
    </DndContext>
  );
}
