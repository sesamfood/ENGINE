"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { addDays, dateKey, dateTimeFormatter, DEFAULT_TIME_ZONE, zonedStart } from "@/lib/date";
import { getUserErrorMessage } from "@/lib/user-errors";

const dateFormatter = dateTimeFormatter("da-DK", { dateStyle: "medium", timeZone: DEFAULT_TIME_ZONE });
const dateTimeFormat = dateTimeFormatter("da-DK", { dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIME_ZONE });

export function StockRecalculation() {
  const locations = useQuery(api.onlinePosStock.getRecalculationStatus, {});
  const request = useMutation(api.onlinePosStock.requestRecalculation);
  const [today] = useState(() => dateKey(Date.now(), DEFAULT_TIME_ZONE));
  const [from, setFrom] = useState(() => addDays(today, -30));
  const [location, setLocation] = useState("all");
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!locations) return null;

  let fromAt = Number.NaN;
  try {
    fromAt = zonedStart(from, DEFAULT_TIME_ZONE);
  } catch {
    // An incomplete date keeps the button disabled.
  }
  const fromValid = Number.isFinite(fromAt) && from <= today && from >= addDays(today, -399);
  const selectedLocation = locations.find((item) => item.id === location);
  const scopeLabel = selectedLocation ? selectedLocation.name : "alle lokationer";

  async function recalculate() {
    setSaving(true);
    try {
      const count = await request({
        from: fromAt,
        ...(selectedLocation ? { locationId: selectedLocation.id as Id<"locations"> } : {}),
      });
      toast.success(
        count === 1
          ? "Genberegningen er startet for 1 lokation"
          : `Genberegningen er startet for ${count} lokationer`,
      );
      setConfirming(false);
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Genberegningen kunne ikke startes. Prøv igen."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <div className="flex items-center gap-1">
          <CardTitle>Genberegn lagerfradrag</CardTitle>
          <HelpTooltip
            label="Genberegn lagerfradrag"
            content="Brug det efter ændringer i produktkoblinger eller opskrifter. Salg trækkes igen fra lageret med de nuværende koblinger. Lageret ændres kun for salg efter hvert produkts seneste Count."
          />
        </div>
        <CardDescription>
          Træk salg fra lageret igen fra en valgt dato. Optalte mængder i Counts ændres ikke.
        </CardDescription>
      </CardHeader>
      <CardContent appearance="stacked" className="flex flex-col">
        {locations.length === 0 ? (
          <Alert>
            <AlertTitle>Ingen lokationer med lagersynkronisering</AlertTitle>
            <AlertDescription>Forbind en lokation til OnlinePOS for at genberegne lagerfradraget.</AlertDescription>
          </Alert>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-(--grid-cols-connection) sm:items-end">
              <Field>
                <FieldLabel htmlFor="stock-recalculation-location">Lokation</FieldLabel>
                <Select
                  items={[
                    { value: "all", label: "Alle lokationer" },
                    ...locations.map((item) => ({ value: item.id, label: item.name })),
                  ]}
                  value={selectedLocation ? location : "all"}
                  onValueChange={(value) => setLocation(value ?? "all")}
                >
                  <SelectTrigger id="stock-recalculation-location" className="h-11 w-full">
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
              </Field>
              <Field data-invalid={!fromValid}>
                <FieldLabel htmlFor="stock-recalculation-from">Fra dato</FieldLabel>
                <DatePicker
                  id="stock-recalculation-from"
                  value={from}
                  aria-invalid={!fromValid}
                  onValueChange={setFrom}
                />
              </Field>
              <Button type="button" disabled={!fromValid} onClick={() => setConfirming(true)}>
                <RefreshCwIcon data-icon="inline-start" />
                Genberegn
              </Button>
            </div>
            {!fromValid ? (
              <p className="text-sm text-destructive">Vælg en dato fra de seneste 400 dage, der ikke ligger i fremtiden.</p>
            ) : null}
            <ul className="flex flex-col divide-y rounded-lg border">
              {locations.map((item) => {
                const recalculation = item.recalculation;
                const failed = item.state === "error";
                const running = !failed && recalculation !== null && recalculation.completedAt === null;
                return (
                  <li key={item.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {recalculation === null
                          ? "Ikke genberegnet"
                          : recalculation.completedAt === null
                            ? `Genberegner fra ${dateFormatter.format(recalculation.from)}`
                            : `Genberegnet fra ${dateFormatter.format(recalculation.from)} · ${dateTimeFormat.format(recalculation.completedAt)}`}
                      </p>
                      {recalculation?.skippedCounts ? (
                        <p className="text-sm text-destructive">
                          Svind kunne ikke genberegnes for {recalculation.skippedCounts}{" "}
                          {recalculation.skippedCounts === 1 ? "Count" : "Counts"}, fordi salgsdata manglede eller var for store.
                        </p>
                      ) : null}
                      {failed && item.lastError ? (
                        <p className="text-sm text-destructive">{item.lastError}</p>
                      ) : null}
                    </div>
                    {running ? (
                      <Badge variant="secondary">
                        <Spinner data-icon="inline-start" />
                        I gang
                      </Badge>
                    ) : failed ? (
                      <Badge variant="destructive">Fejl</Badge>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </CardContent>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Genberegn lagerfradrag?</AlertDialogTitle>
            <AlertDialogDescription>
              Salg fra {fromValid ? dateFormatter.format(fromAt) : "den valgte dato"} trækkes igen fra lageret for {scopeLabel}.
              Optalte mængder i Counts ændres ikke, men svind for Counts i perioden beregnes igen.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Annullér</AlertDialogCancel>
            <AlertDialogAction type="button" disabled={saving} onClick={() => void recalculate()}>
              {saving ? <Spinner data-icon="inline-start" /> : null}
              Genberegn
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
