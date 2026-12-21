"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useQueries, useQuery } from "convex-helpers/react/cache/hooks";
import { ChevronRightIcon } from "lucide-react";
import { useAccess, usePermission } from "@/components/app-shell";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { formatMetricValue } from "@/components/dashboard/visualizations/utils";
import { ManagerNavigation } from "@/components/manager/manager-navigation";
import { TargetProgress, isOverLimit, periodTitles } from "@/components/manager/target-progress";
import { useTargetMetrics } from "@/components/manager/use-target-metrics";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/convex/_generated/api";
import { useActiveOrganization } from "@/lib/active-organization";
import type { MetricDefinition } from "@/lib/dashboard/registry";
import { useDashboardNow } from "@/lib/dashboard/use-dashboard-now";
import { setManagerLocation } from "@/lib/manager-prefs";

type LocationProgress = FunctionReturnType<typeof api.locationTargets.getLocationProgress>[number];

function useLocationProgress(metrics: MetricDefinition[] | undefined, now: number) {
  const metricIds = metrics?.map((metric) => metric.id).join(",") ?? "";
  // useQueries needs a stable object; a new one each render loops forever.
  const queries = useMemo((): RequestForQueries => Object.fromEntries(
    metricIds.split(",").filter(Boolean).map((metricId) => [metricId, { query: api.locationTargets.getLocationProgress, args: { metricId, now } }]),
  ), [metricIds, now]);
  const results: Record<string, LocationProgress[] | Error | undefined> = useQueries(queries);
  return results;
}

function MetricRow({ metric, progress }: { metric: MetricDefinition; progress: LocationProgress }) {
  return (
    <li className="flex flex-col gap-2 border-t pt-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0">
          {metric.label} <span className="text-muted-foreground">· {periodTitles[progress.period].toLowerCase()}</span>
        </span>
        <span className="shrink-0 font-semibold tabular-nums">
          {formatMetricValue(progress.current, { unit: metric.unit, currency: progress.currency ?? undefined })}
        </span>
      </div>
      {progress.hasTarget
        ? <TargetProgress metric={metric} current={progress.current} goal={progress.goal} />
        : <p className="text-sm text-muted-foreground">Intet mål</p>}
    </li>
  );
}

export function LocationOverview() {
  const access = useAccess();
  const router = useRouter();
  const canView = usePermission("dashboard.view");
  const canManageTargets = usePermission("dashboard.manageTargets");
  const allowed = canView && canManageTargets;
  const organizationId = useActiveOrganization().data?.id;
  const scopeOptions = useQuery(api.dashboard.listScopeOptions, allowed ? {} : "skip");
  const locations = scopeOptions?.locations;
  const singleLocation = locations !== undefined && locations.length <= 1;
  const metrics = useTargetMetrics();
  const results = useLocationProgress(allowed && locations && !singleLocation ? metrics : undefined, useDashboardNow());

  useEffect(() => {
    if (singleLocation) router.replace("/manager/targets");
  }, [router, singleLocation]);

  const loading = !locations || singleLocation || !metrics || metrics.some((metric) => results[metric.id] === undefined);
  const failed = metrics?.filter((metric) => results[metric.id] instanceof Error) ?? [];
  const cards = (locations ?? []).map((location) => {
    const rows = (metrics ?? []).flatMap((metric) => {
      const result = results[metric.id];
      const progress = Array.isArray(result) ? result.find((item) => item.locationId === location.id) : undefined;
      return progress ? [{ metric, progress }] : [];
    });
    return {
      location,
      rows,
      overLimit: rows.filter(({ metric, progress }) => isOverLimit(metric, progress.current, progress.goal)).length,
    };
  }).sort((left, right) => right.overLimit - left.overLimit || left.location.name.localeCompare(right.location.name, "da"));

  return (
    <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6">
      <AppPageHeader><PageTitle>Overblik</PageTitle></AppPageHeader>
      {access && !allowed ? (
        <Alert variant="destructive" className="max-w-xl"><AlertTitle>Ingen adgang</AlertTitle><AlertDescription>Du har ikke adgang til at se overblikket.</AlertDescription></Alert>
      ) : loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-72" />)}</div>
      ) : (
        <>
          {failed.length ? (
            <Alert variant="destructive"><AlertTitle>Nogle målinger kunne ikke hentes</AlertTitle><AlertDescription>{failed.map((metric) => metric.label).join(", ")}</AlertDescription></Alert>
          ) : null}
          {cards.some((card) => card.rows.length) ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {cards.map(({ location, rows, overLimit }) => (
                <Link
                  key={location.id}
                  href="/manager/targets"
                  aria-label={`Åbn mål for ${location.name}${overLimit ? `, ${overLimit} over loftet` : ""}`}
                  onClick={() => {
                    if (organizationId) setManagerLocation(organizationId, location.id);
                  }}
                  className="group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring"
                >
                  <Card appearance="link" className="h-full">
                    <CardHeader>
                      <CardTitle appearance="truncate">{location.name}</CardTitle>
                      <CardAction>
                        <div className="flex items-center gap-2">
                          {overLimit ? <Badge variant="destructive">{overLimit} over loftet</Badge> : null}
                          <ChevronRightIcon className="size-5 text-muted-foreground" aria-hidden="true" />
                        </div>
                      </CardAction>
                    </CardHeader>
                    <CardContent>
                      <ul className="flex flex-col gap-3">
                        {rows.map(({ metric, progress }) => <MetricRow key={metric.id} metric={metric} progress={progress} />)}
                      </ul>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          ) : failed.length ? null : (
            <Empty appearance="outlined" className="min-h-64">
              <EmptyHeader><EmptyTitle>Ingen mål endnu</EmptyTitle><EmptyDescription>Sæt mål for lokationerne for at følge dem her.</EmptyDescription></EmptyHeader>
              <EmptyContent><Button size="lg" nativeButton={false} render={<Link href="/manager/targets" />}>Sæt mål</Button></EmptyContent>
            </Empty>
          )}
        </>
      )}
      <ManagerNavigation />
    </section>
  );
}
