"use client";

import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import { TruckIcon } from "lucide-react";
import { useState } from "react";
import { useLocationAccess } from "@/components/app-shell";
import { DatePicker } from "@/components/date-picker";
import { ReceiptCard } from "@/components/goods-receipts/receipt-card";
import { LocationField } from "@/components/location-field";
import { CardGridSkeleton } from "@/components/page-skeletons";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  addDays,
  dateKey,
  DEFAULT_TIME_ZONE,
  inclusiveDateRangeDays,
} from "@/lib/date";

const PAGE_SIZE = 10;
const MAX_DAYS = 366;

export function FoodSafetyTraceability() {
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const [selectedLocation, setSelectedLocation] =
    useState<Id<"locations"> | null>(null);
  const [toDateKey, setToDateKey] = useState(() =>
    dateKey(Date.now(), DEFAULT_TIME_ZONE),
  );
  const [fromDateKey, setFromDateKey] = useState(() =>
    addDays(dateKey(Date.now(), DEFAULT_TIME_ZONE), -30),
  );
  const locationId = lockedId ?? selectedLocation ?? locations[0]?.id ?? null;
  const days = inclusiveDateRangeDays(fromDateKey, toDateKey);
  const rangeValid = days >= 1 && days <= MAX_DAYS;
  const { results, status, loadMore } = usePaginatedQuery(
    api.receiptApprovals.listTraceability,
    locationId && rangeValid ? { locationId, fromDateKey, toDateKey } : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Sporbarhed</h2>
        <p className="text-sm text-muted-foreground">
          Modtagne transfers og varemodtagelser med datoer, temperaturer og
          produkter.
        </p>
      </div>
      <FieldGroup
        appearance="standard"
        className="grid sm:grid-cols-2 xl:grid-cols-3"
      >
        {!isLocked ? (
          <Field>
            <FieldLabel htmlFor="traceability-location">
              Modtagende lokation
            </FieldLabel>
            <LocationField
              id="traceability-location"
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
          <FieldLabel htmlFor="traceability-from">Modtaget fra</FieldLabel>
          <DatePicker
            id="traceability-from"
            aria-invalid={!rangeValid}
            value={fromDateKey}
            onValueChange={setFromDateKey}
          />
        </Field>
        <Field data-invalid={!rangeValid}>
          <FieldLabel htmlFor="traceability-to">Modtaget til</FieldLabel>
          <DatePicker
            id="traceability-to"
            aria-invalid={!rangeValid}
            value={toDateKey}
            onValueChange={setToDateKey}
          />
        </Field>
      </FieldGroup>
      {!rangeValid ? (
        <FieldError>Vælg en periode på højst et år</FieldError>
      ) : !locationId ? (
        <Empty appearance="outlined" className="min-h-72">
          <EmptyHeader>
            <EmptyTitle>Ingen lokationer</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : status === "LoadingFirstPage" ? (
        <CardGridSkeleton count={3} />
      ) : results.length === 0 && status === "Exhausted" ? (
        <Empty appearance="outlined" className="min-h-72">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TruckIcon />
            </EmptyMedia>
            <EmptyTitle>Ingen modtagelser i perioden</EmptyTitle>
            <EmptyDescription>
              Transfers og varemodtagelser vises her, når de er modtaget under
              Varemodtagelse.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {results.map((receipt) => (
            <ReceiptCard key={receipt.id} receipt={receipt} traceability />
          ))}
          {status !== "Exhausted" ? (
            <Button
              variant="outline"
              className="min-h-11 self-center"
              disabled={status === "LoadingMore"}
              onClick={() => loadMore(PAGE_SIZE)}
            >
              {status === "LoadingMore" ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              Vis flere
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
