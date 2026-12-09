"use client";

import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import { CircleCheckIcon, DownloadIcon, UtensilsIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useLocationAccess, usePermission } from "@/components/app-shell";
import { ManagerNavigation } from "@/components/manager/manager-navigation";
import { useActiveOrganization } from "@/lib/active-organization";
import { useShellBoot } from "@/lib/shell-boot";
import { setManagerLocation, useManagerLocation } from "@/lib/manager-prefs";
import { StaffFoodNavigation } from "@/components/staff-food/staff-food-navigation";
import { LocationField } from "@/components/location-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CardSkeleton, FieldSkeleton, TableSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  addDays,
  dateKey,
  dateTimeFormatter,
  DEFAULT_TIME_ZONE,
  zonedStart,
} from "@/lib/date";
import { downloadCsv } from "@/lib/download-csv";
import { payPeriodRange } from "@/lib/pay-period";

const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
// Matches MIN_MISSING_STREAK in convex/staffFood.ts.
const MIN_MISSING_STREAK = 3;

function formatNumber(value: number) {
  return new Intl.NumberFormat("da-DK", { maximumFractionDigits: 2 }).format(
    value,
  );
}

type Range = { from: string; to: string };

function formatHours(minutes: number) {
  return new Intl.NumberFormat("da-DK", { maximumFractionDigits: 1 }).format(
    minutes / 60,
  );
}

function ReportDataSkeleton() {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
      <TableSkeleton />
    </>
  );
}

