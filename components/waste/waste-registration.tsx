"use client";

import {
  ProductCardMedia,
  productGridClassName,
} from "@/components/catalog/product-card-media";

import { useCompleteCatalog, useHistoricalCatalog } from "@/hooks/use-complete-catalog";

import { usePermission } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import Link from "next/link";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { DeferredList } from "@/components/deferred-list";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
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
import { ProductGridSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { updateLoadedQueries } from "@/lib/optimistic";
import { searchProducts } from "@/lib/product-search";
import { unitNameFor } from "@/lib/unit-system";
import { getUserErrorMessage } from "@/lib/user-errors";
import { cn } from "@/lib/utils";
import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useQuery } from "convex-helpers/react/cache/hooks";
import {
  ImageIcon,
  PinIcon,
  SearchIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import Image from "next/image";
import { captureEvent } from "@/lib/analytics";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useWasteContext } from "./waste-header";

type ProductConfigRow = FunctionReturnType<
  typeof api.waste.listProductConfigsPage
>["page"][number];

const MIN_PRODUCT_HISTORY = 20;
const RANKINGS_CACHE_TTL_MS = 5 * 60 * 1_000;
const CATALOG_CACHE_TTL_MS = 60 * 60 * 1_000;

// Shows a pin or shortcut change at once. The server's answer replaces it.
function showConfig(
  store: OptimisticLocalStore,
  { locationId, productId }: { locationId: Id<"locations">; productId: Id<"products"> },
  change: Partial<ProductConfigRow>,
) {
  let updated = false;
  updateLoadedQueries(
    store,
    api.waste.listProductConfigsPage,
    (result, args) => {
      if (args.locationId !== locationId) return result;
      if (result.page.some((row) => row.productId === productId)) {
        updated = true;
        return {
          ...result,
          page: result.page.map((row) =>
            row.productId === productId ? { ...row, ...change } : row,
          ),
        };
      }
      return result;
    },
  );
  if (!updated) {
    updateLoadedQueries(
      store,
      api.waste.listProductConfigsPage,
      (result, args) => {
        if (args.locationId !== locationId || args.paginationOpts.cursor !== null) {
          return result;
        }
        return {
          ...result,
          page: [
            ...result.page,
            {
              productId,
              pinnedAt: null,
              shortcutOverrides: null,
              ...change,
            },
          ],
        };
      },
    );
  }
}

type Catalog = NonNullable<
  ReturnType<typeof useQuery<typeof api.waste.listCatalog>>
>;
type Product = Catalog[number];
type Shortcut = { unitId: Id<"units">; quantity: number };
type UndoRegistration = {
  id: Id<"wasteRegistrations">;
  productName: string;
  quantity: number;
  unitName: string;
  registeredAt: number;
  expiresAt: number;
  reasonExpiresAt: number;
};

const UNDO_WINDOW_MS = 30_000;
const UNDO_REASON_GRACE_MS = 30_000;

const collator = new Intl.Collator("da", { sensitivity: "base" });

const quantityFormatter = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 6,
});

function formatQuantity(quantity: number) {
  return quantityFormatter.format(quantity);
}

const FALLBACK_QUANTITIES: Record<string, [number, number]> = {
  stk: [1, 2],
  g: [100, 500],
  ml: [100, 500],
  oz: [1, 4],
  "fl oz": [4, 8],
};

function shortcutsFor(
  product: Product,
  learned: Shortcut[] | undefined,
  override: Shortcut[] | null | undefined,
) {
  const valid = new Set(product.units.map((unit) => unit.id));
  const result = (override ?? learned ?? []).filter(
    (shortcut) => valid.has(shortcut.unitId) && shortcut.quantity > 0,
  );
  if (override) return result.slice(0, 2);
  const fillUnitId = result[0]?.unitId ?? product.defaultUnitId;
  const fillUnit = product.units.find((unit) => unit.id === fillUnitId);
  const fallbackQuantities =
    FALLBACK_QUANTITIES[fillUnit?.name.trim().toLowerCase() ?? ""] ?? [1, 0.5];
  for (const quantity of fallbackQuantities) {
    if (result.length === 2) break;
    if (
      !result.some(
        (item) => item.unitId === fillUnitId && item.quantity === quantity,
      )
    ) {
      result.push({ unitId: fillUnitId, quantity });
    }
  }
  const sliced = result.slice(0, 2);
  if (sliced.length === 2 && sliced[0].unitId === sliced[1].unitId) {
    sliced.sort((a, b) => a.quantity - b.quantity);
  }
  return sliced;
}

