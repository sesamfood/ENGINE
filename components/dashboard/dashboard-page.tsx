"use client";

import { useIntegrations } from "@/integrations/use-integrations";
import { widgetAvailable } from "@/integrations/dashboard";

import { getUserErrorMessage } from "@/lib/user-errors";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ChevronDownIcon, EllipsisVerticalIcon, FileTextIcon, LayoutDashboardIcon, PencilIcon, PlusIcon, RefreshCwIcon, SaveIcon, Share2Icon } from "lucide-react";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { OrganizationAuthGate } from "@/components/catalog/organization-auth-gate";
import { useAccess, useKioskPage, useLocationAccess, usePermission } from "@/components/app-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/convex/_generated/api";
import { LAST_VIEWED_DASHBOARD_KEY } from "@/lib/page-queries";
import type { Id } from "@/convex/_generated/dataModel";
import { canSyncDashboardData } from "@/lib/auth-permissions";
import { layoutDashboardWidgets } from "@/lib/dashboard/layout";
import { comparisonPeriodLabels, comparisonPeriods, DEFAULT_COMPARISON_PERIOD, rangePresets, type ComparisonPeriod, type DashboardRange, type DashboardScope, type RangePreset, type WidgetInstance } from "@/lib/dashboard/types";
import type { DashboardRecord } from "@/lib/dashboard/dashboard-record";
import { useDashboardNow } from "@/lib/dashboard/use-dashboard-now";
import { DashboardGrid } from "./dashboard-grid";
import { DashboardTabs } from "./dashboard-tabs";
import { ComparisonSelector, RangeSelector, rangePresetOptions } from "./range-selector";
import { ScopeSelector } from "./scope-selector";

const AddWidgetDialog = dynamic(() => import("./add-widget-dialog").then((module) => module.AddWidgetDialog));
const ShareDialog = dynamic(() => import("./share-dialog").then((module) => module.ShareDialog));

type SearchParamsLike = { get: (name: string) => string | null; toString: () => string };

function validRangePreset(value: string | null): value is RangePreset {
  return value !== null && (rangePresets as readonly string[]).includes(value);
}

function validScopeLevel(value: string | null): DashboardScope["level"] | undefined {
  return value === "organization" || value === "market" || value === "operator" || value === "location"
    ? value
    : undefined;
}

export function rangeFromUrl(params: SearchParamsLike, fallback: DashboardRange) {
  const preset = params.get("range");
  if (!validRangePreset(preset)) return fallback;
  if (preset !== "custom") return { preset };
  return {
    preset,
    from: params.get("from") ?? fallback.from,
    to: params.get("to") ?? fallback.to,
  };
}

function scopeFromUrl(params: SearchParamsLike, fallback: DashboardScope): DashboardScope {
  const mode = params.get("mode");
  const locations = params.get("loc");
  const level = validScopeLevel(params.get("level"));
  const parentId = params.get("parent") ?? undefined;
  if (mode !== "compare" && mode !== "aggregate" && locations === null && !level && !parentId) {
    return fallback;
  }
  const locationIds = locations
    ? locations.split(",").map((value) => value.trim()).filter(Boolean) as Id<"locations">[]
    : fallback.locationIds;
  return {
    mode: mode === "compare" ? "compare" : "aggregate",
    locationIds,
    ...(level ? { level } : {}),
    ...(parentId ? { parentId } : {}),
  };
}

export function pushUrl(router: ReturnType<typeof useRouter>, pathname: string, params: URLSearchParams) {
  const query = params.toString();
  router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
}

