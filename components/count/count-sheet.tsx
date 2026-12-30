"use client";

import {
  dateKey,
  dateTimeFormatter as sharedDateTimeFormatter,
} from "@/lib/date";

import {
  ProductCardMedia,
  productGridClassName,
} from "@/components/catalog/product-card-media";

import { QuantityInput } from "@/components/quantity-input";

import { useCompleteCatalog } from "@/hooks/use-complete-catalog";

import { usePermission } from "@/components/app-shell";
import { AddForgottenProductButton } from "@/components/count/add-to-latest-count-dialog";
import { ChangedCountItems } from "@/components/count/changed-count-items";
import { CountNavigation } from "@/components/count/count-navigation";
import { CountQuantityInput } from "@/components/count/count-quantity-input";
import { useCountState } from "@/components/count/count-state-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { ProductGridSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { downloadCsv } from "@/lib/download-csv";
import { searchProducts } from "@/lib/product-search";
import { useLastDefined } from "@/lib/use-last-defined";
import { getUserErrorMessage } from "@/lib/user-errors";
import { cn } from "@/lib/utils";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import {
  BoxesIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  GripVerticalIcon,
  ListRestartIcon,
  LockKeyholeIcon,
  PackageOpenIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const CountSortableGrid = dynamic(
  () =>
    import("@/components/count/count-sortable-grid").then(
      (mod) => mod.CountSortableGrid,
    ),
  { ssr: false },
);

const countOpensAtFormatter = new Intl.DateTimeFormat("da-DK", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const PRESENCE_USER_ID = "counter";
// Matches HEARTBEAT_INTERVAL_MS in convex/presence.ts. A session times out
// 2.5 intervals (~112s) after its last heartbeat, so sending every 50s still
// survives one missed heartbeat.
const PRESENCE_SERVER_INTERVAL_MS = 45_000;
const PRESENCE_HEARTBEAT_CADENCE_MS = 50_000;

type CountUnit = {
  id: Id<"units">;
  name: string;
  factorToDefault: number;
  container?: { id: Id<"containers">; name: string; weightGrams: number };
  quantity: number;
};

type CountCatalogProduct = {
  id: Id<"products">;
  name: string;
  category: {
    id: Id<"categories">;
    name: string;
    path: string;
    parentCategoryId: Id<"categories"> | null;
  };
  categories: Array<{
    id: Id<"categories">;
    name: string;
    path: string;
    parentCategoryId: Id<"categories"> | null;
  }>;
  imageUrl: string | null;
  defaultUnitId: Id<"units">;
  units: Array<Omit<CountUnit, "quantity">>;
};

type CountProduct = Omit<CountCatalogProduct, "units"> & {
  units: CountUnit[];
};

type QuantityPayload = {
  locationId: Id<"locations">;
  countAreaId: Id<"countAreas"> | null;
  productId: Id<"products">;
  unitId: Id<"units">;
  quantity: number;
};

type CountViewMode = "all" | "single";

function quantityKey(
  locationId: Id<"locations"> | null,
  countAreaId: Id<"countAreas"> | null,
  productId: Id<"products">,
  unitId: Id<"units">,
) {
  return `${locationId ?? "no-location"}:${countAreaId ?? "location"}:${productId}:${unitId}`;
}

function categoryTreeIds(
  categories: Array<{
    id: Id<"categories">;
    parentCategoryId: Id<"categories"> | null;
  }>,
  rootId: string,
) {
  const ids = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories) {
      if (category.parentCategoryId && ids.has(category.parentCategoryId)) {
        if (!ids.has(category.id)) {
          ids.add(category.id);
          changed = true;
        }
      }
    }
  }
  return ids;
}