function WasteUndoControls({
  registrations,
  undoingIds,
  dialogOpen,
  onDialogOpenChange,
  onUndo,
}: {
  registrations: UndoRegistration[];
  undoingIds: Id<"wasteRegistrations">[];
  dialogOpen: boolean;
  onDialogOpenChange: (open: boolean) => void;
  onUndo: (
    items: UndoRegistration[],
    closeDialog?: boolean,
  ) => void | Promise<void>;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!registrations.length) return;
    const update = () => setNow(Date.now());
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [registrations.length]);

  return (
    <>
      <Button
        type="button"
        variant="destructive"
        size="lg"
        appearance="floating"
        className="fixed right-3 bottom-(--spacing-safe-actions) z-20 h-12 sm:right-4"
        disabled={undoingIds.length > 0}
        onClick={() => {
          if (registrations.length === 1) {
            void onUndo(registrations);
            return;
          }
          onDialogOpenChange(true);
        }}
      >
        <Undo2Icon data-icon="inline-start" />
        <span className="sm:hidden">
          {registrations.length === 1
            ? "Fortryd"
            : `Fortryd (${registrations.length})`}
        </span>
        <span className="hidden sm:inline">
          {registrations.length === 1
            ? `Fortryd · ${Math.max(0, Math.ceil((registrations[0].expiresAt - now) / 1000))} s`
            : `Fortryd (${registrations.length}) · ${Math.max(0, Math.ceil((Math.max(...registrations.map((registration) => registration.expiresAt)) - now) / 1000))} s`}
        </span>
      </Button>

      <Dialog
        open={dialogOpen && registrations.length > 0}
        onOpenChange={onDialogOpenChange}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Fortryd Waste-registreringer</DialogTitle>
            <DialogDescription>
              Du kan fortryde én registrering eller annullere dem alle.
              Muligheden forsvinder efter 30 sekunder.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup appearance="scrollable" className="max-h-(--spacing-product-picker) overflow-y-auto">
            {[...registrations].reverse().map((registration) => (
              <Field
                key={registration.id}
                orientation="horizontal"
                appearance="panel"
                className="min-h-16"
              >
                <FieldContent>
                  <FieldLabel>{registration.productName}</FieldLabel>
                  <FieldDescription>
                    {formatQuantity(registration.quantity)}{" "}
                    {registration.unitName} ·{" "}
                    {Math.max(
                      0,
                      Math.ceil((registration.expiresAt - now) / 1000),
                    )}{" "}
                    sek. tilbage
                  </FieldDescription>
                </FieldContent>
                <Button
                  type="button"
                  variant="destructive"
                  appearance="standard"
                  className="h-11 shrink-0"
                  disabled={undoingIds.includes(registration.id)}
                  onClick={() => void onUndo([registration])}
                >
                  <Undo2Icon data-icon="inline-start" />
                  Fortryd
                </Button>
              </Field>
            ))}
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => onDialogOpenChange(false)}>
              OK
            </Button>
            <Button
              variant="destructive"
              disabled={undoingIds.length > 0}
              onClick={() => void onUndo(registrations, true)}
            >
              <Undo2Icon data-icon="inline-start" />
              Fortryd alle
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

type WasteConfig = NonNullable<
  ReturnType<typeof useQuery<typeof api.waste.getViewState>>
>["configs"][number];