function DashboardLanding() {
  const access = useAccess();
  const canView = usePermission("dashboard.view");
  const canManage = usePermission("dashboard.manage") && !access?.kiosk?.kioskModeEnabled;
  const canViewFinancials = usePermission("dashboard.viewFinancials");
  const showMonthly = useKioskPage("dashboard.monthly");
  const router = useRouter();
  const dashboards = useQuery(api.dashboard.list, canView ? {} : "skip");
  const initialize = useMutation(api.dashboard.initialize);
  const initialized = useRef(false);
  const resolved = useRef(false);
  const [initializing, setInitializing] = useState(false);

  useEffect(() => {
    if (!dashboards || dashboards.dashboards.length > 0 || !canManage || initialized.current) return;
    initialized.current = true;
    setInitializing(true);
    void initialize({})
      .catch((error) => {
        toast.error(getUserErrorMessage(error, "Dashboardet kunne ikke gemmes. Prøv igen."));
      })
      .finally(() => setInitializing(false));
  }, [canManage, dashboards, initialize]);

  useEffect(() => {
    if (!dashboards || !dashboards.dashboards.length || resolved.current) return;
    resolved.current = true;
    const allowed = dashboards.dashboards;
    const singleLocationId = dashboards.singleLocationId;
    const lastViewed = window.localStorage.getItem(LAST_VIEWED_DASHBOARD_KEY);
    const selected = allowed.find((dashboard) => String(dashboard.id) === lastViewed)
      ?? allowed.find((dashboard) => dashboard.defaultForRoleIds.includes(dashboards.role))
      ?? (singleLocationId
        ? allowed.find((dashboard) => dashboard.defaultForLocationIds.includes(singleLocationId))
        : undefined)
      ?? allowed.find((dashboard) => dashboard.isOrganizationDefault)
      ?? [...allowed].sort((left, right) => left.sortOrder - right.sortOrder)[0];
    if (selected) {
      router.replace(
        `/dashboard/${selected.id}${window.location.search}${window.location.hash}`,
        { scroll: false },
      );
    }
  }, [dashboards, router]);

  if (!access || dashboards === undefined || initializing) return <DashboardSkeleton />;
  if (!canView) {
    return <Alert variant="destructive" className="max-w-xl"><AlertTitle>Ingen adgang</AlertTitle><AlertDescription>Du har ikke adgang til at se dashboardet.</AlertDescription></Alert>;
  }
  if (!dashboards.dashboards.length) {
    return (
      <Empty appearance="outlined" className="min-h-80">
        <EmptyHeader>
          <EmptyMedia variant="icon"><LayoutDashboardIcon /></EmptyMedia>
          <EmptyTitle>Ingen dashboards</EmptyTitle>
          <EmptyDescription>Der er ikke oprettet et dashboard, du kan se.</EmptyDescription>
        </EmptyHeader>
        {canViewFinancials && access.granularity === "detail" && showMonthly ? (
          <EmptyContent><Button className="min-h-11" nativeButton={false} render={<Link href="/dashboard/monthly" />}>Månedsrapport</Button></EmptyContent>
        ) : null}
      </Empty>
    );
  }
  return <DashboardSkeleton />;
}

export function DashboardSkeleton() {
  return (
    <section className="mx-auto flex w-full max-w-(--container-dashboard) flex-col gap-4 lg:gap-6">
      <AppPageHeader><PageTitle>Dashboard</PageTitle></AppPageHeader>
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-20 w-full" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-80 w-full" />)}
      </div>
    </section>
  );
}

