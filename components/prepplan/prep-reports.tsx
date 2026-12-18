"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { ClipboardListIcon } from "lucide-react";
import { useState } from "react";
import { AppBottomBar } from "@/components/app-bottom-bar";
import { ReceiptLines } from "@/components/goods-receipts/receipt-lines";
import { RowsSkeleton } from "@/components/page-skeletons";
import { PrepPlanNav } from "@/components/prepplan/prep-plan";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dateTimeFormatter, parseDateKey } from "@/lib/date";

const HOUR_MS = 60 * 60 * 1_000;

const dayFormatter = dateTimeFormatter("da-DK", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

function formatDay(date: string) {
  const label = dayFormatter.format(parseDateKey(date));
  return label.charAt(0).toLocaleUpperCase("da") + label.slice(1);
}

// Delivered internal orders and what differed from them, to follow up on missing Produkter.
export function PrepReports() {
  const [locationId, setLocationId] = useState<Id<"locations"> | null>(null);
  const [now] = useState(() => Math.floor(Date.now() / HOUR_MS) * HOUR_MS);
  const data = useQuery(api.prepPlans.reports, {
    ...(locationId ? { locationId } : {}),
    now,
  });

  const bottomBar = (
    <AppBottomBar>
      <div className="mx-auto flex w-full max-w-(--container-page) flex-col gap-3">
        <PrepPlanNav view="reports" />
      </div>
    </AppBottomBar>
  );

  if (data === undefined) return <RowsSkeleton />;
  if (!data || !data.days.length) {
    return (
      <>
        {data && data.suppliers.length > 1 ? (
          <SupplierSelect
            suppliers={data.suppliers}
            value={data.locationId}
            onChange={setLocationId}
          />
        ) : null}
        <Empty appearance="outlined" className="min-h-80">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ClipboardListIcon />
            </EmptyMedia>
            <EmptyTitle>Ingen leveringer</EmptyTitle>
            <EmptyDescription>
              Leverede bestillinger fra de seneste 14 dage vises her.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
        {bottomBar}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {data.suppliers.length > 1 ? (
        <SupplierSelect
          suppliers={data.suppliers}
          value={data.locationId}
          onChange={setLocationId}
        />
      ) : null}
      {data.truncated ? (
        <Alert>
          <AlertTitle>Ikke alle leveringer vises</AlertTitle>
          <AlertDescription>
            Listen viser de nyeste leveringer fra de seneste 14 dage.
          </AlertDescription>
        </Alert>
      ) : null}
      {data.days.map((day) => {
        const missing = day.deliveries.filter(
          (delivery) => delivery.lines.length,
        ).length;
        return (
          <section key={day.date} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 className="text-lg font-semibold tracking-tight">
                {formatDay(day.date)}
              </h2>
              <span className="text-sm text-muted-foreground">
                {day.deliveries.length}{" "}
                {day.deliveries.length === 1 ? "levering" : "leveringer"}
                {missing ? ` · ${missing} med mangler` : ""}
              </span>
            </div>
            <Card>
              <CardContent>
                <div className="flex flex-col divide-y">
                  {day.deliveries.map((delivery) => (
                    <div
                      key={delivery.transferId}
                      className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-medium wrap-anywhere">
                          {delivery.locationName}
                        </h3>
                        {delivery.lines.length ? (
                          <Badge variant="destructive">
                            {delivery.lines.length}{" "}
                            {delivery.lines.length === 1
                              ? "afvigelse"
                              : "afvigelser"}
                          </Badge>
                        ) : (
                          <Badge variant="secondary">Alt leveret</Badge>
                        )}
                        {delivery.received ? null : (
                          <Badge variant="outline">Ikke modtaget endnu</Badge>
                        )}
                      </div>
                      {delivery.receiptComment ? (
                        <p className="text-sm whitespace-pre-line text-muted-foreground wrap-anywhere">
                          Kommentar fra modtager: {delivery.receiptComment}
                        </p>
                      ) : null}
                      {delivery.lines.length ? (
                        <ReceiptLines lines={delivery.lines} />
                      ) : null}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </section>
        );
      })}
      {bottomBar}
    </div>
  );
}

function SupplierSelect({
  suppliers,
  value,
  onChange,
}: {
  suppliers: { locationId: Id<"locations">; locationName: string }[];
  value: Id<"locations">;
  onChange: (value: Id<"locations">) => void;
}) {
  return (
    <Select
      items={suppliers.map((row) => ({
        value: row.locationId,
        label: row.locationName,
      }))}
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
    >
      <SelectTrigger
        aria-label="Leverende lokation"
        className="h-11! w-full sm:w-56"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {suppliers.map((row) => (
            <SelectItem key={row.locationId} value={row.locationId}>
              {row.locationName}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
