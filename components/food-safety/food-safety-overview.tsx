"use client";

import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import { ClipboardCheckIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { DatePicker } from "@/components/date-picker";
import { useLocationAccess } from "@/components/app-shell";
import { LocationField } from "@/components/location-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { FoodSafetyStatusBadge } from "./food-safety-results";
import { inclusiveDateRangeDays as rangeDays } from "@/lib/date";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { HelpTooltip } from "@/components/ui/help-tooltip";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FieldSkeleton, TableSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  addDateKey,
  foodSafetyControlTypeLabels,
  type FoodSafetyControlType,
  type FoodSafetyStatus,
} from "@/lib/food-safety";
import { cn } from "@/lib/utils";
import { FoodSafetyRecord } from "./food-safety-record";
import { useFoodSafetyNow } from "./use-food-safety-now";
import { useIsMobile } from "@/hooks/use-mobile";

type PlanResult = NonNullable<
  ReturnType<typeof useQuery<typeof api.foodSafety.listFoodSafetyPlan>>
>;
type EntriesResult = NonNullable<
  ReturnType<typeof useQuery<typeof api.foodSafety.listFoodSafetyEntries>>
>;
type Row = PlanResult["rows"][number] | EntriesResult["page"][number];
const emptyRows: Row[] = [];

const dateFormatter = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const timeFormatters = new Map<string, Intl.DateTimeFormat>();

function formatDate(key: string) {
  return dateFormatter.format(new Date(`${key}T12:00:00Z`));
}

function formatTime(timestamp: number, timeZone: string) {
  let formatter = timeFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("da-DK", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    });
    timeFormatters.set(timeZone, formatter);
  }
  return formatter.format(timestamp);
}

function isOverdue(row: Row, now: number) {
  return row.status === "notCompleted" && now > row.dueAt;
}