function DashboardContent({ dashboardId }: { dashboardId: string }) {
  const integrations = useIntegrations();
  const access = useAccess();
  const canView = usePermission("dashboard.view");
  const canViewFinancials = usePermission("dashboard.viewFinancials");
  const showMonthly = useKioskPage("dashboard.monthly");
  // Kiosk sessions may view dashboards but not edit, share, or sync them.
  const kioskMode = Boolean(access?.kiosk?.kioskModeEnabled);
  const canManage = usePermission("dashboard.manage") && !kioskMode;
  const canShare = usePermission("dashboard.share") && !kioskMode;
  const canSyncData = canSyncDashboardData(access?.permissions) && !kioskMode && Boolean(integrations?.onlinepos || integrations?.workfeed);
  const canViewLegacySales = usePermission("dashboard.viewSales");
  const canViewAggregateSales = usePermission("sales.viewAggregate");
  const canViewDetailedSales = usePermission("sales.viewDetail");
  const canViewSales = canViewLegacySales || canViewAggregateSales || canViewDetailedSales;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { locations } = useLocationAccess();
  const dashboardsQuery = useQuery(api.dashboard.list, canView ? {} : "skip");
  const dashboardQuery = useQuery(api.dashboard.get, canView ? { dashboardId: dashboardId as Id<"dashboards"> } : "skip");
  const organizationContext = useQuery(api.employees.getContext, canView ? {} : "skip");
  const targetDashboards = useQuery(api.targetDashboards.list, canView ? {} : "skip");
  const saveConfig = useMutation(api.dashboard.saveConfigRevisioned);
  const saveDefaults = useMutation(api.dashboard.saveDefaults);
  const requestDataSync = useMutation(api.dashboard.requestDataSync);
  const [dashboard, setDashboard] = useState<DashboardRecord | null>((dashboardQuery as DashboardRecord | null | undefined) ?? null);
  const [editing, setEditing] = useState(false);
  const [updatingData, setUpdatingData] = useState(false);
  const [manualNow, setManualNow] = useState(0);
  const [shareMounted, setShareMounted] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [emptyAddWidgetMounted, setEmptyAddWidgetMounted] = useState(false);
  const [emptyAddWidgetOpen, setEmptyAddWidgetOpen] = useState(false);
  const pendingSaveCount = useRef(0);
  const pendingConfigSave = useRef<Promise<void>>(Promise.resolve());
  const lastConfigSaveFailure = useRef<{ error: unknown } | null>(null);
  const expectedUpdatedAt = useRef<number | null>(null);
  const dashboardNow = useDashboardNow();
  const now = Math.max(dashboardNow, manualNow);

  useEffect(() => {
    if (!dashboardQuery || pendingSaveCount.current > 0) return;
    const next = dashboardQuery as DashboardRecord;
    if (expectedUpdatedAt.current !== null && next.updatedAt < expectedUpdatedAt.current) return;
    setDashboard(next);
    expectedUpdatedAt.current = next.updatedAt;
  }, [dashboardQuery]);


  useEffect(() => {
    if (dashboardsQuery?.dashboards.some((candidate) => String(candidate.id) === dashboardId)) {
      window.localStorage.setItem(LAST_VIEWED_DASHBOARD_KEY, dashboardId);
    }
  }, [dashboardId, dashboardsQuery]);

  const searchParamsKey = searchParams.toString();
  const defaultScope = dashboard?.defaultScope;
  const defaultRange = dashboard?.defaultRange;
  const currentScope = useMemo(
    () => (defaultScope ? scopeFromUrl(new URLSearchParams(searchParamsKey), defaultScope) : null),
    [defaultScope, searchParamsKey],
  );
  // Kiosk settings can fix the period, so the kiosk cannot change it.
  const kioskPreset = kioskMode
    ? access?.kiosk?.settings?.dashboards?.find((item) => item.dashboardId === dashboardId)?.preset
    : undefined;
  const currentRange = useMemo(() => {
    if (!defaultRange) return null;
    if (kioskPreset) return { preset: kioskPreset };
    return rangeFromUrl(new URLSearchParams(searchParamsKey), defaultRange);
  }, [defaultRange, kioskPreset, searchParamsKey]);
  const currentComparison = comparisonPeriods.find((period) => period === searchParams.get("comparison"))
    ?? dashboard?.defaultComparison ?? DEFAULT_COMPARISON_PERIOD;
  const dashboardWidgets = dashboard?.widgets;
  const disabledFeatures = access?.disabledFeatures;
  const { visibleWidgets, hiddenWidgets } = useMemo(() => {
    if (!dashboardWidgets) return { visibleWidgets: [], hiddenWidgets: [] };
    const visible: WidgetInstance[] = [];
    const hidden: WidgetInstance[] = [];
    for (const widget of dashboardWidgets) {
      if (widgetAvailable(widget, integrations, disabledFeatures)) {
        visible.push(widget);
      } else {
        hidden.push(widget);
      }
    }
    return { visibleWidgets: visible, hiddenWidgets: hidden };
  }, [dashboardWidgets, disabledFeatures, integrations]);

  function updateComparison(next: ComparisonPeriod) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("comparison", next);
    pushUrl(router, pathname, params);
  }

  function updateRange(next: DashboardRange) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("range", next.preset);
    if (next.preset === "custom") {
      if (next.from) params.set("from", next.from); else params.delete("from");
      if (next.to) params.set("to", next.to); else params.delete("to");
    } else {
      params.delete("from");
      params.delete("to");
    }
    pushUrl(router, pathname, params);
  }

  function updateScope(next: DashboardScope) {
    const params = new URLSearchParams(searchParams.toString());
    if (next.mode === "compare") params.set("mode", "compare"); else params.delete("mode");
    if (next.locationIds?.length) params.set("loc", next.locationIds.join(",")); else params.delete("loc");
    if (next.level) params.set("level", next.level); else params.delete("level");
    if (next.parentId) params.set("parent", next.parentId); else params.delete("parent");
    pushUrl(router, pathname, params);
  }

  function commitWidgets(nextWidgets: WidgetInstance[]) {
    if (!dashboard) return;
    const optimistic = { ...dashboard, widgets: nextWidgets };
    setDashboard(optimistic);
    pendingSaveCount.current += 1;
    const save: Promise<void> = pendingConfigSave.current
      .catch(() => undefined)
      .then(async (): Promise<void> => {
        const revision = expectedUpdatedAt.current ?? dashboard.updatedAt;
        const updatedAt = await saveConfig({
          dashboardId: dashboard.id,
          widgets: nextWidgets,
          expectedUpdatedAt: revision,
        });
        lastConfigSaveFailure.current = null;
        expectedUpdatedAt.current = updatedAt;
        setDashboard((current) => current ? { ...current, updatedAt } : current);
      })
      .catch((error): void => {
        lastConfigSaveFailure.current = { error };
        toast.error(getUserErrorMessage(error, "Dashboardet kunne ikke gemmes. Prøv igen."));
      })
      .finally(() => {
        pendingSaveCount.current -= 1;
      });
    pendingConfigSave.current = save;
  }

  async function flushConfigSave() {
    await pendingConfigSave.current;
    if (lastConfigSaveFailure.current) {
      throw lastConfigSaveFailure.current.error;
    }
  }

  async function saveCurrentDefaults() {
    if (!dashboard || !currentScope || !currentRange) return;
    try {
      await flushConfigSave();
      const updatedAt = await saveDefaults({
        dashboardId: dashboard.id,
        defaultScope: currentScope,
        defaultRange: currentRange,
        defaultComparison: currentComparison,
        expectedUpdatedAt: expectedUpdatedAt.current ?? dashboard.updatedAt,
      });
      expectedUpdatedAt.current = updatedAt;
      setDashboard((current) => current ? { ...current, defaultScope: currentScope, defaultRange: currentRange, defaultComparison: currentComparison, updatedAt } : current);
      toast.success("Lokationsvalg, periode og sammenligning er gemt som standard");
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Dashboardet kunne ikke gemmes. Prøv igen."));
    }
  }

  async function updateDashboardData() {
    if (!dashboard || !currentScope) return;
    setUpdatingData(true);
    try {
      try {
        await flushConfigSave();
      } catch {
        return;
      }
      // Minute buckets keep repeated clicks on the same query args instead of leaving
      // a new set of cached subscriptions behind on every click.
      setManualNow(Math.floor(Date.now() / 60_000) * 60_000);
      if (!canSyncData) return;
      const result = await requestDataSync({
        dashboardId: dashboard.id,
        scope: currentScope,
      });
      const states = [result.onlinePos, result.workfeed].flatMap((source) =>
        source ? [source.state] : [],
      );
      const updating = states.some(
        (state) => state === "queued" || state === "alreadyQueued",
      );
      const blocked = states.some(
        (state) => state === "rateLimited" || state === "unavailable",
      );
      if (updating && blocked) {
        toast.warning("Dashboardet opdateres kun delvist. En integration kunne ikke startes");
      } else if (states.includes("queued")) {
        toast.success("Opdateringen er sat i gang");
      } else if (states.includes("alreadyQueued")) {
        toast.info("Dashboarddata opdateres allerede");
      } else if (states.includes("rateLimited")) {
        toast.info("Dashboarddata blev opdateret for nylig. Prøv igen om få minutter");
      } else if (states.includes("unavailable")) {
        toast.error("Dashboardets dataintegration er ikke aktiv");
      } else {
        toast.success("Dashboardet er opdateret");
      }
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Dashboarddata kunne ikke opdateres. Prøv igen.",
        ),
      );
    } finally {
      setUpdatingData(false);
    }
  }

  function changeDashboard(nextId: string) {
    const query = searchParams.toString();
    router.push(query ? `/dashboard/${nextId}?${query}` : `/dashboard/${nextId}`, { scroll: false });
  }

  const title = currentScope ? (
    <div className="flex min-w-0 flex-col gap-2 md:flex-row md:items-center md:justify-between">
      <PageTitle>Dashboard</PageTitle>
      <ScopeSelector scope={currentScope} locations={locations} onChange={updateScope} />
    </div>
  ) : null;

  if (!access || !canView) {
    return canView ? <DashboardSkeleton /> : <Alert variant="destructive" className="max-w-xl"><AlertTitle>Ingen adgang</AlertTitle><AlertDescription>Du har ikke adgang til at se dashboardet.</AlertDescription></Alert>;
  }
  if (!dashboard || !currentScope || !currentRange || dashboardsQuery === undefined || locations === undefined) return <DashboardSkeleton />;
  const dashboardList = dashboardsQuery.dashboards as DashboardRecord[];

  return (
    <section className="mx-auto flex w-full max-w-(--container-dashboard) flex-col gap-4 lg:gap-6">
      <AppPageHeader>{title}</AppPageHeader>
      <DashboardTabs
        dashboards={dashboardList}
        activeId={dashboardId}
        canManage={canManage}
        onChange={changeDashboard}
        onReordered={() => undefined}
        onSettingsSaved={(next) => {
          expectedUpdatedAt.current = next.updatedAt;
          setDashboard((current) => current?.id === next.id ? next : current);
        }}
        onDuplicated={(nextId) => changeDashboard(nextId)}
        onDeleted={() => router.replace("/dashboard")}
        onCreated={(nextId) => router.replace(`/dashboard/${nextId}`)}
        showTargets={Boolean(targetDashboards?.locations.length)}
      />
      <div className="flex flex-row flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3 shadow-sm sm:gap-3 sm:p-4 lg:items-end">
        <div className="flex min-w-0 flex-1 flex-row flex-wrap items-center gap-2 sm:gap-3 lg:items-end lg:gap-x-6">
          <div className="min-w-32 flex-1 sm:min-w-44 lg:flex-none">
            {kioskPreset ? (
              <p className="flex min-h-11 items-center text-base font-medium">
                {rangePresetOptions.find((option) => option.value === kioskPreset)?.label}
              </p>
            ) : (
              <RangeSelector range={currentRange} onChange={updateRange} timeZone={organizationContext?.timeZone} />
            )}
          </div>
          <div className="max-lg:hidden">
            <ComparisonSelector comparison={currentComparison} onChange={updateComparison} />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button type="button" variant="ghost" className="min-h-11 self-start max-lg:-ml-2.5 lg:hidden" aria-label={`Sammenlignet med ${comparisonPeriodLabels[currentComparison].toLocaleLowerCase("da")}. Vælg sammenligningsperiode`} />
              }
            >
              <span className="sm:hidden">{comparisonPeriodLabels[currentComparison]}</span>
              <span className="max-sm:hidden">Sammenlignet med {comparisonPeriodLabels[currentComparison].toLocaleLowerCase("da")}</span>
              <ChevronDownIcon data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56">
              <DropdownMenuLabel>Sammenlign med</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={currentComparison}
                onValueChange={(value) => {
                  const next = comparisonPeriods.find((period) => period === value);
                  if (next) updateComparison(next);
                }}
              >
                {comparisonPeriods.map((period) => (
                  <DropdownMenuRadioItem key={period} value={period}>
                    {comparisonPeriodLabels[period]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {canShare && shareMounted ? (
          <ShareDialog
            dashboardId={dashboard.id}
            dashboardName={dashboard.name}
            onBeforeCreate={flushConfigSave}
            open={shareOpen}
            onOpenChange={setShareOpen}
            showTrigger={false}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {canManage ? (
            <Button type="button" size="lg" className="min-h-11 max-sm:hidden" variant={editing ? "default" : "outline"} onClick={() => setEditing((value) => !value)}>
              <PencilIcon data-icon="inline-start" />
              {editing ? "Færdig" : "Redigér"}
            </Button>
          ) : null}
          {canManage && editing ? <AddWidgetDialog canViewSensitive={canViewSales} scope={currentScope} range={currentRange} now={now} onAdd={(widget) => commitWidgets(layoutDashboardWidgets([...dashboard.widgets, widget]))} /> : null}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button type="button" size="lg" variant="outline" className="min-h-11 max-sm:min-w-11" aria-label="Mere" />
              }
            >
              <EllipsisVerticalIcon data-icon="inline-start" />
              <span className="max-sm:sr-only">Mere</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuGroup>
                {canManage ? (
                  <DropdownMenuItem className="sm:hidden" onClick={() => setEditing((value) => !value)}>
                    <PencilIcon />
                    {editing ? "Færdig" : "Redigér"}
                  </DropdownMenuItem>
                ) : null}
                {canViewFinancials && access.granularity === "detail" && showMonthly ? (
                  <DropdownMenuItem onClick={() => router.push("/dashboard/monthly")}>
                    <FileTextIcon />
                    Månedsrapport
                  </DropdownMenuItem>
                ) : null}
                {canSyncData ? (
                  <DropdownMenuItem disabled={updatingData} onClick={() => void updateDashboardData()}>
                    <RefreshCwIcon />
                    {updatingData ? "Opdaterer" : "Opdatér"}
                  </DropdownMenuItem>
                ) : null}
                {canShare ? (
                  <DropdownMenuItem
                    onClick={() => {
                      setShareMounted(true);
                      setShareOpen(true);
                    }}
                  >
                    <Share2Icon />
                    Del
                  </DropdownMenuItem>
                ) : null}
                {canManage && editing ? (
                  <DropdownMenuItem onClick={() => void saveCurrentDefaults()}>
                    <SaveIcon />
                    Gem som standard
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {visibleWidgets.length ? (
        <DashboardGrid widgets={visibleWidgets} scope={currentScope} range={currentRange} comparison={currentComparison} now={now} editable={canManage && editing} onChange={(widgets) => commitWidgets([...widgets, ...hiddenWidgets])} />
      ) : (
        <Empty appearance="outlined" className="min-h-80">
          <EmptyHeader>
            <EmptyMedia variant="icon"><LayoutDashboardIcon /></EmptyMedia>
            <EmptyTitle>Dashboardet er tomt</EmptyTitle>
            <EmptyDescription>{canManage ? "Tilføj den første widget for at bygge dit dashboard." : "Dette dashboard har ingen widgets endnu."}</EmptyDescription>
          </EmptyHeader>
          {canManage ? (
            <EmptyContent>
              <Button
                type="button"
                size="lg"
                className="min-h-11"
                onClick={() => {
                  setEmptyAddWidgetMounted(true);
                  setEmptyAddWidgetOpen(true);
                }}
              >
                <PlusIcon data-icon="inline-start" />
                Tilføj widget
              </Button>
              {emptyAddWidgetMounted ? (
                <AddWidgetDialog
                  canViewSensitive={canViewSales}
                  scope={currentScope}
                  range={currentRange}
                  now={now}
                  onAdd={(widget) => commitWidgets([widget])}
                  open={emptyAddWidgetOpen}
                  onOpenChange={setEmptyAddWidgetOpen}
                  showTrigger={false}
                />
              ) : null}
            </EmptyContent>
          ) : null}
        </Empty>
      )}
    </section>
  );
}

export function DashboardPage({ dashboardId }: { dashboardId?: string } = {}) {
  return (
    <OrganizationAuthGate>
      {dashboardId ? <DashboardContent key={dashboardId} dashboardId={dashboardId} /> : <DashboardLanding />}
    </OrganizationAuthGate>
  );
}
