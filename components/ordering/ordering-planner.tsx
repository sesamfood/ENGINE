"use client";

import { searchProducts } from "@/lib/product-search";

import { selectedLocationId } from "@/lib/location-preference";

import { useLastDefined } from "@/lib/use-last-defined";

import { AppBottomBar } from "@/components/app-bottom-bar";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";

import { useAction, useConvex, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronRightIcon,
  DownloadIcon,
  LayoutGridIcon,
  PackageOpenIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShoppingBasketIcon,
  ShoppingCartIcon,
  StoreIcon,
  TruckIcon,
  XIcon,
} from "lucide-react";
import { SupermarketOrderForm } from "./supermarket-order-form";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DraftRestoredNotice } from "@/components/draft-restored-notice";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  useAccess,
  useLocationAccess,
  usePermission,
} from "@/components/app-shell";
import { LocationField } from "@/components/location-field";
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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { OrderingChoiceSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/convex/_generated/api";
import { addDays } from "@/lib/date";
import { DatePicker } from "@/components/date-picker";
import type { Id } from "@/convex/_generated/dataModel";
import { useCompleteCatalog, useHistoricalCatalog } from "@/hooks/use-complete-catalog";
import { authClient } from "@/lib/auth-client";
import { downloadOrderCsv } from "@/lib/ordering-csv";
import {
  supplierCatalogs,
  useSupplierCatalog,
  type CatalogProduct,
} from "@/components/supplier-catalog/catalog";
import { CatalogPicture } from "@/components/supplier-catalog/catalog-picture";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  clearOrderingDraft,
  readOrderingDraft,
  writeOrderingDraft,
  type OrderingDraft,
} from "@/lib/ordering-draft";
import { setOrderingLocation, useOrderingLocation } from "@/lib/ordering-prefs";
import {
  DEFAULT_BUFFER_PERCENT,
  DEFAULT_COVERAGE_DAYS,
  forecastOrder,
  orderDate,
  orderHistoryRange,
  parseOrderQuantity,
  shiftOrderDate,
  type DemandObservation,
} from "@/lib/ordering-forecast";
import {
  DEFAULT_DELIVERY_WEEKDAYS,
  DEFAULT_ORDER_DEADLINE_MINUTE,
  openOrderDays,
  weekdayOnOrAfter,
  windowCoverageDays,
} from "@/lib/prep-days";
import {
  dateTimeFormatter,
  parseDateKey,
  timeValue,
  zonedTimestamp,
} from "@/lib/date";
import { orderUnitRule } from "@/lib/internal-order-units";
import { getUserErrorMessage } from "@/lib/user-errors";
import { useActiveOrganization } from "@/lib/active-organization";

const HISTORY_PAGE_SIZE = 1000;
const SALES_SLICE_DAYS = 7;
const REGISTRATION_SLICE_DAYS = 21;

// History loads in slices at the same time. They start on fixed days, so the
// answers for past slices can be reused tomorrow.
function historySlices(
  { from, to }: { from: number; to: number },
  days: number,
) {
  const length = days * 86_400_000;
  const slices: { from: number; to: number }[] = [];
  for (let start = from; start < to; ) {
    const end = Math.min(to, (Math.floor(start / length) + 1) * length);
    slices.push({ from: start, to: end });
    start = end;
  }
  return slices;
}