const WasteProductCard = memo(function WasteProductCard({
  product,
  learnedShortcuts,
  config,
  recentKey,
  onOpen,
  onTogglePin,
  onRegister,
}: {
  product: Product;
  learnedShortcuts: Shortcut[] | undefined;
  config: WasteConfig | undefined;
  recentKey: string | null;
  onOpen: (product: Product) => void;
  onTogglePin: (product: Product) => void;
  onRegister: (
    product: Product,
    shortcut: Shortcut,
    source: "shortcut" | "custom",
  ) => void;
}) {
  const shortcuts = shortcutsFor(
    product,
    learnedShortcuts,
    config?.shortcutOverrides,
  );
  return (
    <Card
      appearance="product"
      interaction="product"
      highlight={
        recentKey ? "recent" : undefined
      }
      spacing="responsive"
      className="relative isolate h-full"
    >
      <div className="relative">
        <ProductCardMedia
          imageUrl={product.imageUrl}
          alt=""
          fallback={
            <span className="flex size-14 items-center justify-center rounded-full bg-background/70">
              <ImageIcon className="size-7" aria-hidden="true" />
            </span>
          }
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
        />
        <CardHeader appearance="productCompact">
          <div className="flex min-w-0 flex-col gap-0.5">
            <CardTitle appearance="productName" className="min-w-0">
              {product.name}
            </CardTitle>
            <CardDescription appearance="truncate">
              {product.categories
                .map((category) => category.name)
                .join(" · ")}
            </CardDescription>
          </div>
        </CardHeader>
        <DialogTrigger
          type="button"
          data-card-trigger
          appearance="card"
          className="absolute inset-0 cursor-pointer"
          aria-label={`Registrér en anden mængde Waste for ${product.name}`}
          onClick={() => onOpen(product)}
        />
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-lg"
                appearance="imageAction"
                className="absolute right-1 top-1 z-10 size-11"
                aria-label={
                  config?.pinnedAt
                    ? `Fjern ${product.name} fra fastgjorte produkter`
                    : `Fastgør ${product.name}`
                }
                aria-pressed={Boolean(config?.pinnedAt)}
                onClick={() => onTogglePin(product)}
              />
            }
          >
            <PinIcon
              className={cn(
                config?.pinnedAt && "fill-current text-primary",
              )}
            />
          </TooltipTrigger>
          <TooltipContent>
            {config?.pinnedAt ? "Fjern fra fastgjorte" : "Fastgør"}
          </TooltipContent>
        </Tooltip>
      </div>
      <CardContent appearance="productGrid" className="grid grid-cols-2">
        {shortcuts.map((shortcut, index) => {
          const unit = product.units.find(
            (item) => item.id === shortcut.unitId,
          );
          const key = `${product.id}:${shortcut.unitId}:${shortcut.quantity}`;
          return (
            <Button
              key={`${shortcut.unitId}:${shortcut.quantity}`}
              variant={index === 0 ? "default" : "outline"}
              appearance={
                recentKey === key ? "recentQuantity" : "quantity"
              }
              className="h-12 min-w-0"
              aria-label={`Registrér ${formatQuantity(shortcut.quantity)} ${unit ? unitNameFor(unit, shortcut.quantity) : ""} ${product.name} som Waste`}
              onClick={() =>
                onRegister(product, shortcut, "shortcut")
              }
            >
              {formatQuantity(shortcut.quantity)}{" "}
              {unit && unitNameFor(unit, shortcut.quantity)}
            </Button>
          );
        })}
      </CardContent>
    </Card>
  );
});

