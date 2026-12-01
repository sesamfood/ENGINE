"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { DownloadIcon, PackageSearchIcon, SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useAccess, useLocationAccess, usePermission } from "@/components/app-shell";
import { DatePicker } from "@/components/date-picker";
import { LocationField } from "@/components/location-field";
import { ManagerNavigation } from "@/components/manager/manager-navigation";
import { CardSkeleton, TableSkeleton } from "@/components/page-skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useActiveOrganization } from "@/lib/active-organization";
import { addDays, dateKey, dateTimeFormatter, DEFAULT_TIME_ZONE, zonedStart } from "@/lib/date";
import { downloadCsv } from "@/lib/download-csv";
import { setManagerLocation, useManagerLocation } from "@/lib/manager-prefs";

const EPSILON = 1e-6;
const MAX_RANGE_MS = 366 * 86_400_000;
const timeZone = DEFAULT_TIME_ZONE;
const numberFormat = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat("da-DK", { style: "percent", maximumFractionDigits: 1 });
const dayFormat = dateTimeFormatter("da-DK", { day: "numeric", month: "short", timeZone });
const dateTimeFormat = dateTimeFormatter("da-DK", { dateStyle: "medium", timeStyle: "short", timeZone });
const chartConfig = {
  shortage: { label: "Svind", color: "var(--destructive)" },
  surplus: { label: "Overskud", color: "var(--chart-2)" },
} satisfies ChartConfig;

type Overview = NonNullable<ReturnType<typeof useOverview>>;
type Line = Overview["rows"][number] & { shrinkage: number };
type Filter = "all" | "shortage" | "surplus";
type Sort = "percent" | "shrinkage" | "name";

function useOverview(args: { locationId: Id<"locations">; from: number; to: number } | "skip") {
  return useQuery(api.shrinkage.getOverview, args);
}

function format(value: number | null) {
  return value === null ? "–" : numberFormat.format(value);
}

function signed(value: number) {
  return value > EPSILON ? `+${numberFormat.format(value)}` : numberFormat.format(value);
}

// Forbrug is the sales deduction plus svind. Registered Waste is not part of it.
function shrinkagePercent(sales: number | null, shrinkage: number) {
  if (sales === null || sales + shrinkage <= EPSILON) return null;
  return shrinkage / (sales + shrinkage);
}

function ShrinkageValue({ value, unit }: { value: number; unit?: string }) {
  const tone = value > EPSILON ? "text-destructive" : value < -EPSILON ? "text-chart-2" : "text-muted-foreground";
  return (
    <span className={`font-medium tabular-nums ${tone}`}>
      {signed(value)}
      {unit ? <span className="font-normal text-muted-foreground"> {unit}</span> : null}
    </span>
  );
}

function summarize(lines: Line[]) {
  // Lines without a sales deduction include sold goods, so the percentage only uses lines with one.
  const withSales = lines.filter((line) => line.sales !== null);
  const sales = withSales.length ? withSales.reduce((sum, line) => sum + line.sales!, 0) : null;
  return {
    sales,
    shrinkage: lines.reduce((sum, line) => sum + line.shrinkage, 0),
    shortage: lines.reduce((sum, line) => sum + Math.max(0, line.shrinkage), 0),
    surplus: lines.reduce((sum, line) => sum + Math.max(0, -line.shrinkage), 0),
    percent: shrinkagePercent(sales, withSales.reduce((sum, line) => sum + line.shrinkage, 0)),
  };
}

