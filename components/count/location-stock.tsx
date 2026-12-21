"use client";

import { useCompleteCatalog } from "@/hooks/use-complete-catalog";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import {
  BoxesIcon,
  Grid2X2Icon,
  HistoryIcon,
  ListIcon,
  PencilIcon,
  SearchIcon,
  TriangleAlertIcon,
  TruckIcon,
  XIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ProductCardMedia,
  productGridClassName,
} from "@/components/catalog/product-card-media";
import { useCountState } from "./count-state-provider";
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
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { ProductGridSkeleton } from "@/components/page-skeletons";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useKiosk, usePermission } from "@/components/app-shell";
import { dateTimeFormatter, DEFAULT_TIME_ZONE } from "@/lib/date";
import { parseQuantity } from "@/lib/quantity-input";
import { formatStockQuantity } from "@/lib/unit-system";
import { getUserErrorMessage } from "@/lib/user-errors";
import { CrossLocationStock } from "./cross-location-stock";
import {
  formatDaysOfCover,
  formatDkkWhole,
  LOW_COVER_DAYS_THRESHOLD,
} from "./stock-formatting";
import { StockMovementsSheet } from "./stock-movements-sheet";

type StatusFilter = "all" | "negative" | "lowOrZero" | "uncounted" | "incoming";

function hourTimestamp() {
  return Math.floor(Date.now() / 3_600_000) * 3_600_000;
}