export function WasteRegistration() {
  const { locationId, locations, setDraftState } = useWasteContext();
  const viewSettings = useQuery(
    api.waste.getViewState,
    locationId ? { locationId, omitProducts: true } : "skip",
  );
  const catalog = useHistoricalCatalog(
    api.waste.listCatalogPage,
    locationId && viewSettings ? { locationId } : "skip",
    undefined,
    {
      ttlMs: CATALOG_CACHE_TTL_MS,
      cacheTag: String(viewSettings?.catalogRevision ?? 0),
    },
  );
  const productConfigs = useCompleteCatalog(
    api.waste.listProductConfigsPage,
    locationId ? { locationId } : "skip",
  );
  const rankingsCacheTag = viewSettings?.settings.popularityPeriod ?? "";
  const locationRankings = useHistoricalCatalog(
    api.waste.listProductRankingsPage,
    locationId && viewSettings && viewSettings.settings.historyScope !== "organization"
      ? { locationId, scope: "location" as const }
      : "skip",
    undefined,
    { ttlMs: RANKINGS_CACHE_TTL_MS, cacheTag: rankingsCacheTag },
  );
  const organizationRankings = useHistoricalCatalog(
    api.waste.listProductRankingsPage,
    locationId && viewSettings
      ? { locationId, scope: "organization" as const }
      : "skip",
    undefined,
    { ttlMs: RANKINGS_CACHE_TTL_MS, cacheTag: rankingsCacheTag },
  );
  const state = useMemo(() => {
    if (!viewSettings || !productConfigs || !organizationRankings) return undefined;
    const useLocationRankings =
      viewSettings.settings.historyScope !== "organization";
    if (useLocationRankings && !locationRankings) return undefined;
    const rankingsByProduct = new Map(
      organizationRankings.map((row) => [row.productId, row] as const),
    );
    if (useLocationRankings && locationRankings) {
      for (const row of locationRankings) {
        if (row.count >= MIN_PRODUCT_HISTORY || !rankingsByProduct.has(row.productId)) {
          rankingsByProduct.set(row.productId, row);
        }
      }
    }
    return {
      settings: viewSettings.settings,
      rankings: [...rankingsByProduct.values()],
      configs: productConfigs,
    };
  }, [locationRankings, organizationRankings, productConfigs, viewSettings]);
  const registerWaste = useMutation(api.waste.registerWaste);
  const undoWaste = useMutation(api.waste.undoWasteRegistration);
  const setPinned = useMutation(api.waste.setPinned).withOptimisticUpdate(
    (store, args) =>
      showConfig(store, args, { pinnedAt: args.pinned ? Date.now() : null }),
  );
  const setOverride = useMutation(
    api.waste.setShortcutOverride,
  ).withOptimisticUpdate((store, args) =>
    showConfig(store, args, { shortcutOverrides: args.shortcuts }),
  );
  const clearOverride = useMutation(
    api.waste.clearShortcutOverride,
  ).withOptimisticUpdate((store, args) =>
    showConfig(store, args, { shortcutOverrides: null }),
  );
  const canManageSettings = usePermission("waste.settings");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [selectedId, setSelectedId] = useState<Id<"products"> | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [quantityError, setQuantityError] = useState<string>();
  const [unitId, setUnitId] = useState<Id<"units"> | null>(null);
  const [editingShortcuts, setEditingShortcuts] = useState(false);
  const [shortcutDrafts, setShortcutDrafts] = useState<Shortcut[] | null>(null);
  const [recent, setRecent] = useState<string | null>(null);
  const [undoRegistrations, setUndoRegistrations] = useState<
    UndoRegistration[]
  >([]);
  const [undoingIds, setUndoingIds] = useState<Id<"wasteRegistrations">[]>([]);
  const [undoDialogOpen, setUndoDialogOpen] = useState(false);

  const hasUndoRegistrations = undoRegistrations.length > 0;
  useEffect(() => {
    if (!hasUndoRegistrations) return;
    const current = Date.now();
    const nextExpiration = Math.min(
      ...undoRegistrations.map((registration) =>
        undoDialogOpen ? registration.reasonExpiresAt : registration.expiresAt,
      ),
    );
    const timeout = window.setTimeout(
      () => {
        const now = Date.now();
        setUndoRegistrations((registrations) =>
          registrations.filter(
            (registration) =>
              (undoDialogOpen
                ? registration.reasonExpiresAt
                : registration.expiresAt) > now,
          ),
        );
      },
      Math.max(0, nextExpiration - current) + 1,
    );
    return () => window.clearTimeout(timeout);
  }, [hasUndoRegistrations, undoDialogOpen, undoRegistrations]);

  const rankMap = useMemo(
    () => new Map(state?.rankings.map((rank) => [rank.productId, rank])),
    [state],
  );
  const configMap = useMemo(
    () => new Map(state?.configs.map((config) => [config.productId, config])),
    [state],
  );
  const categories = useMemo(() => {
    const map = new Map<string, string>();
    for (const product of catalog ?? []) {
      for (const category of product.categories) {
        map.set(category.id, category.name);
      }
    }
    return [...map].sort((a, b) => collator.compare(a[1], b[1]));
  }, [catalog]);
  const hasSearch = search.trim().length > 0;
  const products = useMemo(() => {
    if (hasSearch) {
      return searchProducts(catalog ?? [], search, (product) => ({
        name: product.name,
        categoryPath: product.categories.map((item) => item.path).join(" · "),
      }));
    }
    return [...(catalog ?? [])]
      .filter(
        (product) =>
          category === "all" ||
          product.categories.some((item) => item.id === category),
      )
      .sort((a, b) => {
        const aConfig = configMap.get(a.id);
        const bConfig = configMap.get(b.id);
        if (Boolean(aConfig?.pinnedAt) !== Boolean(bConfig?.pinnedAt)) {
          return aConfig?.pinnedAt ? -1 : 1;
        }
        if (aConfig?.pinnedAt && bConfig?.pinnedAt)
          return aConfig.pinnedAt - bConfig.pinnedAt;
        const aRank = rankMap.get(a.id);
        const bRank = rankMap.get(b.id);
        if ((aRank?.count ?? 0) !== (bRank?.count ?? 0))
          return (bRank?.count ?? 0) - (aRank?.count ?? 0);
        if ((aRank?.lastRegisteredAt ?? 0) !== (bRank?.lastRegisteredAt ?? 0)) {
          return (
            (bRank?.lastRegisteredAt ?? 0) - (aRank?.lastRegisteredAt ?? 0)
          );
        }
        return collator.compare(a.name, b.name);
      });
  }, [catalog, category, configMap, hasSearch, rankMap, search]);
  const selected =
    catalog?.find((product) => product.id === selectedId) ?? null;
  function openProduct(product: Product) {
    const shortcuts = shortcutsFor(
      product,
      rankMap.get(product.id)?.learnedShortcuts,
      configMap.get(product.id)?.shortcutOverrides,
    );
    setSelectedId(product.id);
    setQuantity(String(shortcuts[0]?.quantity ?? 1));
    setUnitId(shortcuts[0]?.unitId ?? product.defaultUnitId);
    setShortcutDrafts(shortcuts);
    setEditingShortcuts(false);
  }

  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(
    new Set(),
  );

  const draftBusy = pendingKeys.size > 0 || undoingIds.length > 0;
  useEffect(() => {
    setDraftState({ dirty: false, busy: draftBusy });
  }, [draftBusy, setDraftState]);
  useEffect(
    () => () => setDraftState({ dirty: false, busy: false }),
    [setDraftState],
  );

  async function register(
    product: Product,
    shortcut: Shortcut,
    source: "shortcut" | "custom",
  ) {
    if (!locationId) return;
    const key = `${product.id}:${shortcut.unitId}:${shortcut.quantity}`;
    if (pendingKeys.has(key)) return;
    setPendingKeys((keys) => new Set(keys).add(key));
    // Answer the tap at once. The toast follows when the server has saved it.
    setRecent(key);
    if (source === "custom") setSelectedId(null);
    try {
      const result = await registerWaste({
        locationId,
        productId: product.id,
        unitId: shortcut.unitId,
        quantity: shortcut.quantity,
        source,
      });
      const unit = product.units.find((item) => item.id === shortcut.unitId);
      const registration: UndoRegistration = {
        id: result.registrationId,
        productName: result.productName,
        quantity: result.quantity,
        unitName: result.unitName,
        registeredAt: result.registeredAt,
        expiresAt: result.registeredAt + UNDO_WINDOW_MS,
        reasonExpiresAt:
          result.registeredAt + UNDO_WINDOW_MS + UNDO_REASON_GRACE_MS,
      };
      toast.success(
        `Waste registreret: ${formatQuantity(shortcut.quantity)} ${unit ? unitNameFor(unit, shortcut.quantity) : ""} ${product.name}`,
        {
          duration: 10_000,
          action: {
            label: "Fortryd",
            onClick: () => void undo([registration]),
          },
          classNames: {
            actionButton:
              "h-10! rounded-md! bg-destructive! px-4! text-sm! font-semibold! text-white!",
          },
        },
      );
      captureEvent("waste_registered", {
        quantity: shortcut.quantity,
        source,
      });
      setUndoRegistrations((registrations) => [
        ...registrations.filter((item) => item.expiresAt > result.registeredAt),
        registration,
      ]);
    } catch (error) {
      if (source === "custom") {
        // The quantity and unit are still there unless another one was opened.
        setSelectedId((current) => current ?? product.id);
      }
      toast.error(
        getUserErrorMessage(
          error,
          "Waste-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      );
    } finally {
      window.setTimeout(
        () => setRecent((current) => (current === key ? null : current)),
        700,
      );
      setPendingKeys((keys) => {
        const next = new Set(keys);
        next.delete(key);
        return next;
      });
    }
  }

  async function undo(items: UndoRegistration[], closeDialog = false) {
    if (!items.length) return;
    const ids = items.map((item) => item.id);
    setUndoingIds((current) => [...new Set([...current, ...ids])]);
    setUndoRegistrations((current) =>
      current.filter((registration) => !ids.includes(registration.id)),
    );
    if (closeDialog) setUndoDialogOpen(false);
    const results = await Promise.allSettled(
      items.map((item) => undoWaste({ registrationId: item.id })),
    );
    const succeeded = ids.filter(
      (_, index) => results[index].status === "fulfilled",
    );
    const failed = results.filter((result) => result.status === "rejected");
    if (succeeded.length) {
      captureEvent("waste_undone", {
        undo_count: succeeded.length,
      });
      toast.success(
        succeeded.length === 1
          ? "Waste-registreringen er annulleret"
          : `${succeeded.length} Waste-registreringer er annulleret`,
      );
    }
    if (failed.length) {
      setUndoRegistrations((current) =>
        [
          ...current,
          ...items.filter((item) => !succeeded.includes(item.id)),
        ].sort((a, b) => a.registeredAt - b.registeredAt),
      );
      const firstError = results.find((result) => result.status === "rejected");
      toast.error(
        failed.length === 1 && firstError?.status === "rejected"
          ? getUserErrorMessage(
              firstError.reason,
              "Waste-handlingen kunne ikke gennemføres. Prøv igen.",
            )
          : `${failed.length} Waste-registreringer kunne ikke annulleres`,
      );
    }
    setUndoingIds((current) => current.filter((id) => !ids.includes(id)));
  }

  async function togglePin(product: Product) {
    if (!locationId) return;
    try {
      await setPinned({
        locationId,
        productId: product.id,
        pinned: !configMap.get(product.id)?.pinnedAt,
      });
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Waste-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      );
    }
  }

  // Stable callbacks let memoized product cards skip re-rendering.
  const handlersRef = useRef({ openProduct, togglePin, register });
  useEffect(() => {
    handlersRef.current = { openProduct, togglePin, register };
  });
  const handleOpenProduct = useCallback(
    (product: Product) => handlersRef.current.openProduct(product),
    [],
  );
  const handleTogglePin = useCallback(
    (product: Product) => void handlersRef.current.togglePin(product),
    [],
  );
  const handleRegister = useCallback(
    (product: Product, shortcut: Shortcut, source: "shortcut" | "custom") =>
      void handlersRef.current.register(product, shortcut, source),
    [],
  );


  async function saveShortcuts() {
    if (!locationId || !selected || !shortcutDrafts) return;
    if (
      shortcutDrafts.some(
        (item) => !Number.isFinite(item.quantity) || item.quantity <= 0,
      )
    ) {
      toast.error("Alle mængder skal være større end 0");
      return;
    }
    setEditingShortcuts(false);
    try {
      await setOverride({
        locationId,
        productId: selected.id,
        shortcuts: shortcutDrafts,
      });
      toast.success("Genvejene er gemt");
    } catch (error) {
      setEditingShortcuts(true);
      toast.error(
        getUserErrorMessage(
          error,
          "Waste-handlingen kunne ikke gennemføres. Prøv igen.",
        ),
      );
    }
  }

  if (locations && locations.length === 0) {
    return (
      <Empty className="min-h-72">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Trash2Icon />
          </EmptyMedia>
          <EmptyTitle>Ingen lokationer</EmptyTitle>
          <EmptyDescription>
            Opret en lokation, før Waste kan registreres.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link href="/administration/locations" />}>
            Opret lokation
          </Button>
        </EmptyContent>
      </Empty>
    );
  }
  if (!locations || catalog === undefined) {
    return (
      <div className="flex flex-col gap-5">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <ProductGridSkeleton>
          <CardHeader appearance="productCompact">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-4 w-1/3" />
          </CardHeader>
          <CardContent appearance="productGrid" className="grid grid-cols-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </CardContent>
        </ProductGridSkeleton>
      </div>
    );
  }
  if (!catalog.length) {
    return (
      <Empty className="min-h-72">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Trash2Icon />
          </EmptyMedia>
          <EmptyTitle>Ingen produkter</EmptyTitle>
          <EmptyDescription>
            Der er ingen aktive produkter at registrere Waste for.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link href="/administration/products" />}>
            Gå til produkter
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <Tabs value={category} onValueChange={setCategory}>
        <TabsList
          className="h-12 w-full justify-start overflow-x-auto overflow-y-hidden"
          appearance="scrollFade"
          aria-label="Produktkategorier"
        >
          <TabsTrigger value="all" appearance="standard" className="shrink-0">
            Alle
          </TabsTrigger>
          {categories.map(([id, name]) => (
            <TabsTrigger key={id} value={id} appearance="standard" className="shrink-0">
              {name}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <InputGroup className="h-12 w-full">
        <InputGroupAddon>
          <SearchIcon />
          <span className="sr-only">Søg</span>
        </InputGroupAddon>
        <InputGroupInput
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Søg efter et produkt"
          aria-label="Søg efter et produkt"
        />
      </InputGroup>

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelectedId(null)}
      >
        {products.length ? (
          <DeferredList items={products}>
            {(shown) => (
              <div className={productGridClassName}>
                {shown.map((product) => {
                  const productPrefix = `${product.id}:`;
                  return (
                    <WasteProductCard
                      key={product.id}
                      product={product}
                      learnedShortcuts={rankMap.get(product.id)?.learnedShortcuts}
                      config={configMap.get(product.id)}
                      recentKey={recent?.startsWith(productPrefix) ? recent : null}
                      onOpen={handleOpenProduct}
                      onTogglePin={handleTogglePin}
                      onRegister={handleRegister}
                    />
                  );
                })}
              </div>
            )}
          </DeferredList>
        ) : (
          <Empty className="min-h-56">
            <EmptyHeader>
              <EmptyTitle>Ingen produkter fundet</EmptyTitle>
              <EmptyDescription>Prøv et andet søgeord.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        <DialogContent className="sm:max-w-lg">
          {selected ? (
            <>
              <DialogHeader>
                <DialogTitle>{selected.name}</DialogTitle>
                <DialogDescription>
                  {editingShortcuts
                    ? "Vælg en eller to mængder, der skal vises som genveje på produktkortet."
                    : "Angiv den mængde, der er blevet kasseret."}
                </DialogDescription>
              </DialogHeader>
              <div className="relative h-64 overflow-hidden rounded-lg bg-muted">
                {selected.imageUrl ? (
                  <Image
                    src={selected.imageUrl}
                    alt=""
                    fill
                    sizes="(max-width: 640px) 90vw, 32rem"
                    className="object-contain"
                  />
                ) : (
                  <div className="grid size-full place-items-center text-muted-foreground">
                    <ImageIcon className="size-7" />
                  </div>
                )}
              </div>
              {editingShortcuts && shortcutDrafts ? (
                <FieldGroup appearance="standard">
                  {shortcutDrafts.map((shortcut, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-(--grid-cols-delivery-product) gap-3"
                    >
                      <Field>
                        <FieldLabel htmlFor={`waste-shortcut-${index}`}>
                          Mængde {index + 1}
                        </FieldLabel>
                        <Input
                          id={`waste-shortcut-${index}`}
                          type="number"
                          min="0.000001"
                          step="any"
                          value={shortcut.quantity}
                          onChange={(event) => {
                            const next = [...shortcutDrafts];
                            next[index] = {
                              ...shortcut,
                              quantity: Number(event.target.value),
                            };
                            setShortcutDrafts(next);
                          }}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`waste-shortcut-unit-${index}`}>
                          Enhed
                        </FieldLabel>
                        <Select
                          items={selected.units.map((unit) => ({
                            value: unit.id,
                            label: unit.name,
                          }))}
                          value={shortcut.unitId}
                          onValueChange={(value) => {
                            const next = [...shortcutDrafts];
                            next[index] = {
                              ...shortcut,
                              unitId: value as Id<"units">,
                            };
                            setShortcutDrafts(next);
                          }}
                        >
                          <SelectTrigger id={`waste-shortcut-unit-${index}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              {selected.units.map((unit) => (
                                <SelectItem key={unit.id} value={unit.id}>
                                  {unit.name}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </Field>
                      {index === 1 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          className="col-span-2 justify-self-end"
                          onClick={() => setShortcutDrafts([shortcutDrafts[0]])}
                        >
                          <Trash2Icon data-icon="inline-start" />
                          Fjern genvej
                        </Button>
                      ) : null}
                    </div>
                  ))}
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      className="flex-1"
                      onClick={async () => {
                        if (!locationId) return;
                        setEditingShortcuts(false);
                        try {
                          await clearOverride({
                            locationId,
                            productId: selected.id,
                          });
                          toast.success("Anbefalede mængder bruges igen");
                        } catch (error) {
                          setEditingShortcuts(true);
                          toast.error(
                            getUserErrorMessage(
                              error,
                              "Waste-handlingen kunne ikke gennemføres. Prøv igen.",
                            ),
                          );
                        }
                      }}
                    >
                      Brug anbefalede mængder
                    </Button>
                    <HelpTooltip
                      label="anbefalede mængder"
                      content="Fjern de valgte genveje, og brug igen de to mængder, som anbefales ud fra produktets Waste-historik."
                    />
                  </div>
                </FieldGroup>
              ) : (
                <div className="grid grid-cols-(--grid-cols-delivery-product) gap-3">
                  <Field data-invalid={Boolean(quantityError)}>
                    <FieldLabel htmlFor="waste-quantity">Mængde</FieldLabel>
                    <Input
                      id="waste-quantity"
                      type="number"
                      min="0.000001"
                      max="1000000"
                      step="any"
                      value={quantity}
                      aria-invalid={Boolean(quantityError)}
                      aria-describedby={quantityError ? "waste-quantity-error" : undefined}
                      onChange={(event) => {
                        setQuantity(event.target.value);
                        setQuantityError(undefined);
                      }}
                    />
                    {quantityError ? (
                      <FieldError id="waste-quantity-error">{quantityError}</FieldError>
                    ) : null}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="waste-unit">Enhed</FieldLabel>
                    <Select
                      items={selected.units.map((unit) => ({
                        value: unit.id,
                        label: unit.name,
                      }))}
                      value={unitId}
                      onValueChange={(value) => setUnitId(value as Id<"units">)}
                    >
                      <SelectTrigger id="waste-unit">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {selected.units.map((unit) => (
                            <SelectItem key={unit.id} value={unit.id}>
                              {unit.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              )}
              <DialogFooter>
                {editingShortcuts ? (
                  <Button onClick={saveShortcuts}>Gem genveje</Button>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => setSelectedId(null)}
                    >
                      Annullér
                    </Button>
                    {canManageSettings ? (
                      <Button
                        variant="outline"
                        onClick={() => setEditingShortcuts(true)}
                      >
                        Redigér genveje
                      </Button>
                    ) : null}
                    <Button
                      onClick={() => {
                        const parsed = Number(quantity);
                        if (
                          !unitId ||
                          !Number.isFinite(parsed) ||
                          parsed <= 0
                        ) {
                          setQuantityError("Angiv en mængde større end 0");
                          return;
                        }
                        void register(
                          selected,
                          { unitId, quantity: parsed },
                          "custom",
                        );
                      }}
                    >
                      Registrér Waste
                    </Button>
                  </>
                )}
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {undoRegistrations.length ? (
        <WasteUndoControls
          registrations={undoRegistrations}
          undoingIds={undoingIds}
          dialogOpen={undoDialogOpen}
          onDialogOpenChange={setUndoDialogOpen}
          onUndo={undo}
        />
      ) : null}
    </div>
  );
}
