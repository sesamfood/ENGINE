"use client";

import { CheckCircle2Icon, ClipboardListIcon, LockIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { useKiosk, usePermission } from "@/components/app-shell";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldLabel } from "@/components/ui/field";
import { LocationField } from "@/components/location-field";
import type { Id } from "@/convex/_generated/dataModel";
import { OpenScheduledCount } from "@/components/count/open-scheduled-count";
import { useCountState } from "@/components/count/count-state-provider";
import { setCountLocation } from "@/lib/count-prefs";
import { dateTimeFormatter } from "@/lib/date";

const periodFormatter = new Intl.DateTimeFormat("da-DK", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const dateFormatter = new Intl.DateTimeFormat("da-DK", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function formatPeriod(periodKey: string) {
  const [year, month, day] = periodKey.split("-").map(Number);
  if (day) {
    return dateFormatter.format(Date.UTC(year, month - 1, day));
  }
  return periodFormatter.format(Date.UTC(year, month - 1, 15));
}

function CountHeaderControls({
  locationId,
  locations,
  organizationId,
  periodLabel,
  isLocked,
  lockedName,
}: {
  locationId: Id<"locations"> | null;
  locations: Array<{ id: Id<"locations">; name: string }> | undefined;
  organizationId: string | undefined;
  periodLabel: string | undefined;
  isLocked: boolean;
  lockedName?: string | null;
}) {
  return (
    <div className="grid gap-5 sm:grid-cols-(--grid-cols-page-header) sm:items-center">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <PageTitle>
            Count
          </PageTitle>
          {periodLabel ? (
            <p className="text-lg capitalize text-muted-foreground">
              {periodLabel}
            </p>
          ) : null}
        </div>
      </div>

      <Field>
        <FieldLabel htmlFor="count-location" className="sr-only">Lokation</FieldLabel>
        <LocationField
          id="count-location"
          locations={locations}
          value={locationId}
          locked={isLocked}
          lockedName={lockedName}
          onValueChange={(value) => {
            if (organizationId) setCountLocation(organizationId, value);
          }}
        />
      </Field>
    </div>
  );
}

export function CountHeader() {
  const pathname = usePathname();
  const { organizationId, locations, isLocked, lockedName, locationId, state } =
    useCountState();

  const kiosk = useKiosk();
  const canManage = usePermission("count.manage");
  const canOpenEarly =
    canManage && !kiosk?.kioskModeEnabled && state?.canOpenEarly;
  const submitted = state?.count?.status === "submitted";
  const statusDescription = state?.count?.submittedAt
    ? `Registreret ${dateTimeFormatter("da-DK", { dateStyle: "short", timeStyle: "short", timeZone: state.timeZone }).format(state.count.submittedAt)}${state.count.submittedByName ? ` af ${state.count.submittedByName}` : ""}.`
    : "Denne Count kan ikke ændres.";
  return (
    <div className="flex flex-col gap-6">
      <AppPageHeader>
        <CountHeaderControls
          locationId={locationId}
          locations={locations}
          organizationId={organizationId}
          periodLabel={
            state
              ? state.adHoc
                ? "Ekstra Count"
                : formatPeriod(state.periodKey)
              : undefined
          }
          isLocked={isLocked}
          lockedName={lockedName}
        />
      </AppPageHeader>

      {pathname === "/count" && state?.adHoc && !submitted ? (
        <Alert>
          <ClipboardListIcon />
          <AlertTitle>Ekstra Count er åben</AlertTitle>
          <AlertDescription>
            Lageret opdateres for de produkter, du tæller, når Count
            registreres. Den planlagte Count påvirkes ikke.
          </AlertDescription>
        </Alert>
      ) : null}

      {pathname === "/count" && submitted ? (
        <Alert>
          <CheckCircle2Icon />
          <AlertTitle>Count er registreret</AlertTitle>
          <AlertDescription>{statusDescription}</AlertDescription>
        </Alert>
      ) : null}

      {pathname === "/count" && canOpenEarly && !submitted ? (
        <Alert>
          <LockIcon />
          <AlertTitle>Count-vinduet er lukket</AlertTitle>
          <AlertDescription>
            Count åbner{" "}
            {dateTimeFormatter("da-DK", {
              dateStyle: "short",
              timeStyle: "short",
              timeZone: state.timeZone,
            }).format(state.opensAt)}
            .
          </AlertDescription>
        </Alert>
      ) : null}

      {pathname === "/count" && canOpenEarly && locationId ? (
        <OpenScheduledCount
          key={`${locationId}:${state.periodKey}:${submitted}`}
          locationId={locationId}
          periodKey={state.periodKey}
          periodLabel={formatPeriod(state.periodKey)}
          replacesRegistered={submitted}
        />
      ) : null}
    </div>
  );
}
