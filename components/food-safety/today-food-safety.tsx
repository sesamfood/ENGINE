"use client";

import { CheckCircle2Icon } from "lucide-react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import {
  AlertTriangleIcon,
  ClipboardCheckIcon,
  Clock3Icon,
  PlayCircleIcon,
} from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  useKiosk,
  useLocationAccess,
  usePermission,
} from "@/components/app-shell";
import { LocationField } from "@/components/location-field";
import { Badge } from "@/components/ui/badge";
import { FoodSafetyStatusBadge } from "./food-safety-results";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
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
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { CardSkeleton, FieldSkeleton, RowsSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { foodSafetyControlTypeLabels } from "@/lib/food-safety";
import { useFoodSafetyNow } from "./use-food-safety-now";
import { NewFoodSafetyTemplateButton } from "@/components/organization/food-safety-templates";

type TodayResult = NonNullable<
  ReturnType<typeof useQuery<typeof api.foodSafety.listToday>>
>;
type PlanItem = TodayResult["items"][number];

function timeLabel(item: PlanItem, timeZone: string) {
  const format = (timestamp: number) =>
    new Intl.DateTimeFormat("da-DK", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(timestamp);
  return item.startsAt === null
    ? `Inden kl. ${format(item.dueAt)}`
    : `Kl. ${format(item.startsAt)}–${format(item.dueAt)}`;
}

function CheckRow({
  item,
  locationId,
  timeZone,
  now,
  showDate,
}: {
  item: PlanItem;
  locationId: Id<"locations">;
  timeZone: string;
  now: number;
  showDate?: boolean;
}) {
  const overdue = item.status === "notCompleted" && now > item.dueAt;
  return (
    <Button
      variant="outline"
      nativeButton={false}
      render={
        <Link
          href={`/food-safety/check/${item.templateId}?${new URLSearchParams({ locationId, date: item.dueDateKey })}`}
        />
      }
      className="flex h-auto min-h-16 w-full items-center justify-start gap-3 p-3 text-left"
    >
      <Avatar size="lg" appearance="rounded">
        {item.imageUrl ? (
          <AvatarImage src={item.imageUrl} alt="" appearance="rounded" />
        ) : null}
        <AvatarFallback appearance="rounded">
          {item.videoUrl ? <PlayCircleIcon /> : <ClipboardCheckIcon />}
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1">
        <span className="block whitespace-normal break-words font-medium">
          {item.name}
        </span>
        <span className="block whitespace-normal text-sm text-muted-foreground">
          {foodSafetyControlTypeLabels[item.controlType]} ·{" "}
          {showDate ? `${new Intl.DateTimeFormat("da-DK", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${item.dueDateKey}T12:00:00Z`))} · ` : null}
          {timeLabel(item, timeZone)}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <FoodSafetyStatusBadge status={item.status} />
        {overdue ? (
          <span className="text-xs font-medium text-destructive">
            Overskredet
          </span>
        ) : null}
      </span>
    </Button>
  );
}

function CheckSection({
  title,
  items,
  locationId,
  timeZone,
  now,
  icon,
  showDates,
  action,
}: {
  title: string;
  items: PlanItem[];
  locationId: Id<"locations">;
  timeZone: string;
  now: number;
  icon: React.ReactNode;
  showDates?: boolean;
  action?: React.ReactNode;
}) {
  if (!items.length) return null;
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground [&_svg]:size-4">{icon}</span>
          <CardTitle>
            <h3>{title}</h3>
          </CardTitle>
          <Badge variant="secondary">{items.length}</Badge>
        </div>
        {action ? <CardAction>{action}</CardAction> : null}
      </CardHeader>
      <CardContent appearance="dense" className="flex flex-col">
        {items.map((item) => (
          <CheckRow
            key={`${item.templateId}-${item.dueDateKey}`}
            item={item}
            timeZone={timeZone}
            now={now}
            locationId={locationId}
            showDate={showDates}
          />
        ))}
      </CardContent>
    </Card>
  );
}

function ClearBacklogButton({
  locationId,
  count,
}: {
  locationId: Id<"locations">;
  count: number;
}) {
  const clearBacklog = useMutation(api.foodSafety.clearBacklog);
  const [open, setOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  async function clear() {
    setIsClearing(true);
    try {
      await clearBacklog({ locationId });
      toast.success("Manglende kontroller fra tidligere dage er ryddet");
      setOpen(false);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Kontrollerne kunne ikke ryddes",
      );
    } finally {
      setIsClearing(false);
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Ryd
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!isClearing) setOpen(next);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ryd manglende kontroller?</AlertDialogTitle>
            <AlertDialogDescription>
              {count === 1 ? "1 manglende kontrol" : `${count} manglende kontroller`}{" "}
              fra tidligere dage fjernes fra listen, og de kan ikke længere
              udføres herfra. De vises stadig som manglende i oversigten og
              kontroldokumentationen.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isClearing}>Annullér</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isClearing}
              onClick={clear}
            >
              {isClearing ? <Spinner data-icon="inline-start" /> : null}
              Ryd
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function TodayFoodSafety() {
  const initialLocationId = useSearchParams().get("locationId");
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const kiosk = useKiosk();
  const canManage = usePermission("foodSafety.manage") && !kiosk?.kioskModeEnabled;
  const canClearBacklog =
    usePermission("foodSafety.clearBacklog") && !kiosk?.kioskModeEnabled;
  const [selectedLocation, setSelectedLocation] = useState<string | null>(
    initialLocationId,
  );
  const locationId =
    lockedId ??
    locations?.find((location) => location.id === selectedLocation)?.id ??
    locations?.[0]?.id ??
    null;
  const now = useFoodSafetyNow(locationId ?? "");
  const dateContext = useQuery(
    api.foodSafety.getTodayDateContext,
    locationId ? { locationId, now } : "skip",
  );
  const result = useQuery(
    api.foodSafety.listToday,
    locationId && dateContext
      ? { locationId, dateKey: dateContext.todayDateKey }
      : "skip",
  );

  if (
    locations === undefined ||
    (locationId && (dateContext === undefined || result === undefined))
  )
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-1">
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-5 w-56" />
          </div>
          <FieldSkeleton className="sm:max-w-xs" />
        </div>
        <CardSkeleton>
          <RowsSkeleton rows={2} />
        </CardSkeleton>
        <CardSkeleton>
          <RowsSkeleton rows={4} />
        </CardSkeleton>
      </div>
    );
  if (!locations.length || !locationId)
    return (
      <Empty appearance="outlined" className="min-h-72">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ClipboardCheckIcon />
          </EmptyMedia>
          <EmptyTitle>Ingen lokationer</EmptyTitle>
          <EmptyDescription>
            Opret en lokation, før kontroller kan registreres.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  if (!result) return null;

  const pending = result.items.filter((item) => item.status === "notCompleted");
  const deviations = result.items.filter(
    (item) => item.entry?.followUp === "open",
  );
  const done = result.items.filter(
    (item) => item.status !== "notCompleted" && item.entry?.followUp !== "open",
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Opgaver</h2>
          <p className="text-sm text-muted-foreground">
            {new Intl.DateTimeFormat("da-DK", {
              dateStyle: "long",
              timeZone: "UTC",
            }).format(new Date(`${result.dateKey}T12:00:00Z`))}{" "}
            · {result.items.length} planlagte kontroller
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        {canManage ? <NewFoodSafetyTemplateButton /> : null}
        {!kiosk?.kioskModeEnabled ? (
          <Field className="sm:max-w-xs">
            <FieldLabel htmlFor="food-safety-location">Lokation</FieldLabel>
            <LocationField
              id="food-safety-location"
              locations={locations}
              value={locationId}
              locked={isLocked}
              lockedName={lockedName}
              onValueChange={setSelectedLocation}
            />
          </Field>
        ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <CheckSection
          title="Mangler"
          items={pending}
          timeZone={result.timeZone}
          now={now}
          icon={<Clock3Icon />}
          locationId={locationId}
        />
        <CheckSection
          title="Afvigelser"
          items={deviations}
          timeZone={result.timeZone}
          now={now}
          icon={<AlertTriangleIcon />}
          locationId={locationId}
        />
        {result.backlog.length ? (
          <CheckSection
            title="Manglende fra tidligere dage"
            items={result.backlog}
            showDates
            action={
              canClearBacklog ? (
                <ClearBacklogButton
                  locationId={locationId}
                  count={result.backlog.length}
                />
              ) : null
            }
            timeZone={result.timeZone}
            now={now}
            icon={<AlertTriangleIcon />}
            locationId={locationId}
          />
        ) : null}
        <CheckSection
          title="Udført i dag"
          items={done}
          timeZone={result.timeZone}
          now={now}
          icon={<CheckCircle2Icon />}
          locationId={locationId}
        />
        {!pending.length &&
        !deviations.length &&
        !done.length &&
        !result.backlog.length ? (
          <Empty appearance="outlined" className="min-h-72">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ClipboardCheckIcon />
              </EmptyMedia>
              <EmptyTitle>Ingen kontroller planlagt i dag</EmptyTitle>
              <EmptyDescription>
                Der er ingen aktive kontroller for denne lokation.
                {canManage ? (
                  <>
                    {" "}
                    <Link
                      href="/administration/food-safety"
                      className="font-medium underline underline-offset-4"
                    >
                      Administrér kontroller
                    </Link>
                  </>
                ) : null}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        {result.truncated ? (
          <p className="text-sm text-muted-foreground">
            Listen er for lang. Vælg en kortere periode, eller kontakt en bruger
            med rollen Administrator.
          </p>
        ) : null}
      </div>
    </div>
  );
}