function RowContent({
  row,
  now,
  onOpen,
}: {
  row: Row;
  now: number;
  onOpen: () => void;
}) {
  return (
    <div
      role={row.entry ? "button" : undefined}
      tabIndex={row.entry ? 0 : undefined}
      className={cn(
        "flex min-h-16 items-center gap-3 rounded-lg border p-3 text-left",
        row.entry &&
          "cursor-pointer hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        row.entry?.followUp === "open" && "border-l-4 border-l-destructive",
      )}
      onClick={() => row.entry && onOpen()}
      onKeyDown={(event) => {
        if (row.entry && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="min-w-0 flex-1">
        <p className="break-words font-medium">{row.name}</p>
        <p className="text-sm text-muted-foreground">
          {formatDate(row.dueDateKey)} · {formatTime(row.dueAt, row.timeZone)}
        </p>
        <p className="text-sm text-muted-foreground">
          {row.locationName} · {foodSafetyControlTypeLabels[row.controlType]}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <FoodSafetyStatusBadge status={row.status} />
        {isOverdue(row, now) ? (
          <span className="text-xs font-medium text-destructive">
            Overskredet
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function FoodSafetyOverview() {
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const [selectedLocation, setSelectedLocation] =
    useState<Id<"locations"> | null>(lockedId);
  const [manualRange, setManualRange] = useState<{
    locationId: Id<"locations">;
    from: string;
    to: string;
  } | null>(null);
  const [controlType, setControlType] = useState<FoodSafetyControlType | "">("");
  const [status, setStatus] = useState<FoodSafetyStatus | "">("");
  const [performedBy, setPerformedBy] = useState("");
  const [selectedEntryId, setSelectedEntryId] =
    useState<Id<"foodSafetyEntries"> | null>(null);
  const locationId = lockedId ?? selectedLocation ?? locations?.[0]?.id ?? null;
  const now = useFoodSafetyNow(locationId ?? "");
  const isMobile = useIsMobile();
  const dateContext = useQuery(
    api.foodSafetyOverview.getOverviewDateContext,
    locationId ? { locationId, now } : "skip",
  );
  const activeManualRange =
    manualRange?.locationId === locationId ? manualRange : null;
  const toDateKey = activeManualRange?.to ?? dateContext?.todayDateKey ?? "";
  const fromDateKey =
    activeManualRange?.from ??
    (dateContext ? addDateKey(dateContext.todayDateKey, -7) : "");
  const days = rangeDays(fromDateKey, toDateKey);
  const rangeValid = Number.isFinite(days) && days >= 1 && days <= 92;
  const isEntryStatus = Boolean(status && status !== "notCompleted");
  const commonArgs =
    locationId && rangeValid
      ? {
          fromDateKey,
          toDateKey,
          locationId,
          ...(controlType ? { controlType } : {}),
          ...(performedBy.trim() ? { performedBy: performedBy.trim() } : {}),
        }
      : null;
  const planArgs =
    commonArgs && !isEntryStatus
      ? {
          ...commonArgs,
          ...(status === "notCompleted"
            ? { status: "notCompleted" as const }
            : {}),
        }
      : "skip";
  const entryArgs =
    commonArgs && isEntryStatus
      ? {
          ...commonArgs,
          status: status as "completed" | "approved" | "deviation",
        }
      : "skip";
  const paginated = usePaginatedQuery(
    api.foodSafety.listFoodSafetyEntries,
    entryArgs,
    { initialNumItems: 50 },
  );
  const plan = useQuery(api.foodSafety.listFoodSafetyPlan, planArgs);
  const rows = (isEntryStatus ? paginated.results : plan?.rows) ?? emptyRows;
  const performerOptions = useMemo(
    () => [
      ...new Map(
        rows
          .filter((row) => row.entry)
          .map((row) => [row.entry!.performedBy, row.entry!.performedByName]),
      ).entries(),
    ],
    [rows],
  );
  const loading =
    locations === undefined ||
    Boolean(locationId && rangeValid && dateContext === undefined) ||
    (isEntryStatus
      ? paginated.status === "LoadingFirstPage"
      : planArgs !== "skip" && plan === undefined);

  function updateRange(next: Partial<{ from: string; to: string }>) {
    if (!locationId) return;
    setManualRange({
      locationId,
      from: next.from ?? fromDateKey,
      to: next.to ?? toDateKey,
    });
  }

  if (loading)
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-7 w-24" />
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <FieldSkeleton key={index} />
          ))}
        </div>
        <TableSkeleton />
      </div>
    );
  if (!locations?.length || !locationId)
    return (
      <Empty appearance="outlined" className="min-h-72">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ClipboardCheckIcon />
          </EmptyMedia>
          <EmptyTitle>Ingen lokationer</EmptyTitle>
          <EmptyDescription>
            Opret en lokation, før oversigten kan vises.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <div className="flex flex-col gap-6">
      <h2 className="text-lg font-semibold">Oversigt</h2>
      <FieldGroup appearance="standard" className="grid sm:grid-cols-2 xl:grid-cols-3">
        {!isLocked ? (
          <Field>
            <FieldLabel htmlFor="own-overview-location">Lokation</FieldLabel>
            <LocationField
              id="own-overview-location"
              locations={locations}
              value={locationId}
              locked={isLocked}
              lockedName={lockedName}
              onValueChange={(value) =>
                setSelectedLocation(value as Id<"locations">)
              }
            />
          </Field>
        ) : null}
        <Field data-invalid={!rangeValid}>
          <FieldLabel htmlFor="own-overview-from">Fra dato</FieldLabel>
          <DatePicker
            id="own-overview-from"
            aria-invalid={!rangeValid}
            value={fromDateKey}
            onValueChange={(value) => updateRange({ from: value })}
          />
        </Field>
        <Field data-invalid={!rangeValid}>
          <FieldLabel htmlFor="own-overview-to">Til dato</FieldLabel>
          <DatePicker
            id="own-overview-to"
            aria-invalid={!rangeValid}
            value={toDateKey}
            onValueChange={(value) => updateRange({ to: value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="own-overview-type">Kontroltype</FieldLabel>
          <Select
            items={[
              { value: "", label: "Alle kontroltyper" },
              ...Object.entries(foodSafetyControlTypeLabels).map(
                ([value, label]) => ({ value, label }),
              ),
            ]}
            value={controlType}
            onValueChange={(value) =>
              setControlType((value ?? "") as FoodSafetyControlType | "")
            }
          >
            <SelectTrigger id="own-overview-type" className="min-h-11 w-full">
              <SelectValue placeholder="Alle kontroltyper" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="">Alle kontroltyper</SelectItem>
                {Object.entries(foodSafetyControlTypeLabels).map(
                  ([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ),
                )}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <div className="flex items-center gap-1">
            <FieldLabel htmlFor="own-overview-status">Status</FieldLabel>
            <span className="flex h-0 items-center">
              <HelpTooltip
                label="Statusfilter"
                content="Afvigelse viser alle registreringer med en afvigelse, også når de senere er godkendt."
              />
            </span>
          </div>
          <Select
            items={[
              { value: "", label: "Alle statusser" },
              { value: "notCompleted", label: "Ikke udført" },
              { value: "completed", label: "Udført" },
              { value: "approved", label: "Godkendt" },
              { value: "deviation", label: "Afvigelse" },
            ]}
            value={status}
            onValueChange={(value) =>
              setStatus((value ?? "") as FoodSafetyStatus | "")
            }
          >
            <SelectTrigger id="own-overview-status" className="min-h-11 w-full">
              <SelectValue placeholder="Alle statusser" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="">Alle statusser</SelectItem>
                <SelectItem value="notCompleted">Ikke udført</SelectItem>
                <SelectItem value="completed">Udført</SelectItem>
                <SelectItem value="approved">Godkendt</SelectItem>
                <SelectItem value="deviation">Afvigelse</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <div className="flex items-center gap-1">
            <FieldLabel htmlFor="own-overview-performed-by">
              Ansvarlig bruger
            </FieldLabel>
            <span className="flex h-0 items-center">
              <HelpTooltip
                label="Ansvarlig bruger"
                content="Filteret matcher den bruger, der udførte kontrollen. For manglende kontroller matcher det i stedet den ansvarlige rolle."
              />
            </span>
          </div>
          <Select
            items={[
              { value: "", label: "Alle brugere" },
              ...performerOptions.map(([value, label]) => ({ value, label })),
            ]}
            value={performedBy}
            onValueChange={(value) => setPerformedBy(value ?? "")}
          >
            <SelectTrigger
              id="own-overview-performed-by"
              className="min-h-11 w-full"
            >
              <SelectValue placeholder="Alle brugere" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="">Alle brugere</SelectItem>
                {performerOptions.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </FieldGroup>
      {!rangeValid ? (
        <Alert variant="destructive">
          <AlertTitle>Ugyldig periode</AlertTitle>
          <AlertDescription>
            Vælg en periode på mellem 1 og 92 dage.
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Kontroller · {fromDateKey ? formatDate(fromDateKey) : ""} –{" "}
          {toDateKey ? formatDate(toDateKey) : ""}
        </p>
        {rows.length ? (
          !isMobile ? (
            <div className="overflow-hidden rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Dato</TableHead>
                    <TableHead>Kontrol</TableHead>
                    <TableHead>Lokation</TableHead>
                    <TableHead>Kontroltype</TableHead>
                    <TableHead>Planlagt</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow
                      key={`${row.locationId}-${row.templateId}-${row.dueDateKey}`}
                      tabIndex={row.entry ? 0 : undefined}
                      appearance={row.entry ? "interactive" : undefined}
                      className={cn("h-14", row.entry && "cursor-pointer")}
                      onClick={() =>
                        row.entry && setSelectedEntryId(row.entry.id)
                      }
                      onKeyDown={(event) => {
                        if (
                          row.entry &&
                          (event.key === "Enter" || event.key === " ")
                        ) {
                          event.preventDefault();
                          setSelectedEntryId(row.entry.id);
                        }
                      }}
                    >
                      <TableCell>{formatDate(row.dueDateKey)}</TableCell>
                      <TableCell appearance="label">{row.name}</TableCell>
                      <TableCell>{row.locationName}</TableCell>
                      <TableCell>
                        {foodSafetyControlTypeLabels[row.controlType]}
                      </TableCell>
                      <TableCell>
                        {formatTime(row.dueAt, row.timeZone)}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <FoodSafetyStatusBadge status={row.status} />
                          {isOverdue(row, now) ? (
                            <span className="text-xs font-medium text-destructive">
                              Overskredet
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {rows.map((row) => (
                <RowContent
                  key={`${row.locationId}-${row.templateId}-${row.dueDateKey}`}
                  row={row}
                  now={now}
                  onOpen={() => row.entry && setSelectedEntryId(row.entry.id)}
                />
              ))}
            </div>
          )
        ) : (
          <Empty appearance="outlined" className="min-h-72">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ClipboardCheckIcon />
              </EmptyMedia>
              <EmptyTitle>Ingen kontroller matcher filtrene</EmptyTitle>
              <EmptyDescription>
                Prøv en anden periode eller andre filtre.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {!isEntryStatus && plan?.truncated ? (
          <p className="text-sm text-muted-foreground">
            Listen er begrænset til 2.000 rækker. Vælg en kortere periode.
          </p>
        ) : null}
        {isEntryStatus && paginated.status === "CanLoadMore" ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 self-start"
            onClick={() => paginated.loadMore(50)}
          >
            Vis flere
          </Button>
        ) : null}
      </div>
      <Dialog
        open={Boolean(selectedEntryId)}
        onOpenChange={(open) => !open && setSelectedEntryId(null)}
      >
        <DialogContent className="max-h-(--spacing-dialog-tall) overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="sr-only">Kontroldetaljer</DialogTitle>
            <DialogDescription className="sr-only">
              Værdier, dokumentation og ændringshistorik.
            </DialogDescription>
          </DialogHeader>
          {selectedEntryId ? (
            <FoodSafetyRecord
              entryId={selectedEntryId}
              onClose={() => setSelectedEntryId(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