export function ShrinkageReport() {
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const access = useAccess();
  const canView = usePermission("count.shrinkage");
  const organizationId = useActiveOrganization().data?.id;
  const managerLocation = useManagerLocation(organizationId);
  const locationId = (isLocked && lockedId
    ? lockedId
    : (locations?.find((item) => item.id === managerLocation)?.id ?? locations?.[0]?.id ?? null)) as Id<"locations"> | null;
  const [today] = useState(() => dateKey(Date.now(), timeZone));
  const thisMonth = `${today.slice(0, 8)}01`;
  const presets = [
    { label: "7 dage", from: addDays(today, -6), to: today },
    { label: "30 dage", from: addDays(today, -29), to: today },
    { label: "90 dage", from: addDays(today, -89), to: today },
    { label: "Denne måned", from: thisMonth, to: today },
    { label: "Sidste måned", from: `${addDays(thisMonth, -1).slice(0, 8)}01`, to: addDays(thisMonth, -1) },
  ];
  const [from, setFrom] = useState(presets[1].from);
  const [to, setTo] = useState(today);
  const [tab, setTab] = useState("products");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("percent");
  const [productId, setProductId] = useState<Id<"products"> | null>(null);
  const [countId, setCountId] = useState<Id<"counts"> | null>(null);
  const selectedPreset = presets.find((preset) => preset.from === from && preset.to === to)?.label;

  let startAt = Number.NaN;
  let endAt = Number.NaN;
  try {
    startAt = zonedStart(from, timeZone);
    endAt = zonedStart(addDays(to, 1), timeZone) - 1;
  } catch {
    // An incomplete date keeps the query paused.
  }
  const rangeValid = Number.isFinite(startAt) && Number.isFinite(endAt) && startAt <= endAt && endAt - startAt <= MAX_RANGE_MS;
  const data = useOverview(canView && locationId && rangeValid ? { locationId, from: startAt, to: endAt } : "skip");

  const report = useMemo(() => {
    if (!data) return null;
    const products = new Map(data.products.map((product) => [product.id, product]));
    const counts = new Map(data.counts.map((count) => [count.id, count]));
    const lines: Line[] = data.rows.map((row) => ({
      ...row,
      shrinkage: Math.round((row.stockBefore - row.counted) * 1e6) / 1e6,
    }));
    const byProduct = Map.groupBy(lines, (line) => line.productId);
    const byCount = Map.groupBy(lines, (line) => line.countId);
    const productRows = [...byProduct].map(([id, productLines]) => ({
      id,
      name: products.get(id)?.name ?? "Ukendt produkt",
      unitName: products.get(id)?.unitName ?? "",
      categoryName: products.get(id)?.categoryName ?? "",
      counts: productLines.length,
      deviations: productLines.filter((line) => Math.abs(line.shrinkage) > EPSILON).length,
      lines: productLines.toSorted((a, b) => (counts.get(a.countId)?.submittedAt ?? 0) - (counts.get(b.countId)?.submittedAt ?? 0)),
      ...summarize(productLines),
    }));
    const countRows = data.counts.map((count) => {
      const countLines = byCount.get(count.id) ?? [];
      return {
        ...count,
        lines: countLines,
        products: countLines.length,
        shortage: countLines.filter((line) => line.shrinkage > EPSILON).length,
        surplus: countLines.filter((line) => line.shrinkage < -EPSILON).length,
      };
    });
    return {
      lines,
      products,
      counts,
      productRows,
      countRows,
      salesCoverage: lines.every((line) => line.sales !== null)
        ? ("all" as const)
        : lines.some((line) => line.sales !== null)
          ? ("partial" as const)
          : ("none" as const),
      chart: countRows.toReversed().map((count) => ({
        label: dayFormat.format(count.submittedAt),
        shortage: count.shortage,
        surplus: count.surplus,
      })),
    };
  }, [data]);

  const visibleProducts = useMemo(() => {
    if (!report) return [];
    const query = search.trim().toLocaleLowerCase("da");
    return report.productRows
      .filter((row) =>
        (filter === "all" || (filter === "shortage" ? row.shrinkage > EPSILON : row.shrinkage < -EPSILON)) &&
        (!query || row.name.toLocaleLowerCase("da").includes(query) || row.categoryName.toLocaleLowerCase("da").includes(query)))
      .toSorted((a, b) =>
        sort === "name"
          ? a.name.localeCompare(b.name, "da")
          : sort === "shrinkage"
            ? b.shrinkage - a.shrinkage || a.name.localeCompare(b.name, "da")
            : (b.percent ?? -Infinity) - (a.percent ?? -Infinity) || b.shrinkage - a.shrinkage);
  }, [filter, report, search, sort]);

  function exportCsv() {
    if (!report) return;
    downloadCsv(
      `svind-${from}-${to}.csv`,
      ["Count", "Produkt", "Kategori", "Enhed", "Lager før Count", "Salgsfradrag", "Optalt", "Svind", "Svind i % af forbrug"],
      report.lines.map((line) => {
        const product = report.products.get(line.productId);
        const percent = shrinkagePercent(line.sales, line.shrinkage);
        return [
          dateTimeFormat.format(report.counts.get(line.countId)?.submittedAt ?? 0),
          product?.name ?? "",
          product?.categoryName ?? "",
          product?.unitName ?? "",
          String(line.stockBefore),
          line.sales === null ? "" : String(line.sales),
          String(line.counted),
          String(line.shrinkage),
          percent === null ? "" : percentFormat.format(percent),
        ];
      }),
    );
    toast.success("CSV-filen er klar");
  }

  const header = (
    <div className="grid gap-5 sm:grid-cols-(--grid-cols-page-header) sm:items-center">
      <div className="flex min-w-0 items-center gap-1">
        <PageTitle>Svind</PageTitle>
        <HelpTooltip
          label="Svind"
          content="Svind er lageret før en Count minus den optalte mængde. Positivt svind betyder, at der mangler varer. Negativt svind er overskud. Et produkts første Count har intet svind."
        />
      </div>
      <Field>
        <FieldLabel htmlFor="shrinkage-location" className="sr-only">Lokation</FieldLabel>
        <LocationField
          id="shrinkage-location"
          locations={locations}
          value={locationId}
          locked={isLocked || locations?.length === 1}
          lockedName={isLocked ? lockedName : locations?.[0]?.name}
          onValueChange={(value) => {
            if (organizationId) setManagerLocation(organizationId, value);
          }}
        />
      </Field>
    </div>
  );

  if (access && !canView) {
    return (
      <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6 pb-20">
        <AppPageHeader>
          <PageTitle>Svind</PageTitle>
        </AppPageHeader>
        <Alert variant="destructive">
          <AlertTitle>Ingen adgang</AlertTitle>
          <AlertDescription>Du har ikke adgang til at se svind.</AlertDescription>
        </Alert>
        <ManagerNavigation />
      </section>
    );
  }

  const selectedProduct = report?.productRows.find((row) => row.id === productId) ?? null;
  const selectedCount = report?.countRows.find((row) => row.id === countId) ?? null;
  const shortageProducts = report?.productRows.filter((row) => row.shrinkage > EPSILON).length ?? 0;
  const surplusProducts = report?.productRows.filter((row) => row.shrinkage < -EPSILON).length ?? 0;
  const largest = report?.productRows
    .filter((row) => row.percent !== null && row.percent > EPSILON)
    .toSorted((a, b) => b.percent! - a.percent!)[0];

  return (
    <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6 pb-20">
      <AppPageHeader>{header}</AppPageHeader>

      <Card>
        <CardContent appearance="summary" className="grid sm:grid-cols-(--grid-cols-connection) sm:items-end">
          <div className="overflow-x-auto pb-1 sm:col-span-3">
            <ToggleGroup
              value={selectedPreset ? [selectedPreset] : []}
              onValueChange={(values) => {
                const preset = presets.find((item) => item.label === values[0]);
                if (!preset) return;
                setFrom(preset.from);
                setTo(preset.to);
              }}
              variant="outline"
              size="lg"
              spacing={0}
              aria-label="Periode"
              className="min-w-max"
            >
              {presets.map((preset) => (
                <ToggleGroupItem key={preset.label} value={preset.label} className="min-h-11">
                  {preset.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <Field data-invalid={!rangeValid}>
            <FieldLabel htmlFor="shrinkage-from">Fra</FieldLabel>
            <DatePicker id="shrinkage-from" value={from} aria-invalid={!rangeValid} onValueChange={setFrom} />
          </Field>
          <Field data-invalid={!rangeValid}>
            <FieldLabel htmlFor="shrinkage-to">Til</FieldLabel>
            <DatePicker id="shrinkage-to" value={to} aria-invalid={!rangeValid} onValueChange={setTo} />
          </Field>
          <Button variant="outline" disabled={!report?.lines.length} onClick={exportCsv}>
            <DownloadIcon data-icon="inline-start" />
            Eksportér CSV
          </Button>
        </CardContent>
      </Card>

      {!rangeValid ? (
        <Alert variant="destructive">
          <AlertTitle>Ugyldig periode</AlertTitle>
          <AlertDescription>Fra-dato skal være før eller samme dag som til-dato, og perioden må højst være ét år.</AlertDescription>
        </Alert>
      ) : !locationId ? (
        <Alert>
          <AlertTitle>Ingen lokation</AlertTitle>
          <AlertDescription>Du har ikke adgang til en lokation.</AlertDescription>
        </Alert>
      ) : !report ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-24 w-full" />)}
          </div>
          <CardSkeleton>
            <TableSkeleton />
          </CardSkeleton>
        </>
      ) : report.lines.length === 0 ? (
        <Card>
          <CardContent>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon"><PackageSearchIcon /></EmptyMedia>
                <EmptyTitle>Intet svind at vise</EmptyTitle>
                <EmptyDescription>
                  Der er ingen Counts med tidligere optalte produkter i perioden. Svind vises fra et produkts anden Count.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        <>
          {data?.truncated ? (
            <Alert>
              <AlertTitle>Perioden er for lang</AlertTitle>
              <AlertDescription>Oversigten viser kun de seneste Counts. Vælg en kortere periode for at se alle.</AlertDescription>
            </Alert>
          ) : null}
          {report.salesCoverage === "none" ? (
            <Alert>
              <AlertTitle>Salg er ikke trukket fra lageret</AlertTitle>
              <AlertDescription>
                Lokationen bruger ikke lagersynkronisering, så forskellen omfatter også solgte varer.
              </AlertDescription>
            </Alert>
          ) : report.salesCoverage === "partial" ? (
            <Alert>
              <AlertTitle>Nogle Counts er uden salgsfradrag</AlertTitle>
              <AlertDescription>
                Nogle Counts i perioden er fra før lagersynkroniseringen. Deres svind omfatter også solgte varer og
                indgår ikke i svind i %.
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card size="sm">
              <CardHeader>
                <CardDescription>Counts</CardDescription>
                <CardTitle appearance="hero">{report.countRows.length}</CardTitle>
              </CardHeader>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardDescription>Produkter med svind</CardDescription>
                <CardTitle appearance="hero">
                  {shortageProducts}
                  <span className="text-base font-normal text-muted-foreground"> af {report.productRows.length}</span>
                </CardTitle>
              </CardHeader>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardDescription>Produkter med overskud</CardDescription>
                <CardTitle appearance="hero">{surplusProducts}</CardTitle>
              </CardHeader>
            </Card>
            <Card size="sm">
              <CardHeader>
                <CardDescription>Højeste svind i % af forbrug</CardDescription>
                <CardTitle appearance="hero">{largest ? percentFormat.format(largest.percent!) : "–"}</CardTitle>
                {largest ? <p className="truncate text-sm text-muted-foreground">{largest.name}</p> : null}
              </CardHeader>
            </Card>
          </div>

          {report.chart.length > 1 ? (
            <Card>
              <CardHeader>
                <CardTitle>Afvigelser pr. Count</CardTitle>
                <CardDescription>Antal produkter med svind og overskud ved hver Count.</CardDescription>
              </CardHeader>
              <CardContent>
                <ChartContainer config={chartConfig} className="aspect-auto h-56 w-full">
                  <BarChart accessibilityLayer data={report.chart} margin={{ left: -16, right: 8 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
                    <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Bar dataKey="shortage" stackId="a" fill="var(--color-shortage)" />
                    <Bar dataKey="surplus" stackId="a" fill="var(--color-surplus)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ChartContainer>
              </CardContent>
            </Card>
          ) : null}

          <Tabs value={tab} onValueChange={(value) => setTab(String(value))}>
            <TabsList className="grid w-full grid-cols-2 sm:w-80">
              <TabsTrigger value="products">Produkter</TabsTrigger>
              <TabsTrigger value="counts">Counts</TabsTrigger>
            </TabsList>

            <TabsContent value="products">
              <Card>
                <CardHeader>
                  <div className="grid w-full gap-3 md:grid-cols-(--grid-cols-content-actions) md:items-end">
                    <Field>
                      <FieldLabel htmlFor="shrinkage-search" className="sr-only">Søg</FieldLabel>
                      <InputGroup className="h-11">
                        <InputGroupAddon><SearchIcon /></InputGroupAddon>
                        <InputGroupInput
                          id="shrinkage-search"
                          placeholder="Søg efter produkt eller kategori"
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                        />
                      </InputGroup>
                    </Field>
                    <ToggleGroup
                      value={[filter]}
                      onValueChange={(values) => {
                        if (values[0]) setFilter(values[0] as Filter);
                      }}
                      variant="outline"
                      size="lg"
                      spacing={0}
                      aria-label="Vis produkter"
                    >
                      <ToggleGroupItem value="all" className="min-h-11">Alle</ToggleGroupItem>
                      <ToggleGroupItem value="shortage" className="min-h-11">Svind</ToggleGroupItem>
                      <ToggleGroupItem value="surplus" className="min-h-11">Overskud</ToggleGroupItem>
                    </ToggleGroup>
                    <Field>
                      <FieldLabel htmlFor="shrinkage-sort" className="sr-only">Sortér efter</FieldLabel>
                      <Select
                        items={[
                          { value: "percent", label: "Sortér: Svind i %" },
                          { value: "shrinkage", label: "Sortér: Svind" },
                          { value: "name", label: "Sortér: Produkt" },
                        ]}
                        value={sort}
                        onValueChange={(value) => {
                          if (value) setSort(value as Sort);
                        }}
                      >
                        <SelectTrigger id="shrinkage-sort" className="h-11 w-full md:w-48">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="percent">Sortér: Svind i %</SelectItem>
                            <SelectItem value="shrinkage">Sortér: Svind</SelectItem>
                            <SelectItem value="name">Sortér: Produkt</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  </div>
                </CardHeader>
                <CardContent>
                  {visibleProducts.length ? (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Produkt</TableHead>
                          <TableHead className="text-right">Counts</TableHead>
                          <TableHead className="text-right">Salgsfradrag</TableHead>
                          <TableHead className="text-right">Mangler</TableHead>
                          <TableHead className="text-right">Overskud</TableHead>
                          <TableHead className="text-right">Svind</TableHead>
                          <TableHead className="text-right">
                            <span className="inline-flex items-center gap-1">
                              Svind i %
                              <HelpTooltip
                                label="Svind i %"
                                content="Svind i procent af forbruget. Forbrug er salgsfradraget plus svind. Registreret Waste indgår ikke."
                              />
                            </span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visibleProducts.map((row) => (
                          <TableRow key={row.id} className="cursor-pointer" onClick={() => setProductId(row.id)}>
                            <TableCell>
                              <button
                                type="button"
                                className="min-h-11 text-left font-medium underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setProductId(row.id);
                                }}
                              >
                                {row.name}
                                {row.categoryName ? <span className="block text-sm font-normal text-muted-foreground">{row.categoryName}</span> : null}
                              </button>
                            </TableCell>
                            <TableCell appearance="numeric" className="text-right">
                              {row.counts}
                              {row.deviations ? <span className="block text-xs text-muted-foreground">{row.deviations} med afvigelse</span> : null}
                            </TableCell>
                            <TableCell appearance="numeric" className="text-right">{format(row.sales)}</TableCell>
                            <TableCell appearance="numeric" className="text-right">{format(row.shortage)}</TableCell>
                            <TableCell appearance="numeric" className="text-right">{format(row.surplus)}</TableCell>
                            <TableCell className="text-right"><ShrinkageValue value={row.shrinkage} unit={row.unitName} /></TableCell>
                            <TableCell appearance="numeric" className="text-right">{row.percent === null ? "–" : percentFormat.format(row.percent)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : (
                    <p className="py-6 text-center text-sm text-muted-foreground">Ingen produkter matcher filtrene.</p>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="counts">
              <Card>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Count</TableHead>
                        <TableHead className="text-right">Produkter</TableHead>
                        <TableHead className="text-right">Med svind</TableHead>
                        <TableHead className="text-right">Med overskud</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.countRows.map((row) => (
                        <TableRow key={row.id} className="cursor-pointer" onClick={() => setCountId(row.id)}>
                          <TableCell>
                            <button
                              type="button"
                              className="min-h-11 text-left font-medium underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
                              onClick={(event) => {
                                event.stopPropagation();
                                setCountId(row.id);
                              }}
                            >
                              {dateTimeFormat.format(row.submittedAt)}
                              <span className="block text-sm font-normal text-muted-foreground">
                                {row.submittedByName ?? "Ukendt bruger"}
                                {row.adHoc ? " · Ekstra Count" : ""}
                              </span>
                            </button>
                          </TableCell>
                          <TableCell appearance="numeric" className="text-right">{row.products}</TableCell>
                          <TableCell className="text-right">
                            {row.shortage ? <Badge variant="destructive">{row.shortage}</Badge> : <span className="text-muted-foreground">0</span>}
                          </TableCell>
                          <TableCell className="text-right">
                            {row.surplus ? <Badge variant="secondary">{row.surplus}</Badge> : <span className="text-muted-foreground">0</span>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}

      <Sheet open={selectedProduct !== null} onOpenChange={(open) => { if (!open) setProductId(null); }}>
        <SheetContent className="w-full! overflow-y-auto sm:max-w-xl">
          {selectedProduct && report ? (
            <>
              <SheetHeader>
                <SheetTitle>{selectedProduct.name}</SheetTitle>
                <SheetDescription>
                  Svind i alt <ShrinkageValue value={selectedProduct.shrinkage} unit={selectedProduct.unitName} />
                  {selectedProduct.percent !== null ? ` · ${percentFormat.format(selectedProduct.percent)} af forbrug` : ""}
                </SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-6 px-4 pb-6">
                {selectedProduct.lines.length > 1 ? (
                  <ChartContainer config={chartConfig} className="aspect-auto h-44 w-full">
                    <BarChart
                      accessibilityLayer
                      data={selectedProduct.lines.map((line) => ({
                        label: dayFormat.format(report.counts.get(line.countId)?.submittedAt ?? 0),
                        shortage: Math.max(0, line.shrinkage),
                        surplus: Math.max(0, -line.shrinkage),
                      }))}
                      margin={{ left: -16, right: 8 }}
                    >
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
                      <YAxis tickLine={false} axisLine={false} width={40} />
                      <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                      <Bar dataKey="shortage" stackId="a" fill="var(--color-shortage)" />
                      <Bar dataKey="surplus" stackId="a" fill="var(--color-surplus)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ChartContainer>
                ) : null}
                <LineTable
                  lines={selectedProduct.lines.toReversed()}
                  label={(line) => dateTimeFormat.format(report.counts.get(line.countId)?.submittedAt ?? 0)}
                  firstColumn="Count"
                  unit={() => selectedProduct.unitName}
                />
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <Sheet open={selectedCount !== null} onOpenChange={(open) => { if (!open) setCountId(null); }}>
        <SheetContent className="w-full! overflow-y-auto sm:max-w-xl">
          {selectedCount && report ? (
            <>
              <SheetHeader>
                <SheetTitle>Count {dateTimeFormat.format(selectedCount.submittedAt)}</SheetTitle>
                <SheetDescription>
                  {selectedCount.shortage} med svind · {selectedCount.surplus} med overskud · {selectedCount.products} produkter
                </SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-6">
                <LineTable
                  lines={selectedCount.lines.toSorted((a, b) => b.shrinkage - a.shrinkage)}
                  label={(line) => report.products.get(line.productId)?.name ?? "Ukendt produkt"}
                  firstColumn="Produkt"
                  unit={(line) => report.products.get(line.productId)?.unitName ?? ""}
                />
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <ManagerNavigation />
    </section>
  );
}

function LineTable({
  lines,
  label,
  firstColumn,
  unit,
}: {
  lines: Line[];
  label: (line: Line) => string;
  firstColumn: string;
  unit: (line: Line) => string;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{firstColumn}</TableHead>
          <TableHead className="text-right">Lager før</TableHead>
          <TableHead className="text-right">Salg</TableHead>
          <TableHead className="text-right">Optalt</TableHead>
          <TableHead className="text-right">Svind</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <TableRow key={`${line.countId}:${line.productId}`}>
            <TableCell appearance="label">{label(line)}</TableCell>
            <TableCell appearance="numeric" className="text-right">{format(line.stockBefore)}</TableCell>
            <TableCell appearance="numeric" className="text-right">{format(line.sales)}</TableCell>
            <TableCell appearance="numeric" className="text-right">{format(line.counted)}</TableCell>
            <TableCell className="text-right"><ShrinkageValue value={line.shrinkage} unit={unit(line)} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
