"use client";

import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@/convex/_generated/api";
import { useShellBoot } from "@/lib/shell-boot";

export function useSupportSession() {
  const boot = useShellBoot();
  const { isAuthenticated } = useConvexAuth();
  const support = useQuery(
    api.platform.support.current,
    !boot && isAuthenticated ? {} : "skip",
  );
  return boot ? boot.data && boot.data.support : support;
}

// Platform staff in a support session have no Better Auth membership, so the
// organization comes from their support grant instead.
export function useActiveOrganization() {
  const boot = useShellBoot();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const support = useSupportSession();
  const organization = useQuery(
    api.organization.getActive,
    !boot && isAuthenticated ? {} : "skip",
  );
  if (boot) {
    return boot.data === undefined
      ? { data: null, isPending: true, error: null }
      : {
          data: boot.data?.activeOrganization ?? null,
          isPending: false,
          error: null,
        };
  }
  if (support) {
    return {
      data: {
        id: support.organizationId,
        name: support.organizationName,
        slug: support.organizationSlug,
        logo: support.organizationLogo,
      },
      isPending: false,
      error: null,
    };
  }
  if (isAuthenticated && (support === undefined || organization === undefined)) {
    return { data: null, isPending: true, error: null };
  }
  return {
    data: organization ?? null,
    isPending: isLoading,
    error: null,
  };
}
