"use client";

import {
  closestCorners,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  ArrowRightLeftIcon,
  CheckIcon,
  ChefHatIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  ClockIcon,
  EllipsisVerticalIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PencilIcon,
  RulerIcon,
  TimerIcon,
  TriangleAlertIcon,
  TruckIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AppBottomBar } from "@/components/app-bottom-bar";
import { useKiosk, usePermission } from "@/components/app-shell";
import { RowsSkeleton } from "@/components/page-skeletons";
import {
  EditPrepDialog,
  type PrepSection,
} from "@/components/prepplan/edit-prep-dialog";
import { SectionNav } from "@/components/section-nav";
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  SortableListRow,
  sortableListInstructions,
} from "@/components/organization/sortable-list-row";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { QuantityChangedBadge } from "@/components/quantity-changed-badge";
import { QuantityInput } from "@/components/quantity-input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import { authClient } from "@/lib/auth-client";
import type { Id } from "@/convex/_generated/dataModel";
import { addDays, dateTimeFormatter, parseDateKey } from "@/lib/date";
import { stepWeekday } from "@/lib/prep-days";
import { parseQuantity } from "@/lib/quantity-input";
import { formatTemperature, parseTemperature } from "@/lib/temperature";
import { useLastDefined } from "@/lib/use-last-defined";
import { getUserErrorMessage } from "@/lib/user-errors";
import { formatStockQuantity, unitNameFor } from "@/lib/unit-system";
import { cn } from "@/lib/utils";

// Padding per sub-recipe depth; the server stops expanding at depth 4.
const INGREDIENT_INDENT = ["pl-3", "pl-8", "pl-13", "pl-18", "pl-23"];

type Plan = NonNullable<
  NonNullable<FunctionReturnType<typeof api.prepPlans.get>>["plan"]
>;
type Item = Plan["items"][number];
type Store = Item["stores"][number];
type Supplier = NonNullable<
  FunctionReturnType<typeof api.prepPlans.get>
>["suppliers"][number];

