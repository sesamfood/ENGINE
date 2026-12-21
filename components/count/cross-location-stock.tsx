"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { BoxesIcon, SearchIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  formatCompactQuantity,
  formatDkkWhole,
} from "./stock-formatting";

type ComparisonFilter = "all" | "negative" | "imbalance";

export function CrossLocationStock({
  enabled,
  onSelectCell,
}: {
  enabled: boolean;
  onSelectCell: (target: {
    locationId: Id<"locations">;
    locationName: string;
    productId: Id<"products">;
  }) => void;
}) {
  const data = useQuery(
    api.count.listCrossLocationStock,
    enabled ? {} : "skip",
  );
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [filter, setFilter] = useState<ComparisonFilter>("all");
  const [hideNonStocked, setHideNonStocked] = useState(true);

  const categories = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>();
    for (const row of data.rows) {
      set.add(row.categoryName ?? "Uden kategori");
    }
    return [...set].sort((a, b) => a.localeCompare(b, "da"));
  }, [data]);

  const hiddenNonStockedCount = useMemo(() => {
    if (!data) return 0;
    return data.rows.filter(
      (row) =>
        row.isSellableRecipe &&
        row.quantities.every(
          (entry) => entry.quantity === 0 && entry.lastCountedAt === null,
        ),
    ).length;
  }, [data]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const query = search.trim().toLocaleLowerCase("da");
    return data.rows.filter((row) => {
      if (
        hideNonStocked &&
        row.isSellableRecipe &&
        row.quantities.every(
          (entry) => entry.quantity === 0 && entry.lastCountedAt === null,
        )
      ) {
        return false;
      }
      const rowCategory = row.categoryName ?? "Uden kategori";
      if (category !== "all" && rowCategory !== category) {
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
      if (filter === "negative") {
        return row.quantities.some((entry) => entry.quantity < 0);
      }
      if (filter === "imbalance") {
        const hasLowOrEmpty = row.quantities.some(
          (entry) => entry.quantity <= 0,
        );
        const hasSurplus = row.quantities.some((entry) => entry.quantity > 0);
        return hasLowOrEmpty && hasSurplus;
      }
      return true;
    });
  }, [category, data, filter, hideNonStocked, search]);

  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-3">
          <Skeleton className="h-11 w-64" />
          <Skeleton className="h-11 w-48" />
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (data.locations.length === 0) {
    return (
      <Empty appearance="outlined" className="min-h-72">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BoxesIcon />
          </EmptyMedia>
          <EmptyTitle>Ingen lokationer</EmptyTitle>
          <EmptyDescription>
            Du har ikke adgang til nogen lokationer at sammenligne.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {data.truncatedLocations ? (
        <Alert>
          <AlertTitle>Viser de første {data.locations.length} lokationer</AlertTitle>
          <AlertDescription>
            Sammenligningen er begrænset til {data.locations.length} lokationer ad
            gangen.
          </AlertDescription>
        </Alert>
      ) : null}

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
            value={category}
            onValueChange={(value) => {
              if (value) setCategory(value);
            }}
          >
            <SelectTrigger className="w-full lg:w-48" aria-label="Filtrér efter kategori">
              <SelectValue appearance="truncate" placeholder="Alle kategorier">
                {category === "all" ? "Alle kategorier" : category}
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

        <ToggleGroup
          value={[filter]}
          onValueChange={(value) => {
            const next = value[0];
            if (
              next === "all" ||
              next === "negative" ||
              next === "imbalance"
            ) {
              setFilter(next);
            }
          }}
          variant="outline"
          spacing={0}
          className="w-full lg:w-fit lg:shrink-0"
          aria-label="Statusfilter for sammenligning"
        >
          <ToggleGroupItem value="all" className="flex-1 lg:flex-none">
            Alle
          </ToggleGroupItem>
          <ToggleGroupItem value="imbalance" className="flex-1 lg:flex-none">
            Ubalance
          </ToggleGroupItem>
          <ToggleGroupItem value="negative" className="flex-1 lg:flex-none">
            I minus
          </ToggleGroupItem>
        </ToggleGroup>

        {hiddenNonStockedCount > 0 ? (
          <div className="flex shrink-0 items-center gap-2">
            <Switch
              id="cross-hide-non-stocked"
              checked={hideNonStocked}
              onCheckedChange={setHideNonStocked}
            />
            <Label
              htmlFor="cross-hide-non-stocked"
              className="cursor-pointer"
            >
              Skjul ikke-lagerførte ({hiddenNonStockedCount})
            </Label>
          </div>
        ) : null}
      </div>

      {filteredRows.length === 0 ? (
        <Empty appearance="outlined" className="min-h-60">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BoxesIcon />
            </EmptyMedia>
            <EmptyTitle>Ingen produkter matcher filteret</EmptyTitle>
            <EmptyDescription>
              Prøv at rydde søgningen eller vælge et andet filter.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader appearance="surface">
              <TableRow>
                <TableHead appearance="frozenLabel" className="min-w-44">
                  Produkt
                </TableHead>
                {data.locations.map((location) => (
                  <TableHead key={location.id} className="text-right">
                    {location.name}
                  </TableHead>
                ))}
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredRows.map((row) => {
                const totalValueMinor =
                  row.costPrice !== null && row.totalQuantity > 0
                    ? Math.round(row.totalQuantity * row.costPrice)
                    : null;
                const hasImbalance =
                  row.quantities.some((entry) => entry.quantity <= 0) &&
                  row.quantities.some((entry) => entry.quantity > 0);
                return (
                  <TableRow key={row.productId}>
                    <TableCell appearance="frozenLabel" className="min-w-44">
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium">{row.productName}</span>
                          {hasImbalance && filter !== "imbalance" ? (
                            <Badge variant="outline">Ubalance</Badge>
                          ) : null}
                        </div>
                        <span className="text-xs font-normal text-muted-foreground">
                          {row.categoryName ?? "Uden kategori"}
                        </span>
                      </div>
                    </TableCell>
                    {row.quantities.map((entry, index) => {
                      const location = data.locations[index];
                      return (
                        <TableCell
                          key={entry.locationId}
                          appearance="numeric"
                          className="text-right"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onSelectCell({
                                locationId: location.id,
                                locationName: location.name,
                                productId: row.productId,
                              })
                            }
                            className={
                              entry.quantity < 0
                                ? "inline-flex min-h-9 items-center justify-end rounded-md px-2 py-1 font-medium text-destructive transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                : entry.quantity === 0
                                  ? "inline-flex min-h-9 items-center justify-end rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  : "inline-flex min-h-9 items-center justify-end rounded-md px-2 py-1 font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            }
                            aria-label={`Se bevægelser for ${row.productName} på ${location.name}`}
                          >
                            {formatCompactQuantity(
                              entry.quantity,
                              row.defaultUnitName,
                            )}
                          </button>
                        </TableCell>
                      );
                    })}
                    <TableCell appearance="total" className="text-right">
                      <div className="flex flex-col items-end">
                        <span
                          className={
                            row.totalQuantity < 0 ? "text-destructive" : undefined
                          }
                        >
                          {formatCompactQuantity(
                            row.totalQuantity,
                            row.defaultUnitName,
                          )}
                        </span>
                        {totalValueMinor !== null ? (
                          <span className="text-xs font-normal text-muted-foreground">
                            {formatDkkWhole(totalValueMinor)}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
