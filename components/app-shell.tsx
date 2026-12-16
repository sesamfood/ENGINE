"use client";

import { useIntegrations } from "@/integrations/use-integrations";

import {
  ArrowLeftIcon,
  ArrowRightLeftIcon,
  Building2Icon,
  ChevronsUpDownIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  FlaskConicalIcon,
  CircleHelpIcon,
  CircleOffIcon,
  ListChecksIcon,
  LogOutIcon,
  MoonIcon,
  LayoutDashboardIcon,
  LifeBuoyIcon,
  ReceiptTextIcon,
  WalletIcon,
  LandmarkIcon,
  RefreshCwIcon,
  SettingsIcon,
  BriefcaseBusinessIcon,
  MonitorIcon,
  PackageCheckIcon,
  PrinterIcon,
  StoreIcon,
  Trash2Icon,
  UtensilsIcon,
  UsersRoundIcon,
  UserRoundIcon,
  ShieldIcon,
  ShoppingBagIcon,
  ShoppingCartIcon,
  SunIcon,
  ChefHatIcon,
} from "lucide-react";
import { useConvex, useConvexAuth, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { toast } from "sonner";
import {
  identifyUser,
  registerAnalyticsProperties,
  resetAnalytics,
  setAnalyticsGroup,
} from "@/lib/analytics";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  AppMobilePageHeaderTarget,
  AppPageHeaderProvider,
  AppPageHeaderTarget,
} from "@/components/app-page-header";
import { BrowserBranding } from "@/components/browser-branding";
import { FeedbackDialog } from "@/components/feedback/feedback-dialog";
import { authClient } from "@/lib/auth-client";
import type { DataGranularity, PermissionId } from "@/lib/auth-permissions";
import { useCountLocation } from "@/lib/count-prefs";
import { clearLocalDrafts } from "@/lib/local-draft";
import { useLastDefined } from "@/lib/use-last-defined";
import { getUserErrorMessage } from "@/lib/user-errors";
import { cn } from "@/lib/utils";
import { setRegistrationLocation } from "@/lib/waste-prefs";
import { featureForPath, featureLabels, type FeatureId } from "@/lib/features";
import { OrganizationTheme } from "@/components/organization/organization-theme";
import { kioskDestinationMatches, type KioskDestinationId } from "@/lib/kiosk";
import { isPreview } from "@/lib/page-title";
import type { KioskDayTask } from "@/lib/kiosk-day";
import type { RangePreset } from "@/lib/dashboard/types";
import {
  normalizeSidebarOrder,
  type SidebarItemId,
} from "@/lib/sidebar-navigation";
import {
  canOpenAdministration,
  homeDestination,
  kioskHome,
  resolveAppNavigation,
} from "@/lib/app-navigation";
import {
  useActiveOrganization,
  useSupportSession,
} from "@/lib/active-organization";
import { ShellBootProvider, useShellBoot } from "@/lib/shell-boot";

const KioskPinGate = dynamic(
  () =>
    import("@/components/kiosk/kiosk-pin-gate").then(
      (module) => module.KioskPinGate,
    ),
  {
    loading: () => (
      <main
        className="grid min-h-64 place-items-center"
        aria-label="Indlæser PIN-lås"
      >
        <Spinner className="size-5" />
      </main>
    ),
  },
);

const navigationIcons = {
  dashboard: LayoutDashboardIcon,
  manager: BriefcaseBusinessIcon,
  dateLabels: PrinterIcon,
  woltOrders: ShoppingBagIcon,
  ordering: ShoppingCartIcon,
  prepplan: ChefHatIcon,
  transfers: ArrowRightLeftIcon,
  invoices: ReceiptTextIcon,
  expenses: WalletIcon,
  finance: LandmarkIcon,
  goodsReceipts: PackageCheckIcon,
  waste: Trash2Icon,
  foodSafety: ClipboardCheckIcon,
  staffFood: UtensilsIcon,
  count: ClipboardListIcon,
  employees: UsersRoundIcon,
  organization: SettingsIcon,
} satisfies Record<SidebarItemId, typeof LayoutDashboardIcon>;

type KioskSettings = {
  enabledPages: string[];
  homePage: string | null;
  inactivitySeconds: number | null;
  allowLeavingStartOfDay: boolean;
  pinFeatures: string[];
  dashboards?: { dashboardId: string; preset: Exclude<RangePreset, "custom"> }[];
  updatedAt: number;
};

export type KioskRuntime = {
  isKioskAccount: boolean;
  kioskModeEnabled: boolean;
  locationId: Id<"locations"> | null;
  locationName: string | null;
  settings: KioskSettings | null;
  pinLocked: boolean;
};

type LocationOption = { id: Id<"locations">; name: string };

type AccessRuntime = {
  role: string;
  granularity: DataGranularity;
  permissions: string[];
  disabledFeatures: FeatureId[];
  nonEntitledFeatures: FeatureId[];
  hideUnavailable: boolean;
  locationScope: { all: boolean; ids: Id<"locations">[] };
  kiosk: KioskRuntime | null;
};

type AccessContextValue = AccessRuntime & {
  locations: LocationOption[];
  woltEnabled: boolean | undefined;
  economicEnabled: boolean | undefined;
};

const AccessContext = createContext<AccessContextValue | null>(null);

const FeatureLockContext = createContext(false);

type KioskDayState = {
  phase: "endOfDay" | "startOfDay" | null;
  tasks: KioskDayTask[];
  scheduledAt: number | null;
  timeZone: string | null;
  endOfDayDismissed: boolean;
  dismissEndOfDay: () => void;
  startOfDayLeft: boolean;
  // Null when kiosk settings do not allow leaving a due start of day.
  leaveStartOfDay: (() => void) | null;
  endOfDaySimulated: boolean;
  setEndOfDaySimulated: (simulated: boolean) => void;
};

const KioskDayContext = createContext<KioskDayState | null>(null);

export const KIOSK_DAY_PATH = "/day-tasks";
const END_OF_DAY_DISMISSED_KEY = "engine.kiosk-day.dismissed";

const APPROVAL_PROMPT_KEY = "engine.receipt-approvals.prompted";

const KIOSK_WAKE_LOCK_KEY = "engine.kiosk.keep-screen-on";

function useKioskWakeLock(enabled: boolean) {
  const supported = typeof navigator !== "undefined" && "wakeLock" in navigator;

  useEffect(() => {
    if (!enabled || !supported) return;
    let wakeLock: WakeLockSentinel | null = null;
    let pending = false;
    let cancelled = false;

    async function acquire() {
      if (
        pending ||
        document.visibilityState !== "visible" ||
        (wakeLock && !wakeLock.released)
      ) {
        return;
      }
      pending = true;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (cancelled) {
          await lock.release();
        } else {
          wakeLock = lock;
        }
      } catch {
        wakeLock = null;
      } finally {
        pending = false;
      }
    }

    const handleVisibilityChange = () => void acquire();
    // Safari only grants the lock from a tap, so retry on each one.
    const handlePointerDown = () => void acquire();
    void acquire();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pointerdown", handlePointerDown, { passive: true });

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pointerdown", handlePointerDown);
      if (wakeLock && !wakeLock.released) void wakeLock.release();
    };
  }, [enabled, supported]);

  return supported;
}

export function useAccess() {
  return useContext(AccessContext);
}