function countdown(target: number, now: number) {
  const seconds = Math.max(0, Math.ceil((target - now) / 1000));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (days > 0) {
    return [
      `${days} ${days === 1 ? "dag" : "dage"}`,
      hours > 0 ? `${hours} t` : null,
      minutes > 0 ? `${minutes} min` : null,
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (hours > 0) {
    return [`${hours} t`, minutes > 0 ? `${minutes} min` : null]
      .filter(Boolean)
      .join(" ");
  }
  if (minutes > 0) {
    return [`${minutes} min`, rest > 0 ? `${rest} sek` : null]
      .filter(Boolean)
      .join(" ");
  }
  return `${rest} sek`;
}

function CountOpenCountdown({ target }: { target: number }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, []);

  const opensAtLabel = countOpensAtFormatter.format(target);
  return (
    <>
      <span aria-hidden="true">
        Åbner om {countdown(target, now)} ({opensAtLabel})
      </span>
      <span className="sr-only">Åbner {opensAtLabel}</span>
    </>
  );
}

function UnavailableTooltip({
  reason,
  children,
}: {
  reason: string | null;
  children: React.ReactNode;
}) {
  if (!reason) return children;

  return (
    <Tooltip>
      <TooltipTrigger
        closeOnClick={false}
        render={
          <div
            className="min-w-0"
            tabIndex={0}
            aria-label={`Ikke tilgængelig: ${reason}`}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );
}

const ProductCard = memo(function ProductCard({
  product,
  selectedUnitId,
  selectedQuantity,
  disabledReason,
  editingOrder,
  dragHandle,
  getUnitQuantity,
  onSelectedUnitChange,
  onQuantityChange,
}: {
  product: CountProduct;
  selectedUnitId: Id<"units">;
  selectedQuantity: number;
  disabledReason: string | null;
  editingOrder: boolean;
  dragHandle?: React.ReactNode;
  getUnitQuantity: (productId: Id<"products">, unit: CountUnit) => number;
  onSelectedUnitChange: (productId: Id<"products">, unitId: Id<"units">) => void;
  onQuantityChange: (
    product: CountProduct,
    unit: CountUnit,
    quantity: number,
  ) => void;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draftQuantities, setDraftQuantities] = useState<
    Record<string, number>
  >({});
  const disabled = Boolean(disabledReason);
  const selectedUnit =
    product.units.find((unit) => unit.id === selectedUnitId) ??
    product.units[0];
  const unitItems = useMemo(
    () =>
      product.units.map((unit) => ({
        value: unit.id,
        label: unit.name,
      })),
    [product.units],
  );

  function openDialog() {
    setDraftQuantities(
      Object.fromEntries(
        product.units.map((unit) => [
          unit.id,
          getUnitQuantity(product.id, unit),
        ]),
      ),
    );
    setDialogOpen(true);
  }

  function closeDialog() {
    setDialogOpen(false);
    setDraftQuantities({});
  }

  function confirmDialog(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    for (const unit of product.units) {
      const currentQuantity = getUnitQuantity(product.id, unit);
      const quantity = draftQuantities[unit.id] ?? currentQuantity;
      if (quantity !== currentQuantity) {
        onQuantityChange(product, unit, quantity);
      }
    }
    closeDialog();
  }

  return (
    <>
      <Card
        appearance="product"
        interaction={!editingOrder && !disabled ? "product" : undefined}
        spacing="responsive"
        className="h-full"
      >
        <div className="relative">
          <ProductCardMedia
            imageUrl={product.imageUrl}
            alt={`Produktbillede af ${product.name}`}
          />
          {editingOrder && dragHandle ? (
            <div className="absolute left-2 top-2">{dragHandle}</div>
          ) : null}
          <CardHeader appearance="product">
            <div className="flex min-w-0 items-baseline gap-2">
              <CardTitle appearance="truncate" className="min-w-0 flex-1">
                {product.name}
              </CardTitle>
              <CardDescription appearance="truncate" className="max-w-9/20 shrink-0">
                {product.categories
                  .map((category) => category.name)
                  .join(" · ") || "Uden kategori"}
              </CardDescription>
            </div>
          </CardHeader>
          {!editingOrder ? (
            <button
              type="button"
              data-card-trigger
              className="absolute inset-0 cursor-pointer rounded-t-xl outline-none focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed"
              aria-label={`Tæl ${product.name} i flere enheder`}
              disabled={disabled}
              onClick={openDialog}
            />
          ) : null}
        </div>
        <CardContent appearance="product" className="flex flex-col">
          {selectedUnit ? (
            <>
              <UnavailableTooltip reason={disabledReason}>
                <Select
                  items={unitItems}
                  value={selectedUnit.id}
                  onValueChange={(value) => {
                    const unitId = product.units.find(
                      (unit) => unit.id === value,
                    )?.id;
                    if (unitId) onSelectedUnitChange(product.id, unitId);
                  }}
                  disabled={disabled}
                >
                  <SelectTrigger
                    aria-label={`Enhed for ${product.name}`}
                    className="h-11! w-full"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {unitItems.map((unit) => (
                        <SelectItem key={unit.value} value={unit.value}>
                          {unit.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </UnavailableTooltip>
              <UnavailableTooltip reason={disabledReason}>
                <QuantityInput
                  label={`Mængde af ${product.name} i ${selectedUnit.name}`}
                  value={selectedQuantity}
                  disabled={disabled}
                  onValueChange={(value) => {
                    const quantity = Number(value.replace(",", "."));
                    if (Number.isFinite(quantity))
                      onQuantityChange(product, selectedUnit, Math.max(0, quantity));
                  }}
                />
              </UnavailableTooltip>
              {!editingOrder ? (
                <UnavailableTooltip reason={disabledReason}>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 w-full"
                    disabled={disabled}
                    onClick={openDialog}
                  >
                    Flere muligheder
                  </Button>
                </UnavailableTooltip>
              ) : null}
            </>
          ) : null}
        </CardContent>
      </Card>

      {dialogOpen ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) closeDialog();
          }}
        >
          <DialogContent className="sm:max-w-lg" showCloseButton={false}>
            <form className="flex flex-col gap-4" onSubmit={confirmDialog}>
              <DialogHeader>
                <DialogTitle>{product.name}</DialogTitle>
                <DialogDescription>
                  Registrér beholdningen i alle relevante enheder.
                </DialogDescription>
              </DialogHeader>
              <FieldGroup>
                {product.units.map((unit) => (
                  <Field key={unit.id} orientation="responsive">
                    <FieldLabel className="@md/field-group:min-w-24">
                      {unit.name}
                    </FieldLabel>
                    <div className="w-full @md/field-group:w-56">
                      <CountQuantityInput
                        label={`Mængde af ${product.name} i ${unit.name}`}
                        units={product.units}
                        unit={unit}
                        value={
                          draftQuantities[unit.id] ??
                          getUnitQuantity(product.id, unit)
                        }
                        disabled={disabled}
                        onQuantityChange={(quantity) =>
                          setDraftQuantities((current) => ({
                            ...current,
                            [unit.id]: quantity,
                          }))
                        }
                      />
                    </div>
                  </Field>
                ))}
              </FieldGroup>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeDialog}>
                  Annullér
                </Button>
                <Button type="submit">Bekræft</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
});

function SingleProductCounter({
  product,
  position,
  productCount,
  countedCount,
  saveStatus,
  disabledReason,
  quantityFor,
  onQuantityChange,
  onPrevious,
  onNext,
  onComplete,
}: {
  product: CountProduct;
  position: number;
  productCount: number;
  countedCount: number;
  saveStatus: string | null;
  disabledReason: string | null;
  quantityFor: (unit: CountUnit) => number;
  onQuantityChange: (unit: CountUnit, quantity: number) => void;
  onPrevious: () => void;
  onNext: () => void;
  onComplete?: () => void;
}) {
  const disabled = Boolean(disabledReason);
  const previousDisabled = position <= 0;
  const isLastProduct = position >= productCount - 1;
  const nextDisabled = isLastProduct && !onComplete;

  function goToNext() {
    if (isLastProduct) {
      onComplete?.();
      return;
    }
    onNext();
  }

  return (
    <div className="flex flex-col gap-3 md:grid md:grid-cols-(--grid-cols-step-navigation) md:items-center md:gap-4 lg:min-h-(--spacing-count-panel)">
      <Button
        type="button"
        variant="outline"
        size="icon-lg"
        appearance="round"
        className="hidden size-12 md:inline-flex"
        aria-label="Forrige produkt"
        disabled={previousDisabled}
        onClick={onPrevious}
      >
        <ChevronLeftIcon />
      </Button>

      <Card
        key={product.id}
        appearance="fullscreen"
        className="h-full min-h-0"
      >
        <div className="grid min-h-0 flex-1 lg:grid-cols-(--grid-cols-stock)">
          <div className="relative hidden overflow-hidden bg-muted sm:block sm:h-60 lg:h-auto lg:min-h-full">
            {product.imageUrl ? (
              <Image
                src={product.imageUrl}
                alt={`Produktbillede af ${product.name}`}
                fill
                loading="eager"
                sizes="(max-width: 1023px) 100vw, 50vw"
                className="object-cover"
              />
            ) : (
              <div className="flex size-full items-center justify-center text-muted-foreground">
                <PackageOpenIcon className="size-16" aria-hidden="true" />
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-col">
            <CardHeader appearance="heroCompact">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="secondary" aria-live="polite">
                  Produkt {position + 1} af {productCount} · {countedCount} talt
                </Badge>
                {saveStatus ? (
                  <span aria-live="polite" className="text-xs text-muted-foreground">
                    {saveStatus}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                <Progress
                  className="max-sm:hidden"
                  value={productCount > 0 ? (countedCount / productCount) * 100 : 0}
                  aria-label={`${countedCount} af ${productCount} produkter talt`}
                />
                <CardDescription>
                  {product.categories
                    .map((category) => category.name)
                    .join(" · ")}
                </CardDescription>
              </div>
              <div className="flex items-center gap-3">
                {product.imageUrl ? (
                  <span className="relative size-12 shrink-0 overflow-hidden rounded-lg bg-muted sm:hidden">
                    <Image
                      src={product.imageUrl}
                      alt=""
                      fill
                      sizes="48px"
                      className="object-cover"
                    />
                  </span>
                ) : null}
                <CardTitle appearance="hero">
                  {product.name}
                </CardTitle>
              </div>
            </CardHeader>

            <CardContent appearance="hero" className="flex flex-1 flex-col lg:justify-center">
              <FieldGroup appearance="compact">
                {product.units.map((unit) => (
                  <Field
                    key={unit.id}
                    orientation="responsive"
                    data-disabled={disabled}
                    appearance="surface"
                    className="@md/field-group:items-center"
                  >
                    <FieldLabel appearance="emphasized" className="@md/field-group:min-w-24">
                      {unit.name}
                    </FieldLabel>
                    <UnavailableTooltip reason={disabledReason}>
                      <div className="w-full @md/field-group:w-64">
                        <CountQuantityInput
                          label={`Mængde af ${product.name} i ${unit.name}`}
                          units={product.units}
                          unit={unit}
                          value={quantityFor(unit)}
                          disabled={disabled}
                          onQuantityChange={(quantity) =>
                            onQuantityChange(unit, quantity)
                          }
                        />
                      </div>
                    </UnavailableTooltip>
                  </Field>
                ))}
              </FieldGroup>
            </CardContent>
          </div>
        </div>
      </Card>

      <Button
        type="button"
        variant="outline"
        size="icon-lg"
        appearance="round"
        className="hidden size-12 md:inline-flex"
        aria-label={
          isLastProduct && onComplete
            ? "Markér område som færdigt"
            : "Næste produkt"
        }
        disabled={nextDisabled}
        onClick={goToNext}
      >
        <ChevronRightIcon />
      </Button>

      <div className="flex gap-3 md:hidden">
        <Button
          type="button"
          variant="outline"
          className="min-h-12 flex-1"
          disabled={previousDisabled}
          onClick={onPrevious}
        >
          <ChevronLeftIcon data-icon="inline-start" />
          Forrige
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-12 flex-1"
          disabled={nextDisabled}
          onClick={goToNext}
        >
          {isLastProduct && onComplete ? "Færdig" : "Næste"}
          <ChevronRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </div>
  );
}

type CountAreaStatusKind =
  "complete" | "active" | "paused" | "empty" | "notStarted";

function CountAreaStatusBadge({
  kind,
  label,
}: {
  kind: CountAreaStatusKind;
  label: string;
}) {
  const variant =
    kind === "complete"
      ? "success"
      : kind === "active"
        ? "info"
        : kind === "paused"
          ? "paused"
          : "secondary";
  const tooltip =
    kind === "active"
      ? "En bruger tæller nu."
      : kind === "paused"
        ? "Ingen tæller lige nu."
        : null;

  if (!tooltip) {
    return (
      <Badge variant={variant} aria-live="polite">
        {kind === "complete" ? <CheckIcon aria-hidden="true" /> : null}
        {label}
      </Badge>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger
        closeOnClick={false}
        render={
          <Badge
            variant={variant}
            tabIndex={0}
            aria-label={`${label}. ${tooltip}`}
            aria-live="polite"
          />
        }
      >
        {label}
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

function CountAreaPresence({ countAreaId }: { countAreaId: Id<"countAreas"> }) {
  const convex = useConvex();
  const [instanceId] = useState(() => crypto.randomUUID());
  const sessionId = JSON.stringify([instanceId, countAreaId, PRESENCE_USER_ID]);
  const sessionTokenRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const heartbeat = useMutation(api.presence.heartbeat);
  const disconnect = useMutation(api.presence.disconnect);

  useEffect(() => {
    let canceled = false;
    let intervalId: number | null = null;
    sessionTokenRef.current = null;
    inFlightRef.current = false;

    const sendHeartbeat = async () => {
      if (canceled || inFlightRef.current || document.hidden) return;
      inFlightRef.current = true;
      try {
        const result = await heartbeat({
          roomId: countAreaId,
          userId: PRESENCE_USER_ID,
          sessionId,
          interval: PRESENCE_SERVER_INTERVAL_MS,
        });
        if (canceled) {
          void disconnect({ sessionToken: result.sessionToken }).catch(
            () => {},
          );
          return;
        }
        sessionTokenRef.current = result.sessionToken;
      } catch {
        // Transient network errors will be retried on the next cadence tick.
      } finally {
        inFlightRef.current = false;
      }
    };

    const start = () => {
      if (intervalId !== null) window.clearInterval(intervalId);
      void sendHeartbeat();
      intervalId = window.setInterval(() => {
        void sendHeartbeat();
      }, PRESENCE_HEARTBEAT_CADENCE_MS);
    };

    const stopAndDisconnect = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
      const token = sessionTokenRef.current;
      sessionTokenRef.current = null;
      if (token) {
        void disconnect({ sessionToken: token }).catch(() => {});
      }
    };

    if (!document.hidden) {
      start();
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopAndDisconnect();
      } else {
        start();
      }
    };

    const handleBeforeUnload = () => {
      const token = sessionTokenRef.current;
      if (!token) return;
      const blob = new Blob(
        [
          JSON.stringify({
            path: "presence:disconnect",
            args: { sessionToken: token },
          }),
        ],
        { type: "application/json" },
      );
      navigator.sendBeacon(`${convex.url}/api/mutation`, blob);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      canceled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      stopAndDisconnect();
    };
  }, [convex.url, countAreaId, disconnect, heartbeat, sessionId]);

  return null;
}

function CountAreaPicker({
  countAreas,
  completedCountAreaIds,
  countAreaProgress,
  activeCountAreaIds,
  onSelect,
}: {
  countAreas: ReadonlyArray<{
    id: Id<"countAreas">;
    name: string;
    productIds: ReadonlyArray<Id<"products">>;
  }>;
  completedCountAreaIds: ReadonlyArray<Id<"countAreas">>;
  countAreaProgress: ReadonlyArray<{
    countAreaId: Id<"countAreas">;
    countedProductIds: ReadonlyArray<Id<"products">>;
  }>;
  activeCountAreaIds: ReadonlyArray<Id<"countAreas">>;
  onSelect: (countAreaId: Id<"countAreas">) => void;
}) {
  const completedIds = new Set(completedCountAreaIds);
  const activeIds = new Set(activeCountAreaIds);
  const progressByArea = new Map(
    countAreaProgress.map((progress) => [progress.countAreaId, progress]),
  );
  const completedCount = countAreas.filter((countArea) =>
    completedIds.has(countArea.id),
  ).length;

  return (
    <section
      aria-labelledby="count-area-picker-title"
      className="flex min-h-96 flex-col gap-6 md:min-h-(--spacing-stock-panel)"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2
          id="count-area-picker-title"
          className="text-2xl font-semibold tracking-tight"
        >
          Vælg et Område
        </h2>
        <Badge variant="outline" aria-live="polite">
          {completedCount} af {countAreas.length} færdige
        </Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {countAreas.map((countArea) => {
          const completed = completedIds.has(countArea.id);
          const progress = progressByArea.get(countArea.id);
          const productIds = new Set(countArea.productIds);
          const countedProductCount =
            progress?.countedProductIds.filter((productId) =>
              productIds.has(productId),
            ).length ?? 0;
          const statusKind = completed
            ? "complete"
            : countArea.productIds.length === 0
              ? "empty"
              : activeIds.has(countArea.id)
                ? "active"
                : progress
                  ? "paused"
                  : "notStarted";
          const status =
            statusKind === "complete"
              ? "Færdig"
              : statusKind === "empty"
                ? "Ingen produkter"
                : statusKind === "notStarted"
                  ? "Ikke startet"
                  : `${countedProductCount}/${countArea.productIds.length} optalt`;
          return (
            <Card
              key={countArea.id}
              size="sm"
              appearance="countStatus"
              status={
                statusKind === "complete" ||
                statusKind === "active" ||
                statusKind === "paused"
                  ? statusKind
                  : undefined
              }
              className="relative min-h-24"
            >
              <CardHeader className="flex-1">
                <CardTitle>{countArea.name}</CardTitle>
                <CardAction
                  className={cn(
                    (statusKind === "active" || statusKind === "paused") &&
                      "relative z-10",
                  )}
                >
                  <CountAreaStatusBadge kind={statusKind} label={status} />
                </CardAction>
              </CardHeader>
              <CardContent className="flex items-center justify-between">
                <span>
                  {statusKind === "complete"
                    ? "Åbn Count"
                    : statusKind === "active" || statusKind === "paused"
                      ? "Fortsæt Count"
                      : "Start Count"}
                </span>
                <ChevronRightIcon
                  className="size-5 text-muted-foreground"
                  aria-hidden="true"
                />
              </CardContent>
              <button
                type="button"
                className="absolute inset-0 cursor-pointer rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
                aria-label={`Vælg ${countArea.name}`}
                onClick={() => onSelect(countArea.id)}
              />
            </Card>
          );
        })}
      </div>
    </section>
  );
}

function OrderBuilder({
  open,
  products,
  appendUnselected,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  products: CountProduct[];
  appendUnselected: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (order: Id<"products">[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Id<"products">[]>([]);
  const productsById = useMemo(
    () => new Map(products.map((item) => [item.id, item])),
    [products],
  );
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const available = useMemo(
    () =>
      searchProducts(
        products.filter((product) => !selected.has(product.id)),
        search,
        (product) => ({
          name: product.name,
          categoryPath: product.categories
            .map((category) => category.path)
            .join(" · "),
        }),
      ),
    [products, search, selected],
  );

  function close(open: boolean) {
    if (!open) {
      setSearch("");
      setSelectedIds([]);
    }
    onOpenChange(open);
  }

  function save() {
    onSave([
      ...selectedIds,
      ...(appendUnselected
        ? products
            .filter((product) => !selected.has(product.id))
            .map((product) => product.id)
        : []),
    ]);
    close(false);
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-(--spacing-dynamic-viewport-inset) overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Start forfra med rækkefølgen</DialogTitle>
          <DialogDescription>
            {appendUnselected
              ? "Vælg produkterne i den rækkefølge, de skal vises. Produkter, du ikke vælger, placeres til sidst."
              : "Vælg de produkter, der skal tælles i dette område, og angiv deres rækkefølge."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 gap-4 sm:grid-cols-2">
          <div className="flex min-h-0 flex-col gap-2">
            <p className="font-medium">
              Valgt rækkefølge ({selectedIds.length})
            </p>
            <div className="flex max-h-80 flex-col gap-2 overflow-y-auto rounded-xl border p-2">
              {selectedIds.length ? (
                selectedIds.map((id, index) => {
                  const product = productsById.get(id);
                  if (!product) return null;
                  return (
                    <Button
                      key={id}
                      type="button"
                      variant="outline"
                      className="min-h-11 w-full justify-start whitespace-normal"
                      aria-label={`Fjern ${product.name} fra rækkefølgen`}
                      onClick={() =>
                        setSelectedIds((current) =>
                          current.filter((productId) => productId !== id),
                        )
                      }
                    >
                      {index + 1}. {product.name}
                      <XIcon data-icon="inline-end" />
                    </Button>
                  );
                })
              ) : (
                <p className="p-3 text-sm text-muted-foreground">
                  Vælg det første produkt i listen.
                </p>
              )}
            </div>
          </div>
          <div className="flex min-h-0 flex-col gap-2">
            <InputGroup className="h-11">
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Søg efter produkter"
                aria-label="Søg efter produkter til rækkefølgen"
              />
            </InputGroup>
            {available.length > 1 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setSelectedIds((current) => [
                    ...current,
                    ...available.map((product) => product.id),
                  ])
                }
              >
                Tilføj alle viste ({available.length})
              </Button>
            ) : null}
            <div className="flex max-h-80 flex-col gap-2 overflow-y-auto rounded-xl border p-2">
              {available.length ? (
                available.map((product) => (
                  <Button
                    key={product.id}
                    type="button"
                    variant="ghost"
                    className="min-h-11 w-full justify-start whitespace-normal"
                    onClick={() =>
                      setSelectedIds((current) => [...current, product.id])
                    }
                  >
                    <PlusIcon data-icon="inline-start" />
                    {product.name}
                  </Button>
                ))
              ) : (
                <p className="p-3 text-sm text-muted-foreground">
                  Ingen produkter fundet.
                </p>
              )}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)}>
            Annullér
          </Button>
          <Button type="button" onClick={save}>
            Anvend rækkefølge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CountSkeleton({ single = false }: { single?: boolean }) {
  if (single) {
    return (
      <div className="flex flex-col gap-3 md:grid md:grid-cols-(--grid-cols-step-navigation) md:items-center md:gap-4 lg:min-h-(--spacing-count-panel)">
        <div className="hidden size-12 md:block" />
        <Card appearance="product" className="h-full min-h-0">
          <div className="grid min-h-0 flex-1 lg:grid-cols-(--grid-cols-stock)">
            <Skeleton appearance="square" className="hidden sm:block sm:h-60 lg:h-auto lg:min-h-full" />
            <div className="flex flex-col">
              <CardHeader appearance="heroCompact">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-4 w-12" />
                <Skeleton className="h-10 w-2/3" />
              </CardHeader>
              <CardContent appearance="hero" className="flex flex-1 flex-col lg:justify-center">
                <Skeleton className="h-28 w-full" />
              </CardContent>
            </div>
          </div>
        </Card>
        <div className="hidden size-12 md:block" />
        <div className="flex gap-3 md:hidden">
          <Skeleton className="h-12 flex-1" />
          <Skeleton className="h-12 flex-1" />
        </div>
      </div>
    );
  }

  return (
    <ProductGridSkeleton>
      <CardHeader appearance="product">
        <Skeleton className="h-5 w-2/3" />
      </CardHeader>
      <CardContent appearance="product" className="flex flex-col">
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </CardContent>
    </ProductGridSkeleton>
  );
}

export function CountSheet() {
  const { locations, locationId, canRegister, state } = useCountState();
  const canManageLocations = usePermission("locations.manage");
  const canExport = usePermission("count.export");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string>("all");
  const [editingOrderContext, setEditingOrderContext] = useState<string | null>(
    null,
  );
  const [selectedCountAreaId, setSelectedCountAreaId] =
    useState<Id<"countAreas"> | null>(null);
  const [selectedUnits, setSelectedUnits] = useState<
    Record<string, Id<"units">>
  >({});
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [quantitySaveFailed, setQuantitySaveFailed] = useState(false);
  const [hasEditedQuantities, setHasEditedQuantities] = useState(false);
  const [viewMode, setViewMode] = useState<CountViewMode>("single");
  const [singleProductSelection, setSingleProductSelection] = useState<{
    key: string;
    index: number;
  }>({ key: "", index: 0 });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [orderBuilderOpen, setOrderBuilderOpen] = useState(false);
  const [orderDraft, setOrderDraft] = useState<Id<"products">[] | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const [completingCountAreaId, setCompletingCountAreaId] =
    useState<Id<"countAreas"> | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const pendingValues = useRef(new Map<string, QuantityPayload>());
  const timers = useRef(new Map<string, number>());
  const inFlight = useRef(new Map<string, Promise<null>>());
  const convex = useConvex();
  const setQuantity = useMutation(api.count.setCountQuantity);
  const startCountArea = useMutation(api.count.startCountArea);
  const markCountAreaProductCounted = useMutation(
    api.count.markCountAreaProductCounted,
  );
  const completeCountArea = useMutation(api.count.completeCountArea);
  const submitCount = useMutation(api.count.submitCount);
  const setProductOrder = useMutation(api.countAreas.setProductOrder);


  const queriedCountAreas = useQuery(
    api.countAreas.listForCount,
    canRegister && locationId ? { locationId } : "skip",
  );
  const countAreas = queriedCountAreas;
  const activeCountAreaIds = useQuery(
    api.presence.listActiveCountAreas,
    canRegister && locationId ? { locationId } : "skip",
  );
  const activeCountAreaId =
    countAreas?.find((area) => area.id === selectedCountAreaId)?.id ?? null;
  const countAreaSelectionReady =
    countAreas !== undefined &&
    (countAreas.length === 0 || activeCountAreaId !== null);
  const countContextKey = `${locationId ?? ""}:${activeCountAreaId ?? "location"}`;
  const editingOrder = editingOrderContext === countContextKey;

  const queriedQuantities = useQuery(
    api.count.getCountQuantities,
    canRegister && locationId && state?.count
      ? { locationId, countId: state.count.id }
      : "skip",
  );
  const storedQuantities = useLastDefined(
    queriedQuantities,
    state?.count?.id ?? null,
  );
  const queriedProductOrder = useQuery(
    api.countAreas.getProductOrder,
    canRegister && locationId && countAreaSelectionReady
      ? { locationId, countAreaId: activeCountAreaId }
      : "skip",
  );
  const productOrder = useLastDefined(
    queriedProductOrder,
    canRegister && locationId && countAreaSelectionReady
      ? `${locationId}:${activeCountAreaId ?? "location"}`
      : null,
  );
  const categories = useQuery(
    api.catalog.listCategoryOptions,
    canRegister ? {} : "skip",
  );
  const queriedProducts = useCompleteCatalog(
    api.count.listCatalogPage,
    canRegister && locationId ? { locationId } : "skip",
  );
  const catalogProducts = useLastDefined(
    queriedProducts,
    canRegister && locationId ? locationId : null,
  );
  const queriedChangedItems = useQuery(
    api.count.listChangedCountItems,
    confirmOpen && canRegister && locationId && state?.count
      ? { locationId, countId: state.count.id }
      : "skip",
  );
  const changedItems = useLastDefined(
    queriedChangedItems,
    state?.count?.id ?? null,
  );
  const changedItemsLoading =
    confirmOpen && Boolean(state?.count) && queriedChangedItems === undefined;
  const quantities = useMemo(
    () => (state?.count ? storedQuantities : state ? [] : undefined),
    [state, storedQuantities],
  );
  const products = useMemo(() => {
    if (
      !catalogProducts ||
      !quantities ||
      !countAreaSelectionReady ||
      productOrder === undefined
    ) {
      return undefined;
    }
    const byUnit = new Map(
      quantities.map((row) => [
        quantityKey(locationId, row.countAreaId, row.productId, row.unitId),
        row.quantity,
      ]),
    );
    const selectedCategoryIds =
      categoryId === "all"
        ? null
        : categoryTreeIds(categories ?? [], categoryId);
    return catalogProducts
      .filter(
        (product) =>
          editingOrder ||
          viewMode === "single" ||
          !selectedCategoryIds ||
          product.categories.some((category) =>
            selectedCategoryIds.has(category.id),
          ),
      )
      .map((product) => ({
        ...product,
        units: product.units.map((unit) => ({
          ...unit,
          quantity:
            byUnit.get(
              quantityKey(locationId, activeCountAreaId, product.id, unit.id),
            ) ?? 0,
        })),
      }));
  }, [
    activeCountAreaId,
    catalogProducts,
    categories,
    categoryId,
    countAreaSelectionReady,
    editingOrder,
    locationId,
    productOrder,
    quantities,
    viewMode,
  ]);

  const overridesRef = useRef(overrides);
  useEffect(() => {
    overridesRef.current = overrides;
  }, [overrides]);

  useEffect(() => {
    if (!products) return;
    setOverrides((current) => {
      const next = { ...current };
      let changed = false;
      for (const product of products) {
        for (const unit of product.units) {
          const key = quantityKey(
            locationId,
            activeCountAreaId,
            product.id,
            unit.id,
          );
          if (next[key] === unit.quantity && !pendingValues.current.has(key)) {
            delete next[key];
            changed = true;
          }
        }
      }
      return changed ? next : current;
    });
  }, [activeCountAreaId, locationId, products]);

  // Unsaved quantities belong to the Count they were entered in, not to one that replaces it.
  const countId = state?.count?.id;
  const lastCountIds = useRef(new Map<string, string>());
  useEffect(() => {
    if (!locationId || !countId) return;
    const lastCountId = lastCountIds.current.get(locationId);
    lastCountIds.current.set(locationId, countId);
    if (!lastCountId || lastCountId === countId) return;
    const ofLocation = (key: string) => key.startsWith(`${locationId}:`);
    for (const [key, timer] of timers.current) {
      if (!ofLocation(key)) continue;
      window.clearTimeout(timer);
      timers.current.delete(key);
    }
    for (const values of [pendingValues.current, inFlight.current]) {
      for (const key of values.keys()) if (ofLocation(key)) values.delete(key);
    }
    setOverrides((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([key]) => !ofLocation(key)),
      ),
    );
    setQuantitySaveFailed(false);
    setHasEditedQuantities(false);
  }, [countId, locationId]);

  const persistQuantity = useCallback(
    async (key: string) => {
      const timer = timers.current.get(key);
      if (timer) window.clearTimeout(timer);
      timers.current.delete(key);
      const payload = pendingValues.current.get(key);
      if (!payload) return;
      pendingValues.current.delete(key);
      const request = setQuantity(payload);
      inFlight.current.set(key, request);
      try {
        await request;
        if (
          !pendingValues.current.has(key) &&
          inFlight.current.get(key) === request
        ) {
          setOverrides((current) => {
            if (!(key in current)) return current;
            const next = { ...current };
            delete next[key];
            return next;
          });
        }
      } catch (error) {
        if (
          !pendingValues.current.has(key) &&
          inFlight.current.get(key) === request
        ) {
          pendingValues.current.set(key, payload);
        }
        throw error;
      } finally {
        if (inFlight.current.get(key) === request) inFlight.current.delete(key);
        if (!pendingValues.current.size && !inFlight.current.size) {
          setQuantitySaveFailed(false);
        }
      }
    },
    [setQuantity],
  );

  const changeQuantity = useCallback(
    (product: CountProduct, unit: CountUnit, quantity: number) => {
      if (!locationId) return;
      const key = quantityKey(
        locationId,
        activeCountAreaId,
        product.id,
        unit.id,
      );
      setHasEditedQuantities(true);
      setOverrides((current) => {
        const next = { ...current, [key]: quantity };
        overridesRef.current = next;
        return next;
      });
      pendingValues.current.set(key, {
        locationId,
        countAreaId: activeCountAreaId,
        productId: product.id,
        unitId: unit.id,
        quantity,
      });
      const currentTimer = timers.current.get(key);
      if (currentTimer) window.clearTimeout(currentTimer);
      timers.current.set(
        key,
        window.setTimeout(() => {
          void persistQuantity(key).catch((error) => {
            setQuantitySaveFailed(true);
            toast.error(
              getUserErrorMessage(
                error,
                "Count-handlingen kunne ikke gennemføres. Prøv igen.",
              ),
            );
          });
        }, 300),
      );
    },
    [activeCountAreaId, locationId, persistQuantity],
  );

  const getUnitQuantity = useCallback(
    (productId: Id<"products">, unit: CountUnit) =>
      overridesRef.current[
        quantityKey(locationId, activeCountAreaId, productId, unit.id)
      ] ?? unit.quantity,
    [activeCountAreaId, locationId],
  );

  const handleSelectedUnitChange = useCallback(
    (productId: Id<"products">, unitId: Id<"units">) => {
      setSelectedUnits((current) => ({
        ...current,
        [productId]: unitId,
      }));
    },
    [],
  );

  async function flushPending() {
    await Promise.all(
      [...pendingValues.current.keys()].map((key) => persistQuantity(key)),
    );
    await Promise.all(inFlight.current.values());
  }

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) {
        window.clearTimeout(timer);
      }
      for (const payload of pendingValues.current.values()) {
        void setQuantity(payload);
      }
    },
    [setQuantity],
  );

  const serverOrderedProducts = useMemo(() => {
    if (!products || !productOrder) return [];
    const byId = new Map(products.map((product) => [product.id, product]));
    if (activeCountAreaId) {
      return productOrder
        .map((productId) => byId.get(productId))
        .filter((product): product is CountProduct => product !== undefined);
    }
    const index = new Map(productOrder.map((id, position) => [id, position]));
    return products
      .map((product, position) => ({ product, position }))
      .sort(
        (left, right) =>
          (index.get(left.product.id) ?? productOrder.length + left.position) -
          (index.get(right.product.id) ?? productOrder.length + right.position),
      )
      .map(({ product }) => product);
  }, [activeCountAreaId, productOrder, products]);

  const displayedProducts = useMemo(() => {
    if (!editingOrder || !orderDraft) {
      if (editingOrder || viewMode === "single" || !search.trim()) {
        return serverOrderedProducts;
      }
      return searchProducts(serverOrderedProducts, search, (product) => ({
        name: product.name,
        categoryPath: product.categories
          .map((category) => category.path)
          .join(" · "),
      }));
    }
    const byId = new Map(products?.map((product) => [product.id, product]));
    if (activeCountAreaId) {
      return orderDraft
        .map((productId) => byId.get(productId))
        .filter((product): product is CountProduct => product !== undefined);
    }
    const draftIds = new Set(orderDraft);
    return [
      ...orderDraft
        .map((productId) => byId.get(productId))
        .filter((product): product is CountProduct => product !== undefined),
      ...(products ?? []).filter((product) => !draftIds.has(product.id)),
    ];
  }, [
    activeCountAreaId,
    editingOrder,
    orderDraft,
    products,
    serverOrderedProducts,
    viewMode,
    search,
  ]);

  const productListKey = useMemo(
    () =>
      `${locationId ?? ""}:${activeCountAreaId ?? "location"}:${displayedProducts.map((product) => product.id).join(",")}`,
    [activeCountAreaId, displayedProducts, locationId],
  );
  const countedProductIds = useMemo(
    () =>
      new Set(
        state?.count?.countAreaProgress.find(
          (progress) => progress.countAreaId === activeCountAreaId,
        )?.countedProductIds ?? [],
      ),
    [activeCountAreaId, state?.count?.countAreaProgress],
  );
  const firstUncountedProductIndex = displayedProducts.findIndex(
    (product) => !countedProductIds.has(product.id),
  );
  const resumeProductIndex =
    firstUncountedProductIndex >= 0
      ? firstUncountedProductIndex
      : Math.max(0, displayedProducts.length - 1);
  const singleProductIndex =
    singleProductSelection.key === productListKey
      ? Math.min(
          singleProductSelection.index,
          Math.max(0, displayedProducts.length - 1),
        )
      : resumeProductIndex;

  function moveSingleProduct(delta: number) {
    setSingleProductSelection((current) => {
      const currentIndex =
        current.key === productListKey ? current.index : resumeProductIndex;
      return {
        key: productListKey,
        index: Math.max(
          0,
          Math.min(displayedProducts.length - 1, currentIndex + delta),
        ),
      };
    });
  }

  function selectCountArea(countAreaId: Id<"countAreas">) {
    setSelectedCountAreaId(countAreaId);
    setSingleProductSelection({ key: "", index: 0 });
    if (!locationId || lockedReason) return;
    void startCountArea({ locationId, countAreaId }).catch((error) =>
      toast.error(
        getUserErrorMessage(
          error,
          "Count-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      ),
    );
  }

  function returnToCountAreaPicker() {
    setSelectedCountAreaId(null);
    setSingleProductSelection({ key: "", index: 0 });
  }

  const singleProduct = displayedProducts[singleProductIndex];

  async function markProductCounted(productId: Id<"products">) {
    if (!locationId || !activeCountAreaId) return;
    await markCountAreaProductCounted({
      locationId,
      countAreaId: activeCountAreaId,
      productId,
    });
  }

  function advanceSingleProduct() {
    if (!singleProduct) return;
    void markProductCounted(singleProduct.id).catch((error) =>
      toast.error(
        getUserErrorMessage(
          error,
          "Count-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      ),
    );
    moveSingleProduct(1);
  }

  function rebuildOrder(order: Id<"products">[]) {
    setOrderDraft(order);
  }

  function startEditingOrder() {
    if (!catalogProducts || !productOrder) return;
    const catalogProductIds = catalogProducts.map((product) => product.id);
    const catalogProductIdSet = new Set(catalogProductIds);
    const orderedIds = productOrder.filter((productId) =>
      catalogProductIdSet.has(productId),
    );
    const orderedIdSet = new Set(orderedIds);
    const nextOrder = activeCountAreaId
      ? orderedIds
      : [
          ...orderedIds,
          ...catalogProductIds.filter(
            (productId) => !orderedIdSet.has(productId),
          ),
        ];
    setViewMode("all");
    setOrderDraft(nextOrder);
    setEditingOrderContext(countContextKey);
  }

  function cancelEditingOrder() {
    setEditingOrderContext(null);
    setOrderDraft(null);
    setOrderBuilderOpen(false);
  }

  async function saveOrder() {
    if (!locationId || !orderDraft || !countAreaSelectionReady) return;
    setSavingOrder(true);
    try {
      await setProductOrder({
        locationId,
        countAreaId: activeCountAreaId,
        productIds: orderDraft,
      });
      toast.success("Produktrækkefølgen er gemt");
      cancelEditingOrder();
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Count-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      );
    } finally {
      setSavingOrder(false);
    }
  }

  const lockedReason = !state
    ? null
    : state.count?.status === "submitted"
      ? "Count er allerede registreret"
      : !state.isOpen
        ? "Count-vinduet er lukket"
        : null;

  async function finishCurrentCountArea() {
    if (
      !locationId ||
      !activeCountAreaId ||
      !singleProduct ||
      completingCountAreaId
    ) {
      return;
    }
    if (lockedReason) {
      returnToCountAreaPicker();
      return;
    }
    const countAreaId = activeCountAreaId;
    setCompletingCountAreaId(countAreaId);
    // The picker shows the area as finished while the last amounts are saved.
    returnToCountAreaPicker();
    try {
      await flushPending();
      await markProductCounted(singleProduct.id);
      await completeCountArea({ locationId, countAreaId });
      toast.success("Området er markeret som færdigt");
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Count-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      );
    } finally {
      setCompletingCountAreaId(null);
    }
  }

  const isClosed = Boolean(
    state && state.count?.status !== "submitted" && !state.isOpen,
  );
  const quantityFor = (product: CountProduct, unit: CountUnit) =>
    overrides[
      quantityKey(locationId, activeCountAreaId, product.id, unit.id)
    ] ?? unit.quantity;
  const hasQuantity = useMemo(() => {
    const allQuantities = new Map(
      quantities?.map((row) => [
        quantityKey(locationId, row.countAreaId, row.productId, row.unitId),
        row.quantity,
      ]),
    );
    const currentLocationPrefix = `${locationId ?? "no-location"}:`;
    for (const [key, quantity] of Object.entries(overrides)) {
      if (!key.startsWith(currentLocationPrefix)) continue;
      allQuantities.set(key, quantity);
    }
    for (const quantity of allQuantities.values()) {
      if (quantity > 0) return true;
    }
    return false;
  }, [locationId, overrides, quantities]);
  const disabledReason = !locationId
    ? "Vælg en lokation"
    : countAreas === undefined
      ? "Områder indlæses"
      : !state
        ? "Count indlæses"
        : state.count?.status === "submitted"
          ? "Count er allerede registreret"
          : !state.isOpen
            ? "Count-vinduet er lukket"
            : !hasQuantity
              ? "Indtast mindst én mængde"
              : null;

  async function confirmSubmit() {
    if (!locationId) return;
    setSubmitting(true);
    try {
      await flushPending();
      await submitCount({ locationId, reason: "Registrering af Count" });
      setConfirmOpen(false);
      toast.success("Count er registreret");
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Count-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function exportWasteReport() {
    if (!state?.count?.id) return;
    setExporting(true);
    try {
      const report = await convex.query(api.countSales.buildCountWasteReport, {
        countId: state.count.id,
      });
      if (!report.hasBaseline) {
        toast.error("Waste-rapporten kræver en tidligere registreret Count");
        return;
      }
      if (report.combinedWarning) {
        toast.warning(report.combinedWarning);
      }
      if (report.unmappedSalesQuantity > 0) {
        toast.warning(
          `Salg på ${String(report.unmappedSalesQuantity).replace(".", ",")} enheder kunne ikke kobles til et produkt.`,
        );
      }
      const selectedHealth =
        report.salesSource === "combined"
          ? [report.sourceHealth.onlinePos, report.sourceHealth.wolt]
          : [
              report.salesSource === "onlinePos"
                ? report.sourceHealth.onlinePos
                : report.sourceHealth.wolt,
            ];
      if (
        report.salesIncluded &&
        selectedHealth.some((health) => health.freshnessAt === null)
      ) {
        toast.warning(
          "Den valgte salgskilde har ingen registreret seneste synkronisering.",
        );
      }
      if (!report.salesIncluded && report.salesOmittedReason) {
        toast.warning(
          `Salg fra den valgte kilde er ikke med: ${report.salesOmittedReason}`,
        );
      }
      if (report.rows.length === 0) {
        toast.success("Der er ingen lagerafvigelser i denne Count");
        return;
      }
      const registeredAt = sharedDateTimeFormatter("da-DK", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: state.timeZone,
      }).format(report.submittedAt);
      const fileDate = dateKey(report.submittedAt, state.timeZone);
      downloadCsv(
        `waste-rapport-${fileDate}.csv`,
        [
          "Lokation",
          "Count registreret",
          "Produkt",
          "Forventet beholdning før salg",
          report.salesIncluded ? "Salg" : "Salg (ikke medtaget)",
          "Optalt beholdning",
          "Waste",
          "Enhed",
        ],
        report.rows
          .toSorted((a, b) => b.wasteQuantity - a.wasteQuantity)
          .map((row) => [
            report.locationName,
            registeredAt,
            row.productName,
            String(row.expectedQuantity).replace(".", ","),
            report.salesIncluded
              ? String(row.salesQuantity).replace(".", ",")
              : "—",
            String(row.countedQuantity).replace(".", ","),
            String(row.wasteQuantity).replace(".", ","),
            row.defaultUnitName,
          ]),
      );
      toast.success("Waste-rapporten er klar");
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Count-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      );
    } finally {
      setExporting(false);
    }
  }

  if (!canRegister) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Du har ikke adgang til at registrere Counts.
        </AlertDescription>
      </Alert>
    );
  }

  if (!locations) return <CountSkeleton single={viewMode === "single"} />;

  if (locations.length === 0) {
    return (
      <Empty appearance="outlined" className="min-h-80">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BoxesIcon />
          </EmptyMedia>
          <EmptyTitle>Ingen lokationer endnu</EmptyTitle>
          <EmptyDescription>
            En bruger med rollen Administrator skal oprette en lokation, før
            lageret kan tælles.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const countAreaSelectionPending = Boolean(
    countAreas && countAreas.length > 0 && !activeCountAreaId,
  );
  const emptyAreaOrder = Boolean(
    activeCountAreaId &&
    productOrder &&
    productOrder.length === 0 &&
    catalogProducts?.length,
  );

  return (
    <div className="flex flex-col gap-4">
      {activeCountAreaId && state && !lockedReason ? (
        <CountAreaPresence countAreaId={activeCountAreaId} />
      ) : null}
      {countAreaSelectionPending && countAreas ? (
        <CountAreaPicker
          countAreas={countAreas}
          completedCountAreaIds={[
            ...(state?.count?.completedCountAreaIds ?? []),
            ...(completingCountAreaId ? [completingCountAreaId] : []),
          ]}
          countAreaProgress={state?.count?.countAreaProgress ?? []}
          activeCountAreaIds={activeCountAreaIds ?? []}
          onSelect={selectCountArea}
        />
      ) : (
        <>
          {!editingOrder ? (
            <div className="flex flex-nowrap items-center justify-between gap-2 sm:flex-wrap sm:gap-3">
              <ToggleGroup
                value={[viewMode]}
                onValueChange={(value) => {
                  const nextMode = value[0];
                  if (nextMode === "all" || nextMode === "single") {
                    setViewMode(nextMode);
                  }
                }}
                variant="outline"
                spacing={0}
                aria-label="Produktvisning"
                className="min-w-0 flex-1 sm:flex-none"
              >
                <ToggleGroupItem
                  value="single"
                  className="min-h-11 flex-1 sm:flex-none"
                >
                  Ét produkt ad gangen
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="all"
                  className="min-h-11 flex-1 sm:flex-none"
                >
                  Alle produkter
                </ToggleGroupItem>
              </ToggleGroup>
              <div className="ml-auto flex shrink-0 gap-2 sm:w-auto sm:flex-row sm:items-center">
                {countAreas && countAreas.length > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={returnToCountAreaPicker}
                  >
                    <ChevronLeftIcon data-icon="inline-start" />
                    Vælg et andet Område
                  </Button>
                ) : null}
                {canManageLocations ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={!products || !productOrder || !catalogProducts}
                    onClick={startEditingOrder}
                    aria-label="Redigér rækkefølge"
                  >
                    <GripVerticalIcon data-icon="inline-start" />
                    <span className="max-sm:hidden">Redigér rækkefølge</span>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {viewMode === "all" || editingOrder ? (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <InputGroup className="h-11 min-w-0 flex-1">
                  <InputGroupAddon>
                    <SearchIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      cancelEditingOrder();
                    }}
                    placeholder="Søg efter produkter"
                    aria-label="Søg efter produkter"
                  />
                </InputGroup>
                {editingOrder && canManageLocations ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={!products}
                      onClick={() => setOrderBuilderOpen(true)}
                    >
                      <ListRestartIcon data-icon="inline-start" />
                      Start forfra
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      onClick={cancelEditingOrder}
                    >
                      Annullér
                    </Button>
                    <Button
                      type="button"
                      className="min-h-11"
                      disabled={!orderDraft || savingOrder}
                      onClick={() => void saveOrder()}
                    >
                      {savingOrder ? (
                        <Spinner data-icon="inline-start" />
                      ) : null}
                      Gem rækkefølge
                    </Button>
                  </div>
                ) : null}
              </div>

              <Tabs
                value={categoryId}
                onValueChange={(value) => {
                  setCategoryId(value);
                  cancelEditingOrder();
                }}
                className="w-full min-w-0"
              >
                <TabsList
                  aria-label="Produktkategorier"
                  className="h-12 w-full justify-start overflow-x-auto overflow-y-hidden"
                  appearance="scrollFade"
                >
                  <TabsTrigger value="all" appearance="standard" className="min-w-24 shrink-0">
                    Alle
                  </TabsTrigger>
                  {categories?.map((category) => (
                    <TabsTrigger
                      key={category.id}
                      value={category.id}
                      appearance="standard"
                      className="min-w-28 shrink-0"
                    >
                      {category.name}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </>
          ) : null}

          {quantitySaveFailed ? (
            <Alert variant="destructive">
              <AlertTitle>Ændringer er ikke gemt</AlertTitle>
              <AlertDescription>
                Nogle mængder kunne ikke gemmes. De vises stadig her, men er
                først registreret, når de er gemt.
              </AlertDescription>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  void flushPending()
                    .then(() => setQuantitySaveFailed(false))
                    .catch((error) =>
                      toast.error(
                        getUserErrorMessage(
                          error,
                          "Count-handlingen kunne ikke gennemføres. Prøv igen.",
                        ),
                      ),
                    )
                }
              >
                Prøv at gemme igen
              </Button>
            </Alert>
          ) : null}

          {isClosed && state ? (
            <Alert variant="paused" role="status">
              <LockKeyholeIcon />
              <AlertTitle>Count er låst</AlertTitle>
              <AlertDescription>
                <CountOpenCountdown target={state.opensAt} />. Du kan se
                produkterne, men du kan først registrere mængder, når
                Count-vinduet åbner.
              </AlertDescription>
            </Alert>
          ) : null}

          {!products ? (
            <CountSkeleton single={!editingOrder && viewMode === "single"} />
          ) : null}

          {products && displayedProducts.length === 0 ? (
            <Empty appearance="outlined" className="min-h-72">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PackageOpenIcon />
                </EmptyMedia>
                <EmptyTitle>
                  {emptyAreaOrder
                    ? "Ingen produkter i dette område"
                    : "Ingen produkter fundet"}
                </EmptyTitle>
                <EmptyDescription>
                  {emptyAreaOrder
                    ? 'En bruger med tilladelsen til at administrere lokationer skal vælge produkter med "Start forfra" i rækkefølgeeditoren.'
                    : search
                      ? "Prøv en anden søgning."
                      : "Der er ingen aktive produkter i denne kategori."}
                </EmptyDescription>
                {emptyAreaOrder && canManageLocations ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => {
                      startEditingOrder();
                      setOrderBuilderOpen(true);
                    }}
                  >
                    <ListRestartIcon data-icon="inline-start" />
                    Start forfra
                  </Button>
                ) : null}
              </EmptyHeader>
            </Empty>
          ) : null}

          {!editingOrder && viewMode === "single" && singleProduct ? (
            <SingleProductCounter
              product={singleProduct}
              position={singleProductIndex}
              productCount={displayedProducts.length}
              countedCount={displayedProducts.filter(
                (candidate) =>
                  countedProductIds.has(candidate.id) ||
                  candidate.units.some((unit) => quantityFor(candidate, unit) > 0),
              ).length}
              saveStatus={
                quantitySaveFailed
                  ? null
                  : Object.keys(overrides).length > 0
                    ? "Gemmer…"
                    : hasEditedQuantities
                      ? "Gemt som kladde"
                      : null
              }
              disabledReason={lockedReason}
              quantityFor={(unit) => quantityFor(singleProduct, unit)}
              onQuantityChange={(unit, quantity) =>
                changeQuantity(singleProduct, unit, quantity)
              }
              onPrevious={() => moveSingleProduct(-1)}
              onNext={advanceSingleProduct}
              onComplete={
                countAreas && countAreas.length > 0
                  ? () => void finishCurrentCountArea()
                  : undefined
              }
            />
          ) : null}

          {(viewMode === "all" || editingOrder) &&
          displayedProducts.length > 0 ? (
            editingOrder ? (
              <CountSortableGrid
                products={displayedProducts}
                onOrderChange={setOrderDraft}
                renderItem={(position, dragHandle) => {
                  const product = displayedProducts[position];
                  const selectedUnitId =
                    selectedUnits[product.id] ?? product.defaultUnitId;
                  const selectedUnit =
                    product.units.find((unit) => unit.id === selectedUnitId) ??
                    product.units[0];
                  return (
                    <ProductCard
                      product={product}
                      selectedUnitId={selectedUnitId}
                      selectedQuantity={
                        selectedUnit ? quantityFor(product, selectedUnit) : 0
                      }
                      disabledReason={lockedReason}
                      editingOrder
                      dragHandle={dragHandle}
                      getUnitQuantity={getUnitQuantity}
                      onSelectedUnitChange={handleSelectedUnitChange}
                      onQuantityChange={changeQuantity}
                    />
                  );
                }}
              />
            ) : (
              <div className={productGridClassName}>
                {displayedProducts.map((product) => {
                  const selectedUnitId =
                    selectedUnits[product.id] ?? product.defaultUnitId;
                  const selectedUnit =
                    product.units.find((unit) => unit.id === selectedUnitId) ??
                    product.units[0];
                  return (
                    <div key={product.id}>
                      <ProductCard
                        product={product}
                        selectedUnitId={selectedUnitId}
                        selectedQuantity={
                          selectedUnit ? quantityFor(product, selectedUnit) : 0
                        }
                        disabledReason={lockedReason}
                        editingOrder={false}
                        getUnitQuantity={getUnitQuantity}
                        onSelectedUnitChange={handleSelectedUnitChange}
                        onQuantityChange={changeQuantity}
                      />
                    </div>
                  );
                })}
              </div>
            )
          ) : null}

          {orderBuilderOpen && editingOrder ? (
            <OrderBuilder
              open
              products={products ?? []}
              appendUnselected={activeCountAreaId === null}
              onOpenChange={setOrderBuilderOpen}
              onSave={rebuildOrder}
            />
          ) : null}
        </>
      )}

      <CountNavigation
        action={
          <div className="grid w-full grid-cols-2 items-center gap-2 max-sm:[&>*]:w-full max-sm:[&>*>button]:w-full sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:justify-end sm:gap-3">
            {state &&
            !state.adHoc &&
            (isClosed || state.count?.status === "submitted") ? (
              <AddForgottenProductButton />
            ) : null}
            {state?.count?.status === "submitted" && canExport ? (
              <Button
                type="button"
                size="lg"
                variant="outline"
                appearance="responsive"
                className="min-h-11 shrink-0"
                disabled={exporting}
                onClick={() => void exportWasteReport()}
              >
                {exporting ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <DownloadIcon data-icon="inline-start" />
                )}
                Eksportér Waste
              </Button>
            ) : (
              <>
                {disabledReason ? (
                  <p className="text-xs text-muted-foreground max-sm:order-first max-sm:col-span-2 max-sm:text-center">
                    {disabledReason}
                  </p>
                ) : null}
                <Button
                  type="button"
                  size="lg"
                  appearance="responsive"
                  className="min-h-11 shrink-0"
                  disabled={Boolean(disabledReason) || submitting}
                  onClick={() => setConfirmOpen(true)}
                >
                  {submitting ? <Spinner data-icon="inline-start" /> : null}
                  Registrér Count
                </Button>
              </>
            )}
          </div>
        }
      />

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          {locationId && changedItems?.length ? (
            <ChangedCountItems
              locationId={locationId}
              items={changedItems}
            />
          ) : (
            <AlertDialogHeader>
              <AlertDialogTitle>Registrér Count?</AlertDialogTitle>
              <AlertDialogDescription>
                Lageret overskrives for produkter med en angivet mængde. Andre
                produkter beholder deres nuværende lager. Denne Count kan ikke
                rettes efter registrering.
              </AlertDialogDescription>
            </AlertDialogHeader>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>
              Fortsæt Count
            </AlertDialogCancel>
            {!changedItems?.length ? (
              <AlertDialogAction
                disabled={submitting || changedItemsLoading}
                onClick={() => void confirmSubmit()}
              >
                {submitting ? <Spinner data-icon="inline-start" /> : null}
                Registrér Count
              </AlertDialogAction>
            ) : null}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
  );
}