const numberFormatter = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 6,
});
const stockFormatter = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 2,
  signDisplay: "negative",
});
const priceFormatter = new Intl.NumberFormat("da-DK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const NO_SUPPLIER = "none";
const SUPERMARKET = "supermarket";
const NO_PLAN_DATE = "none";
const planDayFormatter = dateTimeFormatter("da-DK", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

const HOUR_MS = 60 * 60 * 1_000;
const DRAFT_DEBOUNCE_MS = 300;
const CATALOG_PAGE_SIZE = 50;
const currentHour = () => Math.floor(Date.now() / HOUR_MS) * HOUR_MS;

type UnitLineInput = { unitId: Id<"units">; input: string };

type BaseOrderingRow = {
  id: Id<"products">;
  name: string;
  imageUrl: string | null;
  category: string;
  categoryId: Id<"categories">;
  unitId: Id<"units">;
  unitName: string;
  units: BaseOrderingRow["orderUnits"];
  hasIngredients: boolean;
  prepCutoffPercent: number | null;
  rawStock: number | null;
  lastCountedAt: number | null;
  forecast: ReturnType<typeof forecastOrder>;
  orderUnits: Array<{
    id: Id<"units">;
    name: string;
    factor: number;
    fractions: boolean;
  }>;
  key: string;
  suggested: number | null;
  orderUnitId: Id<"units">;
  orderUnitName: string;
  productNumber: string | null;
  linkUnit: { name: string; factor: number } | null;
  catalogItem: CatalogProduct | undefined;
  editStart: UnitLineInput[] | undefined;
};

function resolveOrderingRowState(
  row: BaseOrderingRow,
  override: string | undefined,
  rowUnitLines: UnitLineInput[] | undefined,
  internalSupplier: boolean,
) {
  const input = override ?? String(row.suggested ?? 0);
  const parsed = parseOrderQuantity(input);
  const lines = (
    (internalSupplier && (rowUnitLines ?? row.editStart)) || [
      { unitId: row.orderUnitId, input },
    ]
  ).map((line) => {
    const quantity = parseOrderQuantity(line.input);
    // Edited orders and drafts can hold a unit disabled since; it must be 0 or changed.
    const disabled = !row.orderUnits.some((unit) => unit.id === line.unitId);
    // Mirrors the server: only built-in weight and volume units take fractions.
    const fraction =
      internalSupplier &&
      quantity !== null &&
      !Number.isInteger(quantity) &&
      !row.units.find((unit) => unit.id === line.unitId)?.fractions;
    return {
      ...line,
      disabled,
      fraction,
      quantity: (disabled && quantity !== 0) || fraction ? null : quantity,
    };
  });
  const quantity = internalSupplier
    ? lines.some((line) => line.quantity === null)
      ? null
      : lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0)
    : row.linkUnit && parsed !== null && !Number.isInteger(parsed)
      ? null
      : parsed;
  // Stock is kept in the default unit; show it in the first order unit.
  const stockUnit = row.linkUnit
    ? row.linkUnit
    : row.units.find((unit) => unit.id === lines[0]?.unitId);
  const stock =
    row.rawStock !== null && stockUnit?.factor
      ? row.rawStock / stockUnit.factor
      : row.rawStock;
  const stockUnitName = stockUnit?.factor ? stockUnit.name : row.unitName;
  const edited =
    override !== undefined ||
    (internalSupplier && rowUnitLines !== undefined);
  return { input, lines, quantity, stock, stockUnitName, edited };
}

export function OrderingPlanner({ navigation }: { navigation?: ReactNode }) {
  const { data: session } = authClient.useSession();
  const organizationId = useActiveOrganization().data?.id;
  // An open internal order being edited.
  const editOrderId = useSearchParams().get("order") as Id<"orders"> | null;
  if (!organizationId) return <OrderingChoiceSkeleton />;
  return (
    <Planner
      key={`${organizationId}:${session?.user.id}:${editOrderId}`}
      organizationId={organizationId}
      editOrderId={editOrderId}
      navigation={navigation}
    />
  );
}

function Planner({
  navigation,
  organizationId,
  editOrderId,
}: {
  navigation?: ReactNode;
  organizationId: string;
  editOrderId: Id<"orders"> | null;
}) {
  const access = useAccess();
  const canPlan = usePermission("ordering.plan", "ordering.new");
  const canExport = usePermission("ordering.export");
  const canPlace = usePermission("ordering.place", "ordering.new");
  const router = useRouter();
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const storedLocationId = useOrderingLocation(organizationId);
  const editOrder = useQuery(
    api.ordering.getEditableOrder,
    canPlan && editOrderId ? { orderId: editOrderId } : "skip",
  );
  const editing = editOrderId !== null;
  const locationId = editing
    ? (editOrder?.locationId ?? null)
    : selectedLocationId({
        locations,
        storedId: storedLocationId,
        lockedId,
        isLocked,
      });
  const [asOf, setAsOf] = useState(currentHour);
  // Only moves on when an order deadline passes.
  const [deadlineNow, setDeadlineNow] = useState(() => Date.now());
  const [search, setSearch] = useState("");
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  // Internal orders can list a product in several units.
  const [unitLines, setUnitLines] = useState<
    Record<string, { unitId: Id<"units">; input: string }[]>
  >({});
  const [exporting, setExporting] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [placed, setPlaced] = useState(false);
  // The order day being confirmed. The dialog closes if the order moves to another day.
  const [confirmingFor, setConfirmingFor] = useState<string | null>(null);
  const [dismissedExistingKey, setDismissedExistingKey] = useState<
    string | null
  >(null);
  // null until the user has chosen, when suppliers must be chosen first.
  const [supplierChoice, setSupplierValue] = useState<string | null>(null);
  const supplierValue = editOrder?.fulfillingLocationId ?? supplierChoice;
  const [sendEmail, setSendEmail] = useState(true);
  // null until the user has chosen, so it starts from tomorrow.
  const [deliveryDateInput, setDeliveryDateInput] = useState<string | null>(null);
  // AB Catering's check of the order; its warnings must be accepted before placing.
  const [checkedOrder, setCheckedOrder] = useState<{
    key: string;
    errors: { key: string; message: string }[];
    warnings: { key: string; message: string }[];
  } | null>(null);
  // null until the user has typed, so editing starts from the saved comment.
  const [commentInput, setCommentInput] = useState<string | null>(null);
  const comment = commentInput ?? editOrder?.comment ?? "";
  // null until the user has chosen, so it starts from the next or saved order day.
  const [planDateChoice, setPlanDateChoice] = useState<string | null>(null);
  const [catalogInputs, setCatalogInputs] = useState<Record<string, string>>(
    {},
  );
  const [supermarketBusy, setSupermarketBusy] = useState(false);
  const busy = exporting || placing || placed || supermarketBusy;
  const submitting = useRef(false);
  const restoredDraftFor = useRef<string | null>(null);
  const draftAppliedFor = useRef<string | null>(null);
  const pendingDraftRef = useRef<{
    organizationId: string;
    userId: string;
    locationId: Id<"locations">;
    draft: OrderingDraft;
  } | null>(null);
  const draftTimerRef = useRef<number | null>(null);
  const [draftNoticeVisible, setDraftNoticeVisible] = useState(false);
  const { data: session } = authClient.useSession();
  // Kiosk accounts are shared, so a draft would reach the next person.
  const draftUserId =
    access && !access.kiosk?.isKioskAccount && !access.kiosk?.kioskModeEnabled
      ? session?.user.id
      : undefined;

  const cancelPendingDraft = useCallback(() => {
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    pendingDraftRef.current = null;
  }, []);

  const flushPendingDraft = useCallback(() => {
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    const pending = pendingDraftRef.current;
    pendingDraftRef.current = null;
    if (pending) {
      writeOrderingDraft(
        pending.organizationId,
        pending.userId,
        pending.locationId,
        pending.draft,
      );
    }
  }, []);

  useEffect(() => () => flushPendingDraft(), [flushPendingDraft]);

  // Restore an unfinished order draft after navigation remounted the planner.
  useEffect(() => {
    if (editing || !locationId || !draftUserId) return;
    const key = `${organizationId}:${locationId}`;
    if (restoredDraftFor.current === key) return;
    if (
      pendingDraftRef.current &&
      pendingDraftRef.current.locationId !== locationId
    ) {
      flushPendingDraft();
    }
    const switchedLocation = restoredDraftFor.current !== null;
    restoredDraftFor.current = key;
    const draft = readOrderingDraft(organizationId, draftUserId, locationId);
    if (!draft && !switchedLocation) {
      draftAppliedFor.current = key;
      return;
    }
    // Always replace the state, so one location's order never lands in another's draft.
    window.setTimeout(() => {
      setSupplierValue(draft?.supplierChoice ?? null);
      setOverrides(draft?.overrides ?? {});
      setUnitLines(
        (draft?.unitLines ?? {}) as Record<string, { unitId: Id<"units">; input: string }[]>,
      );
      setCatalogInputs(draft?.catalogInputs ?? {});
      setSendEmail(draft?.sendEmail ?? true);
      setDraftNoticeVisible(Boolean(draft));
      draftAppliedFor.current = key;
    });
  }, [draftUserId, editing, flushPendingDraft, locationId, organizationId]);

  useEffect(() => {
    if (editing || !locationId || !draftUserId) return;
    if (draftAppliedFor.current !== `${organizationId}:${locationId}`) return;
    const empty =
      !supplierChoice &&
      !Object.keys(overrides).length &&
      !Object.keys(unitLines).length &&
      !Object.keys(catalogInputs).length;
    if (empty) {
      cancelPendingDraft();
      clearOrderingDraft(organizationId, draftUserId, locationId);
      return;
    }
    pendingDraftRef.current = {
      organizationId,
      userId: draftUserId,
      locationId,
      draft: {
        supplierChoice,
        overrides,
        unitLines,
        catalogInputs,
        sendEmail,
      },
    };
    if (draftTimerRef.current !== null) {
      window.clearTimeout(draftTimerRef.current);
    }
    draftTimerRef.current = window.setTimeout(
      flushPendingDraft,
      DRAFT_DEBOUNCE_MS,
    );
  }, [
    cancelPendingDraft,
    catalogInputs,
    draftUserId,
    editing,
    flushPendingDraft,
    locationId,
    organizationId,
    overrides,
    sendEmail,
    supplierChoice,
    unitLines,
  ]);
  const convex = useConvex();
  const placeOrder = useMutation(api.ordering.placeOrder);
  const checkAbOrder = useAction(api.integrations.abcatering.orders.check);
  const updateOrder = useMutation(api.ordering.updateInternalOrder);
  const refreshEnvironment = useMutation(api.forecasts.requestRefresh);
  const settings = useQuery(
    api.orderingSettings.getSettings,
    canPlan ? {} : "skip",
  );
  const includeRecipes = settings?.includeRecipes ?? false;
  const suppliers = useQuery(api.suppliers.list, canPlan ? {} : "skip");
  const internalSuppliers = useQuery(
    api.ordering.listInternalSuppliers,
    canPlan && locationId ? { locationId } : "skip",
  );
  const supplier = useMemo(
    () => suppliers?.find((item) => item.id === supplierValue) ?? null,
    [suppliers, supplierValue],
  );
  // Another location, fulfilled with a Transfer.
  const internalSupplier =
    internalSuppliers?.find((item) => item.locationId === supplierValue) ??
    null;
  const recentUnits = useQuery(
    api.ordering.listRecentInternalUnits,
    canPlan && locationId && internalSupplier ? { locationId } : "skip",
  );
  const recentUnitIds = useMemo(
    () =>
      new Map(recentUnits?.map((item) => [item.productId, item.unitId])),
    [recentUnits],
  );
  const editLines = useMemo(() => {
    const lines = new Map<string, { unitId: Id<"units">; input: string }[]>();
    for (const line of editOrder?.lines ?? []) {
      lines.set(line.productId, [
        ...(lines.get(line.productId) ?? []),
        { unitId: line.unitId, input: String(line.quantity) },
      ]);
    }
    return lines;
  }, [editOrder]);
  const internalProductIds = useMemo(
    () => new Set(internalSupplier?.productIds),
    [internalSupplier],
  );
  const unitEnabled = useMemo(
    () => orderUnitRule(internalSupplier ?? {}),
    [internalSupplier],
  );
  const supplierName = supplier?.name ?? internalSupplier?.name;
  const supermarket = !editing && supplierValue === SUPERMARKET;
  const maxLines = internalSupplier ? 200 : 500;
  // An internal supplier may not be offered to the newly chosen location.
  const choosingSupplier =
    supplierValue !== NO_SUPPLIER &&
    !supermarket &&
    !supplier &&
    !internalSupplier &&
    settings !== undefined &&
    settings.chooseSupplierFirst !== false;
  const supplierCatalog = supplier?.catalog
    ? supplierCatalogs[supplier.catalog]
    : null;
  const catalogSupplier = supplierCatalog !== null;
  const sendsToApi = supplier?.sendsToApi ?? false;
  const supplierLinks = useQuery(
    (supplierCatalog ?? supplierCatalogs.gssupply).api.listOrderingLinks,
    canPlan && locationId && supplierCatalog ? { locationId } : "skip",
  );
  const { products: catalog, reload: reloadCatalog } =
    useSupplierCatalog(supplierCatalog);
  const linksByProduct = useMemo(
    () =>
      new Map(
        (supplierLinks?.links ?? []).map((link) => [link.productId, link]),
      ),
    [supplierLinks],
  );
  const catalogByNumber = useMemo(
    () =>
      new Map((catalog ?? []).map((item) => [item.productNumber, item])),
    [catalog],
  );
  const mounted = useRef(true);

  useEffect(() => {
    let timeout: number | undefined;
    const update = () => setAsOf(currentHour());
    const scheduleNext = () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      const delay = HOUR_MS - (Date.now() % HOUR_MS) + 100;
      timeout = window.setTimeout(() => {
        update();
        scheduleNext();
      }, delay);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        update();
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

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const liveContext = useQuery(
    api.ordering.getContext,
    canPlan && locationId ? { locationId, asOf } : "skip",
  );
  const context = useLastDefined(liveContext, canPlan ? locationId : null);
  // A chosen date that has passed falls back to tomorrow.
  const deliveryDate =
    deliveryDateInput && (!context || deliveryDateInput >= context.today)
      ? deliveryDateInput
      : context
        ? addDays(context.today, 1)
        : "";
  const products = useCompleteCatalog(
    api.ordering.listProducts,
    canPlan && locationId ? { locationId } : "skip",
  );
  // The days depend on the location's time zone, which is nearly always this
  // device's. So the history can load along with the context.
  const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const historyRange = context
    ? { from: context.historyStartAt, to: context.historyEndAt }
    : orderHistoryRange(orderDate(asOf, deviceTimeZone), deviceTimeZone);
  // Staff food rows count towards workDate, so night shifts can register after midnight.
  const staffFoodRange = {
    from: historyRange.from,
    to: historyRange.to + 6 * 3_600_000,
  };
  const historyFor =
    canPlan && locationId && !supermarket
      ? (days: number, range = historyRange) =>
          historySlices(range, days).map((slice) => ({
            locationId,
            ...slice,
          }))
      : null;
  const historyOptions = {
    ttlMs: context?.warning ? 0 : undefined,
    cacheTag: context
      ? `${context.historyRevision}:${context.warning ? "warn" : "ok"}`
      : "pending",
  };
  const consumption = useHistoricalCatalog(
    api.ordering.listConsumption,
    historyFor?.(SALES_SLICE_DAYS) ?? "skip",
    HISTORY_PAGE_SIZE,
    historyOptions,
  );
  const staffFood = useHistoricalCatalog(
    api.ordering.listOperationalConsumption,
    historyFor?.(REGISTRATION_SLICE_DAYS, staffFoodRange).map((args) => ({
      ...args,
      source: "staffFood" as const,
    })) ?? "skip",
    HISTORY_PAGE_SIZE,
    historyOptions,
  );
  const waste = useHistoricalCatalog(
    api.ordering.listOperationalConsumption,
    historyFor?.(REGISTRATION_SLICE_DAYS).map((args) => ({
      ...args,
      source: "waste" as const,
    })) ?? "skip",
    HISTORY_PAGE_SIZE,
    historyOptions,
  );
  const operationalHistory = useMemo(() => {
    function group(rows: NonNullable<typeof staffFood>) {
      const byProduct = new Map<string, DemandObservation[]>();
      let unresolvedCount = 0;
      for (const row of rows) {
        if (
          !context ||
          row.date >= context.today ||
          row.date < context.historyFrom
        )
          continue;
        unresolvedCount += row.unresolvedCount;
        for (const entry of row.entries) {
          const observations = byProduct.get(entry.productId) ?? [];
          observations.push(entry);
          byProduct.set(entry.productId, observations);
        }
      }
      return { byProduct, unresolvedCount };
    }
    return { staffFood: group(staffFood ?? []), waste: group(waste ?? []) };
  }, [staffFood, waste, context]);
  const history = useMemo(() => {
    const byProduct = new Map<string, DemandObservation[]>();
    let firstDate = context?.today ?? "";
    let unmappedQuantity = 0;
    for (const row of consumption ?? []) {
      if (!context || row.date >= context.today) continue;
      firstDate = firstDate < row.date ? firstDate : row.date;
      if (row.date < context.historyFrom) continue;
      unmappedQuantity += row.unmappedQuantity;
      for (const entry of row.entries) {
        const entries = byProduct.get(entry.productId) ?? [];
        entries.push(entry);
        byProduct.set(entry.productId, entries);
      }
    }
    // The first recorded day may be only partly synchronized.
    const firstCompleteDate =
      firstDate < (context?.today ?? "")
        ? shiftOrderDate(firstDate, 1)
        : firstDate;
    return {
      byProduct,
      from:
        context && firstCompleteDate < context.historyFrom
          ? context.historyFrom
          : firstCompleteDate,
      unmappedQuantity,
    };
  }, [consumption, context]);

  // Internal orders to a supplier with order windows are for a Prepplan day.
  const orderWindows = internalSupplier?.orderWindowWeekdays ?? [];
  const deadlineMinute =
    internalSupplier?.orderDeadlineMinute ?? DEFAULT_ORDER_DEADLINE_MINUTE;
  const deliveryWeekdays =
    internalSupplier?.deliveryWeekdays ?? DEFAULT_DELIVERY_WEEKDAYS;
  // An order day is shown as the day its order is delivered.
  const formatDelivery = (planDate: string) =>
    planDayFormatter.format(
      parseDateKey(weekdayOnOrAfter(planDate, deliveryWeekdays)),
    );
  const formatPlanDay = (planDate: string) => {
    const label = formatDelivery(planDate);
    return label.charAt(0).toLocaleUpperCase("da") + label.slice(1);
  };
  const upcomingPlanDays =
    context && orderWindows.length
      ? openOrderDays({
          now: deadlineNow,
          today: context.today,
          timeZone: context.timeZone,
          orderWindows,
          deadlineMinute,
          count: internalSupplier?.planDayChoices,
        })
      : [];
  // Editing keeps a saved order day that is no longer upcoming.
  const planDays =
    editOrder?.planDate && !upcomingPlanDays.includes(editOrder.planDate)
      ? [editOrder.planDate, ...upcomingPlanDays]
      : upcomingPlanDays;
  const windowOrders = useQuery(
    api.ordering.listInternalWindowOrders,
    canPlan && locationId && internalSupplier && planDays.length > 0
      ? {
          locationId,
          fulfillingLocationId: internalSupplier.locationId,
          planDates: planDays,
        }
      : "skip",
  );
  const windowOrderByDate = useMemo(() => {
    const map = new Map<string, NonNullable<typeof windowOrders>[number]>();
    for (const order of windowOrders ?? []) {
      if (editOrder && order.id === editOrder.id) continue;
      map.set(order.planDate, order);
    }
    return map;
  }, [windowOrders, editOrder]);
  // Set per supplier under Administration → Bestilling.
  const allowExtraOrders =
    !planDays.length || internalSupplier?.allowExtraOrders !== false;
  const planDate =
    (planDateChoice === NO_PLAN_DATE && allowExtraOrders) ||
    (planDateChoice && planDays.includes(planDateChoice))
      ? planDateChoice
      : editing && (editOrder?.planDate || allowExtraOrders)
        ? (editOrder?.planDate ?? NO_PLAN_DATE)
        : (planDays[0] ?? NO_PLAN_DATE);
  const keepsSavedDay = editing && planDate === editOrder?.planDate;
  const deadlineAt =
    context && orderWindows.length
      ? zonedTimestamp(context.today, deadlineMinute, context.timeZone)
      : null;
  // The delivery that closes at today's deadline, when it is the chosen one.
  const closingDelivery =
    context && !keepsSavedDay && planDate === addDays(context.today, 1)
      ? formatDelivery(planDate)
      : null;
  useEffect(() => {
    if (deadlineAt === null || deadlineNow >= deadlineAt) return;
    const delay = Math.max(deadlineAt - Date.now() + 100, 0);
    const timeout = window.setTimeout(() => {
      setDeadlineNow(Date.now());
      if (!delay || !closingDelivery) return;
      toast.info(
        `Bestillingsfristen for levering ${closingDelivery} er overskredet. Kontrollér den nye leveringsdag.`,
      );
    }, delay);
    return () => window.clearTimeout(timeout);
  }, [closingDelivery, deadlineAt, deadlineNow]);
  const existingWindowOrder =
    !placing && !placed && internalSupplier && planDate !== NO_PLAN_DATE
      ? (windowOrderByDate.get(planDate) ?? null)
      : null;
  const existingWindowKey =
    locationId && internalSupplier && existingWindowOrder
      ? `${locationId}:${internalSupplier.locationId}:${existingWindowOrder.planDate}:${existingWindowOrder.id}`
      : null;
  const showExistingOrderPrompt =
    existingWindowKey !== null && dismissedExistingKey !== existingWindowKey;
  const hasOtherPlanChoice =
    allowExtraOrders ||
    planDays.some((day) => day !== planDate && !windowOrderByDate.has(day));
  // Set per supplier under Administration → Bestilling. Order windows override it,
  // so the order lasts until the next planned delivery.
  const coverageDays =
    (context && orderWindows.length
      ? windowCoverageDays(
          context.today,
          planDate === NO_PLAN_DATE
            ? context.today
            : weekdayOnOrAfter(planDate, deliveryWeekdays),
          orderWindows,
          deliveryWeekdays,
        )
      : null) ??
    supplier?.coverageDays ??
    internalSupplier?.coverageDays ??
    settings?.coverageDays ??
    DEFAULT_COVERAGE_DAYS;
  const bufferPercent =
    supplier?.bufferPercent ??
    internalSupplier?.bufferPercent ??
    settings?.bufferPercent ??
    DEFAULT_BUFFER_PERCENT;
  const loading =
    settings === undefined ||
    suppliers === undefined ||
    internalSuppliers === undefined ||
    (internalSupplier !== null && recentUnits === undefined) ||
    (internalSupplier !== null &&
      planDays.length > 0 &&
      windowOrders === undefined) ||
    (catalogSupplier && (supplierLinks === undefined || catalog === undefined)) ||
    !context ||
    products === undefined ||
    consumption === undefined ||
    staffFood === undefined ||
    waste === undefined;
  const applyPrepCutoff = supplier?.applyPrepCutoff ?? false;
  const forecasts = useMemo(
    () =>
      (products ?? []).map((product) => ({
        ...product,
        forecast:
          context && !context.warning && !loading
            ? forecastOrder({
                productId: product.id,
                unitId: product.unitId,
                observations: history.byProduct.get(product.id) ?? [],
                historyFrom: history.from,
                operationalHistoryFrom: context.historyFrom,
                today: context.today,
                coverageDays,
                bufferPercent,
                cutoffPercent: applyPrepCutoff
                  ? (product.prepCutoffPercent ?? 0)
                  : 0,
                stock: product.stock,
                conditions: context.environment.conditions,
                openingDays: context.openingDays,
                staffFood:
                  operationalHistory.staffFood.byProduct.get(product.id) ?? [],
                waste: operationalHistory.waste.byProduct.get(product.id) ?? [],
              })
            : {
                demand: null,
                suggested: null,
                salesDemand: 0,
                staffFoodDemand: 0,
                wasteDemand: 0,
                historyDays: 0,
                limited: true,
              },
      })),
    [
      products,
      context,
      loading,
      history,
      operationalHistory,
      coverageDays,
      bufferPercent,
      applyPrepCutoff,
    ],
  );
  const baseRows = useMemo<BaseOrderingRow[]>(
    () =>
      forecasts.flatMap((product) => {
        // Catalog suppliers list their linked products, ordered in whole packs.
        const link = catalogSupplier ? linksByProduct.get(product.id) : undefined;
        if (
          internalSupplier
            ? !internalProductIds.has(product.id)
            : catalogSupplier
              ? !link
              : !includeRecipes && product.hasIngredients
        ) {
          return [];
        }
        // Internal orders use the supplier's enabled units, starting in the unit
        // last ordered and suggested in whole units.
        const units = internalSupplier
          ? product.units.filter((unit) => unitEnabled(product.id, unit.id))
          : product.units;
        // Keep a Produkt whose units are all disabled only to fix an order being edited.
        if (!units.length && !editLines.has(product.id)) return [];
        const internalUnit = internalSupplier
          ? (units.find((unit) => unit.id === recentUnitIds.get(product.id)) ??
            units.find((unit) => unit.id === product.unitId) ??
            units[0])
          : undefined;
        const recentUnit =
          internalUnit?.id === product.unitId ? undefined : internalUnit;
        const orderUnitId = link?.unitId ?? internalUnit?.id ?? product.unitId;
        // Units without fractions are suggested in whole units.
        const factor =
          link?.factorToDefault ??
          recentUnit?.factor ??
          (internalUnit && !internalUnit.fractions ? 1 : undefined);
        const catalogItem = link
          ? catalogByNumber.get(link.productNumber)
          : undefined;
        const packs =
          product.forecast.suggested === null || !factor
            ? product.forecast.suggested
            : Math.ceil(product.forecast.suggested / factor - 1e-9) || 0;
        const suggested =
          packs && catalogItem ? Math.max(packs, catalogItem.minOrder) : packs;
        const key = `${locationId}:${product.id}:${orderUnitId}`;
        // Editing starts from the order, with other products at 0.
        const editStart = editOrder
          ? (editLines.get(product.id) ?? [{ unitId: orderUnitId, input: "0" }])
          : undefined;
        return [
          {
            id: product.id,
            name: product.name,
            imageUrl: product.imageUrl,
            category: product.category,
            categoryId: product.categoryId,
            unitId: product.unitId,
            unitName: product.unitName,
            units: product.units,
            hasIngredients: product.hasIngredients,
            prepCutoffPercent: product.prepCutoffPercent,
            rawStock: product.stock,
            lastCountedAt: product.lastCountedAt,
            forecast: product.forecast,
            orderUnits: units,
            key,
            suggested,
            orderUnitId,
            orderUnitName:
              link?.unitName ?? recentUnit?.name ?? product.unitName,
            productNumber: link?.productNumber ?? null,
            linkUnit: link
              ? { name: link.unitName, factor: link.factorToDefault }
              : null,
            catalogItem,
            editStart,
          },
        ];
      }),
    [
      catalogByNumber,
      catalogSupplier,
      editLines,
      editOrder,
      forecasts,
      includeRecipes,
      internalProductIds,
      internalSupplier,
      linksByProduct,
      locationId,
      recentUnitIds,
      unitEnabled,
    ],
  );
  const isInternalSupplier = internalSupplier !== null;
  const rows = useMemo(
    () =>
      baseRows.map((row) => ({
        ...row,
        ...resolveOrderingRowState(
          row,
          overrides[row.key],
          unitLines[row.key],
          isInternalSupplier,
        ),
      })),
    [baseRows, isInternalSupplier, overrides, unitLines],
  );
  // Catalog items without a linked product can still be ordered in whole packs.
  const linkedNumbers = useMemo(
    () =>
      new Set((supplierLinks?.links ?? []).map((link) => link.productNumber)),
    [supplierLinks],
  );
  const baseCatalogRows = useMemo(
    () =>
      catalogSupplier && catalog
        ? catalog.filter((item) => !linkedNumbers.has(item.productNumber))
        : [],
    [catalog, catalogSupplier, linkedNumbers],
  );
  const catalogRows = useMemo(
    () =>
      baseCatalogRows.map((item) => {
        const input = catalogInputs[item.productNumber] ?? "";
        const parsed = parseOrderQuantity(input);
        return {
          ...item,
          input,
          quantity:
            parsed !== null && Number.isInteger(parsed) ? parsed : null,
        };
      }),
    [baseCatalogRows, catalogInputs],
  );
  const {
    orderLines,
    catalogLines,
    plannedCount,
    invalidQuantity,
    orderTotal,
    missingPrices,
  } = useMemo(() => {
    const nextOrderLines: Array<{
      productId: Id<"products">;
      unitId: Id<"units">;
      quantity: number;
    }> = [];
    let nextInvalidQuantity = false;
    let nextOrderTotal = 0;
    let nextMissingPrices = false;
    for (const row of rows) {
      if (row.quantity === null) {
        nextInvalidQuantity = true;
        continue;
      }
      if (row.quantity > 0) {
        if (row.productNumber && !row.catalogItem) nextMissingPrices = true;
        nextOrderTotal += (row.catalogItem?.price ?? 0) * row.quantity;
        for (const line of row.lines) {
          if (line.quantity) {
            nextOrderLines.push({
              productId: row.id,
              unitId: line.unitId,
              quantity: line.quantity,
            });
          }
        }
      }
    }
    const nextCatalogLines: Array<{
      productNumber: string;
      productName: string;
      quantity: number;
    }> = [];
    for (const row of catalogRows) {
      if (row.quantity === null) {
        nextInvalidQuantity = true;
        continue;
      }
      if (row.quantity > 0) {
        nextOrderTotal += row.price * row.quantity;
        nextCatalogLines.push({
          productNumber: row.productNumber,
          productName: row.name,
          quantity: row.quantity,
        });
      }
    }
    return {
      orderLines: nextOrderLines,
      catalogLines: nextCatalogLines,
      plannedCount: nextOrderLines.length + nextCatalogLines.length,
      invalidQuantity: nextInvalidQuantity,
      orderTotal: nextOrderTotal,
      missingPrices: nextMissingPrices,
    };
  }, [catalogRows, rows]);
  // A check only counts for the exact order and date it was made for.
  const supplierCheckKey = useMemo(
    () =>
      sendsToApi
        ? JSON.stringify([supplier?.id, deliveryDate, orderLines, catalogLines])
        : "",
    [catalogLines, deliveryDate, orderLines, sendsToApi, supplier?.id],
  );
  const supplierCheck =
    sendsToApi && checkedOrder?.key === supplierCheckKey ? checkedOrder : null;
  // The internal supplier's bottom categories go last, each under its own heading.
  // A Produkt goes under the most specific chosen category it belongs to.
  const bottomCategoryOf = useMemo(() => {
    const byCategory = new Map<
      Id<"categories">,
      { id: Id<"categories">; name: string; size: number }
    >();
    for (const category of internalSupplier?.bottomCategories ?? []) {
      const size = category.categoryIds.length;
      for (const id of category.categoryIds) {
        const current = byCategory.get(id);
        if (!current || size < current.size) {
          byCategory.set(id, { id: category.id, name: category.name, size });
        }
      }
    }
    return byCategory;
  }, [internalSupplier]);
  const visible = useMemo(
    () =>
      searchProducts(baseRows, search, (row) => {
        const bottom = bottomCategoryOf.get(row.categoryId);
        return {
          name: row.name,
          // The heading a bottom row is shown under also finds it.
          categoryPath: bottom ? `${bottom.name} / ${row.category}` : row.category,
        };
      }),
    [baseRows, bottomCategoryOf, search],
  );
  const { mainRows, bottomSections } = useMemo(() => {
    const sections = (internalSupplier?.bottomCategories ?? []).map(
      (category) => ({ ...category, rows: [] as typeof visible }),
    );
    const main: typeof visible = [];
    for (const row of visible) {
      const id = bottomCategoryOf.get(row.categoryId)?.id;
      const section = sections.find((item) => item.id === id);
      (section?.rows ?? main).push(row);
    }
    return {
      mainRows: main,
      bottomSections: sections.filter((section) => section.rows.length),
    };
  }, [bottomCategoryOf, internalSupplier, visible]);
  const visibleCatalog = useMemo(
    () =>
      searchProducts(baseCatalogRows, search, (row) => ({
        name: `${row.productNumber} ${row.name}`,
        categoryPath: row.category,
      })),
    [baseCatalogRows, search],
  );

  const handleOverrideChange = useCallback((key: string, value: string) => {
    setOverrides((current) => ({ ...current, [key]: value }));
  }, []);
  const handleOverrideReset = useCallback((key: string) => {
    setOverrides((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);
  const handleUnitLinesChange = useCallback(
    (key: string, lines: UnitLineInput[]) => {
      setUnitLines((current) => ({ ...current, [key]: lines }));
    },
    [],
  );
  const handleUnitLinesReset = useCallback((key: string) => {
    setUnitLines((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);
  const handleCatalogQuantityChange = useCallback(
    (productNumber: string, value: string) => {
      setCatalogInputs((current) => ({
        ...current,
        [productNumber]: value,
      }));
    },
    [],
  );

  const supplierItems = [
    { value: NO_SUPPLIER, label: "Alle produkter" },
    ...(suppliers ?? []).map((item) => ({ value: item.id, label: item.name })),
    ...(internalSuppliers ?? []).map((item) => ({
      value: item.locationId,
      label: `${item.name} (intern)`,
    })),
    { value: SUPERMARKET, label: "Supermarked" },
  ];

  const planDayItems = [
    ...planDays.map((day) => ({
      value: day,
      label: windowOrderByDate.has(day)
        ? `${formatPlanDay(day)} (bestilt)`
        : formatPlanDay(day),
    })),
    ...(allowExtraOrders
      ? [{ value: NO_PLAN_DATE, label: "Ingen – ekstra bestilling" }]
      : []),
  ];

  const showSupplierField =
    Boolean(locationId) &&
    settings !== undefined &&
    suppliers !== undefined &&
    internalSuppliers !== undefined &&
    !choosingSupplier;

  const header = (
    <div
      className={cn(
        "grid gap-5 lg:items-center",
        planDays.length
          ? "lg:grid-cols-(--grid-cols-page-header-wide)"
          : "lg:grid-cols-(--grid-cols-page-header)",
      )}
    >
      <div className="flex min-w-0 flex-col gap-2">
        <PageTitle>
          {editing
            ? "Redigér bestilling"
            : supermarket
              ? "Supermarked"
              : "Bestilling"}
        </PageTitle>
      </div>
      {canPlan ? (
        <div className="flex flex-col gap-4">
          {showSupplierField ? (
            <Field>
              <FieldLabel htmlFor="ordering-supplier">Leverandør</FieldLabel>
              <Select
                items={supplierItems}
                value={
                  supermarket
                    ? SUPERMARKET
                    : (supplier?.id ?? internalSupplier?.locationId ?? NO_SUPPLIER)
                }
                onValueChange={(value) => {
                  setDismissedExistingKey(null);
                  setSupplierValue(value ?? NO_SUPPLIER);
                }}
                disabled={busy || editing || suppliers === undefined}
              >
                <SelectTrigger id="ordering-supplier" className="h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {supplierItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          <div className={cn("grid gap-4", planDays.length && "lg:grid-cols-2")}>
            {planDays.length ? (
              <div className="flex flex-col gap-1">
                <Select
                  items={planDayItems}
                  value={planDate}
                  onValueChange={(value) => {
                    if (!value) return;
                    setDismissedExistingKey(null);
                    setPlanDateChoice(value);
                  }}
                  disabled={busy}
                >
                  <SelectTrigger
                    aria-label="Intern levering"
                    className="h-11 w-full"
                  >
                    <span className="text-muted-foreground">Intern levering</span>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {planDayItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {planDate !== NO_PLAN_DATE && !keepsSavedDay ? (
                  <p className="text-sm text-muted-foreground">
                    Bestil senest{" "}
                    {planDayFormatter.format(parseDateKey(addDays(planDate, -1)))}{" "}
                    kl. {timeValue(deadlineMinute).replace(":", ".")}
                  </p>
                ) : null}
              </div>
            ) : null}
            <Field>
              <FieldLabel htmlFor="ordering-location" className="sr-only">Lokation</FieldLabel>
              <LocationField
                id="ordering-location"
                locations={locations}
                value={locationId}
                locked={isLocked || editing}
                lockedName={
                  editing
                    ? locations.find((location) => location.id === locationId)
                        ?.name
                    : lockedName
                }
                disabled={busy || !locations.length}
                onValueChange={(value) => {
                  const location = locations.find((item) => item.id === value);
                  if (location) {
                    setDismissedExistingKey(null);
                    setOrderingLocation(organizationId, location.id);
                    setAsOf(currentHour());
                  }
                }}
              />
            </Field>
          </div>
        </div>
      ) : null}
    </div>
  );

  async function exportPlan() {
    if (
      !locationId ||
      !context ||
      loading ||
      invalidQuantity ||
      !plannedCount ||
      busy
    )
      return;
    if (submitting.current) return;
    submitting.current = true;
    setExporting(true);
    try {
      const result = await convex.query(api.ordering.prepareExport, {
        locationId,
        supplierId: supplier?.id,
        fulfillingLocationId: internalSupplier?.locationId,
        lines: orderLines,
        catalogLines,
      });
      if (!mounted.current) return;
      downloadOrderCsv({
        ...result,
        locationId,
        fromDate: context.today,
        toDate: shiftOrderDate(context.today, coverageDays - 1),
      });
      toast.success("Bestillingen er eksporteret som CSV");
    } catch (error) {
      if (mounted.current)
        toast.error(
          getUserErrorMessage(error, "Bestillingen kunne ikke eksporteres"),
        );
    } finally {
      submitting.current = false;
      if (mounted.current) setExporting(false);
    }
  }

  async function submitOrder() {
    if (
      !canPlace ||
      !locationId ||
      !context ||
      loading ||
      invalidQuantity ||
      !plannedCount ||
      plannedCount > maxLines ||
      existingWindowOrder !== null ||
      submitting.current
    ) return;
    submitting.current = true;
    setPlacing(true);
    if (editOrder) {
      try {
        await updateOrder({
          orderId: editOrder.id,
          lines: orderLines,
          comment,
          planDate: planDate === NO_PLAN_DATE ? null : planDate,
        });
        if (!mounted.current) return;
        setPlaced(true);
        setConfirmingFor(null);
        toast.success("Bestillingen er opdateret");
        router.push("/ordering/history");
      } catch (error) {
        if (mounted.current) {
          toast.error(
            getUserErrorMessage(error, "Bestillingen kunne ikke opdateres"),
          );
        }
      } finally {
        submitting.current = false;
        if (mounted.current) setPlacing(false);
      }
      return;
    }
    try {
      const emailed = !sendsToApi && Boolean(supplier?.email && sendEmail);
      let acceptedWarnings: string[] | undefined;
      if (sendsToApi && supplier) {
        let check = supplierCheck;
        if (!check) {
          const key = supplierCheckKey;
          check = {
            key,
            ...(await checkAbOrder({
              locationId,
              supplierId: supplier.id,
              lines: orderLines,
              catalogLines,
              deliveryDate,
            })),
          };
          if (!mounted.current) return;
          if (check.errors.length || check.warnings.length) {
            setCheckedOrder(check);
            return;
          }
        }
        if (check.errors.length) return;
        acceptedWarnings = check.warnings.map((warning) => warning.key);
      }
      await placeOrder({
        locationId,
        supplierId: supplier?.id,
        fulfillingLocationId: internalSupplier?.locationId,
        sendEmail: emailed,
        fromDate: context.today,
        coverageDays,
        bufferPercent,
        lines: orderLines,
        catalogLines,
        ...(internalSupplier ? { comment } : {}),
        ...(internalSupplier && planDate !== NO_PLAN_DATE ? { planDate } : {}),
        ...(sendsToApi ? { deliveryDate, acceptedWarnings } : {}),
      });
      cancelPendingDraft();
      if (draftUserId) clearOrderingDraft(organizationId, draftUserId, locationId);
      if (!mounted.current) return;
      setPlaced(true);
      setOrderingLocation(organizationId, locationId);
      setConfirmingFor(null);
      toast.success(
        emailed
          ? `Bestillingen er gemt og sendes til ${supplier?.email}`
          : sendsToApi
            ? `Bestillingen er gemt og sendes til ${supplierCatalog?.name}`
            : internalSupplier
            ? `Bestillingen er sendt til ${internalSupplier.name}`
            : "Bestillingen er gemt i bestillingshistorikken",
      );
      router.push("/ordering/history");
    } catch (error) {
      if (mounted.current) {
        toast.error(getUserErrorMessage(error, "Bestillingen kunne ikke afgives"));
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setPlacing(false);
    }
  }

  function openExistingOrder(orderId: Id<"orders">) {
    cancelPendingDraft();
    if (draftUserId && locationId) {
      clearOrderingDraft(organizationId, draftUserId, locationId);
    }
    router.push(`/ordering?order=${orderId}`);
  }

  function discardDraft() {
    cancelPendingDraft();
    setSupplierValue(null);
    setOverrides({});
    setUnitLines({});
    setCatalogInputs({});
    setSendEmail(true);
    setDraftNoticeVisible(false);
  }

  const draftNotice =
    draftNoticeVisible &&
    (supplierChoice ||
      Object.keys(overrides).length > 0 ||
      Object.keys(unitLines).length > 0 ||
      Object.keys(catalogInputs).length > 0) ? (
      <DraftRestoredNotice
        description="Din ufærdige bestilling er hentet frem igen."
        onDiscard={discardDraft}
      />
    ) : null;

  const orderingTable = (tableRows: typeof visible) => (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Produkt</TableHead>
            <TableHead>Lager</TableHead>
            <TableHead className="whitespace-normal">Forventet forbrug</TableHead>
            {catalogSupplier ? (
              <TableHead className="whitespace-normal">Pris pr. pakke</TableHead>
            ) : null}
            <TableHead>Forslag</TableHead>
            <TableHead className="w-32">Bestil</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tableRows.map((row) => (
            <OrderingTableRow
              key={row.id}
              row={row}
              override={overrides[row.key]}
              rowUnitLines={unitLines[row.key]}
              internalSupplier={isInternalSupplier}
              catalogSupplier={catalogSupplier}
              supplierCatalogName={supplierCatalog?.name ?? ""}
              catalogLoaded={Boolean(catalog)}
              applyPrepCutoff={applyPrepCutoff}
              busy={busy}
              editing={editing}
              onOverrideChange={handleOverrideChange}
              onOverrideReset={handleOverrideReset}
              onUnitLinesChange={handleUnitLinesChange}
              onUnitLinesReset={handleUnitLinesReset}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );

  return (
    <>
      <AppPageHeader>{header}</AppPageHeader>
      {draftNotice}
      {!canPlan ? (
        <Alert variant="destructive">
          <AlertTitle>Ingen adgang</AlertTitle>
          <AlertDescription>
            Du har ikke adgang til at planlægge bestillinger.
          </AlertDescription>
        </Alert>
      ) : editing && editOrder === undefined ? (
        <Skeleton className="h-72 w-full" />
      ) : editing &&
        (editOrder === null ||
          (internalSuppliers !== undefined && !internalSupplier)) ? (
        <Alert variant="destructive">
          <AlertTitle>Bestillingen kan ikke redigeres</AlertTitle>
          <AlertDescription>
            <div className="flex flex-col items-start gap-3">
              Der er allerede oprettet en transfer for den, eller den kan ikke
              længere bestilles hos leverandøren.
              <Button
                variant="outline"
                render={<Link href="/ordering/history" />}
                nativeButton={false}
              >
                Til bestillingshistorikken
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : !locationId ? (
        <Empty appearance="outlined" className="min-h-72">
          <EmptyHeader>
            <EmptyTitle>Ingen lokationer</EmptyTitle>
            <EmptyDescription>
              Du skal have adgang til en lokation for at planlægge en
              bestilling.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : settings === undefined ||
        suppliers === undefined ||
        internalSuppliers === undefined ? (
        <OrderingChoiceSkeleton />
      ) : choosingSupplier ? (
        <section
          aria-labelledby="ordering-choose-supplier"
          className="mt-4 flex flex-col gap-4 pb-40"
        >
          <h2 id="ordering-choose-supplier" className="text-xl font-semibold">
            Hvem vil du bestille hos?
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              ...suppliers.map((item) => ({
                value: item.id as string,
                label: item.name,
                description:
                  item.catalog
                    ? `Koblede produkter med priser fra ${supplierCatalogs[item.catalog].name}`
                    : "Alle produkter, der kan bestilles",
                Icon: TruckIcon,
              })),
              ...(internalSuppliers ?? []).map((item) => ({
                value: item.locationId as string,
                label: item.name,
                description: "Intern bestilling, som leveres med en transfer",
                Icon: StoreIcon,
              })),
              {
                value: SUPERMARKET,
                label: "Supermarked",
                description:
                  "Registrér varer købt i supermarked med pris og kvittering",
                Icon: ShoppingBasketIcon,
              },
              {
                value: NO_SUPPLIER,
                label: "Alle produkter",
                description: "Uden leverandørpriser",
                Icon: LayoutGridIcon,
              },
            ].map((option) => (
              <Card
                key={option.value}
                role="button"
                tabIndex={0}
                appearance="menu"
                className="cursor-pointer"
                onClick={() => {
                  setDismissedExistingKey(null);
                  setSupplierValue(option.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setDismissedExistingKey(null);
                    setSupplierValue(option.value);
                  }
                }}
              >
                <CardHeader>
                  <CardTitle>
                    <span className="flex items-center gap-2">
                      <option.Icon className="size-5" />
                      {option.label}
                    </span>
                  </CardTitle>
                  <CardDescription>{option.description}</CardDescription>
                  <CardAction>
                    <ChevronRightIcon aria-hidden="true" className="text-muted-foreground" />
                  </CardAction>
                </CardHeader>
              </Card>
            ))}
          </div>
        </section>
      ) : supermarket ? (
        <SupermarketOrderForm
          key={locationId}
          locationId={locationId}
          today={context?.today}
          currency={context?.currency ?? "DKK"}
          products={products}
          navigation={navigation}
          onBusyChange={setSupermarketBusy}
        />
      ) : (
        <div className="flex flex-col gap-5 pb-72 sm:pb-56 lg:pb-40">
          {existingWindowOrder && internalSupplier ? (
            <Alert>
              <AlertTitle>
                {existingWindowOrder.fulfillmentStatus === "open"
                  ? "Der findes allerede en bestilling til denne levering"
                  : "Der er allerede oprettet en transfer til denne levering"}
              </AlertTitle>
              <AlertDescription>
                <div className="flex flex-col items-start gap-3">
                  <span>
                    {existingWindowOrder.fulfillmentStatus === "open"
                      ? `Der er allerede afgivet en bestilling hos ${internalSupplier.name} til ${formatPlanDay(existingWindowOrder.planDate)} (${existingWindowOrder.itemCount} ${existingWindowOrder.itemCount === 1 ? "produkt" : "produkter"}, afgivet af ${existingWindowOrder.createdByName}).`
                      : `Der er allerede afgivet en bestilling og oprettet en transfer hos ${internalSupplier.name} til ${formatPlanDay(existingWindowOrder.planDate)}.`}{" "}
                    Du kan kun afgive én bestilling pr. lokation pr.
                    bestillingsvindue.
                  </span>
                  {existingWindowOrder.fulfillmentStatus === "open" &&
                  canPlace ? (
                    <Button
                      variant="outline"
                      onClick={() => openExistingOrder(existingWindowOrder.id)}
                    >
                      <PencilIcon data-icon="inline-start" />
                      Redigér bestilling
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      render={<Link href="/ordering/history" />}
                      nativeButton={false}
                    >
                      Se bestillingshistorik
                    </Button>
                  )}
                </div>
              </AlertDescription>
            </Alert>
          ) : null}
          {invalidQuantity ? (
            <Alert variant="destructive">
              <AlertTitle>Kontrollér mængderne</AlertTitle>
              <AlertDescription>
                {catalogSupplier
                  ? "Vælg hele pakker fra 0 til 1.000.000."
                  : internalSupplier
                    ? "Vælg mængder fra 0 til 1.000.000 i enheder, der kan bestilles. Kun vægt- og volumenenheder må have decimaler."
                    : "Vælg bestillingsmængder fra 0 til 1.000.000 med højst seks decimaler."}
              </AlertDescription>
            </Alert>
          ) : null}
          {catalogSupplier && catalog === null ? (
            <Alert variant="destructive">
              <AlertTitle>{supplierCatalog?.name}-kataloget kunne ikke hentes</AlertTitle>
              <AlertDescription>
                <div className="flex flex-col items-start gap-3">
                  Priser, lager og leveringstid vises ikke. Du kan stadig bestille de koblede produkter.
                  <Button variant="outline" onClick={reloadCatalog}>
                    <RefreshCwIcon data-icon="inline-start" />
                    Prøv igen
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="flex flex-wrap items-center gap-4">
            <InputGroup className="h-11 w-full sm:max-w-80">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="Søg produkter eller kategori"
                aria-label="Søg produkter eller kategori"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </InputGroup>
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              <HelpTooltip
                label="bestillingsforslag"
                content={
                  <div className="flex max-w-sm flex-col gap-2">
                    <p>
                      Forslag bruger op til 90 dages produktforbrug. De
                      seneste otte uger vægter i grundprognosen.
                      Åbningstider og lukkedage medregnes; natåbent fordeles
                      på kalenderdage. Vejr og helligdage læres særskilt fra
                      hvert produkts mængder, når der er nok historik. Staff
                      food og aktiv Waste fremskrives separat og lægges til.
                      Waste kan indgå på lukkedage. Opskrifter i Staff food
                      og Waste omregnes med de nuværende ingredienser. Waste
                      skelner endnu ikke mellem forberedelsestab og
                      undgåeligt spild. Buffer lægges til, og positiv
                      lagerbeholdning trækkes fra. Indgående leverancer er
                      ikke medregnet.
                    </p>
                    {context?.warning ? <p>{context.warning}</p> : null}
                    {operationalHistory.staffFood.unresolvedCount +
                      operationalHistory.waste.unresolvedCount >
                    0 ? (
                      <p>
                        Nogle Staff food- eller Waste-registreringer mangler
                        produkt- eller enhedskoblinger. Forslagene kan være
                        for lave.
                      </p>
                    ) : null}
                    {history.unmappedQuantity > 0 ? (
                      <p>
                        {numberFormatter.format(history.unmappedQuantity)}{" "}
                        solgte enheder mangler produkt- eller
                        enhedskoblinger. Forslagene kan være for lave.
                      </p>
                    ) : null}
                    {context ? <p>{context.environment.message}</p> : null}
                    <p>
                      Vejr fra{" "}
                      <a
                        className="underline"
                        href="https://openweathermap.org/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        OpenWeather
                      </a>
                      , bearbejdet til prognoser under{" "}
                      <a
                        className="underline"
                        href="https://creativecommons.org/licenses/by-sa/4.0/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        CC BY-SA 4.0
                      </a>
                      . Helligdage fra{" "}
                      <a
                        className="underline"
                        href="https://nagerholidays.com/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Nager.Holidays
                      </a>
                      .
                    </p>
                  </div>
                }
              />
              <Button
                variant="outline"
                size="lg"
                disabled={busy || loading}
                onClick={async () => {
                  setAsOf(currentHour());
                  if (!locationId) return;
                  try {
                    await refreshEnvironment({ locationId });
                    toast.success(
                      "Forslag opdateres. Vejr og helligdage genbruges i op til ti minutter.",
                    );
                  } catch (error) {
                    toast.error(
                      getUserErrorMessage(
                        error,
                        "Prognosen kunne ikke opdateres",
                      ),
                    );
                  }
                }}
              >
                <RefreshCwIcon data-icon="inline-start" />
                Opdatér forslag
              </Button>
            </div>
          </div>
          {loading ? (
            <div role="status" className="flex flex-col gap-3">
              <p className="text-sm text-muted-foreground">
                Indlæser produkter, salg, Staff food og Waste…
              </p>
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} className="h-20 w-full" />
              ))}
            </div>
          ) : !visible.length && !visibleCatalog.length ? (
            <Empty appearance="outlined" className="min-h-64">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ShoppingCartIcon />
                </EmptyMedia>
                <EmptyTitle>Ingen produkter at vise</EmptyTitle>
                <EmptyDescription>
                  {catalogSupplier && !rows.length
                    ? `Ingen produkter er koblet til ${supplierCatalog?.name} endnu. Kobl dem under Administration → Integrationer → ${supplierCatalog?.name}.`
                    : internalSupplier && !rows.length
                      ? `Ingen produkter kan bestilles hos ${internalSupplier.name}. Vælg dem under Administration → Bestilling.`
                      : "Prøv en anden søgning, eller tilpas filtrene."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
            {mainRows.length ? orderingTable(mainRows) : null}
            {bottomSections.map((section) => (
              <section
                key={section.id}
                aria-labelledby={`ordering-section-${section.id}`}
                className="flex flex-col gap-2"
              >
                <h2
                  id={`ordering-section-${section.id}`}
                  className="flex items-baseline gap-2 text-base font-semibold"
                >
                  {section.name}
                  <span className="text-sm font-normal text-muted-foreground">
                    {section.rows.length}{" "}
                    {section.rows.length === 1 ? "produkt" : "produkter"}
                  </span>
                </h2>
                {orderingTable(section.rows)}
              </section>
            ))}
            {visibleCatalog.length ? (
              <CatalogItemsTable
                supplierName={supplier?.name ?? ""}
                rows={visibleCatalog}
                catalogInputs={catalogInputs}
                search={search}
                disabled={busy}
                onQuantityChange={handleCatalogQuantityChange}
              />
            ) : null}
            </>
          )}
          {!canExport ? (
            <p className="text-sm text-muted-foreground">
              Du mangler adgang til at eksportere bestillinger.
            </p>
          ) : null}
          {!canPlace ? (
            <p className="text-sm text-muted-foreground">
              Du mangler adgang til at afgive bestillinger.
            </p>
          ) : null}
          {plannedCount > maxLines ? (
            <FieldError>Vælg højst {maxLines} produkter ad gangen.</FieldError>
          ) : null}
          <AppBottomBar>
            <div className="mx-auto flex w-full max-w-(--container-page) flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              {navigation ? <div className="min-w-0" inert={busy}>{navigation}</div> : null}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:ml-auto sm:gap-4">
              <div className="flex flex-1 basis-32 items-center gap-1 sm:flex-initial">
                <p className="text-sm font-medium sm:text-base">
                  {plannedCount} produkter
                  <span className="max-sm:sr-only"> i bestillingen</span>
                  {catalogSupplier && catalog
                    ? ` · ${priceFormatter.format(orderTotal)} kr.${missingPrices ? " (uden ukendte priser)" : ""}`
                    : ""}
                </p>
                <HelpTooltip
                  label="produkter i bestillingen"
                  content="Bestillingen og CSV-filen indeholder alle medtagne produkter med mængder over 0, også uden for søgningen."
                />
              </div>
                <div className="ml-auto flex gap-2">
                  {editing ? (
                    <Button
                      size="lg"
                      variant="outline"
                      className="h-11 sm:h-12"
                      disabled={busy}
                      render={<Link href="/ordering/history" />}
                      nativeButton={false}
                    >
                      Annullér
                    </Button>
                  ) : null}
                  <Button
                    size="lg"
                    variant="outline"
                    className="h-11 max-sm:w-11 sm:h-12"
                    disabled={
                      !canExport ||
                      loading ||
                      invalidQuantity ||
                      plannedCount === 0 ||
                      plannedCount > maxLines ||
                      busy
                    }
                    onClick={() => void exportPlan()}
                  >
                    {exporting ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <DownloadIcon data-icon="inline-start" />
                    )}
                    <span className="sr-only sm:not-sr-only">Eksportér CSV</span>
                  </Button>
                  <Button
                    size="lg"
                    className="h-11 sm:h-12"
                    disabled={
                      !canPlace ||
                      loading ||
                      invalidQuantity ||
                      plannedCount === 0 ||
                      plannedCount > maxLines ||
                      existingWindowOrder !== null ||
                      busy
                    }
                    onClick={() => setConfirmingFor(planDate)}
                  >
                    {editing ? "Gem ændringer" : "Afgiv bestilling"}
                  </Button>
                </div>
              </div>
            </div>
          </AppBottomBar>
          <AlertDialog
            open={confirmingFor === planDate}
            onOpenChange={(open) => {
              if (submitting.current) return;
              setConfirmingFor(open ? planDate : null);
              setCheckedOrder(null);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {editing ? "Gem ændringerne?" : "Afgiv bestillingen?"}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {plannedCount} {plannedCount === 1 ? "Produkt" : "Produkter"}
                  {supplierName ? ` hos ${supplierName}` : ""}.
                  {internalSupplier && planDays.length
                    ? planDate === NO_PLAN_DATE
                      ? " Ekstra bestilling uden for Prepplanen."
                      : ` Til intern levering ${formatDelivery(planDate)}.`
                    : ""}
                  {sendsToApi
                    ? ` Bestillingen sendes direkte til ${supplierCatalog?.name}.`
                    : supplier && !supplier.email
                      ? " Bestillingen sendes ikke automatisk til leverandøren."
                      : ""}
                </AlertDialogDescription>
              </AlertDialogHeader>
              {supplier?.email && !sendsToApi ? (
                <Field orientation="horizontal">
                  <Checkbox
                    id="ordering-send-email"
                    checked={sendEmail}
                    onCheckedChange={(checked) => setSendEmail(checked === true)}
                    disabled={placing}
                  />
                  <FieldLabel htmlFor="ordering-send-email">
                    Send bestillingen til {supplier.email}
                  </FieldLabel>
                </Field>
              ) : null}
              {sendsToApi ? (
                <Field>
                  <FieldLabel htmlFor="ordering-delivery-date">
                    Leveringsdato
                  </FieldLabel>
                  <DatePicker
                    id="ordering-delivery-date"
                    value={deliveryDate}
                    min={context?.today}
                    required
                    onValueChange={setDeliveryDateInput}
                    disabled={placing}
                  />
                </Field>
              ) : null}
              {supplierCheck?.errors.length ? (
                <Alert variant="destructive">
                  <AlertTitle>
                    {supplierCatalog?.name} kan ikke modtage bestillingen
                  </AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-4">
                      {supplierCheck.errors.map((error, index) => (
                        <li key={index}>{error.message}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
              {supplierCheck?.warnings.length ? (
                <Alert>
                  <AlertTitle>Advarsler fra {supplierCatalog?.name}</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-4">
                      {supplierCheck.warnings.map((warning, index) => (
                        <li key={index}>{warning.message}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
              {internalSupplier ? (
                <Field>
                  <FieldLabel htmlFor="ordering-comment">
                    Kommentar (valgfri)
                  </FieldLabel>
                  <Textarea
                    id="ordering-comment"
                    value={comment}
                    maxLength={500}
                    onChange={(event) => setCommentInput(event.target.value)}
                    placeholder={`Besked til ${internalSupplier.name}`}
                    disabled={placing}
                  />
                </Field>
              ) : null}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={placing}>Annullér</AlertDialogCancel>
                <AlertDialogAction
                  disabled={
                    placing ||
                    (sendsToApi && !deliveryDate) ||
                    Boolean(supplierCheck?.errors.length)
                  }
                  onClick={(event) => {
                    event.preventDefault();
                    void submitOrder();
                  }}
                >
                  {placing ? <Spinner data-icon="inline-start" /> : null}
                  {editing
                    ? "Gem ændringer"
                    : supplierCheck?.warnings.length &&
                        !supplierCheck.errors.length
                      ? "Acceptér og afgiv"
                      : "Afgiv bestilling"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <AlertDialog
            open={showExistingOrderPrompt}
            onOpenChange={(open) => {
              if (!open && existingWindowKey) {
                setDismissedExistingKey(existingWindowKey);
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {existingWindowOrder?.fulfillmentStatus === "open"
                    ? "Du har allerede en bestilling"
                    : "Bestilling allerede afgivet"}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {existingWindowOrder && internalSupplier
                    ? existingWindowOrder.fulfillmentStatus === "open"
                      ? `Der er allerede afgivet en bestilling hos ${internalSupplier.name} til ${formatPlanDay(existingWindowOrder.planDate)} (${existingWindowOrder.itemCount} ${existingWindowOrder.itemCount === 1 ? "produkt" : "produkter"}, afgivet af ${existingWindowOrder.createdByName}). Du kan kun afgive én bestilling pr. lokation pr. bestillingsvindue.`
                      : `Der er allerede afgivet en bestilling og oprettet en transfer hos ${internalSupplier.name} til ${formatPlanDay(existingWindowOrder.planDate)}. Du kan kun afgive én bestilling pr. lokation pr. bestillingsvindue.`
                    : null}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>
                  {hasOtherPlanChoice ? "Vælg en anden dag" : "Luk"}
                </AlertDialogCancel>
                {existingWindowOrder?.fulfillmentStatus === "open" &&
                canPlace ? (
                  <AlertDialogAction
                    onClick={() => openExistingOrder(existingWindowOrder.id)}
                  >
                    <PencilIcon data-icon="inline-start" />
                    Redigér bestilling
                  </AlertDialogAction>
                ) : (
                  <AlertDialogAction
                    render={<Link href="/ordering/history" />}
                    nativeButton={false}
                  >
                    Se bestillingshistorik
                  </AlertDialogAction>
                )}
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
      {canPlan && (!locationId || choosingSupplier) && navigation ? (
        <AppBottomBar>
          <div className="mx-auto w-full max-w-(--container-page)">
            {navigation}
          </div>
        </AppBottomBar>
      ) : null}
    </>
  );
}

const OrderingTableRow = memo(function OrderingTableRow({
  row,
  override,
  rowUnitLines,
  internalSupplier,
  catalogSupplier,
  supplierCatalogName,
  catalogLoaded,
  applyPrepCutoff,
  busy,
  editing,
  onOverrideChange,
  onOverrideReset,
  onUnitLinesChange,
  onUnitLinesReset,
}: {
  row: BaseOrderingRow;
  override: string | undefined;
  rowUnitLines: UnitLineInput[] | undefined;
  internalSupplier: boolean;
  catalogSupplier: boolean;
  supplierCatalogName: string;
  catalogLoaded: boolean;
  applyPrepCutoff: boolean;
  busy: boolean;
  editing: boolean;
  onOverrideChange: (key: string, value: string) => void;
  onOverrideReset: (key: string) => void;
  onUnitLinesChange: (key: string, lines: UnitLineInput[]) => void;
  onUnitLinesReset: (key: string) => void;
}) {
  const { input, lines, quantity, stock, stockUnitName, edited } =
    resolveOrderingRowState(row, override, rowUnitLines, internalSupplier);

  const unusedUnits = internalSupplier
    ? row.orderUnits.filter(
        (unit) => !lines.some((line) => line.unitId === unit.id),
      )
    : [];

  return (
    <TableRow className="h-20">
      <TableCell appearance="spaced" className="whitespace-normal">
        <div className="flex items-center gap-3">
          <Avatar className="size-14 shrink-0">
            <AvatarImage src={row.imageUrl ?? undefined} alt="" />
            <AvatarFallback>
              <PackageOpenIcon className="size-6" />
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="font-medium">{row.name}</div>
            <div className="text-sm text-muted-foreground">
              {row.productNumber ? `${row.productNumber} · ` : ""}
              {row.category} · {row.orderUnitName}
            </div>
            {row.hasIngredients ? (
              <Badge variant="secondary">Har ingredienser</Badge>
            ) : null}
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-normal">
        {stock === null ? "Ukendt" : stockFormatter.format(stock)}
        <div className="text-xs text-muted-foreground">{stockUnitName}</div>
      </TableCell>
      <TableCell className="whitespace-normal">
        {row.forecast.demand === null
          ? "Intet forbrugsgrundlag"
          : numberFormatter.format(row.forecast.demand)}
        {row.forecast.staffFoodDemand > 0 || row.forecast.wasteDemand > 0 ? (
          <div className="text-xs text-muted-foreground">
            Heraf Staff food:{" "}
            {numberFormatter.format(row.forecast.staffFoodDemand)} · Waste:{" "}
            {numberFormatter.format(row.forecast.wasteDemand)}
          </div>
        ) : null}
        {row.forecast.demand !== null && row.forecast.limited ? (
          <div className="text-xs text-muted-foreground">
            Begrænset datagrundlag
          </div>
        ) : null}
      </TableCell>
      {catalogSupplier ? (
        <TableCell className="whitespace-normal">
          <CatalogItemDetails
            supplierName={supplierCatalogName}
            item={row.catalogItem}
            catalogLoaded={catalogLoaded}
            quantity={quantity}
          />
        </TableCell>
      ) : null}
      <TableCell className="whitespace-normal">
        {row.suggested === null
          ? "Angiv manuelt"
          : numberFormatter.format(row.suggested)}
        {row.productNumber || internalSupplier ? (
          <div className="text-xs text-muted-foreground">
            {row.orderUnitName}
          </div>
        ) : null}
        {applyPrepCutoff &&
        row.suggested !== null &&
        row.prepCutoffPercent ? (
          <div className="text-xs text-muted-foreground">
            Inkl. {numberFormatter.format(row.prepCutoffPercent)} % svind
          </div>
        ) : null}
      </TableCell>
      <TableCell>
        {internalSupplier ? (
          <div className="flex min-w-64 flex-col gap-2">
            {lines.map((line, index) => {
              const lineUnit = row.units.find(
                (unit) => unit.id === line.unitId,
              );
              const unitName = lineUnit?.name ?? "";
              const unitItems = row.units
                .filter(
                  (unit) =>
                    unit.id === line.unitId ||
                    (row.orderUnits.some((item) => item.id === unit.id) &&
                      !lines.some((other) => other.unitId === unit.id)),
                )
                .map((unit) => ({ value: unit.id, label: unit.name }));
              const update = (next: {
                unitId?: Id<"units">;
                input?: string;
              }) =>
                onUnitLinesChange(
                  row.key,
                  lines.map((item, itemIndex) => ({
                    unitId: item.unitId,
                    input: item.input,
                    ...(itemIndex === index ? next : {}),
                  })),
                );
              return (
                <div key={index} className="flex flex-col gap-1">
                  <Field
                    orientation="horizontal"
                    data-invalid={line.quantity === null}
                  >
                    <Input
                      id={`quantity-${row.id}-${index}`}
                      aria-label={`Bestil ${row.name} i ${unitName}`}
                      value={line.input}
                      inputMode={lineUnit?.fractions ? "decimal" : "numeric"}
                      className="h-11 w-24"
                      disabled={busy}
                      aria-invalid={line.quantity === null}
                      onChange={(event) => update({ input: event.target.value })}
                    />
                    <Select
                      items={unitItems}
                      value={line.unitId}
                      onValueChange={(value) => {
                        if (value) update({ unitId: value as Id<"units"> });
                      }}
                      disabled={busy || unitItems.length < 2}
                    >
                      <SelectTrigger
                        className="h-11! w-32"
                        aria-label={`Enhed for ${row.name}`}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {unitItems.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    {lines.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-lg"
                        className="size-11"
                        aria-label={`Fjern ${unitName} for ${row.name}`}
                        disabled={busy}
                        onClick={() =>
                          onUnitLinesChange(
                            row.key,
                            lines
                              .filter((_, itemIndex) => itemIndex !== index)
                              .map(({ unitId, input: lineInput }) => ({
                                unitId,
                                input: lineInput,
                              })),
                          )
                        }
                      >
                        <XIcon />
                      </Button>
                    ) : null}
                  </Field>
                  {line.disabled && line.quantity === null ? (
                    <FieldError>
                      Enheden kan ikke længere bestilles. Vælg en anden.
                    </FieldError>
                  ) : line.fraction ? (
                    <FieldError>Brug hele tal for {unitName}.</FieldError>
                  ) : null}
                </div>
              );
            })}
            <div className="flex flex-wrap gap-1">
              {unusedUnits.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    onUnitLinesChange(row.key, [
                      ...lines.map(({ unitId, input: lineInput }) => ({
                        unitId,
                        input: lineInput,
                      })),
                      { unitId: unusedUnits[0].id, input: "" },
                    ])
                  }
                >
                  <PlusIcon data-icon="inline-start" />
                  Tilføj enhed
                </Button>
              ) : null}
              {edited ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => onUnitLinesReset(row.key)}
                >
                  {editing ? "Fortryd" : "Brug forslag"}
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <Field data-invalid={quantity === null} className="min-w-24">
            <Input
              id={`quantity-${row.id}`}
              aria-label={`Bestil ${row.name} i ${row.orderUnitName}`}
              value={input}
              inputMode="decimal"
              className="h-11"
              disabled={busy}
              aria-invalid={quantity === null}
              onChange={(event) => onOverrideChange(row.key, event.target.value)}
            />
            {edited ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => onOverrideReset(row.key)}
              >
                Brug forslag
              </Button>
            ) : null}
          </Field>
        )}
      </TableCell>
    </TableRow>
  );
});

const CatalogItemRow = memo(function CatalogItemRow({
  item,
  input,
  supplierName,
  disabled,
  onQuantityChange,
}: {
  item: CatalogProduct;
  input: string;
  supplierName: string;
  disabled: boolean;
  onQuantityChange: (productNumber: string, value: string) => void;
}) {
  const parsed = parseOrderQuantity(input);
  const quantity =
    parsed !== null && Number.isInteger(parsed) ? parsed : null;

  return (
    <TableRow className="h-20">
      <TableCell appearance="spaced" className="whitespace-normal">
        <div className="flex items-center gap-3">
          <CatalogPicture src={item.pictureUrl} className="size-14" />
          <div className="min-w-0">
            <div className="font-medium">{item.name}</div>
            <div className="text-sm text-muted-foreground">
              {item.productNumber} · {item.category}
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-normal">
        <CatalogItemDetails
          supplierName={supplierName}
          item={item}
          catalogLoaded
          quantity={quantity}
        />
      </TableCell>
      <TableCell>
        <Field data-invalid={quantity === null} className="min-w-24">
          <Input
            id={`catalog-quantity-${item.productNumber}`}
            aria-label={`Bestil ${item.name} i pakker`}
            value={input}
            inputMode="numeric"
            placeholder="0"
            className="h-11"
            disabled={disabled}
            aria-invalid={quantity === null}
            onChange={(event) =>
              onQuantityChange(item.productNumber, event.target.value)
            }
          />
        </Field>
      </TableCell>
    </TableRow>
  );
});

const CatalogItemsTable = memo(function CatalogItemsTable({
  supplierName,
  rows,
  catalogInputs,
  search,
  disabled,
  onQuantityChange,
}: {
  supplierName: string;
  rows: readonly CatalogProduct[];
  catalogInputs: Record<string, string>;
  search: string;
  disabled: boolean;
  onQuantityChange: (productNumber: string, value: string) => void;
}) {
  const [pageState, setPageState] = useState({
    search,
    limit: CATALOG_PAGE_SIZE,
  });
  const visibleLimit =
    pageState.search === search ? pageState.limit : CATALOG_PAGE_SIZE;
  const displayedRows = useMemo(
    () => rows.slice(0, visibleLimit),
    [rows, visibleLimit],
  );
  const remaining = rows.length - displayedRows.length;

  return (
    <section
      aria-labelledby="ordering-catalog-items"
      className="flex flex-col gap-3"
    >
      <div className="flex items-center gap-1">
        <h2 id="ordering-catalog-items" className="text-lg font-semibold">
          Andre varer fra {supplierName}
        </h2>
        <HelpTooltip
          label="andre varer"
          content="Varer fra kataloget, der ikke er koblet til et produkt. De bestilles i hele pakker uden forslag og påvirker ikke lageret."
        />
      </div>
      <div className="overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vare</TableHead>
              <TableHead className="whitespace-normal">Pris pr. pakke</TableHead>
              <TableHead className="w-32 whitespace-normal">Bestil pakker</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {displayedRows.map((row) => (
              <CatalogItemRow
                key={row.productNumber}
                item={row}
                input={catalogInputs[row.productNumber] ?? ""}
                supplierName={supplierName}
                disabled={disabled}
                onQuantityChange={onQuantityChange}
              />
            ))}
          </TableBody>
        </Table>
      </div>
      {remaining > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() =>
              setPageState({
                search,
                limit: visibleLimit + CATALOG_PAGE_SIZE,
              })
            }
          >
            Vis flere
          </Button>
          <span className="text-sm text-muted-foreground">
            Viser {displayedRows.length} af {rows.length} varer
          </span>
        </div>
      ) : null}
    </section>
  );
});

/** Price, pack size and supplier warnings for a catalog item. */
function CatalogItemDetails({
  supplierName,
  item,
  catalogLoaded,
  quantity,
}: {
  supplierName: string;
  item: CatalogProduct | undefined;
  catalogLoaded: boolean;
  quantity: number | null;
}) {
  if (!item) {
    return catalogLoaded ? (
      <div className="text-xs font-medium text-destructive">Ikke i kataloget</div>
    ) : null;
  }
  const ordered = quantity ?? 0;
  return (
    <>
      {priceFormatter.format(item.price)}
      <div className="text-xs text-muted-foreground">
        {numberFormatter.format(item.unitAmount)} pr. pakke
      </div>
      {item.leadTimeDays > 1 ? (
        <Badge variant="secondary">Leveringstid {item.leadTimeDays} dage</Badge>
      ) : null}
      {ordered > 0 && ordered < item.minOrder ? (
        <div className="text-xs font-medium text-destructive">
          Mindst {numberFormatter.format(item.minOrder)} pakker
        </div>
      ) : null}
      {item.availableQuantity !== null && ordered > item.availableQuantity ? (
        <div className="text-xs font-medium text-destructive">
          {item.availableQuantity > 0
            ? `Kun ${numberFormatter.format(item.availableQuantity)} på lager hos ${supplierName}`
            : `Ikke på lager hos ${supplierName}`}
        </div>
      ) : null}
    </>
  );
}