export function useKioskDay() {
  return useContext(KioskDayContext);
}

// True on a page linked from a task in the current day phase.
function useOnLinkedDayTaskPage() {
  const day = useKioskDay();
  const pathname = usePathname();
  return Boolean(
    day?.phase &&
      day.tasks.some((task) => task.link && kioskDestinationMatches(task.link, pathname)),
  );
}

export function useKiosk() {
  return useContext(AccessContext)?.kiosk ?? null;
}

// True outside kiosk mode, or when the kiosk has the page enabled.
export function useKioskPage(page: KioskDestinationId) {
  const kiosk = useKiosk();
  return (
    !kiosk?.kioskModeEnabled ||
    Boolean(kiosk.settings?.enabledPages.includes(page))
  );
}

// Pass the page when the server does: in kiosk mode an enabled page grants access by itself.
export function usePermission(permissionId: PermissionId, page?: KioskDestinationId) {
  const access = useContext(AccessContext);
  if (page && access?.kiosk?.kioskModeEnabled) {
    return Boolean(access.kiosk.settings?.enabledPages.includes(page));
  }
  return Boolean(access?.permissions.includes(permissionId));
}

export function useLocationAccess() {
  const access = useContext(AccessContext);
  const locations = access?.locations ?? [];
  const kiosk = access?.kiosk;
  const kioskLocked = Boolean(kiosk?.isKioskAccount);
  const singleLocationLocked = locations?.length === 1;
  const isLocked = kioskLocked || singleLocationLocked;
  const lockedId = kioskLocked
    ? (kiosk?.locationId ?? null)
    : singleLocationLocked
      ? (locations?.[0]?.id ?? null)
      : null;
  const lockedName = kioskLocked
    ? (kiosk?.locationName ?? null)
    : singleLocationLocked
      ? (locations?.[0]?.name ?? null)
      : null;

  return {
    locations,
    isLocked,
    lockedId,
    lockedName,
  };
}

// Identifies every session, not only fresh logins, so replays, errors and
// feedback can be traced to a user, organization and location.
function AnalyticsIdentity() {
  const { data: session } = authClient.useSession();
  const { data: organization } = useActiveOrganization();
  const access = useAccess();
  const { lockedId, lockedName } = useLocationAccess();
  const userId = session?.user.id;
  const name = session?.user.name;
  const email = session?.user.email;
  const organizationId = organization?.id;
  const organizationName = organization?.name;
  const role = access?.role;
  const kiosk = Boolean(access?.kiosk?.isKioskAccount);

  useEffect(() => {
    if (!userId || !organizationId || !role) return;
    identifyUser(userId, { name, email, role, kiosk });
    setAnalyticsGroup("organization", organizationId, { name: organizationName });
    registerAnalyticsProperties({
      organization_id: organizationId,
      organization_name: organizationName,
      role,
      location_id: lockedId,
      location_name: lockedName,
    });
  }, [userId, name, email, organizationId, organizationName, role, kiosk, lockedId, lockedName]);

  return null;
}

function useAppNavigation() {
  const access = useAccess();
  const countLocked = useContext(FeatureLockContext);
  const canWolt = Boolean(access?.permissions.includes("sales.viewDetail"));
  const canFinance = Boolean(access?.permissions.includes("finance.view"));
  const navigation = resolveAppNavigation({
    permissions: access?.permissions ?? [],
    kiosk: access?.kiosk ?? null,
    countLocked,
    woltEnabled: access?.woltEnabled === true,
    // Økonomi is organization-wide, so location-restricted users cannot open it.
    economicEnabled: access?.economicEnabled === true && access.locationScope.all,
    disabledFeatures: access?.disabledFeatures,
  });
  return {
    navigation,
    ready: access !== null && (!canWolt || access.woltEnabled !== undefined) && (!canFinance || access.economicEnabled !== undefined),
  };
}

export function useHomeDestination() {
  const access = useAccess();
  const kiosk = useKiosk();
  const countLocked = useContext(FeatureLockContext);
  const { navigation, ready } = useAppNavigation();
  if (!ready) return null;
  if (countLocked) return "/count";
  return kiosk?.kioskModeEnabled
    ? kioskHome(kiosk, countLocked, access?.disabledFeatures)
    : homeDestination(navigation);
}

function AccessBoundary({ children }: { children: React.ReactNode }) {
  const boot = useShellBoot();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const organization = useActiveOrganization();
  const standaloneRuntime = useQuery(
    api.access.getRuntimeContext,
    !boot && isAuthenticated && organization.data ? {} : "skip",
  );
  const runtime = boot
    ? boot.data && (boot.data.organization?.runtimeContext ?? null)
    : standaloneRuntime;
  const integrations = useIntegrations();
  const woltEnabled = integrations?.wolt;
  const economicEnabled = integrations?.economic;

  const contextValue = useMemo<AccessContextValue | null>(
    () => (runtime ? { ...runtime, woltEnabled, economicEnabled } : null),
    [economicEnabled, runtime, woltEnabled],
  );

  if (isLoading || (organization.data && runtime === undefined)) {
    return (
      <main
        className="grid min-h-screen place-items-center"
        aria-label="Indlæser adgange"
      >
        <Spinner className="size-5" />
      </main>
    );
  }

  return (
    <AccessContext.Provider value={contextValue}>
      {children}
    </AccessContext.Provider>
  );
}

function useCurrentFeatureState() {
  const access = useAccess();
  const pathname = usePathname();
  const integrations = useIntegrations();
  const provider = pathname === "/administration/menus" ? "onlinepos"
    : pathname === "/administration/wolt-orders" || pathname.startsWith("/wolt-orders") ? "wolt"
    : pathname === "/finance" || pathname.startsWith("/finance/") ? "economic"
    : undefined;
  const woltSettings = pathname === "/administration/wolt-orders";
  const feature = woltSettings ? "woltOrders" : featureForPath(pathname);
  return {
    feature,
    disabled: Boolean(
      (provider && integrations?.[provider] === false) ||
      feature &&
        ((!woltSettings && access?.disabledFeatures.includes(feature)) ||
          (feature === "woltOrders" && access?.woltEnabled === false)),
    ),
    pending: Boolean(
      (provider && integrations === undefined) ||
      feature &&
        (!access ||
          (feature === "woltOrders" && access.woltEnabled === undefined)),
    ),
  };
}

function FeatureRouteBoundary({ children }: { children: React.ReactNode }) {
  const { feature, disabled, pending } = useCurrentFeatureState();
  if (pending) {
    return (
      <main
        className="grid min-h-64 place-items-center"
        aria-label="Indlæser funktion"
      >
        <Spinner className="size-5" />
      </main>
    );
  }
  if (disabled) {
    return (
      <main className="flex min-h-64 items-center">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleOffIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              <h1>{feature && feature !== "woltOrders" ? `${featureLabels[feature]} er slået fra` : "Siden er ikke tilgængelig"}</h1>
            </EmptyTitle>
            <EmptyDescription>
              Kontakt en Administrator for at få funktionen aktiveret.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </main>
    );
  }
  return children;
}