export function LocationStock() {
  const [scopeTab, setScopeTab] = useState<"location" | "all">("location");
  const [view, setView] = useState<"grid" | "detail">("grid");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [hideNonStocked, setHideNonStocked] = useState(true);
  const [insightsNow] = useState(hourTimestamp);

  const { locations, locationId, state } = useCountState();
  const timeZone = state?.timeZone ?? DEFAULT_TIME_ZONE;
  const dateFormatter = dateTimeFormatter("da-DK", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  });

  const kiosk = useKiosk();
  const canView =
    usePermission("count.viewStock") ||
    Boolean(
      kiosk?.kioskModeEnabled &&
        kiosk.settings?.enabledPages.includes("count.stock"),
    );
  const canManage = usePermission("count.manage");

  const stock = useCompleteCatalog(
    api.count.listLocationStockPage,
    canView && locationId ? { locationId } : "skip",
  );
  const insights = useQuery(
    api.count.getLocationStockInsights,
    canView && locationId ? { locationId, now: insightsNow } : "skip",
  );

  const deductIngredients = useMutation(
    api.count.deductIngredientsForNegativeStock,
  );
  const deductAllIngredients = useMutation(
    api.count.deductAllIngredientsForNegativeStock,
  );
  const adjustStock = useMutation(api.count.adjustLocationStock);

  const [pending, setPending] = useState<
    | {
        productId: Id<"products">;
        productName: string;
        quantity: string;
      }
    | "all"
    | null
  >(null);
  const [isDeducting, setIsDeducting] = useState(false);

  const [editing, setEditing] = useState<{
    productId: Id<"products">;
    productName: string;
    defaultUnitName: string;
    current: string;
    value: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const editQuantity = editing ? parseQuantity(editing.value) : null;

  const [selectedMovementTarget, setSelectedMovementTarget] = useState<{
    locationId: Id<"locations">;
    locationName?: string;
    productId: Id<"products">;
  } | null>(null);

  const incomingByProduct = useMemo(() => {
    const map = new Map<
      Id<"products">,
      { transferQuantity: number; orderQuantity: number; totalQuantity: number }
    >();
    if (!insights) return map;
    for (const entry of insights.incoming) {
      map.set(entry.productId, {
        transferQuantity: entry.transferQuantity,
        orderQuantity: entry.orderQuantity,
        totalQuantity: entry.totalQuantity,
      });
    }
    return map;
  }, [insights]);

  const dailyUsageByProduct = useMemo(() => {
    const map = new Map<Id<"products">, number>();
    if (!insights) return map;
    for (const entry of insights.dailyUsage) {
      map.set(entry.productId, entry.averageDailyUsage);
    }
    return map;
  }, [insights]);

  const currentLocationName = useMemo(
    () => locations.find((location) => location.id === locationId)?.name,
    [locationId, locations],
  );

  type StockRow = NonNullable<typeof stock>[number];

  const isRowNonStocked = (row: StockRow) => {
    const incoming = incomingByProduct.get(row.productId)?.totalQuantity ?? 0;
    if (row.quantity !== 0 || incoming > 0) return false;
    return (
      (row.isSellableRecipe === true && row.lastCountedAt === null) ||
      row.isUnused === true
    );
  };

  const canDeduct = (row: StockRow) =>
    canManage && row.hasIngredients && row.quantity < 0;

  const categories = useMemo(() => {
    if (!stock) return [];
    const set = new Set<string>();
    for (const row of stock) {
      set.add(row.categoryName ?? "Uden kategori");
    }
    return [...set].sort((a, b) => a.localeCompare(b, "da"));
  }, [stock]);

  const hiddenNonStockedCount = useMemo(() => {
    if (!stock) return 0;
    return stock.filter((row) => isRowNonStocked(row)).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stock, incomingByProduct]);

  const visibleBaseRows = useMemo(() => {
    if (!stock) return [];
    return hideNonStocked
      ? stock.filter((row) => !isRowNonStocked(row))
      : stock;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stock, hideNonStocked, incomingByProduct]);

  const kpis = useMemo(() => {
    let negativeCount = 0;
    let uncountedCount = 0;
    let incomingProductCount = 0;
    let inStockCount = 0;
    let totalValueMinor = 0;
    let valuedProductCount = 0;

    for (const row of visibleBaseRows) {
      if (row.quantity < 0) negativeCount += 1;
      if (row.quantity > 0) inStockCount += 1;
      if (row.lastCountedAt === null) uncountedCount += 1;
      if ((incomingByProduct.get(row.productId)?.totalQuantity ?? 0) > 0) {
        incomingProductCount += 1;
      }
      if (row.costPrice != null && row.quantity > 0) {
        totalValueMinor += Math.round(row.quantity * row.costPrice);
        valuedProductCount += 1;
      }
    }

    return {
      totalCount: visibleBaseRows.length,
      inStockCount,
      negativeCount,
      uncountedCount,
      incomingProductCount,
      totalValueMinor,
      valuedProductCount,
    };
  }, [visibleBaseRows, incomingByProduct]);

  const filteredStock = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("da");
    return visibleBaseRows.filter((row) => {
      const rowCategory = row.categoryName ?? "Uden kategori";
      if (categoryFilter !== "all" && rowCategory !== categoryFilter) {
        return false;
      }
      if (query) {
        const matchesName = row.productName
          .toLocaleLowerCase("da")
          .includes(query);
        const matchesCategory = rowCategory
          .toLocaleLowerCase("da")
          .includes(query);
        if (!matchesName && !matchesCategory) return false;
      }
      if (statusFilter === "negative") {
        return row.quantity < 0;
      }
      if (statusFilter === "uncounted") {
        return row.lastCountedAt === null;
      }
      if (statusFilter === "incoming") {
        return (incomingByProduct.get(row.productId)?.totalQuantity ?? 0) > 0;
      }
      if (statusFilter === "lowOrZero") {
        if (row.quantity === 0) return true;
        if (row.quantity > 0) {
          const usage = dailyUsageByProduct.get(row.productId);
          if (usage && usage > 0) {
            return row.quantity / usage <= LOW_COVER_DAYS_THRESHOLD;
          }
        }
        return false;
      }
      return true;
    });
  }, [
    visibleBaseRows,
    categoryFilter,
    search,
    statusFilter,
    incomingByProduct,
    dailyUsageByProduct,
  ]);

  const deductableCount = stock?.filter(canDeduct).length ?? 0;

  async function saveStock() {
    if (!editing || !locationId || editQuantity === null) return;
    setIsSaving(true);
    try {
      await adjustStock({
        locationId,
        productId: editing.productId,
        quantity: editQuantity,
      });
      toast.success(`Lageret for ${editing.productName} er opdateret`);
      setEditing(null);
    } catch (error) {
      toast.error(
        getUserErrorMessage(error, "Lageret kunne ikke opdateres. Prøv igen."),
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function confirmDeduct() {
    if (!pending || !locationId) return;
    setIsDeducting(true);
    try {
      if (pending === "all") {
        const count = await deductAllIngredients({ locationId });
        toast.success(
          count === 1
            ? "1 produkt står nu på nul"
            : `${count} produkter står nu på nul`,
        );
      } else {
        await deductIngredients({ locationId, productId: pending.productId });
        toast.success(`${pending.productName} står nu på nul`);
      }
      setPending(null);
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Ingredienserne kunne ikke trækkes. Prøv igen.",
        ),
      );
    } finally {
      setIsDeducting(false);
    }
  }

  function openEditDialog(row: StockRow) {
    setEditing({
      productId: row.productId,
      productName: row.productName,
      defaultUnitName: row.defaultUnitName,
      current: formatStockQuantity(
        row.quantity,
        row.defaultUnitName,
        row.units ?? [],
      ),
      value: String(Math.max(0, row.quantity)).replace(".", ","),
    });
  }

  function openDeductDialog(row: StockRow) {
    setPending({
      productId: row.productId,
      productName: row.productName,
      quantity: formatStockQuantity(
        -row.quantity,
        row.defaultUnitName,
        row.units ?? [],
      ),
    });
  }

  function editButton(row: StockRow) {
    if (!canManage) return null;
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Redigér lager for ${row.productName}`}
        onClick={(event) => {
          event.stopPropagation();
          openEditDialog(row);
        }}
      >
        <PencilIcon />
      </Button>
    );
  }

  function deductButton(row: StockRow) {
    if (!canDeduct(row)) return null;
    return (
      <Button
        type="button"
        variant="outline"
        onClick={(event) => {
          event.stopPropagation();
          openDeductDialog(row);
        }}
      >
        Træk ingredienser
      </Button>
    );
  }

  function renderRowBadges(row: StockRow) {
    const incoming = incomingByProduct.get(row.productId);
    const usage = dailyUsageByProduct.get(row.productId);
    const daysOfCover =
      row.quantity > 0 && usage && usage > 0 ? row.quantity / usage : null;
    const daysLabel =
      daysOfCover !== null ? formatDaysOfCover(daysOfCover) : null;
    const isLowCover =
      daysOfCover !== null && daysOfCover <= LOW_COVER_DAYS_THRESHOLD;
    const valueMinor =
      row.costPrice != null && row.quantity > 0
        ? Math.round(row.quantity * row.costPrice)
        : null;

    if (!incoming && !daysLabel && valueMinor === null) return null;

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {incoming && incoming.totalQuantity > 0 ? (
          <Badge variant="secondary">
            <TruckIcon data-icon="inline-start" />+
            {formatStockQuantity(
              incoming.totalQuantity,
              row.defaultUnitName,
              row.units ?? [],
            )}
          </Badge>
        ) : null}
        {daysLabel ? (
          <Badge
            variant="outline"
            appearance={isLowCover ? "warning" : undefined}
          >
            {isLowCover ? `Lav: ${daysLabel}` : daysLabel}
          </Badge>
        ) : null}
        {valueMinor !== null ? (
          <Badge variant="outline">{formatDkkWhole(valueMinor)}</Badge>
        ) : null}
      </div>
    );
  }

  const selectedRowForSheet = useMemo(() => {
    if (
      !selectedMovementTarget ||
      !stock ||
      selectedMovementTarget.locationId !== locationId
    ) {
      return null;
    }
    return (
      stock.find(
        (row) => row.productId === selectedMovementTarget.productId,
      ) ?? null
    );
  }, [locationId, selectedMovementTarget, stock]);

  if (!canView) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Du har ikke adgang til lagerbeholdningen.
        </AlertDescription>
      </Alert>
    );
  }

  const hasMultipleLocations = locations.length > 1;
  const activeScopeTab = hasMultipleLocations ? scopeTab : "location";

  const pendingDeliveriesLabel = insights
    ? [
        insights.pendingTransferCount > 0
          ? `${insights.pendingTransferCount} ${insights.pendingTransferCount === 1 ? "Transfer" : "Transfers"}`
          : null,
        insights.pendingOrderCount > 0
          ? `${insights.pendingOrderCount} ${insights.pendingOrderCount === 1 ? "bestilling" : "bestillinger"}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ") || "Ingen afventende"
    : "Indlæser...";

  const viewControls = (
    <div className="flex flex-wrap items-center gap-2">
      {deductableCount > 1 ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => setPending("all")}
        >
          Træk ingredienser for alle ({deductableCount})
        </Button>
      ) : null}

      <ToggleGroup
        value={[view]}
        onValueChange={(value) => {
          if (value[0] === "grid" || value[0] === "detail") {
            setView(value[0]);
          }
        }}
        variant="outline"
        spacing={0}
        aria-label="Visning af lager"
      >
        <ToggleGroupItem value="grid" aria-label="Vis som kort">
          <Grid2X2Icon />
          <span className="hidden sm:inline">Kort</span>
        </ToggleGroupItem>
        <ToggleGroupItem value="detail" aria-label="Vis detaljer">
          <ListIcon />
          <span className="hidden sm:inline">Detaljer</span>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );

  const singleLocationContent = !locations || (locationId && !stock) ? (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-11 w-full" />
      <ProductGridSkeleton>
        <CardHeader appearance="product">
          <Skeleton className="h-5 w-2/3" />
        </CardHeader>
        <CardContent appearance="stock" className="flex flex-col">
          <Skeleton className="h-7 w-1/2" />
          <Skeleton className="h-4 w-full" />
        </CardContent>
      </ProductGridSkeleton>
    </div>
  ) : !locationId ? (
    <Empty appearance="outlined" className="min-h-72">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <BoxesIcon />
        </EmptyMedia>
        <EmptyTitle>Vælg en lokation</EmptyTitle>
        <EmptyDescription>
          Vælg den lokation, hvis lager du vil se.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  ) : stock?.length === 0 ? (
    <Empty appearance="outlined" className="min-h-72">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <BoxesIcon />
        </EmptyMedia>
        <EmptyTitle>Ingen aktive produkter</EmptyTitle>
        <EmptyDescription>
          Aktive produkter vises her, når de er oprettet i kataloget.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  ) : (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 divide-y overflow-hidden rounded-xl border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="flex flex-col justify-center gap-0.5 px-3 py-2">
          <span className="text-xs text-muted-foreground">
            Produkter i oversigt
          </span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-base font-semibold tabular-nums">
              {kpis.totalCount}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              ·{" "}
              {kpis.valuedProductCount > 0
                ? formatDkkWhole(kpis.totalValueMinor)
                : `${kpis.inStockCount} på lager`}
            </span>
          </div>
        </div>

        <button
          type="button"
          aria-pressed={statusFilter === "negative"}
          onClick={() =>
            setStatusFilter((current) =>
              current === "negative" ? "all" : "negative",
            )
          }
          className={
            statusFilter === "negative"
              ? "flex cursor-pointer flex-col justify-center gap-0.5 border-l bg-muted/70 px-3 py-2 text-left transition-colors hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:border-l-0"
              : "flex cursor-pointer flex-col justify-center gap-0.5 border-l px-3 py-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:border-l-0"
          }
        >
          <span className="text-xs text-muted-foreground">I minus</span>
          <div className="flex items-baseline gap-1.5">
            <span
              className={
                kpis.negativeCount > 0
                  ? "text-base font-semibold tabular-nums text-destructive"
                  : "text-base font-semibold tabular-nums"
              }
            >
              {kpis.negativeCount}
            </span>
            {kpis.negativeCount > 0 ? (
              <span className="truncate text-xs text-muted-foreground">
                · filtrér
              </span>
            ) : null}
          </div>
        </button>

        <button
          type="button"
          aria-pressed={statusFilter === "uncounted"}
          onClick={() =>
            setStatusFilter((current) =>
              current === "uncounted" ? "all" : "uncounted",
            )
          }
          className={
            statusFilter === "uncounted"
              ? "flex cursor-pointer flex-col justify-center gap-0.5 bg-muted/70 px-3 py-2 text-left transition-colors hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              : "flex cursor-pointer flex-col justify-center gap-0.5 px-3 py-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          }
        >
          <span className="text-xs text-muted-foreground">Ikke talt endnu</span>
          <span className="text-base font-semibold tabular-nums">
            {kpis.uncountedCount}
          </span>
        </button>

        <button
          type="button"
          aria-pressed={statusFilter === "incoming"}
          onClick={() =>
            setStatusFilter((current) =>
              current === "incoming" ? "all" : "incoming",
            )
          }
          className={
            statusFilter === "incoming"
              ? "flex cursor-pointer flex-col justify-center gap-0.5 border-l bg-muted/70 px-3 py-2 text-left transition-colors hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:border-l-0"
              : "flex cursor-pointer flex-col justify-center gap-0.5 border-l px-3 py-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:border-l-0"
          }
        >
          <span className="text-xs text-muted-foreground">På vej ind</span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-base font-semibold tabular-nums">
              {kpis.incomingProductCount}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              · {pendingDeliveriesLabel}
            </span>
          </div>
        </button>
      </div>

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-1 lg:items-center">
          <InputGroup className="w-full lg:min-w-48 lg:flex-1">
            <InputGroupAddon align="inline-start">
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Søg produkt eller kategori..."
              aria-label="Søg produkt eller kategori"
            />
            {search ? (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="icon-xs"
                  aria-label="Ryd søgning"
                  onClick={() => setSearch("")}
                >
                  <XIcon />
                </InputGroupButton>
              </InputGroupAddon>
            ) : null}
          </InputGroup>

          <Select
            value={categoryFilter}
            onValueChange={(value) => {
              if (value) setCategoryFilter(value);
            }}
          >
            <SelectTrigger
              className="w-full lg:w-48"
              aria-label="Filtrér efter kategori"
            >
              <SelectValue appearance="truncate" placeholder="Alle kategorier">
                {categoryFilter === "all" ? "Alle kategorier" : categoryFilter}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">Alle kategorier</SelectItem>
                {categories.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="w-full overflow-x-auto lg:w-auto lg:shrink-0">
          <ToggleGroup
            value={[statusFilter]}
            onValueChange={(value) => {
              const next = value[0];
              if (
                next === "all" ||
                next === "negative" ||
                next === "lowOrZero" ||
                next === "uncounted" ||
                next === "incoming"
              ) {
                setStatusFilter(next);
              }
            }}
            variant="outline"
            spacing={0}
            className="min-w-full sm:w-full lg:w-fit"
            aria-label="Filtrér efter lagerstatus"
          >
            <ToggleGroupItem value="all" className="sm:flex-1 lg:flex-none">
              Alle
            </ToggleGroupItem>
            <ToggleGroupItem value="negative" className="sm:flex-1 lg:flex-none">
              I minus{kpis.negativeCount > 0 ? ` (${kpis.negativeCount})` : ""}
            </ToggleGroupItem>
            <ToggleGroupItem value="lowOrZero" className="sm:flex-1 lg:flex-none">
              Nul / lav
            </ToggleGroupItem>
            <ToggleGroupItem value="uncounted" className="sm:flex-1 lg:flex-none">
              Ikke talt
            </ToggleGroupItem>
            <ToggleGroupItem value="incoming" className="sm:flex-1 lg:flex-none">
              På vej ind
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        {hiddenNonStockedCount > 0 ? (
          <div className="flex shrink-0 items-center gap-2">
            <Switch
              id="stock-hide-non-stocked"
              checked={hideNonStocked}
              onCheckedChange={setHideNonStocked}
            />
            <Label
              htmlFor="stock-hide-non-stocked"
              className="cursor-pointer"
            >
              Skjul ikke-lagerførte ({hiddenNonStockedCount})
            </Label>
          </div>
        ) : null}

        {!hasMultipleLocations ? (
          <div className="shrink-0 lg:ml-auto">{viewControls}</div>
        ) : null}
      </div>

      {filteredStock.length === 0 ? (
        <Empty appearance="outlined" className="min-h-60">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BoxesIcon />
            </EmptyMedia>
            <EmptyTitle>Ingen produkter matcher filteret</EmptyTitle>
            <EmptyDescription>
              Prøv at rydde søgningen eller vælge en anden status.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : view === "grid" ? (
        <div className={productGridClassName}>
          {filteredStock.map((row) => (
            <Card
              key={row.productId}
              appearance="catalog"
              spacing="responsive"
              className="h-full cursor-pointer"
              role="button"
              tabIndex={0}
              onClick={() =>
                setSelectedMovementTarget({
                  locationId,
                  locationName: currentLocationName,
                  productId: row.productId,
                })
              }
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelectedMovementTarget({
                    locationId,
                    locationName: currentLocationName,
                    productId: row.productId,
                  });
                }
              }}
            >
              <ProductCardMedia
                imageUrl={row.imageUrl}
                alt={`Produktbillede af ${row.productName}`}
              />
              <CardHeader appearance="product">
                <div className="flex min-w-0 items-baseline gap-2">
                  <CardTitle appearance="truncate" className="min-w-0 flex-1">
                    {row.productName}
                  </CardTitle>
                  <CardDescription
                    appearance="truncate"
                    className="max-w-9/20 shrink-0"
                  >
                    {row.categoryName ?? "Uden kategori"}
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent appearance="product" className="flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <p
                    className={
                      row.quantity < 0
                        ? "text-xl font-semibold tabular-nums text-destructive"
                        : "text-xl font-semibold tabular-nums"
                    }
                  >
                    {formatStockQuantity(
                      row.quantity,
                      row.defaultUnitName,
                      row.units ?? [],
                    )}
                  </p>
                  {editButton(row)}
                </div>
                {renderRowBadges(row)}
                <p className="text-sm text-muted-foreground">
                  {row.lastCountedAt
                    ? `Senest talt ${dateFormatter.format(row.lastCountedAt)}`
                    : "Ikke talt endnu"}
                </p>
                {canDeduct(row) ? (
                  <div className="mt-1">{deductButton(row)}</div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Produkt</TableHead>
                <TableHead className="hidden md:table-cell">Kategori</TableHead>
                <TableHead className="text-right">Beholdning</TableHead>
                <TableHead className="hidden sm:table-cell">
                  Status / på vej
                </TableHead>
                <TableHead className="hidden lg:table-cell">
                  Senest talt
                </TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Handlinger</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredStock.map((row) => (
                <TableRow
                  key={row.productId}
                  appearance="interactive"
                  className="cursor-pointer"
                  tabIndex={0}
                  onClick={() =>
                    setSelectedMovementTarget({
                      locationId,
                      locationName: currentLocationName,
                      productId: row.productId,
                    })
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setSelectedMovementTarget({
                        locationId,
                        locationName: currentLocationName,
                        productId: row.productId,
                      });
                    }
                  }}
                >
                  <TableCell appearance="label">
                    <div className="flex flex-col gap-0.5">
                      <span>{row.productName}</span>
                      <span className="text-xs font-normal text-muted-foreground md:hidden">
                        {row.categoryName ?? "Uden kategori"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {row.categoryName ?? "Uden kategori"}
                  </TableCell>
                  <TableCell appearance="numeric" className="text-right">
                    <span
                      className={
                        row.quantity < 0
                          ? "font-semibold text-destructive"
                          : row.quantity === 0
                            ? "text-muted-foreground"
                            : "font-medium"
                      }
                    >
                      {formatStockQuantity(
                        row.quantity,
                        row.defaultUnitName,
                        row.units ?? [],
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {renderRowBadges(row) ?? (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {row.lastCountedAt
                      ? dateFormatter.format(row.lastCountedAt)
                      : "Ikke talt endnu"}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      {deductButton(row)}
                      {editButton(row)}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Se bevægelser for ${row.productName}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedMovementTarget({
                            locationId,
                            locationName: currentLocationName,
                            productId: row.productId,
                          });
                        }}
                      >
                        <HistoryIcon />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      {hasMultipleLocations ? (
        <Tabs
          value={activeScopeTab}
          onValueChange={(value) => {
            if (value === "location" || value === "all") {
              setScopeTab(value);
            }
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList className="min-w-0 flex-1 sm:w-fit sm:flex-none">
              <TabsTrigger value="location" appearance="compact">
                Valgt lokation
              </TabsTrigger>
              <TabsTrigger value="all" appearance="compact">
                Alle lokationer ({locations.length})
              </TabsTrigger>
            </TabsList>
            {activeScopeTab === "location" && locationId && stock?.length ? (
              <div className="shrink-0">{viewControls}</div>
            ) : null}
          </div>

          <TabsContent value="location" appearance="compact">
            {singleLocationContent}
          </TabsContent>

          <TabsContent value="all" appearance="compact">
            <CrossLocationStock
              enabled={activeScopeTab === "all"}
              onSelectCell={(target) => setSelectedMovementTarget(target)}
            />
          </TabsContent>
        </Tabs>
      ) : (
        singleLocationContent
      )}

      <StockMovementsSheet
        open={Boolean(selectedMovementTarget)}
        onOpenChange={(open) => {
          if (!open) setSelectedMovementTarget(null);
        }}
        locationId={selectedMovementTarget?.locationId ?? null}
        locationName={selectedMovementTarget?.locationName}
        productId={selectedMovementTarget?.productId ?? null}
        timeZone={timeZone}
        incoming={
          selectedRowForSheet
            ? incomingByProduct.get(selectedRowForSheet.productId) ?? null
            : null
        }
        averageDailyUsage={
          selectedRowForSheet
            ? dailyUsageByProduct.get(selectedRowForSheet.productId) ?? null
            : null
        }
        canManage={Boolean(canManage && selectedRowForSheet)}
        canDeduct={Boolean(
          selectedRowForSheet && canDeduct(selectedRowForSheet),
        )}
        onEdit={
          selectedRowForSheet
            ? () => openEditDialog(selectedRowForSheet)
            : undefined
        }
        onDeduct={
          selectedRowForSheet && canDeduct(selectedRowForSheet)
            ? () => openDeductDialog(selectedRowForSheet)
            : undefined
        }
      />

      <AlertDialog
        open={Boolean(pending)}
        onOpenChange={(open) => {
          if (!open && !isDeducting) setPending(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Træk ingredienser fra lageret?</AlertDialogTitle>
            <AlertDialogDescription>
              {pending === "all"
                ? `${deductableCount} produkter står på minus. Ingredienserne til de mængder trækkes fra lageret, og produkterne sættes til nul.`
                : pending
                  ? `${pending.productName} står på minus ${pending.quantity}. Ingredienserne til den mængde trækkes fra lageret, og ${pending.productName} sættes til nul.`
                  : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeducting}>
              Annullér
            </AlertDialogCancel>
            <AlertDialogAction disabled={isDeducting} onClick={confirmDeduct}>
              Træk ingredienser
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open && !isSaving) setEditing(null);
        }}
      >
        <DialogContent>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void saveStock();
            }}
          >
            <DialogHeader>
              <DialogTitle>Redigér lager</DialogTitle>
              <DialogDescription>
                {editing
                  ? `${editing.productName} står på ${editing.current}.`
                  : null}
              </DialogDescription>
            </DialogHeader>
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>Anbefales ikke</AlertTitle>
              <AlertDescription>
                Ret helst lageret med en Count, en Transfer eller en
                Waste-registrering, så ændringen kan spores. Brug kun dette til
                at rette fejl.
              </AlertDescription>
            </Alert>
            <Field data-invalid={editQuantity === null}>
              <FieldLabel htmlFor="stock-quantity">
                Beholdning ({editing?.defaultUnitName})
              </FieldLabel>
              <Input
                id="stock-quantity"
                type="text"
                inputMode="decimal"
                value={editing?.value ?? ""}
                onChange={(event) =>
                  setEditing((current) =>
                    current
                      ? { ...current, value: event.target.value }
                      : current,
                  )
                }
                className="h-11"
                aria-invalid={editQuantity === null}
                autoFocus
              />
              <FieldError>
                {editQuantity === null
                  ? "Angiv en mængde på nul eller mere"
                  : null}
              </FieldError>
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isSaving}
                onClick={() => setEditing(null)}
              >
                Annullér
              </Button>
              <Button
                type="submit"
                disabled={isSaving || editQuantity === null}
              >
                Gem
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
