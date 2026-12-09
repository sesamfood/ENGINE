"use client";

import { productGridClassName } from "@/components/catalog/product-card-media";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon } from "lucide-react";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";

type SortableProductItem = {
  id: Id<"products">;
  name: string;
};

const PLACEMENT_ITEMS = [
  { value: "first", label: "Først" },
  { value: "last", label: "Sidst" },
  { value: "position", label: "Bestemt placering" },
];

function MoveProductDialog({
  product,
  initialPosition,
  productCount,
  onClose,
  onMove,
}: {
  product: SortableProductItem;
  initialPosition: number;
  productCount: number;
  onClose: () => void;
  onMove: (position: number) => void;
}) {
  const [placement, setPlacement] = useState("position");
  const [selectedPosition, setSelectedPosition] = useState(
    String(initialPosition + 1),
  );
  const positionItems = useMemo(
    () =>
      Array.from({ length: productCount }, (_, index) => ({
        value: String(index + 1),
        label: String(index + 1),
      })),
    [productCount],
  );

  function place() {
    onMove(
      placement === "first"
        ? 0
        : placement === "last"
          ? productCount - 1
          : Number(selectedPosition) - 1,
    );
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Placér {product.name}</DialogTitle>
          <DialogDescription>
            Vælg en hurtig placering eller et bestemt nummer i rækkefølgen.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`${product.id}-placement`}>
              Placering
            </FieldLabel>
            <Select
              items={PLACEMENT_ITEMS}
              value={placement}
              onValueChange={(value) => value && setPlacement(value)}
            >
              <SelectTrigger
                id={`${product.id}-placement`}
                className="h-11 w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="first">Først</SelectItem>
                  <SelectItem value="last">Sidst</SelectItem>
                  <SelectItem value="position">Bestemt placering</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          {placement === "position" ? (
            <Field>
              <FieldLabel htmlFor={`${product.id}-position`}>
                Nummer i rækkefølgen
              </FieldLabel>
              <Select
                items={positionItems}
                value={selectedPosition}
                onValueChange={(value) => value && setSelectedPosition(value)}
              >
                <SelectTrigger
                  id={`${product.id}-position`}
                  className="h-11 w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {positionItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          ) : null}
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Annullér
          </Button>
          <Button type="button" onClick={place}>
            Placér produkt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SortableProduct({
  product,
  position,
  productCount,
  onMove,
  children,
}: {
  product: SortableProductItem;
  position: number;
  productCount: number;
  onMove: (position: number) => void;
  children: (dragHandle: ReactNode) => ReactNode;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: product.id });

  return (
    <>
      <div
        ref={setNodeRef}
        className={cn(
          transform && "transform-(--drag-transform)",
          transition && "transition-drag!",
          isDragging ? "opacity-50" : "opacity-100",
        )}
        style={
          {
            "--drag-transform": CSS.Transform.toString(transform),
            "--drag-transition": transition,
          } as CSSProperties
        }
      >
        {children(
          <Button
            ref={setActivatorNodeRef}
            type="button"
            variant="outline"
            size="icon-lg"
            className="size-11 touch-none"
            aria-label={`Flyt ${product.name}`}
            onClick={() => setDialogOpen(true)}
            {...attributes}
            {...listeners}
          >
            <GripVerticalIcon />
          </Button>,
        )}
      </div>
      {dialogOpen ? (
        <MoveProductDialog
          product={product}
          initialPosition={position}
          productCount={productCount}
          onClose={() => setDialogOpen(false)}
          onMove={onMove}
        />
      ) : null}
    </>
  );
}

export function CountSortableGrid({
  products,
  onOrderChange,
  renderItem,
}: {
  products: readonly SortableProductItem[];
  onOrderChange: (nextIds: Id<"products">[]) => void;
  renderItem: (index: number, dragHandle: ReactNode) => ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const productIds = useMemo(
    () => products.map((product) => product.id),
    [products],
  );

  function handleDragEnd(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) {
      return;
    }
    const from = productIds.findIndex((id) => id === event.active.id);
    const to = productIds.findIndex((id) => id === event.over?.id);
    if (from >= 0 && to >= 0) {
      onOrderChange(arrayMove(productIds, from, to));
    }
  }

  function moveProduct(productId: Id<"products">, position: number) {
    const from = productIds.indexOf(productId);
    if (from >= 0 && position >= 0 && position < productIds.length) {
      onOrderChange(arrayMove(productIds, from, position));
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={productIds} strategy={rectSortingStrategy}>
        <div className={productGridClassName}>
          {products.map((product, position) => (
            <SortableProduct
              key={product.id}
              product={product}
              position={position}
              productCount={products.length}
              onMove={(nextPosition) => moveProduct(product.id, nextPosition)}
            >
              {(dragHandle) => renderItem(position, dragHandle)}
            </SortableProduct>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}