function KioskBehavior({ children }: { children: React.ReactNode }) {
  const runtime = useKiosk();
  const countLocked = useContext(FeatureLockContext);
  const pathname = usePathname();
  const router = useRouter();
  const home = useHomeDestination();
  const { disabled, pending } = useCurrentFeatureState();
  const day = useKioskDay();
  const dayPhase = day?.phase;
  const onDayTasks = pathname === KIOSK_DAY_PATH && Boolean(dayPhase);
  const lockPinPages = useMutation(api.kiosk.lockPinPages);
  const onPinPage = Boolean(
    runtime?.kioskModeEnabled &&
      !countLocked &&
      runtime.settings?.pinFeatures.includes(featureForPath(pathname) ?? "") &&
      runtime.settings.enabledPages.some((page) =>
        kioskDestinationMatches(page, pathname),
      ),
  );
  const pinUnlocked = Boolean(
    runtime?.kioskModeEnabled && runtime.settings?.pinFeatures.length && !runtime.pinLocked,
  );

  // Leaving the PIN pages locks them again.
  useEffect(() => {
    if (pinUnlocked && !onPinPage) void lockPinPages().catch(() => {});
  }, [lockPinPages, onPinPage, pinUnlocked]);
  // A start of day left for other pages takes over as the inactivity destination.
  const idleTarget = day?.startOfDayLeft ? KIOSK_DAY_PATH : home;

  useEffect(() => {
    if (
      onDayTasks ||
      !runtime?.kioskModeEnabled ||
      !runtime.settings ||
      !home ||
      disabled ||
      pending
    )
      return;
    if (countLocked) {
      if (pathname !== "/count" && pathname !== "/waste") {
        router.replace("/count");
      }
      return;
    }
    const allowed = runtime.settings.enabledPages.some((page) =>
      kioskDestinationMatches(page, pathname),
    );
    if (!allowed && pathname !== home) router.replace(home);
  }, [countLocked, disabled, home, onDayTasks, pathname, pending, router, runtime]);

  useEffect(() => {
    const seconds = runtime?.kioskModeEnabled
      ? runtime.settings?.inactivitySeconds
      : null;
    const atHome =
      pathname === idleTarget ||
      (idleTarget === "/dashboard" && kioskDestinationMatches("dashboard.view", pathname));
    if (!seconds || !idleTarget || atHome || onDayTasks || disabled || pending) {
      return;
    }
    // In-app navigation, since a reload drops the screen wake lock on Safari.
    const goIdle = () => router.replace(idleTarget);
    let timeout = window.setTimeout(goIdle, seconds * 1000);
    const activity = () => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(goIdle, seconds * 1000);
    };
    const visibility = () => {
      if (document.visibilityState === "visible") activity();
    };
    const events: (keyof WindowEventMap)[] = [
      "pointerdown",
      "touchstart",
      "keydown",
      "scroll",
      "focus",
    ];
    for (const event of events)
      window.addEventListener(event, activity, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.clearTimeout(timeout);
      for (const event of events) window.removeEventListener(event, activity);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [
    disabled,
    idleTarget,
    onDayTasks,
    pathname,
    pending,
    router,
    runtime?.kioskModeEnabled,
    runtime?.settings?.inactivitySeconds,
    runtime?.settings?.updatedAt,
  ]);

  if (onPinPage && runtime?.pinLocked) return <KioskPinGate />;
  return children;
}

function featureLockExempt(pathname: string) {
  return (
    pathname === "/profile" ||
    pathname === "/waste" ||
    pathname === "/count" ||
    pathname.startsWith("/count/") ||
    pathname === "/administration" ||
    pathname.startsWith("/administration/")
  );
}

function minuteTimestamp() {
  return Math.floor(Date.now() / 60_000) * 60_000;
}

function FeatureLockBoundary({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { isAuthenticated } = useConvexAuth();
  const kiosk = useKiosk();
  const access = useAccess();
  const organization = useActiveOrganization();
  const { disabled, pending } = useCurrentFeatureState();
  const exempt = featureLockExempt(pathname) || disabled || pending;
  const countEnabled = access?.disabledFeatures.includes("count") === false;
  const [queryNow, setQueryNow] = useState(minuteTimestamp);
  const organizationId = organization.data?.id;
  const storedLocationId = useCountLocation(organizationId);
  const boot = useShellBoot();
  const { locations } = useLocationAccess();
  const standaloneLockEnabled = useQuery(
    api.count.getOtherFeaturesLockEnabled,
    !boot && organizationId && isAuthenticated && countEnabled ? {} : "skip",
  );
  const lockEnabled = boot
    ? boot.data && countEnabled && boot.data.organization?.countLockEnabled === true
    : standaloneLockEnabled;
  const locationId = kiosk?.isKioskAccount
    ? kiosk.locationId
    : locations?.some((location) => location.id === storedLocationId)
      ? (storedLocationId as Id<"locations">)
      : (locations?.[0]?.id ?? null);
  const lockState = useQuery(
    api.count.getOtherFeaturesLockState,
    organizationId && isAuthenticated && countEnabled && lockEnabled && locationId
      ? {
          locationId,
          now: queryNow,
        }
      : "skip",
  );
  const currentLockState = useLastDefined(
    lockState,
    organizationId && locationId ? `${organizationId}:${locationId}` : null,
  );
  const isLocked =
    countEnabled && lockEnabled ? (currentLockState?.isLocked ?? false) : false;
  const lockReady =
    !countEnabled ||
    (locations !== undefined &&
      lockEnabled !== undefined &&
      (!lockEnabled || !locationId || currentLockState !== undefined));

  useEffect(() => {
    if (!lockEnabled) return;
    const timeout = window.setTimeout(() => setQueryNow(minuteTimestamp()), 0);
    return () => window.clearTimeout(timeout);
  }, [locationId, lockEnabled, organizationId]);

  useEffect(() => {
    const nextTransitionAt = currentLockState?.nextTransitionAt;
    if (
      !lockEnabled ||
      nextTransitionAt === null ||
      nextTransitionAt === undefined
    ) {
      return;
    }
    // Safari pauses timers while the iPad sleeps and resumes them with their remaining
    // delay, so one long timeout fires hours late. Poll the clock instead.
    const check = () => {
      if (Date.now() >= nextTransitionAt) setQueryNow(minuteTimestamp());
    };
    const interval = window.setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
    };
  }, [currentLockState?.nextTransitionAt, lockEnabled]);

  useEffect(() => {
    if (isLocked && !exempt) router.replace("/count");
  }, [exempt, isLocked, router]);

  if (organizationId && isAuthenticated && !lockReady && !exempt) {
    return (
      <main
        className="grid min-h-screen place-items-center"
        aria-label="Kontrollerer Count-status"
      >
        <Spinner className="size-5" />
      </main>
    );
  }

  if (isLocked && !exempt) {
    return (
      <main
        className="grid min-h-screen place-items-center"
        aria-label="Åbner Count"
      >
        <Spinner className="size-5" />
      </main>
    );
  }

  return (
    <FeatureLockContext.Provider value={isLocked}>
      {children}
    </FeatureLockContext.Provider>
  );
}

function KioskDayBoundary({ children }: { children: React.ReactNode }) {
  const kiosk = useKiosk();
  const countLocked = useContext(FeatureLockContext);
  const pathname = usePathname();
  const router = useRouter();
  const [queryNow, setQueryNow] = useState(minuteTimestamp);
  const [endOfDaySimulated, setEndOfDaySimulated] = useState(false);
  const [dismissedKey, setDismissedKey] = useState(() => {
    try {
      return window.sessionStorage.getItem(END_OF_DAY_DISMISSED_KEY);
    } catch {
      return null;
    }
  });
  const state = useQuery(
    api.kioskDay.getState,
    kiosk?.kioskModeEnabled
      ? { now: queryNow, ...(endOfDaySimulated ? { simulateEndOfDay: true } : {}) }
      : "skip",
  );
  const current = useLastDefined(state, kiosk?.locationId ?? "kiosk");
  const nextTransitionAt = current?.nextTransitionAt;
  const onLinkedPage = Boolean(
    current?.phase &&
      current.tasks.some((task) => task.link && kioskDestinationMatches(task.link, pathname)),
  );
  // Opening the closing page counts as dismissing the closing popup.
  const endOfDayKey = current?.phase === "endOfDay" ? String(current.nextTransitionAt) : null;
  if (endOfDayKey && pathname === KIOSK_DAY_PATH && dismissedKey !== endOfDayKey) {
    setDismissedKey(endOfDayKey);
  }
  const canLeaveStartOfDay = Boolean(kiosk?.settings?.allowLeavingStartOfDay);
  // In memory only, so a reload returns to start of day.
  const [startOfDayLeft, setStartOfDayLeft] = useState(false);
  if (startOfDayLeft && current && current.phase !== "startOfDay") setStartOfDayLeft(false);
  // Navigating away from the start-of-day page counts as leaving it.
  const [previousPathname, setPreviousPathname] = useState(pathname);
  if (pathname !== previousPathname) {
    setPreviousPathname(pathname);
    if (
      canLeaveStartOfDay &&
      current?.phase === "startOfDay" &&
      previousPathname === KIOSK_DAY_PATH
    ) {
      setStartOfDayLeft(true);
    }
  }
  const leftStartOfDay = canLeaveStartOfDay && startOfDayLeft;
  const startOfDayDue =
    current?.phase === "startOfDay" && !countLocked && !onLinkedPage && !leftStartOfDay;

  useEffect(() => {
    if (nextTransitionAt === null || nextTransitionAt === undefined) return;
    // Safari pauses timers while the iPad sleeps and resumes them with their remaining
    // delay, so one long timeout until closing fires hours late. Poll the clock instead.
    const check = () => {
      if (Date.now() >= nextTransitionAt) setQueryNow(minuteTimestamp());
    };
    const interval = window.setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
    };
  }, [nextTransitionAt]);

  useEffect(() => {
    if (!dismissedKey) return;
    try {
      window.sessionStorage.setItem(END_OF_DAY_DISMISSED_KEY, dismissedKey);
    } catch {}
  }, [dismissedKey]);

  useEffect(() => {
    if (startOfDayDue && pathname !== KIOSK_DAY_PATH) router.replace(KIOSK_DAY_PATH);
  }, [pathname, router, startOfDayDue]);

  const currentNextTransitionAt = current?.nextTransitionAt;
  const dismissEndOfDay = useCallback(() => {
    if (currentNextTransitionAt === undefined) return;
    setDismissedKey(String(currentNextTransitionAt));
  }, [currentNextTransitionAt]);
  const leaveStartOfDay = useMemo(
    () => (canLeaveStartOfDay ? () => setStartOfDayLeft(true) : null),
    [canLeaveStartOfDay],
  );
  const endOfDayDismissed = Boolean(
    current && dismissedKey === String(current.nextTransitionAt),
  );
  const effectiveStartOfDayLeft = Boolean(
    current && current.phase === "startOfDay" && leftStartOfDay,
  );
  const kioskDayValue = useMemo<KioskDayState | null>(
    () =>
      current
        ? {
            ...current,
            // Dismissal lasts until the closed period ends.
            endOfDayDismissed,
            dismissEndOfDay,
            startOfDayLeft: effectiveStartOfDayLeft,
            leaveStartOfDay,
            endOfDaySimulated,
            setEndOfDaySimulated,
          }
        : null,
    [
      current,
      dismissEndOfDay,
      effectiveStartOfDayLeft,
      endOfDayDismissed,
      endOfDaySimulated,
      leaveStartOfDay,
    ],
  );

  if (kiosk?.kioskModeEnabled && current === undefined) {
    return (
      <main className="grid min-h-screen place-items-center" aria-label="Indlæser dagsopgaver">
        <Spinner className="size-5" />
      </main>
    );
  }

  if (startOfDayDue && pathname !== KIOSK_DAY_PATH) {
    return (
      <main className="grid min-h-screen place-items-center" aria-label="Åbner åbningsopgaver">
        <Spinner className="size-5" />
      </main>
    );
  }

  return (
    <KioskDayContext.Provider value={kioskDayValue}>
      {children}
    </KioskDayContext.Provider>
  );
}

