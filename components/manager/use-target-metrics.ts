"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { useAccess, usePermission } from "@/components/app-shell";
import { api } from "@/convex/_generated/api";
import { metricFeaturesAvailable, metricSourceAvailable } from "@/integrations/dashboard";
import { useIntegrations } from "@/integrations/use-integrations";
import { targetableMetrics } from "@/lib/dashboard/registry";

/** The metrics the user can see targets for, or undefined while loading. */
export function useTargetMetrics() {
  const access = useAccess();
  const canView = usePermission("dashboard.view");
  const integrations = useIntegrations();
  const settings = useQuery(api.locationTargets.getSettings, canView ? {} : "skip");
  const canViewLegacySales = usePermission("dashboard.viewSales");
  const canViewAggregateSales = usePermission("sales.viewAggregate");
  const canViewDetailedSales = usePermission("sales.viewDetail");
  const canViewSales = canViewLegacySales || canViewAggregateSales || canViewDetailedSales;
  const disabledFeatures = access?.disabledFeatures ?? [];
  if (!settings) return undefined;
  return targetableMetrics.filter((metric) =>
    settings.targetMetricIds.includes(metric.id)
    && metricSourceAvailable(metric.source, integrations)
    && metricFeaturesAvailable(metric.features, disabledFeatures)
    && (!metric.sensitive || (metric.source === "wolt" ? canViewAggregateSales || canViewDetailedSales : canViewSales)));
}
