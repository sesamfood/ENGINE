"use client";

import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@/convex/_generated/api";
import { useActiveOrganization } from "@/lib/active-organization";
import { useShellBoot } from "@/lib/shell-boot";

export function useIntegrations() {
  const boot = useShellBoot();
  const { isAuthenticated } = useConvexAuth();
  const organizationId = useActiveOrganization().data?.id;
  const state = useQuery(
    api.integrations.getState,
    !boot && isAuthenticated && organizationId ? {} : "skip",
  );
  const resolved = boot ? boot.data?.organization?.integrations : state;
  // Ignore results that still belong to the previous organization after a switch.
  return resolved?.organizationId === organizationId ? resolved : undefined;
}