// Small scaled amounts such as 0,004 kg must not round to 0.
const quantityFormatter = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 2,
  maximumSignificantDigits: 3,
  roundingPriority: "morePrecision",
});
const dayFormatter = dateTimeFormatter("da-DK", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const timeFormatter = dateTimeFormatter("da-DK", { timeStyle: "short" });

function formatDay(date: string) {
  const label = dayFormatter.format(parseDateKey(date));
  return label.charAt(0).toLocaleUpperCase("da") + label.slice(1);
}

function quantity(value: number, unitName: string) {
  return `${quantityFormatter.format(value)} ${unitName}`.trim();
}

const HOUR_MS = 60 * 60 * 1_000;

function currentHour() {
  return Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
}

// A default-unit amount in the product's chosen unit, else the largest unit it fills.
function itemQuantity(item: Item, value: number) {
  const unit = item.units.find((row) => row.unitId === item.displayUnitId);
  if (!unit) return formatStockQuantity(value, item.unitName, item.units);
  const converted = value / unit.factorToDefault;
  return `${quantityFormatter.format(converted)} ${unitNameFor(unit, converted)}`;
}

// E.g. "3 batches à 4 kg".
function batchLabel({ count, quantity, unit }: NonNullable<Item["batch"]>) {
  return `${quantityFormatter.format(count)} ${count === 1 ? "batch" : "batches"} à ${quantityFormatter.format(quantity)} ${unitNameFor(unit, quantity)}`;
}

function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} t` : null, rest ? `${rest} min` : null]
    .filter(Boolean)
    .join(" ");
}

function itemKey(item: Item) {
  return `${item.productId}:${item.unitId}`;
}

type View = "prep" | "delivery";
type Mode = "overview" | "steps";
type LastVisit = {
  locationId?: Id<"locations">;
  date?: string;
  mode?: Mode;
  step?: number;
};
// Per device, so a tablet reopens where the prep or packing left off.
const LAST_VISIT_KEYS = {
  prep: "prepplan:last-visit",
  delivery: "prepplan:last-delivery-visit",
} satisfies Record<View, string>;

function readLastVisit(view: View): LastVisit {
  try {
    if (typeof window === "undefined") return {};
    const value: unknown = JSON.parse(
      window.localStorage.getItem(LAST_VISIT_KEYS[view]) ?? "{}",
    );
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function writeLastVisit(view: View, visit: LastVisit) {
  try {
    window.localStorage.setItem(LAST_VISIT_KEYS[view], JSON.stringify(visit));
  } catch {
    // Storage can be unavailable, e.g. in a private window.
  }
}

export function PrepPlanNav({ view }: { view: View | "reports" }) {
  return (
    <SectionNav
      label="Prepplan-sektioner"
      items={[
        {
          href: "/prepplan",
          label: "Prepplan",
          icon: ChefHatIcon,
          active: view === "prep",
        },
        {
          href: "/prepplan/delivery",
          label: "Levering",
          icon: TruckIcon,
          active: view === "delivery",
        },
        {
          href: "/prepplan/reports",
          label: "Rapporter",
          icon: ClipboardListIcon,
          active: view === "reports",
        },
      ]}
    />
  );
}

// The Prepplan page shows what to make on a prep day; the Levering page what to pack on a delivery day.
export function PrepPlan({ view }: { view: View }) {
  const router = useRouter();
  const delivery = view === "delivery";
  const [lastVisit] = useState(() => readLastVisit(view));
  const [locationId, setLocationId] = useState<Id<"locations"> | null>(
    lastVisit.locationId ?? null,
  );
  const [date, setDate] = useState<string | null>(lastVisit.date ?? null);
  const [mode, setMode] = useState<Mode>(
    lastVisit.mode === "steps" ? "steps" : "overview",
  );
  const [step, setStep] = useState(
    Number.isInteger(lastVisit.step) ? lastVisit.step! : 0,
  );
  const [restoring, setRestoring] = useState(date !== null);
  // Refreshed hourly (and on tab wake) so a kiosk left open moves to the next day after midnight.
  const [now, setNow] = useState(currentHour);
  useEffect(() => {
    let timeout: number | undefined;
    const refresh = () => setNow(currentHour());
    const scheduleNext = () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      const delay = HOUR_MS - (Date.now() % HOUR_MS) + 100;
      timeout = window.setTimeout(() => {
        refresh();
        scheduleNext();
      }, delay);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refresh();
        scheduleNext();
      }
    };
    scheduleNext();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  const live = useQuery(api.prepPlans.get, {
    view,
    ...(locationId ? { locationId } : {}),
    ...(date ? { date } : {}),
    now,
  });
  // Keep the plan on screen while a clock refresh loads.
  const data = useLastDefined(live, `${locationId}:${date}`);
  const setChecked = useMutation(api.prepPlans.setChecked);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const kiosk = useKiosk();
  const canManageTransfers = usePermission("transfers.manage");
  // Same rule as requireCatalogManager: the edit changes the shared product.
  const canEditProducts =
    usePermission("catalog.manage") && !kiosk?.kioskModeEnabled;
  const [editing, setEditing] = useState<{
    item: Item;
    section: PrepSection;
  } | null>(null);
  // Same rule as the transfer page's order tab.
  const canTransfer = kiosk?.kioskModeEnabled
    ? Boolean(kiosk.settings?.enabledPages.includes("transfers.new"))
    : canManageTransfers;
  const visited = data?.plan;
  // A restored past prep day is over, and so is a delivery with every Transfer created.
  if (restoring && visited) {
    setRestoring(false);
    if (
      visited.date < visited.today &&
      (!delivery || visited.orders.every((order) => order.transferred))
    ) {
      setDate(null);
      setMode("overview");
      setStep(0);
    }
  }
  useEffect(() => {
    if (!visited) return;
    writeLastVisit(view, {
      locationId: visited.locationId,
      date: visited.date,
      mode,
      step,
    });
  }, [view, visited, mode, step]);

  if (data === undefined) return <RowsSkeleton />;
  const bottomBar = (children?: ReactNode) => (
    <AppBottomBar>
      <div className="mx-auto flex w-full max-w-(--container-page) flex-col gap-3">
        {children}
        <PrepPlanNav view={view} />
      </div>
    </AppBottomBar>
  );

  if (!data?.plan) {
    return (
      <>
        <Empty appearance="outlined" className="min-h-80">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ChefHatIcon />
            </EmptyMedia>
            <EmptyTitle>Ingen Prepplan</EmptyTitle>
            <EmptyDescription>
              Vælg bestillingsvinduer for en intern leverandør under
              Administration → Bestilling.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
        {bottomBar()}
      </>
    );
  }

  const { plan, suppliers } = data;
  const supplier = suppliers.find((row) => row.locationId === plan.locationId)!;
  const items = plan.items;
  const doneCount = items.filter((item) => item.checked).length;
  const allDone = items.length > 0 && doneCount === items.length;
  const allPacked =
    items.length > 0 &&
    items.every((item) => item.stores.every((store) => store.packed));
  const hasOpenOrders = plan.orders.some((order) => !order.transferred);
  const showDelivery = !delivery && allDone;
  const showCreate =
    delivery && allPacked && hasOpenOrders && canTransfer;
  const stores = items.flatMap((item) => item.stores);
  const progressDone = delivery
    ? stores.filter((store) => store.packed).length
    : doneCount;
  const progressTotal = delivery ? stores.length : items.length;
  const weekdays = delivery ? supplier.deliveryWeekdays : supplier.prepWeekdays;
  const storeCount = new Set(plan.orders.map((order) => order.locationName))
    .size;
  const currentStep = Math.min(step, Math.max(items.length - 1, 0));
  const comments = plan.orders.filter((order) => order.comment);

  function go(next: string) {
    setDate(next);
    setStep(0);
  }

  async function toggle(item: Item, checked: boolean) {
    const key = itemKey(item);
    setPending((current) => new Set(current).add(key));
    try {
      await setChecked({
        locationId: plan.locationId,
        date: plan.deliveryDate,
        productId: item.productId,
        unitId: item.unitId,
        total: item.total,
        checked,
      });
      return true;
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Produktet kunne ikke opdateres"));
      return false;
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {suppliers.length > 1 ? (
            <Select
              items={suppliers.map((row) => ({
                value: row.locationId,
                label: row.locationName,
              }))}
              value={plan.locationId}
              onValueChange={(value) => {
                if (!value) return;
                setLocationId(value);
                setDate(null);
                setStep(0);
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
          ) : null}
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon-lg"
              aria-label={delivery ? "Forrige leveringsdag" : "Forrige prepdag"}
              onClick={() => go(stepWeekday(plan.date, weekdays, -1))}
            >
              <ChevronLeftIcon />
            </Button>
            <div className="flex min-w-0 flex-1 flex-col text-center sm:min-w-56">
              <span className="text-lg font-semibold">
                {formatDay(plan.date)}
              </span>
              <span className="text-sm text-muted-foreground">
                {plan.date === plan.today
                  ? "I dag"
                  : plan.date === addDays(plan.today, 1)
                    ? "I morgen"
                    : delivery
                      ? "Leveringsdag"
                      : "Prepdag"}
                {delivery
                  ? null
                  : ` · til levering ${dayFormatter.format(parseDateKey(plan.deliveryDate))}`}
              </span>
            </div>
            <Button
              variant="outline"
              size="icon-lg"
              aria-label={delivery ? "Næste leveringsdag" : "Næste prepdag"}
              onClick={() => go(stepWeekday(plan.date, weekdays, 1))}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        </div>
        {items.length && !delivery ? (
          <ToggleGroup
            aria-label="Visning"
            value={[mode]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "overview" || next === "steps") setMode(next);
            }}
            variant="outline"
            size="lg"
            spacing={0}
          >
            <ToggleGroupItem value="overview" className="min-h-11 flex-1">
              Oversigt
            </ToggleGroupItem>
            <ToggleGroupItem value="steps" className="min-h-11 flex-1">
              Trin for trin
            </ToggleGroupItem>
          </ToggleGroup>
        ) : null}
      </div>

      {items.length ? (
        <Progress
          value={(progressDone / progressTotal) * 100}
          aria-label={delivery ? "Pakkede produkter" : "Færdige Produkter"}
          size="lg"
          tone={progressDone === progressTotal ? "success" : "default"}
        >
          <span className="text-sm text-muted-foreground">
            {progressDone} af {progressTotal} {delivery ? "pakket" : "færdige"} ·{" "}
            {plan.orders.length}{" "}
            {plan.orders.length === 1 ? "bestilling" : "bestillinger"} fra{" "}
            {storeCount} {storeCount === 1 ? "lokation" : "lokationer"}
          </span>
        </Progress>
      ) : null}

      {comments.length ? (
        <Alert>
          <MessageSquareIcon />
          <AlertTitle>Kommentarer fra bestillinger</AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-1">
              {comments.map((order) => (
                <li
                  key={order.id}
                  className="wrap-anywhere whitespace-pre-line"
                >
                  <span className="font-medium">{order.locationName}:</span>{" "}
                  {order.comment}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      {plan.unavailableLineCount ? (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Ikke med i planen</AlertTitle>
          <AlertDescription>
            {plan.unavailableLineCount}{" "}
            {plan.unavailableLineCount === 1 ? "linje" : "linjer"} i
            bestillingerne har et produkt, der ikke længere findes.
          </AlertDescription>
        </Alert>
      ) : null}

      {!items.length ? (
        <Empty appearance="outlined" className="min-h-80">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ListChecksIcon />
            </EmptyMedia>
            <EmptyTitle>Ingen bestillinger</EmptyTitle>
            <EmptyDescription>
              Der er ingen interne bestillinger til {supplier.locationName} for{" "}
              {delivery ? "denne leveringsdag" : "den næste levering"}.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : delivery ? (
        <>
          {plan.orders.length && !hasOpenOrders ? (
            <Alert>
              <CheckIcon />
              <AlertTitle>Transfers er oprettet</AlertTitle>
              <AlertDescription>
                Alle bestillinger for leveringsdagen er sendt som transfers.
              </AlertDescription>
            </Alert>
          ) : null}
          <DeliveryList plan={plan} supplier={supplier} />
          {creating ? (
            <CreateTransfersDialog
              plan={plan}
              onClose={() => setCreating(false)}
            />
          ) : null}
        </>
      ) : mode === "overview" ? (
        <PrepList
          plan={plan}
          locationName={supplier.locationName}
          pending={pending}
          onToggle={(item, checked) => void toggle(item, checked)}
          onOpen={(index) => {
            setStep(index);
            setMode("steps");
          }}
          onEdit={
            canEditProducts
              ? (item, section) => setEditing({ item, section })
              : undefined
          }
        />
      ) : (
        <StepItem
          item={items[currentStep]}
          locationId={plan.locationId}
          index={currentStep}
          count={items.length}
          pending={pending.has(itemKey(items[currentStep]))}
          onEdit={
            canEditProducts
              ? (section) => setEditing({ item: items[currentStep], section })
              : undefined
          }
          onToggle={async (checked) => {
            const saved = await toggle(items[currentStep], checked);
            if (saved && checked && currentStep < items.length - 1) {
              setStep(currentStep + 1);
            }
          }}
        />
      )}

      {editing ? (
        <EditPrepDialog
          productId={editing.item.productId}
          productName={editing.item.productName}
          section={editing.section}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {bottomBar(
        items.length ? (
          <>
            {showDelivery ? (
              <Button
                size="lg"
                className="min-h-14"
                onClick={() => {
                  writeLastVisit("delivery", {
                    locationId: plan.locationId,
                    date: plan.deliveryDate,
                  });
                  router.push("/prepplan/delivery");
                }}
              >
                <TruckIcon data-icon="inline-start" />
                Gå til levering
              </Button>
            ) : null}
            {showCreate ? (
              <Button
                size="lg"
                className="min-h-14"
                onClick={() => setCreating(true)}
              >
                <ArrowRightLeftIcon data-icon="inline-start" />
                Opret transfers
              </Button>
            ) : null}
            {!delivery && mode === "steps" ? (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="lg"
                  className="min-h-11 flex-1"
                  disabled={currentStep === 0}
                  onClick={() => setStep(currentStep - 1)}
                >
                  <ChevronLeftIcon data-icon="inline-start" />
                  Forrige
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  className="min-h-11 flex-1"
                  disabled={currentStep >= items.length - 1}
                  onClick={() => setStep(currentStep + 1)}
                >
                  Næste
                  <ChevronRightIcon data-icon="inline-end" />
                </Button>
              </div>
            ) : null}
          </>
        ) : undefined,
      )}
    </div>
  );
}

function Stores({ item }: { item: Item }) {
  return (
    <ul className="flex min-w-0 flex-wrap gap-2">
      {item.stores.map((store) => (
        <li key={store.locationId} className="max-w-full">
          <Badge variant="secondary" className="max-w-full">
            <span className="truncate">{store.locationName}</span>
            <span>· {itemQuantity(item, store.quantity)}</span>
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function LeadTime({ hours }: { hours: number | null }) {
  if (!hours) return null;
  return (
    <Badge variant="outline">
      <ClockIcon data-icon="inline-start" />
      {quantityFormatter.format(hours)} t
    </Badge>
  );
}

// Time for a whole batch, summed over the steps that have one.
function BatchTime({ item }: { item: Item }) {
  const minutes = item.steps.reduce(
    (sum, step) => sum + (step.minutes ?? 0),
    0,
  );
  if (!minutes) return null;
  return (
    <Badge variant="outline">
      <TimerIcon data-icon="inline-start" />
      {formatMinutes(minutes)} pr. batch
    </Badge>
  );
}

function Quantity({ item, large }: { item: Item; large?: boolean }) {
  return (
    <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
      <span
        className={cn(
          "font-semibold tabular-nums",
          large ? "text-2xl" : "text-xl",
        )}
      >
        {itemQuantity(item, item.total)}
      </span>
      {item.batch ? (
        <span className="text-sm text-muted-foreground tabular-nums">
          {batchLabel(item.batch)}
        </span>
      ) : null}
    </div>
  );
}

function CheckedBy({ item }: { item: Item }) {
  if (!item.checked) return null;
  return (
    <span className="text-sm text-muted-foreground">
      Færdig {timeFormatter.format(item.checked.checkedAt)} ·{" "}
      {item.checked.checkedByName}
    </span>
  );
}

function ItemMenu({
  item,
  locationId,
  onEdit,
}: {
  item: Item;
  locationId: Id<"locations">;
  onEdit?: (section: PrepSection) => void;
}) {
  const kiosk = useKiosk();
  // Same rule as requireOrganizationAdmin: order units are a supplier setting.
  const canEditOrderUnits =
    usePermission("organization.settings") && !kiosk?.kioskModeEnabled;
  const orderUnits = canEditOrderUnits ? item.orderUnits : [];
  const displayUnits = onEdit ? item.units : [];
  const hasUnits = displayUnits.length > 0 || orderUnits.length > 0;
  if (!onEdit && !hasUnits) return null;
  const units = (
    <UnitItems
      item={item}
      displayUnits={displayUnits}
      orderUnits={orderUnits}
      locationId={locationId}
    />
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`${onEdit ? "Redigér" : "Enheder for"} ${item.productName}`}
          />
        }
      >
        <EllipsisVerticalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {onEdit ? (
          <>
            <DropdownMenuItem
              className="min-h-11"
              onClick={() => onEdit("ingredients")}
            >
              <PencilIcon />
              Redigér ingredienser
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-h-11"
              onClick={() => onEdit("steps")}
            >
              <ListChecksIcon />
              Redigér fremgangsmåde
            </DropdownMenuItem>
            {hasUnits ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="min-h-11">
                  <RulerIcon />
                  Enheder
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="min-w-56">
                  {units}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : null}
          </>
        ) : (
          units
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The unit the amount is shown in, and the units locations can order in.
function UnitItems({
  item,
  displayUnits,
  orderUnits,
  locationId,
}: {
  item: Item;
  displayUnits: Item["units"];
  orderUnits: Item["orderUnits"];
  locationId: Id<"locations">;
}) {
  const setDisplayUnit = useMutation(api.prepPlans.setDisplayUnit);
  const setUnitEnabled = useMutation(api.internalOrders.setProductUnitEnabled);
  const onError = (error: unknown) =>
    toast.error(getUserErrorMessage(error, "Enheden kunne ikke gemmes"));
  return (
    <>
      {displayUnits.length ? (
        <DropdownMenuRadioGroup
          value={item.displayUnitId ?? "auto"}
          onValueChange={(value) => {
            const unit = displayUnits.find((row) => row.unitId === value);
            setDisplayUnit({
              productId: item.productId,
              unitId: unit?.unitId ?? null,
            }).catch(onError);
          }}
        >
          <DropdownMenuLabel>Vis mængde i</DropdownMenuLabel>
          <DropdownMenuRadioItem value="auto" className="min-h-11">
            Automatisk
          </DropdownMenuRadioItem>
          {displayUnits.map((unit) => (
            <DropdownMenuRadioItem
              key={unit.unitId}
              value={unit.unitId}
              className="min-h-11"
            >
              {unit.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      ) : null}
      {displayUnits.length && orderUnits.length ? (
        <DropdownMenuSeparator />
      ) : null}
      {orderUnits.length ? (
        <DropdownMenuGroup>
          <DropdownMenuLabel>Kan bestilles i</DropdownMenuLabel>
          {orderUnits.map((unit) => (
            <DropdownMenuCheckboxItem
              key={unit.unitId}
              className="min-h-11"
              closeOnClick={false}
              checked={unit.enabled}
              onCheckedChange={(enabled) => {
                setUnitEnabled({
                  locationId,
                  productId: item.productId,
                  unitId: unit.unitId,
                  enabled,
                }).catch(onError);
              }}
            >
              {unit.name}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      ) : null}
    </>
  );
}

// Name, details, quantity and menu, shared by the overview and the single product.
function ItemSummary({
  item,
  locationId,
  large,
  onEdit,
  children,
}: {
  item: Item;
  locationId: Id<"locations">;
  large?: boolean;
  onEdit?: (section: PrepSection) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          {children}
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <LeadTime hours={item.leadTimeHours} />
            <BatchTime item={item} />
            <Stores item={item} />
          </div>
          {large ? null : <CheckedBy item={item} />}
        </div>
        <Quantity item={item} large={large} />
      </div>
      <ItemMenu item={item} locationId={locationId} onEdit={onEdit} />
    </div>
  );
}

// The products in prep order. Dragging saves a standing order for the supplier location.
function PrepList({
  plan,
  locationName,
  pending,
  onToggle,
  onOpen,
  onEdit,
}: {
  plan: Plan;
  locationName: string;
  pending: ReadonlySet<string>;
  onToggle: (item: Item, checked: boolean) => void;
  onOpen: (index: number) => void;
  onEdit?: (item: Item, section: PrepSection) => void;
}) {
  const setPrepOrder = useMutation(api.prepPlans.setPrepOrder);
  // Shown until the saved order arrives from the server.
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);
  const rank = new Map(localOrder?.map((id, index) => [id, index]));
  const items = localOrder
    ? [...plan.items].sort(
        (a, b) =>
          (rank.get(itemKey(a)) ?? Infinity) -
          (rank.get(itemKey(b)) ?? Infinity),
      )
    : plan.items;

  async function saveOrder(next: Item[]) {
    setLocalOrder(next.map(itemKey));
    try {
      await setPrepOrder({
        locationId: plan.locationId,
        productIds: next.map((item) => item.productId),
      });
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Rækkefølgen kunne ikke gemmes"));
    } finally {
      setLocalOrder(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {plan.customOrder ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            Egen rækkefølge, som gælder alle prepdage.
          </p>
          <AlertDialog>
            <AlertDialogTrigger
              render={<Button variant="outline" className="min-h-11" />}
            >
              Brug automatisk rækkefølge
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Brug automatisk rækkefølge?</AlertDialogTitle>
                <AlertDialogDescription>
                  Den gemte rækkefølge for {locationName} slettes. Produkter med
                  lang forberedelsestid kommer først, og ingredienser kommer før
                  de produkter, der bruger dem.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Annullér</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() =>
                    void setPrepOrder({
                      locationId: plan.locationId,
                      productIds: [],
                    }).catch((error) =>
                      toast.error(
                        getUserErrorMessage(
                          error,
                          "Rækkefølgen kunne ikke gemmes",
                        ),
                      ),
                    )
                  }
                >
                  Brug automatisk
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      ) : null}
      <SortableRows
        label="Preprækkefølge"
        rows={items.map((item) => ({
          id: itemKey(item),
          name: item.productName,
        }))}
        onMove={(from, to) => void saveOrder(arrayMove(items, from, to))}
      >
        {items.map((item, index) => (
          <SortableListRow
            key={itemKey(item)}
            id={itemKey(item)}
            label={item.productName}
            position={index + 1}
            complete={Boolean(item.checked)}
            disabled={items.length < 2}
            roleDescription="produkt, der kan flyttes"
          >
            <OverviewItem
              item={item}
              locationId={plan.locationId}
              pending={pending.has(itemKey(item))}
              onToggle={(checked) => onToggle(item, checked)}
              onOpen={() => onOpen(index)}
              onEdit={
                onEdit ? (section) => onEdit(item, section) : undefined
              }
            />
          </SortableListRow>
        ))}
      </SortableRows>
    </div>
  );
}

function OverviewItem({
  item,
  locationId,
  pending,
  onToggle,
  onOpen,
  onEdit,
}: {
  item: Item;
  locationId: Id<"locations">;
  pending: boolean;
  onToggle: (checked: boolean) => void;
  onOpen: () => void;
  onEdit?: (section: PrepSection) => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3 py-2 pr-2">
      <Checkbox
        id={`prep-${itemKey(item)}`}
        checked={Boolean(item.checked)}
        disabled={pending}
        onCheckedChange={(checked) => onToggle(checked)}
        aria-label={`${item.productName} er færdig`}
        className="size-7 [&_svg]:size-5!"
      />
      <ItemSummary item={item} locationId={locationId} onEdit={onEdit}>
        <button
          type="button"
          onClick={onOpen}
          // The pseudo-element makes the touch target taller than the text.
          className="relative rounded-sm text-left text-lg font-semibold underline-offset-4 outline-none after:absolute after:inset-x-0 after:-inset-y-2 hover:underline focus-visible:ring-3 focus-visible:ring-ring"
        >
          <span className={item.checked ? "line-through" : undefined}>
            {item.productName}
          </span>
        </button>
      </ItemSummary>
    </div>
  );
}

function StepItem({
  item,
  locationId,
  index,
  count,
  pending,
  onToggle,
  onEdit,
}: {
  item: Item;
  locationId: Id<"locations">;
  index: number;
  count: number;
  pending: boolean;
  onToggle: (checked: boolean) => Promise<void>;
  onEdit?: (section: PrepSection) => void;
}) {
  return (
    <Card status={item.checked ? "complete" : undefined}>
      <CardHeader>
        <CardDescription>
          Produkt {index + 1} af {count}
        </CardDescription>
        <ItemSummary
          item={item}
          locationId={locationId}
          large
          onEdit={onEdit}
        >
          <h2 className="text-2xl font-semibold">{item.productName}</h2>
        </ItemSummary>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-6">
          <section
            aria-labelledby="prep-ingredients"
            className="flex flex-col gap-2"
          >
            <h3 id="prep-ingredients" className="font-semibold">
              Ingredienser
            </h3>
            {item.ingredients === null ? (
              <p className="text-sm text-muted-foreground">
                Opskriften kan ikke omregnes til {item.unitName}.
              </p>
            ) : item.ingredients.length ? (
              <ul className="divide-y rounded-lg border">
                {item.ingredients.map((ingredient, row) => (
                  <li
                    key={row}
                    className={cn(
                      "flex min-h-11 items-center justify-between gap-4 py-2 pr-3",
                      INGREDIENT_INDENT[ingredient.depth],
                      ingredient.depth > 0 && "bg-muted/40 text-sm",
                    )}
                  >
                    <span>{ingredient.productName}</span>
                    <span className="font-medium tabular-nums">
                      {quantity(ingredient.quantity, ingredient.unitName)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Produktet har ingen ingredienser.
              </p>
            )}
          </section>
          <section
            aria-labelledby="prep-method"
            className="flex flex-col gap-2"
          >
            <h3 id="prep-method" className="font-semibold">
              Fremgangsmåde
            </h3>
            {item.steps.length ? (
              <ol className="flex flex-col gap-6">
                {item.steps.map((step, stepIndex) => (
                  <li key={stepIndex} className="flex gap-3">
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted font-semibold tabular-nums"
                    >
                      {stepIndex + 1}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col items-start gap-3 pt-1">
                      {step.description ? (
                        <p className="wrap-anywhere whitespace-pre-line">
                          {step.description}
                        </p>
                      ) : null}
                      {step.minutes ? (
                        <Badge variant="outline">
                          <TimerIcon data-icon="inline-start" />
                          {formatMinutes(step.minutes)} pr. batch
                        </Badge>
                      ) : null}
                      {step.videoUrl ? (
                        <video
                          src={step.videoUrl}
                          controls
                          playsInline
                          preload="metadata"
                          aria-label={`Video til trin ${stepIndex + 1} for ${item.productName}`}
                          className="max-h-96 w-full rounded-lg bg-black"
                        />
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">
                Der er ingen fremgangsmåde for produktet.
              </p>
            )}
          </section>
          <div className="flex flex-col gap-2">
            <Button
              size="lg"
              variant={item.checked ? "outline" : "default"}
              className="min-h-14"
              disabled={pending}
              onClick={() => void onToggle(!item.checked)}
            >
              {item.checked ? (
                "Markér som ikke færdig"
              ) : (
                <>
                  <CheckIcon data-icon="inline-start" />
                  Markér som færdig
                </>
              )}
            </Button>
            <CheckedBy item={item} />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// A vertical list whose SortableListRow children are moved by drag, touch, or keyboard.
function SortableRows({
  label,
  rows,
  onMove,
  children,
}: {
  label: string;
  rows: Array<{ id: string; name: string }>;
  onMove: (from: number, to: number) => void;
  children: ReactNode;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // Press and hold on touch so swiping still scrolls the page.
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const position = (id: unknown) => rows.findIndex((row) => row.id === id);
  const name = (id: unknown) => rows[position(id)]?.name ?? "Rækken";
  return (
    <DndContext
      accessibility={{
        screenReaderInstructions: sortableListInstructions,
        announcements: {
          onDragStart: ({ active }) => `${name(active.id)} er valgt.`,
          onDragOver: ({ over }) =>
            over ? `Flyttes til plads ${position(over.id) + 1}.` : undefined,
          onDragEnd: ({ active }) => `${name(active.id)} er placeret.`,
          onDragCancel: ({ active }) =>
            `Flytning af ${name(active.id)} blev annulleret.`,
        },
      }}
      collisionDetection={closestCorners}
      sensors={sensors}
      onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id) return;
        const from = position(active.id);
        const to = position(over.id);
        if (from >= 0 && to >= 0) onMove(from, to);
      }}
    >
      <SortableContext
        items={rows.map((row) => row.id)}
        strategy={verticalListSortingStrategy}
      >
        <ol className="flex flex-col gap-2" aria-label={label}>
          {children}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

// Ordering locations in the remembered packing order; new ones go last by name.
function DeliveryList({ plan, supplier }: { plan: Plan; supplier: Supplier }) {
  const setDeliveryOrder = useMutation(api.prepPlans.setDeliveryOrder);
  // Shown until the saved order arrives from the server.
  const [localOrder, setLocalOrder] = useState<Id<"locations">[] | null>(null);
  const [open, setOpen] = useState<ReadonlySet<Id<"locations">>>(new Set());
  const setOpenFor = (id: Id<"locations">, next: boolean) =>
    setOpen((current) => {
      const copy = new Set(current);
      if (next) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  const saved = localOrder ?? supplier.deliveryLocationOrder;
  const rank = new Map(saved.map((id, index) => [id, index]));
  const locations = [
    ...new Map(
      plan.orders.map((order) => [order.locationId, order.locationName]),
    ),
  ]
    .map(([locationId, locationName]) => ({ locationId, locationName }))
    .sort(
      (a, b) =>
        (rank.get(a.locationId) ?? Infinity) -
          (rank.get(b.locationId) ?? Infinity) ||
        a.locationName.localeCompare(b.locationName, "da"),
    );
  const ids = locations.map((row) => row.locationId);

  async function move(from: number, to: number) {
    const next = arrayMove(ids, from, to);
    // Keep the slots of locations without orders on this delivery day.
    const visible = new Set(ids);
    const full = [...saved, ...ids.filter((id) => !rank.has(id))];
    let index = 0;
    const order = full.map((id) => (visible.has(id) ? next[index++] : id));
    setLocalOrder(order);
    try {
      await setDeliveryOrder({
        locationId: plan.locationId,
        locationIds: order,
      });
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Rækkefølgen kunne ikke gemmes"));
    } finally {
      setLocalOrder(null);
    }
  }

  return (
    <SortableRows
      label="Leveringsrækkefølge"
      rows={locations.map((row) => ({
        id: row.locationId,
        name: row.locationName,
      }))}
      onMove={(from, to) => void move(from, to)}
    >
      {locations.map((location, index) => {
        const lines = plan.items.flatMap((item) => {
          const store = item.stores.find(
            (row) => row.locationId === location.locationId,
          );
          return store ? [{ item, store }] : [];
        });
        const done = lines.every(({ store }) => store.packed);
        const comments = plan.orders.filter(
          (order) =>
            order.locationId === location.locationId && order.comment,
        );
        return (
          <SortableListRow
            key={location.locationId}
            id={location.locationId}
            label={location.locationName}
            position={index + 1}
            roleDescription="lokation, der kan flyttes"
            className="min-h-18 flex-wrap"
          >
            <Collapsible
              className="contents"
              open={open.has(location.locationId)}
              onOpenChange={(next) => setOpenFor(location.locationId, next)}
            >
              <CollapsibleTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="lg"
                    className="group min-h-16 min-w-0 flex-1 justify-start text-left"
                  />
                }
              >
                <TruckIcon
                  data-icon="inline-start"
                  className="text-muted-foreground"
                />
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate font-medium">
                    {location.locationName}
                  </span>
                  {lines.some(({ store }) => isQuantityChanged(store)) ? (
                    <QuantityChangedBadge />
                  ) : null}
                </span>
                {done ? (
                  <Badge variant="success">
                    <CheckIcon data-icon="inline-start" />
                    Færdig
                  </Badge>
                ) : (
                  <span className="shrink-0 text-sm text-muted-foreground">
                    {lines.filter(({ store }) => store.packed).length} af{" "}
                    {lines.length} pakket
                  </span>
                )}
                <ChevronDownIcon
                  data-icon="inline-end"
                  className="text-muted-foreground transition-transform group-data-panel-open:rotate-180"
                />
              </CollapsibleTrigger>
              <CollapsibleContent className="basis-full">
                <div className="flex flex-col gap-2 px-2 pb-2">
                  {comments.map((order) => (
                    <p
                      key={order.id}
                      className="flex gap-2 text-sm wrap-anywhere whitespace-pre-line text-muted-foreground"
                    >
                      <MessageSquareIcon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0"
                      />
                      {order.comment}
                    </p>
                  ))}
                  <ul className="divide-y rounded-lg border">
                    {lines.map(({ item, store }) => (
                      <PackLine
                        key={`${itemKey(item)}:${store.packed?.temperatureCelsius}`}
                        plan={plan}
                        item={item}
                        store={store}
                        onPacked={(packed) => {
                          // Close the location once its last product is packed.
                          if (
                            packed &&
                            lines.every(
                              (line) =>
                                line.store.packed || line.item === item,
                            )
                          ) {
                            setOpenFor(location.locationId, false);
                          }
                        }}
                      />
                    ))}
                  </ul>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </SortableListRow>
        );
      })}
    </SortableRows>
  );
}

// The unit quantities are packed in: the ordered one, else the plan's own.
function packUnit(item: Item, store: Store) {
  return (
    item.units.find((unit) => unit.unitId === store.orderedUnitId) ?? {
      name: item.unitName,
      factorToDefault: 1,
    }
  );
}

function toPackUnit(value: number, unit: { factorToDefault: number }) {
  return Math.round((value / unit.factorToDefault) * 1e6) / 1e6;
}

function isQuantityChanged(store: Store) {
  return store.packed !== null && store.packed.quantity !== store.quantity;
}

// A product for one location. Entering a temperature also marks it packed.
function PackLine({
  plan,
  item,
  store,
  onPacked,
}: {
  plan: Plan;
  item: Item;
  store: Store;
  onPacked: (packed: boolean) => void;
}) {
  const setPacked = useMutation(api.prepPlans.setPacked);
  const saved = store.packed?.temperatureCelsius ?? null;
  const [draft, setDraft] = useState(
    saved === null ? "" : formatTemperature(saved),
  );
  const [pending, setPending] = useState(false);
  const unit = packUnit(item, store);
  const ordered = toPackUnit(store.quantity, unit);
  // Null follows the saved quantity.
  const [quantityDraft, setQuantityDraft] = useState<string | null>(null);
  const quantityValue =
    quantityDraft ??
    String(
      toPackUnit(store.packed?.quantity ?? store.quantity, unit),
    ).replace(".", ",");
  const amount = parseQuantity(quantityValue);
  const open = plan.orders.some(
    (order) => order.locationId === store.locationId && !order.transferred,
  );
  const parsed = parseTemperature(draft);
  const id = `pack-${store.locationId}-${itemKey(item)}`;
  const maximum = item.maxTemperatureCelsius;
  const deviation =
    maximum !== null && typeof parsed === "number" && parsed > maximum;
  // Nothing is sent, so there is nothing to measure.
  const needsTemperature = maximum !== null && amount !== 0;

  async function save(
    packed: boolean,
    temperatureCelsius: number | null,
    value = quantityValue,
  ) {
    const nextAmount = parseQuantity(value);
    if (packed && nextAmount === null) {
      toast.error(`Angiv en mængde for ${item.productName}`);
      return;
    }
    setPending(true);
    try {
      await setPacked({
        locationId: plan.locationId,
        date: plan.deliveryDate,
        deliveryLocationId: store.locationId,
        productId: item.productId,
        unitId: item.unitId,
        quantity: store.quantity,
        // Sent only for a deliberate change, so an untouched line stays as ordered.
        ...(packed && nextAmount !== null && nextAmount !== ordered
          ? { packedQuantity: nextAmount * unit.factorToDefault }
          : {}),
        packed,
        ...(temperatureCelsius !== null ? { temperatureCelsius } : {}),
      });
      if (packed) setQuantityDraft((now) => (now === value ? null : now));
      onPacked(packed);
    } catch (error) {
      if (store.packed) setQuantityDraft(null);
      toast.error(getUserErrorMessage(error, "Produktet kunne ikke gemmes"));
    } finally {
      setPending(false);
    }
  }

  function commit() {
    if (parsed === undefined || parsed === saved) return;
    if (parsed === null) {
      // A temperature tracked Produkt can't stay packed without one.
      if (needsTemperature && store.packed) {
        setDraft(saved === null ? "" : formatTemperature(saved));
        return;
      }
      // Clearing the temperature keeps a packed product packed.
      if (!store.packed) return;
    }
    void save(true, parsed);
  }

  function changeQuantity(value: string) {
    setQuantityDraft(value);
    const next = parseQuantity(value);
    if (!store.packed || next === null) return;
    // Raised from zero without a temperature, so it has to be packed again.
    const unpack = maximum !== null && next > 0 && saved === null;
    void save(!unpack, unpack ? null : saved, value);
  }

  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
      <Checkbox
        id={id}
        checked={Boolean(store.packed)}
        disabled={
          pending ||
          (!store.packed && needsTemperature && typeof parsed !== "number")
        }
        onCheckedChange={(checked) =>
          void save(
            checked,
            checked && typeof parsed === "number" ? parsed : null,
          )
        }
        aria-label={`${item.productName} er pakket`}
        className="size-7 [&_svg]:size-5!"
      />
      <label htmlFor={id} className="flex min-w-40 flex-1 flex-col">
        <span className={store.packed ? "line-through" : undefined}>
          {item.productName}
        </span>
        <span className="text-sm font-medium text-muted-foreground tabular-nums">
          {itemQuantity(item, store.quantity)}
        </span>
        {amount !== null && amount !== ordered ? (
          <span className="text-sm font-medium text-destructive tabular-nums">
            Ændret fra {quantity(ordered, unitNameFor(unit, ordered))} til{" "}
            {quantity(amount, unitNameFor(unit, amount))}
          </span>
        ) : null}
        {needsTemperature ? (
          <span
            className={
              deviation
                ? "text-sm text-destructive"
                : "text-sm text-muted-foreground"
            }
          >
            {deviation
              ? `Over maks. ${formatTemperature(maximum)} °C`
              : `Temperatur påkrævet · maks. ${formatTemperature(maximum)} °C`}
          </span>
        ) : null}
      </label>
      <div className="flex grow items-center justify-end gap-3 sm:grow-0">
        <QuantityInput
          label={`Mængde af ${item.productName} i ${unit.name}`}
          value={quantityValue}
          disabled={!open}
          invalid={amount === null}
          className="w-40 shrink-0"
          onValueChange={changeQuantity}
        />
        <InputGroup className="h-11 w-24 shrink-0">
          <InputGroupInput
            type="text"
            inputMode="decimal"
            value={draft}
            disabled={pending}
            aria-label={`Temperatur for ${item.productName}`}
            aria-invalid={parsed === undefined || deviation}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>°C</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      </div>
    </li>
  );
}

// Asks for what the Transfers need: who is responsible, and why a temperature is too high.
function CreateTransfersDialog({
  plan,
  onClose,
}: {
  plan: Plan;
  onClose: () => void;
}) {
  const createTransfers = useMutation(api.prepPlans.createTransfers);
  const users = useQuery(api.transfers.listResponsibleUsers, {});
  const { data: session } = authClient.useSession();
  const kiosk = useKiosk();
  // A shared kiosk account is not a person, so the prepper picks themselves.
  const sessionUserId =
    !kiosk?.isKioskAccount && !kiosk?.kioskModeEnabled
      ? session?.user.id
      : undefined;
  const [responsible, setResponsible] = useState<string | null>(null);
  const responsibleId =
    responsible ??
    (users?.some((user) => user.id === sessionUserId) ? sessionUserId! : null);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  const openLocations = [
    ...new Map(
      plan.orders
        .filter((order) => !order.transferred)
        .map((order) => [order.locationId, order.locationName]),
    ),
  ];
  const deviations = openLocations.flatMap(([locationId, locationName]) => {
    const lines = plan.items.flatMap((item) => {
      const temperature = item.stores.find(
        (store) => store.locationId === locationId,
      )?.packed?.temperatureCelsius;
      return item.maxTemperatureCelsius !== null &&
        temperature != null &&
        temperature > item.maxTemperatureCelsius
        ? [
            `${item.productName} ${formatTemperature(temperature)} °C (maks. ${formatTemperature(item.maxTemperatureCelsius)} °C)`,
          ]
        : [];
    });
    return lines.length ? [{ locationId, locationName, lines }] : [];
  });

  async function submit() {
    setSubmitted(true);
    if (
      !responsibleId ||
      deviations.some((row) => !comments[row.locationId]?.trim())
    ) {
      return;
    }
    setSaving(true);
    try {
      const count = await createTransfers({
        locationId: plan.locationId,
        date: plan.deliveryDate,
        responsibleUserId: responsibleId,
        deviationComments: deviations.map((row) => ({
          deliveryLocationId: row.locationId,
          comment: comments[row.locationId].trim(),
        })),
      });
      toast.success(
        count === 1
          ? "1 transfer er oprettet"
          : `${count} transfers er oprettet`,
      );
      onClose();
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Transfers kunne ikke oprettes"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="max-h-(--spacing-viewport-inset) overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {openLocations.length === 1 ? "Opret transfer" : "Opret transfers"}
          </DialogTitle>
          <DialogDescription>
            Der oprettes{" "}
            {openLocations.length === 1
              ? "en transfer"
              : `${openLocations.length} transfers`}{" "}
            til {openLocations.map(([, name]) => name).join(", ")} med de
            pakkede mængder og de målte temperaturer.
          </DialogDescription>
        </DialogHeader>
        <form
          id="create-transfers"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <FieldGroup>
            <Field data-invalid={submitted && !responsibleId}>
              <FieldLabel htmlFor="create-transfers-responsible">
                Ansvarlig
              </FieldLabel>
              <Select
                items={(users ?? []).map((user) => ({
                  value: user.id,
                  label: user.name,
                }))}
                value={responsibleId}
                onValueChange={(value) => setResponsible(value)}
              >
                <SelectTrigger
                  id="create-transfers-responsible"
                  className="h-11! w-full"
                  aria-invalid={submitted && !responsibleId}
                >
                  <SelectValue placeholder="Vælg ansvarlig" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {(users ?? []).map((user) => (
                      <SelectItem key={user.id} value={user.id}>
                        {user.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {submitted && !responsibleId ? (
                <FieldError>Vælg, hvem der er ansvarlig.</FieldError>
              ) : null}
            </Field>
            {deviations.map((row) => {
              const id = `create-transfers-comment-${row.locationId}`;
              const invalid = submitted && !comments[row.locationId]?.trim();
              return (
                <Field key={row.locationId} data-invalid={invalid}>
                  <FieldLabel htmlFor={id}>
                    Temperaturafvigelse til {row.locationName}
                  </FieldLabel>
                  <p className="text-sm text-muted-foreground">
                    {row.lines.join(", ")}
                  </p>
                  <Textarea
                    id={id}
                    value={comments[row.locationId] ?? ""}
                    maxLength={500}
                    placeholder="Forklar afvigelsen"
                    aria-invalid={invalid}
                    onChange={(event) =>
                      setComments((current) => ({
                        ...current,
                        [row.locationId]: event.target.value,
                      }))
                    }
                  />
                  {invalid ? (
                    <FieldError>Skriv en kommentar til afvigelsen.</FieldError>
                  ) : null}
                </Field>
              );
            })}
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={saving}
            onClick={onClose}
          >
            Annullér
          </Button>
          <Button
            type="submit"
            form="create-transfers"
            size="lg"
            disabled={saving || users === undefined}
          >
            {saving ? <Spinner data-icon="inline-start" /> : null}
            {openLocations.length === 1 ? "Opret transfer" : "Opret transfers"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