function KioskDayPrompts() {
  const day = useKioskDay();
  const pathname = usePathname();
  const countLocked = useContext(FeatureLockContext);
  if (countLocked) return null;
  if (!day?.phase || pathname === KIOSK_DAY_PATH) return null;
  if (day.phase !== "endOfDay" || day.endOfDayDismissed) return null;

  function dismiss() {
    if (!day) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reduceMotion) {
      day.dismissEndOfDay();
      return;
    }
    // Morph the popup into the end-of-day shortcut (data-view-transition="end-of-day")
    // so staff see where it went.
    document.startViewTransition(() => flushSync(day.dismissEndOfDay));
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && dismiss()}>
      <AlertDialogContent data-view-transition="end-of-day">
        <AlertDialogHeader>
          <AlertDialogMedia>
            <MoonIcon aria-hidden="true" />
          </AlertDialogMedia>
          <AlertDialogTitle>Lokationen er lukket</AlertDialogTitle>
          <AlertDialogDescription>
            Udfør lukkeopgaverne for at afslutte dagen.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="lg">
            Senere
          </AlertDialogCancel>
          <AlertDialogAction size="lg" render={<Link href={KIOSK_DAY_PATH} />} nativeButton={false}>
            Gå til lukning
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Tells approvers about received goods waiting for them, once per login and tab.
function ReceiptApprovalPrompt() {
  const convex = useConvex();
  const router = useRouter();
  const access = useAccess();
  const countLocked = useContext(FeatureLockContext);
  const { data: session } = authClient.useSession();
  const organizationId = useActiveOrganization().data?.id;
  const [waiting, setWaiting] = useState<FunctionReturnType<
    typeof api.receiptApprovals.getSummary
  > | null>(null);
  const loginId = session?.session.id;
  const promptKey =
    access &&
    loginId &&
    organizationId &&
    !countLocked &&
    !access.kiosk?.isKioskAccount &&
    access.permissions.includes("goodsReceipts.approve") &&
    !access.disabledFeatures.includes("goodsReceipts")
      ? `${loginId}:${organizationId}`
      : null;

  useEffect(() => {
    if (!promptKey) return;
    if (window.sessionStorage.getItem(APPROVAL_PROMPT_KEY) === promptKey) return;
    let cancelled = false;
    void convex
      .query(api.receiptApprovals.getSummary, {})
      .then((summary) => {
        if (cancelled) return;
        window.sessionStorage.setItem(APPROVAL_PROMPT_KEY, promptKey);
        if (summary.length) setWaiting(summary);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [convex, promptKey]);

  if (!waiting || !organizationId) return null;
  const total = waiting.reduce((sum, row) => sum + row.count, 0);

  return (
    <AlertDialog open onOpenChange={(open) => !open && setWaiting(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {total === 1
              ? "1 varemodtagelse mangler godkendelse"
              : `${total} varemodtagelser mangler godkendelse`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            Vælg en lokation for at gennemgå og godkende.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="-m-1 flex max-h-72 flex-col gap-2 overflow-y-auto p-1">
          {waiting.map((row) => (
            <li key={row.locationId}>
              <Button
                variant="outline"
                size="lg"
                className="min-h-11 w-full justify-between"
                onClick={() => {
                  setRegistrationLocation(organizationId, row.locationId);
                  setWaiting(null);
                  router.push("/goods-receipts/approvals");
                }}
              >
                <span className="truncate">{row.locationName}</span>
                <Badge>{row.count}</Badge>
              </Button>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel size="lg">Senere</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function OrganizationHome() {
  const boot = useShellBoot();
  const { data: organization } = useActiveOrganization();
  const { state, isMobile } = useSidebar();
  const { isAuthenticated } = useConvexAuth();
  const homeHref = useHomeDestination() ?? "/profile";
  const standaloneBranding = useQuery(
    api.organization.getBranding,
    !boot && organization && isAuthenticated ? {} : "skip",
  );
  const branding = boot ? boot.data?.organization?.branding : standaloneBranding;
  const logoUrl = organization?.logo;
  const wideLogoUrl = branding?.wideLogoUrl;
  const showWideLogo = state === "expanded" || isMobile;

  if (showWideLogo && branding === undefined) {
    return <div className="h-12 w-full" />;
  }

  if (wideLogoUrl && showWideLogo) {
    return (
      <Link
        href={homeHref}
        aria-label={`${organization?.name ?? "Organisation"} startside`}
        className="flex h-12 w-full min-w-0 items-center justify-center px-2 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Image
          src={wideLogoUrl}
          unoptimized
          alt={organization?.name ?? "Organisation"}
          width={200}
          height={48}
          className="max-h-10 w-auto max-w-full object-contain"
        />
      </Link>
    );
  }

  return (
    <Link
      href={homeHref}
      aria-label={organization ? `${organization.name} startside` : "Startside"}
      className="flex size-12 items-center justify-center focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div
        className={cn(
          "relative flex size-11 overflow-hidden",
          !logoUrl && "bg-primary text-primary-foreground",
        )}
      >
        {logoUrl ? (
          <Image
            src={logoUrl}
            unoptimized
            alt={organization?.name ?? "Organisation"}
            fill
            className="object-cover"
          />
        ) : (
          <span className="flex size-full items-center justify-center">
            <StoreIcon className="size-5" aria-hidden="true" />
          </span>
        )}
      </div>
    </Link>
  );
}

function NavigationList() {
  const boot = useShellBoot();
  const organization = useActiveOrganization();
  const navRef = useRef<HTMLElement>(null);
  const { isAuthenticated } = useConvexAuth();
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const { navigation: visibleNavigation } = useAppNavigation();
  const standaloneOrder = useQuery(
    api.navigation.getOrder,
    !boot && organization.data && isAuthenticated ? {} : "skip",
  );
  const itemOrder = boot ? boot.data?.organization?.sidebarOrder : standaloneOrder;
  const navigation = normalizeSidebarOrder(itemOrder).flatMap((id) => {
    const item = visibleNavigation.find((candidate) => candidate.id === id);
    return item ? [item] : [];
  });

  useEffect(() => {
    navRef.current
      ?.querySelector('[data-active-nav="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [pathname, navigation.length]);


  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <nav ref={navRef} aria-label="Primær navigation">
          <SidebarMenu appearance="compact">
            {navigation.map((item) => {
              const Icon = navigationIcons[item.id];
              const active =
                item.id === "organization"
                  ? pathname.startsWith("/administration")
                  : item.id === "manager"
                  ? pathname.startsWith("/manager")
                  : pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);

              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    size="lg"
                    isActive={active}
                    tooltip={item.label}
                    className="text-base [&_svg]:size-4 group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:[&_svg]:size-4"
                    render={
                      <Link
                        href={item.href}
                        aria-label={item.label}
                        aria-current={active ? "page" : undefined}
                        data-active-nav={active || undefined}
                        onClick={() => {
                          if (isMobile) setOpenMobile(false);
                        }}
                      />
                    }
                  >
                    <Icon aria-hidden="true" />
                    <span className="group-data-[collapsible=icon]:hidden">
                      {item.label}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </nav>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function AccountAvatar({
  imageUrl,
  name,
  initials,
  large = false,
  className,
}: {
  imageUrl?: string;
  name: string;
  initials: string;
  large?: boolean;
  className?: string;
}) {
  return (
    <Avatar size={large ? "lg" : "default"} className={className}>
      {imageUrl ? <AvatarImage src={imageUrl} alt={name} /> : null}
      <AvatarFallback>{initials}</AvatarFallback>
    </Avatar>
  );
}

function useTestOrganization() {
  const boot = useShellBoot();
  const { isAuthenticated } = useConvexAuth();
  const standaloneCurrent = useQuery(
    api.testOrganizations.current,
    !boot && isAuthenticated ? {} : "skip",
  );
  const current = boot ? boot.data && boot.data.testOrganization : standaloneCurrent;
  const enter = useMutation(api.testOrganizations.enter);
  const [switching, setSwitching] = useState(false);

  async function switchOrganization() {
    if (!current) return;
    setSwitching(true);
    try {
      const organizationId =
        current.kind === "test" ? current.sourceOrganizationId : await enter({});
      const { error } = await authClient.organization.setActive({ organizationId });
      if (error) throw new Error(error.message);
      // A full load resets organization-specific state such as theme and selections.
      window.location.assign("/");
    } catch (error) {
      setSwitching(false);
      toast.error(
        getUserErrorMessage(error, "Organisationen kunne ikke skiftes. Prøv igen."),
      );
    }
  }

  return { current, switching, switchOrganization };
}

function TestOrganizationBanner() {
  const { current, switching, switchOrganization } = useTestOrganization();
  if (current?.kind !== "test") return null;
  return (
    <div className="flex flex-col gap-3 px-4 pt-4 sm:flex-row sm:items-center">
      <Alert className="flex-1">
        <FlaskConicalIcon />
        <AlertTitle>Testorganisation</AlertTitle>
        <AlertDescription>
          Ændringer her påvirker ikke {current.sourceName}. E-mails og data til
          andre systemer sendes ikke.
        </AlertDescription>
      </Alert>
      <Button
        type="button"
        variant="outline"
        size="lg"
        disabled={switching}
        onClick={() => void switchOrganization()}
      >
        {switching ? <Spinner data-icon="inline-start" /> : null}
        Tilbage til {current.sourceName}
      </Button>
    </div>
  );
}

function ProfileMenu({
  compact = false,
  signingOut,
  onSignOut,
}: {
  compact?: boolean;
  signingOut: boolean;
  onSignOut: () => void;
}) {
  const boot = useShellBoot();
  const { data: session } = authClient.useSession();
  const { isAuthenticated } = useConvexAuth();
  const kiosk = useKiosk();
  const access = useAccess();
  const standalonePlatformMember = useQuery(
    api.platform.members.me,
    !boot && isAuthenticated ? {} : "skip",
  );
  const platformMember = boot
    ? boot.data && boot.data.platformMember
    : standalonePlatformMember;
  const canManageOrganization = canOpenAdministration(
    access?.permissions ?? [],
  );
  const testOrganization = useTestOrganization();
  const { isMobile, setOpenMobile } = useSidebar();
  const pathname = usePathname();
  const router = useRouter();
  const user = session?.user;
  const displayName = user?.name || "Profil";
  const email = kiosk?.isKioskAccount
    ? ((
        user as typeof user & {
          displayUsername?: string | null;
          username?: string | null;
        }
      )?.displayUsername ??
      (user as typeof user & { username?: string | null })?.username ??
      "Kioskkonto")
    : user?.email || "Konto";
  const initials =
    displayName
      .split(/\s+/)
      .map((value) => value[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "P";
  const accountPageActive = pathname === "/profile";
  function goTo(href: string) {
    setOpenMobile(false);
    router.push(href);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          compact ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              aria-label="Åbn profilmenu"
            />
          ) : (
            <SidebarMenuButton
              size="lg"
              isActive={accountPageActive}
              aria-label="Åbn profilmenu"
              appearance="profile"
              className="group-data-[collapsible=icon]:size-12!"
            />
          )
        }
      >
        <AccountAvatar
          imageUrl={user?.image ?? undefined}
          name={displayName}
          initials={initials}
          className="group-data-[collapsible=icon]:size-10"
        />
        {!compact ? (
          <>
            <div className="grid min-w-0 flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
              <span className="line-clamp-2 font-semibold wrap-break-word whitespace-normal">{displayName}</span>
            </div>
            <ChevronsUpDownIcon
              className="ml-auto group-data-[collapsible=icon]:hidden"
              aria-hidden="true"
            />
          </>
        ) : null}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        side={compact ? "bottom" : isMobile ? "top" : "right"}
        align="end"
        sideOffset={8}
        className="w-(--anchor-width) min-w-56"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel appearance="inset">
            <div className="flex items-center gap-3">
              <AccountAvatar
                imageUrl={user?.image ?? undefined}
                name={displayName}
                initials={initials}
                large
              />
              <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">{displayName}</span>
                <span className="truncate text-xs font-normal text-muted-foreground">
                  {email}
                </span>
              </div>
            </div>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => goTo("/profile")}>
            <UserRoundIcon />
            Profil
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => goTo("/help")}>
            <CircleHelpIcon />
            Hjælp
          </DropdownMenuItem>
          {canManageOrganization ? (
            <DropdownMenuItem onClick={() => goTo("/administration")}>
              <Building2Icon />
              Administration
            </DropdownMenuItem>
          ) : null}
          {testOrganization.current ? (
            <DropdownMenuItem
              disabled={testOrganization.switching}
              onClick={() => {
                setOpenMobile(false);
                void testOrganization.switchOrganization();
              }}
            >
              <FlaskConicalIcon />
              {testOrganization.current.kind === "test"
                ? `Tilbage til ${testOrganization.current.sourceName}`
                : "Åbn testorganisation"}
            </DropdownMenuItem>
          ) : null}
          {platformMember ? (
            <DropdownMenuItem onClick={() => goTo("/platform")}>
              <ShieldIcon />
              Platform
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
        {session ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                variant="destructive"
                disabled={signingOut}
                onClick={() => {
                  setOpenMobile(false);
                  onSignOut();
                }}
              >
                <LogOutIcon />
                Log ud
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function KioskModeControl() {
  const kiosk = useKiosk();
  const access = useAccess();
  const countLocked = useContext(FeatureLockContext);
  const { state } = useSidebar();
  const router = useRouter();
  const setMode = useMutation(api.kiosk.setMode);
  const [pending, setPending] = useState(false);
  const [keepScreenOn, setKeepScreenOn] = useState(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem(KIOSK_WAKE_LOCK_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const wakeLockSupported = useKioskWakeLock(
    Boolean(kiosk?.kioskModeEnabled && keepScreenOn),
  );

  if (!kiosk?.isKioskAccount || state !== "expanded") return null;

  function changeKeepScreenOn(checked: boolean) {
    setKeepScreenOn(checked);
    try {
      window.localStorage.setItem(KIOSK_WAKE_LOCK_KEY, String(checked));
    } catch {}
  }

  async function change(enabled: boolean) {
    if (!kiosk) return;
    setPending(true);
    try {
      await setMode({ enabled });
      if (enabled)
        router.replace(kioskHome(kiosk, countLocked, access?.disabledFeatures));
      router.refresh();
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Kiosktilstanden kunne ikke ændres. Prøv igen.",
        ),
      );
    } finally {
      setPending(false);
    }
  }

  if (!kiosk.kioskModeEnabled) {
    return (
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={pending}
        onClick={() => void change(true)}
      >
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <MonitorIcon data-icon="inline-start" />
        )}
        Aktivér kiosktilstand
      </Button>
    );
  }

  return (
    <>
      <FieldLabel htmlFor="kiosk-wake-lock">
        <Field orientation="horizontal">
          <FieldContent>
            <FieldTitle>Hold skærmen tændt</FieldTitle>
          </FieldContent>
          <Switch
            id="kiosk-wake-lock"
            checked={keepScreenOn}
            disabled={!wakeLockSupported}
            onCheckedChange={changeKeepScreenOn}
          />
        </Field>
      </FieldLabel>
      <AlertDialog>
        <AlertDialogTrigger
          render={
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={pending}
            />
          }
        >
          <MonitorIcon data-icon="inline-start" />
          Deaktivér kiosktilstand
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deaktivér kiosktilstand?</AlertDialogTitle>
            <AlertDialogDescription>
              Du får den normale brugerflade med de adgange, kontoens rolle
              tillader.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel variant="default">
              Behold kiosktilstand
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void change(false)}
            >
              Deaktivér kiosktilstand
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// Shown after the closing popup is dismissed.
// Sidebar shortcut back to the day tasks: from a linked task page, or after the
// closing popup was dismissed.
function useDayTaskShortcut() {
  const day = useKioskDay();
  const pathname = usePathname();
  const countLocked = useContext(FeatureLockContext);
  const onLinkedPage = useOnLinkedDayTaskPage();
  if (countLocked || pathname === KIOSK_DAY_PATH) return null;
  // Only carry the view-transition name once the closing popup is dismissed, so the
  // popup and an already-visible linked-page shortcut never share the name at once.
  const viewTransition =
    day?.phase === "endOfDay" && day.endOfDayDismissed ? "end-of-day" : undefined;
  if (onLinkedPage) {
    return { label: "Tilbage til opgaverne", Icon: ListChecksIcon, viewTransition };
  }
  if (day?.phase === "endOfDay" && day.endOfDayDismissed) {
    return { label: "Gå til lukning", Icon: MoonIcon, viewTransition };
  }
  if (day?.startOfDayLeft) return { label: "Gå til åbning", Icon: SunIcon };
  return null;
}

function SidebarAccount({
  signingOut,
  onSignOut,
}: {
  signingOut: boolean;
  onSignOut: () => void;
}) {
  const kiosk = useKiosk();
  const access = useAccess();
  const shortcut = useDayTaskShortcut();
  const day = useKioskDay();
  const { isMobile } = useSidebar();
  const kioskModeControl = <KioskModeControl />;
  const accountMenu = (
    <SidebarMenu appearance="spaced">
      {isPreview && day && !day.phase ? (
        <SidebarMenuItem>
          <SidebarMenuButton
            size="lg"
            appearance="icon"
            tooltip="Simulér lukning"
            className="group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:justify-center"
            onClick={() => day.setEndOfDaySimulated(true)}
          >
            <FlaskConicalIcon aria-hidden="true" />
            <span className="group-data-[collapsible=icon]:hidden">Simulér lukning</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      {shortcut ? (
        <SidebarMenuItem>
          <SidebarMenuButton
            size="lg"
            variant="primary"
            appearance="icon"
            tooltip={shortcut.label}
            data-view-transition={!isMobile ? shortcut.viewTransition : undefined}
            className="group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:justify-center"
            render={<Link href={KIOSK_DAY_PATH} />}
          >
            <shortcut.Icon aria-hidden="true" />
            <span className="group-data-[collapsible=icon]:hidden">{shortcut.label}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      <SidebarMenuItem>
        <FeedbackDialog permissions={access?.permissions} />
      </SidebarMenuItem>
      {!kiosk?.kioskModeEnabled ? (
        <SidebarMenuItem>
          <ProfileMenu signingOut={signingOut} onSignOut={onSignOut} />
        </SidebarMenuItem>
      ) : null}
    </SidebarMenu>
  );

  return (
    <SidebarFooter>
      {kiosk?.kioskModeEnabled ? accountMenu : kioskModeControl}
      {kiosk?.kioskModeEnabled ? kioskModeControl : accountMenu}
    </SidebarFooter>
  );
}

function MobileAccount({
  signingOut,
  onSignOut,
}: {
  signingOut: boolean;
  onSignOut: () => void;
}) {
  const kiosk = useKiosk();
  const access = useAccess();
  const shortcut = useDayTaskShortcut();
  const { isMobile } = useSidebar();
  return (
    <div className="flex items-center gap-1">
      {shortcut ? (
        <Button
          size="icon-lg"
          aria-label={shortcut.label}
          data-view-transition={isMobile ? shortcut.viewTransition : undefined}
          render={<Link href={KIOSK_DAY_PATH} />}
          nativeButton={false}
        >
          <shortcut.Icon />
        </Button>
      ) : null}
      <FeedbackDialog permissions={access?.permissions} compact />
      {!kiosk?.kioskModeEnabled ? (
        <ProfileMenu compact signingOut={signingOut} onSignOut={onSignOut} />
      ) : null}
    </div>
  );
}

function MobileHeaderChrome({
  showAdministrationBack,
  signingOut,
  onSignOut,
}: {
  showAdministrationBack: boolean;
  signingOut: boolean;
  onSignOut: () => void;
}) {
  const { isMobile } = useSidebar();
  if (!isMobile) return null;
  return (
    <>
      <div
        className={cn(
          "flex flex-1 justify-center md:hidden",
          showAdministrationBack && "max-md:invisible",
        )}
      >
        <OrganizationHome />
      </div>
      <div className="md:hidden">
        <MobileAccount signingOut={signingOut} onSignOut={onSignOut} />
      </div>
    </>
  );
}

function formatTimeLeft(milliseconds: number) {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} t ${rest} min` : `${hours} t`;
}

function SupportBanner({ className }: { className?: string }) {
  const support = useSupportSession();
  const endSupport = useMutation(api.platform.support.end);
  const [now, setNow] = useState(() => Date.now());
  const [ending, setEnding] = useState(false);
  const expiresAt = support?.expiresAt;

  useEffect(() => {
    if (!expiresAt) return;
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    // The grant stops working on the server at expiry; reload so the app follows.
    const timeout = window.setTimeout(
      () => window.location.assign("/platform"),
      Math.max(0, expiresAt - Date.now()),
    );
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [expiresAt]);

  if (!support) return null;

  async function end() {
    setEnding(true);
    try {
      await endSupport({});
      window.location.assign("/platform");
    } catch (error) {
      setEnding(false);
      toast.error(
        getUserErrorMessage(error, "Supportadgangen kunne ikke afsluttes. Prøv igen."),
      );
    }
  }

  return (
    <div
      className={cn(
        "sticky z-30 flex flex-col gap-3 bg-background px-4 pt-4 sm:flex-row sm:items-center",
        className,
      )}
    >
      <Alert className="flex-1">
        <LifeBuoyIcon />
        <AlertTitle>Supportadgang til {support.organizationName}</AlertTitle>
        <AlertDescription>
          {support.mode === "view" ? "Kun visning" : "Fuld adgang"}. Udløber om{" "}
          {formatTimeLeft(support.expiresAt - now)}.
        </AlertDescription>
      </Alert>
      <Button
        type="button"
        variant="outline"
        size="lg"
        disabled={ending}
        onClick={() => void end()}
      >
        {ending ? <Spinner data-icon="inline-start" /> : null}
        Afslut support
      </Button>
    </div>
  );
}

function OrganizationBoundary({
  children,
  required,
}: {
  children: React.ReactNode;
  required: boolean;
}) {
  const boot = useShellBoot();
  const router = useRouter();
  const { isAuthenticated } = useConvexAuth();
  const activeOrganization = useActiveOrganization();
  const standalonePlatformMember = useQuery(
    api.platform.members.me,
    !boot && isAuthenticated ? {} : "skip",
  );
  const platformMember = boot
    ? boot.data && boot.data.platformMember
    : standalonePlatformMember;
  const [activationError, setActivationError] = useState(false);
  // Listing organizations is an HTTP round trip, so it only runs when no
  // organization is active.
  const [organizations, setOrganizations] = useState<
    { firstId: string | null } | "error"
  >();
  const activeOrganizationId = activeOrganization.data?.id;
  const needsOrganization =
    required && !activeOrganization.isPending && !activeOrganizationId;
  const firstOrganizationId =
    organizations && organizations !== "error" ? organizations.firstId : undefined;

  useEffect(() => {
    if (!needsOrganization) return;
    let active = true;
    void authClient.organization
      .list()
      .then(({ data, error }) => {
        if (active) setOrganizations(error ? "error" : { firstId: data?.[0]?.id ?? null });
      })
      .catch(() => {
        if (active) setOrganizations("error");
      });
    return () => {
      active = false;
    };
  }, [needsOrganization]);

  useEffect(() => {
    if (!needsOrganization || firstOrganizationId === undefined) return;

    if (!firstOrganizationId) {
      // Platform staff usually have no organization of their own.
      if (platformMember === undefined) return;
      router.replace(platformMember ? "/platform" : "/onboarding");
      return;
    }

    void authClient.organization
      .setActive({ organizationId: firstOrganizationId })
      .then(({ error }) => {
        if (error) {
          setActivationError(true);
          return;
        }
        setActivationError(false);
        router.refresh();
      })
      .catch(() => setActivationError(true));
  }, [firstOrganizationId, needsOrganization, platformMember, router]);

  if (!required) return children;

  if (organizations === "error" || activationError) {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <Alert variant="destructive" className="max-w-md">
          <AlertTitle>Siden kunne ikke indlæses</AlertTitle>
          <AlertDescription appearance="spaced" className="flex flex-col items-start">
            Genindlæs siden, og prøv igen.
            <Button
              type="button"
              variant="outline"
              onClick={() => window.location.reload()}
            >
              <RefreshCwIcon data-icon="inline-start" />
              Genindlæs siden
            </Button>
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  if (!activeOrganizationId) {
    return (
      <main
        className="grid min-h-screen place-items-center"
        aria-label="Indlæser organisation"
      >
        <Spinner className="size-5" />
      </main>
    );
  }

  return children;
}

function TabletSidebarDefault() {
  const { setOpen } = useSidebar();
  useEffect(() => {
    if (document.cookie.includes("sidebar_state=")) return;
    if (window.innerWidth >= 768 && window.innerWidth < 1024) setOpen(false);
    // Only on first mount: a stored choice always wins afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

export function AppShell({
  children,
  defaultSidebarOpen,
}: {
  children: React.ReactNode;
  defaultSidebarOpen: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const handleSignOut = useCallback(() => setSigningOut(true), []);

  useEffect(() => {
    if (!signingOut) return;

    let cancelled = false;
    void authClient
      .signOut()
      .then((result) => {
        if (!result.error) {
          resetAnalytics();
          clearLocalDrafts();
        }
        if (cancelled) return;
        if (result.error) {
          setSigningOut(false);
          toast.error("Du kunne ikke logges ud");
          return;
        }
        router.replace("/login");
        router.refresh();
      })
      .catch(() => {
        if (cancelled) return;
        setSigningOut(false);
        toast.error("Du kunne ikke logges ud. Kontrollér forbindelsen");
      });

    return () => {
      cancelled = true;
    };
  }, [router, signingOut]);

  const organizationRequired = pathname !== "/profile";
  const showAdministrationBack =
    pathname.startsWith("/administration/") &&
    !pathname.startsWith("/administration/products/");
  const showIntegrationsBack = pathname.startsWith("/administration/integrations/");
  const showCountHeader =
    pathname === "/count" || pathname.startsWith("/count/");
  const showOrderingHeader =
    pathname === "/ordering" || pathname.startsWith("/ordering/");
  const showWasteHeader =
    pathname === "/waste" || pathname.startsWith("/waste/");
  const showFoodSafetyHeader =
    pathname === "/food-safety" || pathname.startsWith("/food-safety/");
  const showStaffFoodHeader =
    pathname === "/staff-food" || pathname.startsWith("/staff-food/");
  const showEmployeesHeader =
    pathname === "/employees" || pathname.startsWith("/employees/");
  const showTransfersHeader =
    pathname === "/transfers" || pathname.startsWith("/transfers/");
  const showInvoicesHeader =
    pathname === "/invoices" || pathname.startsWith("/invoices/");
  const showExpensesHeader =
    pathname === "/expenses" || pathname.startsWith("/expenses/");
  const showFinanceHeader =
    pathname === "/finance" || pathname.startsWith("/finance/");
  const showGoodsReceiptsHeader =
    pathname === "/goods-receipts" || pathname.startsWith("/goods-receipts/");
  const showDashboardHeader =
    pathname === "/dashboard" || pathname.startsWith("/dashboard/");
  const showAdministrationHeader =
    pathname === "/administration" || pathname.startsWith("/administration/");
  const showManagerHeader =
    pathname === "/manager" || pathname.startsWith("/manager/");
  const showPageHeader =
    pathname === "/profile" ||
    pathname === "/date-labels" ||
    pathname === "/prepplan" ||
    pathname.startsWith("/prepplan/") ||
    showOrderingHeader ||
    showCountHeader ||
    showWasteHeader ||
    showFoodSafetyHeader ||
    showStaffFoodHeader ||
    showEmployeesHeader ||
    showTransfersHeader ||
    showInvoicesHeader ||
    showExpensesHeader ||
    showFinanceHeader ||
    showGoodsReceiptsHeader ||
    showDashboardHeader ||
    showManagerHeader ||
    showAdministrationHeader;

  if (signingOut) {
    return (
      <main
        className="grid min-h-screen place-items-center"
        aria-label="Logger ud"
      >
        <Spinner className="size-5" />
      </main>
    );
  }

  return (
    <ShellBootProvider>
      <BrowserBranding />
      <OrganizationBoundary required={organizationRequired}>
        <OrganizationTheme>
          <AccessBoundary>
            <AnalyticsIdentity />
            <FeatureLockBoundary>
              <KioskDayBoundary>
              <KioskBehavior>
                <AppPageHeaderProvider>
                  <SidebarProvider
                    defaultOpen={defaultSidebarOpen}
                    style={
                      {
                        "--sidebar-width": "15.5rem",
                        "--sidebar-width-icon": "4rem",
                      } as CSSProperties
                    }
                  >
                    <TabletSidebarDefault />
                    <a
                      href="#main-content"
                      className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
                    >
                      Spring til indhold
                    </a>
                    <Sidebar collapsible="icon">
                      <SidebarHeader className="h-16 items-center justify-center md:h-18">
                        <OrganizationHome />
                      </SidebarHeader>

                      <SidebarContent>
                        <NavigationList />
                      </SidebarContent>

                      <SidebarAccount
                        signingOut={signingOut}
                        onSignOut={handleSignOut}
                      />
                    </Sidebar>

                    <SidebarInset id="main-content" tabIndex={-1} className="min-w-0">
                      <header
                        className={cn(
                          "sticky top-0 z-40 flex h-16 shrink-0 items-center gap-3 border-b bg-background px-4 md:h-auto md:min-h-18 md:py-2 md:border-b-0",
                        )}
                      >
                        <SidebarTrigger size="icon-lg">
                          <span aria-hidden="true" className="text-sm font-medium md:hidden">
                            Menu
                          </span>
                        </SidebarTrigger>
                        {showPageHeader ? <AppPageHeaderTarget /> : null}
                        {showAdministrationBack ? (
                          <Button
                            variant="outline"
                            size="lg"
                            render={
                              <Link
                                href={showIntegrationsBack
                                  ? "/administration/integrations"
                                  : "/administration"}
                              />
                            }
                            nativeButton={false}
                          >
                            <ArrowLeftIcon data-icon="inline-start" />
                            <span className="hidden lg:inline">
                              {showIntegrationsBack
                                ? "Tilbage til integrationer"
                                : "Tilbage til administration"}
                            </span>
                            <span className="lg:hidden">Tilbage</span>
                          </Button>
                        ) : null}
                        <MobileHeaderChrome
                          showAdministrationBack={showAdministrationBack}
                          signingOut={signingOut}
                          onSignOut={handleSignOut}
                        />
                      </header>
                      {showPageHeader ? <AppMobilePageHeaderTarget /> : null}
                      {/* Sticks below the sticky header, so offsets match its heights. */}
                      <SupportBanner className="top-16 md:top-18" />
                      <TestOrganizationBanner />

                      <div
                        className={cn(
                          "flex-1 pb-safe-bottom-bar",
                          showPageHeader
                            ? "px-4 pt-4"
                            : "px-5 pt-8 sm:px-8 lg:px-12 lg:pt-11",
                        )}
                      >
                        <KioskDayPrompts />
                        <ReceiptApprovalPrompt />
                        <FeatureRouteBoundary>{children}</FeatureRouteBoundary>
                      </div>
                    </SidebarInset>
                  </SidebarProvider>
                </AppPageHeaderProvider>
              </KioskBehavior>
              </KioskDayBoundary>
            </FeatureLockBoundary>
          </AccessBoundary>
        </OrganizationTheme>
      </OrganizationBoundary>
    </ShellBootProvider>
  );
}