export function StaffFoodReport({
  view = "report",
}: {
  view?: "report" | "missing";
}) {
  const missingOnly = view === "missing";
  const title = missingOnly
    ? "Manglende Staff food-registreringer"
    : "Staff food-rapport";
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const canReport = usePermission("staffFood.report");
  const [todayTimestamp] = useState(() => Date.now());
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [location, setLocation] = useState("all");
  // The manager section shares one selected location across its subpages.
  const organizationId = useActiveOrganization().data?.id;
  const managerLocation = useManagerLocation(organizationId);
  const effectiveLocation =
    isLocked && lockedId
      ? String(lockedId)
      : missingOnly
        ? (locations?.find((item) => item.id === managerLocation)?.id ??
          locations?.[0]?.id ??
          "all")
        : location === "all" || locations?.some((item) => item.id === location)
          ? location
          : "all";
  const orgTimeZone = useShellBoot()?.data?.organization?.timeZone;
  const payPeriod = useQuery(api.workfeed.getPayPeriod, canReport ? {} : "skip");
  const timeZone = orgTimeZone ?? DEFAULT_TIME_ZONE;
  const today = dateKey(todayTimestamp, timeZone);
  const thisMonth = `${today.slice(0, 8)}01`;
  const presets: Array<{ label: string; range: Range }> = [
    { label: "I dag", range: { from: today, to: today } },
    { label: "7 dage", range: { from: addDays(today, -6), to: today } },
    { label: "Denne måned", range: { from: thisMonth, to: today } },
    {
      label: "Sidste måned",
      range: {
        from: `${addDays(thisMonth, -1).slice(0, 8)}01`,
        to: addDays(thisMonth, -1),
      },
    },
    ...(payPeriod
      ? [
          {
            label: "Denne lønperiode",
            range: payPeriodRange(payPeriod, today, timeZone, 0),
          },
          {
            label: "Sidste lønperiode",
            range: payPeriodRange(payPeriod, today, timeZone, -1),
          },
        ]
      : []),
  ];
  const defaultRange = payPeriod
    ? payPeriodRange(payPeriod, today, timeZone, 0)
    : { from: thisMonth, to: today };
  const resolvedFrom = from ?? defaultRange.from;
  const resolvedTo = to ?? defaultRange.to;
  const selectedPreset = presets.find(
    (preset) =>
      preset.range.from === resolvedFrom && preset.range.to === resolvedTo,
  )?.label;
  let startAt = Number.NaN;
  let endAt = Number.NaN;
  try {
    startAt = zonedStart(resolvedFrom, timeZone);
    endAt = zonedStart(addDays(resolvedTo, 1), timeZone) - 1;
  } catch {
    // An incomplete date input keeps the report query paused.
  }
  const rangeValid =
    Number.isFinite(startAt) &&
    Number.isFinite(endAt) &&
    startAt <= endAt &&
    endAt - startAt <= MAX_RANGE_MS;
  const { results, status, loadMore } = usePaginatedQuery(
    api.staffFood.exportRegistrations,
    orgTimeZone && rangeValid && canReport && !missingOnly
      ? {
          startAt,
          endAt,
          ...(effectiveLocation === "all"
            ? {}
            : { locationId: effectiveLocation as Id<"locations"> }),
        }
      : "skip",
    { initialNumItems: 100 },
  );
  const missing = useQuery(
    api.staffFood.missingRegistrations,
    orgTimeZone && rangeValid && canReport
      ? {
          startAt,
          endAt,
          now: todayTimestamp,
          ...(effectiveLocation === "all"
            ? {}
            : { locationId: effectiveLocation as Id<"locations"> }),
        }
      : "skip",
  );

  // Totals need every row in the period, so keep loading until exhausted.
  useEffect(() => {
    if (status === "CanLoadMore") loadMore(100);
  }, [loadMore, status]);

  const report = useMemo(() => {
    const active = results.filter((row) => row.status === "active");
    const employees = new Map<
      string,
      { name: string; checkouts: Set<string>; quantity: number }
    >();
    const products = new Map<
      string,
      { name: string; category: string; unit: string; quantity: number }
    >();
    for (const row of active) {
      const employee = employees.get(row.employeeId) ?? {
        name: row.employeeName,
        checkouts: new Set<string>(),
        quantity: 0,
      };
      employee.checkouts.add(row.checkoutId);
      employee.quantity += row.quantity;
      employees.set(row.employeeId, employee);

      const key = `${row.productId}:${row.defaultUnitName}`;
      const product = products.get(key) ?? {
        name: row.productName,
        category: row.categoryName,
        unit: row.defaultUnitName,
        quantity: 0,
      };
      product.quantity += row.quantity;
      products.set(key, product);
    }
    return {
      checkouts: new Set(active.map((row) => row.checkoutId)).size,
      quantity: active.reduce((sum, row) => sum + row.quantity, 0),
      employees: [...employees.entries()]
        .map(([id, employee]) => ({
          id,
          name: employee.name,
          checkouts: employee.checkouts.size,
          quantity: employee.quantity,
        }))
        .sort(
          (a, b) =>
            b.checkouts - a.checkouts || a.name.localeCompare(b.name, "da"),
        ),
      products: [...products.entries()]
        .map(([key, product]) => ({ key, ...product }))
        .sort(
          (a, b) =>
            b.quantity - a.quantity || a.name.localeCompare(b.name, "da"),
        ),
    };
  }, [results]);
  const loading = rangeValid && status !== "Exhausted";
  const shiftDay = dateTimeFormatter("da-DK", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone,
  });
  const shiftTime = dateTimeFormatter("da-DK", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });

  function exportCsv() {
    const formatter = dateTimeFormatter("da-DK", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone,
    });
    downloadCsv(
      `staff-food-${resolvedFrom}-${resolvedTo}.csv`,
      [
        "Registreret",
        "Lokation",
        "Medarbejder",
        "Vagttype",
        "Arbejdsdato",
        "Vagtlængde (timer)",
        "Regel fra (timer)",
        "Kategori",
        "Produkt",
        "Antal",
        "Standardenhed",
        "Status",
        "Registreret af",
        "Annulleret",
      ],
      results.map((row) => [
        formatter.format(row.registeredAt),
        row.locationName,
        row.employeeName,
        row.sessionSource === "scheduled" ? "Planlagt" : "Manuel",
        row.workDate,
        formatHours(row.shiftDurationMinutes),
        formatHours(row.tierMinimumShiftMinutes),
        row.categoryName,
        row.productName,
        String(row.quantity),
        row.defaultUnitName,
        row.status === "active" ? "Aktiv" : "Annulleret",
        row.registeredByName,
        row.voidedAt ? formatter.format(row.voidedAt) : "",
      ]),
    );
    toast.success("CSV-filen er klar");
  }

  const streakCard = missing?.streaks.length ? (
    <Card appearance="followUp">
      <CardHeader>
        <CardTitle>Gentagne manglende registreringer</CardTitle>
        <CardDescription>
          Medarbejdere, der ikke har registreret Staff food på deres seneste{" "}
          {MIN_MISSING_STREAK} eller flere vagter i træk.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y">
          {missing.streaks.map((row) => (
            <li
              key={row.employeeId}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="font-medium">{row.employeeName}</p>
                <p className="text-sm text-muted-foreground">
                  Seneste vagt {shiftDay.format(row.latestStartsAt)}
                </p>
              </div>
              <Badge variant="destructive">
                {row.count} vagter i træk
              </Badge>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  ) : null;

  const missingCard = (
    <Card>
      <CardHeader>
        <CardTitle>
          Manglende registreringer
          {missing?.shifts.length ? ` (${missing.shifts.length})` : ""}
        </CardTitle>
        <CardDescription>
          Afsluttede vagter med ret til Staff food, hvor der ikke blev
          registreret noget.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!missing ? (
          <TableSkeleton />
        ) : missing.shifts.length ? (
          <div className="flex flex-col gap-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Medarbejder</TableHead>
                  {effectiveLocation === "all" ? (
                    <TableHead>Lokation</TableHead>
                  ) : null}
                  <TableHead>Vagt</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {missing.shifts.map((row) => (
                  <TableRow key={row.shiftId}>
                    <TableCell>
                      {row.employeeName}
                      {row.roleName ? (
                        <span className="block text-muted-foreground">
                          {row.roleName}
                        </span>
                      ) : null}
                    </TableCell>
                    {effectiveLocation === "all" ? (
                      <TableCell>{row.locationName}</TableCell>
                    ) : null}
                    <TableCell>
                      {shiftDay.format(row.startsAt)}
                      <span className="block text-muted-foreground">
                        {shiftTime.format(row.startsAt)}–
                        {shiftTime.format(row.endsAt)}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {missing.truncated ? (
              <p className="text-sm text-muted-foreground">
                Listen viser kun de seneste vagter. Vælg en kortere periode for
                at se alle.
              </p>
            ) : null}
          </div>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleCheckIcon />
              </EmptyMedia>
              <EmptyTitle>Ingen manglende registreringer</EmptyTitle>
            </EmptyHeader>
          </Empty>
        )}
      </CardContent>
    </Card>
  );

  const header = (
    <div
      className={
        missingOnly
          ? "grid gap-5 sm:grid-cols-(--grid-cols-page-header) sm:items-center"
          : "grid gap-5 sm:grid-cols-(--grid-cols-content-action) sm:items-center"
      }
    >
      <div className="flex min-w-0 flex-col gap-2">
        <PageTitle>{title}</PageTitle>
      </div>
      {missingOnly ? (
        <Field>
          <FieldLabel htmlFor="manager-location" className="sr-only">
            Lokation
          </FieldLabel>
          <LocationField
            id="manager-location"
            locations={locations}
            value={effectiveLocation === "all" ? null : effectiveLocation}
            locked={isLocked || locations?.length === 1}
            lockedName={isLocked ? lockedName : locations?.[0]?.name}
            onValueChange={(value) => {
              if (organizationId) setManagerLocation(organizationId, value);
            }}
          />
        </Field>
      ) : (
        <Button
          size="lg"
          disabled={loading || !results.length}
          onClick={exportCsv}
        >
          <DownloadIcon data-icon="inline-start" />
          Eksportér CSV
        </Button>
      )}
    </div>
  );

  if (!canReport) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Du har ikke adgang til at se Staff food-rapporter.
        </AlertDescription>
      </Alert>
    );
  }
  if (!locations)
    return (
      <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6 pb-20">
        <AppPageHeader>
          <PageTitle>{title}</PageTitle>
        </AppPageHeader>
        <CardSkeleton>
          <div className="grid gap-5 md:grid-cols-3">
            <FieldSkeleton />
            <FieldSkeleton />
            <FieldSkeleton />
          </div>
        </CardSkeleton>
        <ReportDataSkeleton />
      </section>
    );

  return (
    <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6 pb-20">
      <AppPageHeader>{header}</AppPageHeader>

      <Card>
        <CardContent
          appearance="summary"
          className={missingOnly ? "grid sm:grid-cols-2" : "grid sm:grid-cols-3"}
        >
          <div
            className={
              missingOnly
                ? "overflow-x-auto pb-1 sm:col-span-2"
                : "overflow-x-auto pb-1 sm:col-span-3"
            }
          >
            <ToggleGroup
              value={selectedPreset ? [selectedPreset] : []}
              onValueChange={(values) => {
                const preset = presets.find((item) => item.label === values[0]);
                if (!preset) return;
                setFrom(preset.range.from);
                setTo(preset.range.to);
              }}
              variant="outline"
              size="lg"
              spacing={0}
              aria-label="Periode"
              className="min-w-max"
            >
              {presets.map((preset) => (
                <ToggleGroupItem
                  key={preset.label}
                  value={preset.label}
                  className="min-h-11"
                >
                  {preset.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <Field data-invalid={!rangeValid}>
            <FieldLabel htmlFor="staff-food-report-from">Fra</FieldLabel>
            <DatePicker
              id="staff-food-report-from"
              value={resolvedFrom}
              aria-invalid={!rangeValid}
              onValueChange={setFrom}
            />
          </Field>
          <Field data-invalid={!rangeValid}>
            <FieldLabel htmlFor="staff-food-report-to">Til</FieldLabel>
            <DatePicker
              id="staff-food-report-to"
              value={resolvedTo}
              aria-invalid={!rangeValid}
              onValueChange={setTo}
            />
          </Field>
          {missingOnly ? null : (
            <Field>
              <FieldLabel htmlFor="staff-food-report-location">Lokation</FieldLabel>
              {isLocked ? (
                <LocationField
                  id="staff-food-report-location"
                  locations={locations}
                  value={lockedId}
                  locked
                  lockedName={lockedName}
                />
              ) : (
                <Select
                  items={[
                    { value: "all", label: "Alle lokationer" },
                    ...locations.map((item) => ({
                      value: item.id,
                      label: item.name,
                    })),
                  ]}
                  value={effectiveLocation}
                  onValueChange={(value) => setLocation(value ?? "all")}
                >
                  <SelectTrigger id="staff-food-report-location">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="all">Alle lokationer</SelectItem>
                      {locations.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              )}
            </Field>
          )}
        </CardContent>
      </Card>

      {!rangeValid ? (
        <Alert variant="destructive">
          <AlertTitle>Ugyldig periode</AlertTitle>
          <AlertDescription>
            Fra-dato skal være før eller samme dag som til-dato, og perioden
            må højst være ét år.
          </AlertDescription>
        </Alert>
      ) : missingOnly ? (
        <>
          {streakCard}
          {missingCard}
        </>
      ) : loading ? (
        <ReportDataSkeleton />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              { label: "Udleveringer", value: report.checkouts },
              { label: "Medarbejdere", value: report.employees.length },
              { label: "Produkter", value: report.quantity },
            ].map((stat) => (
              <Card key={stat.label} size="sm">
                <CardHeader>
                  <CardDescription>{stat.label}</CardDescription>
                  <CardTitle appearance="hero">
                    {formatNumber(stat.value)}
                  </CardTitle>
                </CardHeader>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Pr. medarbejder</CardTitle>
            </CardHeader>
            <CardContent>
              {report.employees.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Medarbejder</TableHead>
                      <TableHead className="text-right">Udleveringer</TableHead>
                      <TableHead className="text-right">Produkter</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.employees.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{row.name}</TableCell>
                        <TableCell className="text-right">
                          {row.checkouts}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatNumber(row.quantity)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <UtensilsIcon />
                    </EmptyMedia>
                    <EmptyTitle>Ingen Staff food i perioden</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              )}
            </CardContent>
          </Card>

          {report.products.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Pr. produkt</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Produkt</TableHead>
                      <TableHead>Kategori</TableHead>
                      <TableHead className="text-right">Antal</TableHead>
                      <TableHead>Enhed</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.products.map((row) => (
                      <TableRow key={row.key}>
                        <TableCell>{row.name}</TableCell>
                        <TableCell>{row.category}</TableCell>
                        <TableCell className="text-right">
                          {formatNumber(row.quantity)}
                        </TableCell>
                        <TableCell>{row.unit}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ) : null}

          {missingCard}
        </>
      )}
      {missingOnly ? <ManagerNavigation /> : <StaffFoodNavigation />}
    </section>
  );
}
