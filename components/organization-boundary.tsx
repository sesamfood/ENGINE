"use client";

import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { RefreshCwIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { useActiveOrganization } from "@/lib/active-organization";
import { authClient } from "@/lib/auth-client";
import { useShellBoot } from "@/lib/shell-boot";

/** Makes the user's organization active before the page needs it. */
export function OrganizationBoundary({
  children,
  required,
  fallback,
  withoutOrganization,
}: {
  children: ReactNode;
  required: boolean;
  fallback: ReactNode;
  /** Shown to users without an organization. Otherwise they are sent to create one. */
  withoutOrganization?: ReactNode;
}) {
  const boot = useShellBoot();
  const router = useRouter();
  const { isAuthenticated } = useConvexAuth();
  const activeOrganization = useActiveOrganization();
  const standalonePlatformMember = useQuery(
    api.platform.members.me,
    !boot && isAuthenticated ? {} : "skip",
  );
  const platformMember = boot ? boot.data && boot.data.platformMember : standalonePlatformMember;
  const [activationError, setActivationError] = useState(false);
  // Listing organizations is an HTTP round trip, so it only runs when no
  // organization is active.
  const [organizations, setOrganizations] = useState<{ firstId: string | null } | "error">();
  const activeOrganizationId = activeOrganization.data?.id;
  const staysWithoutOrganization = withoutOrganization !== undefined;
  const needsOrganization = required && !activeOrganization.isPending && !activeOrganizationId;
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
      if (staysWithoutOrganization) return;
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
  }, [firstOrganizationId, needsOrganization, platformMember, router, staysWithoutOrganization]);

  if (!required) return children;

  if (organizations === "error" || activationError) {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <Alert variant="destructive" className="max-w-md">
          <AlertTitle>Siden kunne ikke indlæses</AlertTitle>
          <AlertDescription appearance="spaced" className="flex flex-col items-start">
            Genindlæs siden, og prøv igen.
            <Button type="button" variant="outline" onClick={() => window.location.reload()}>
              <RefreshCwIcon data-icon="inline-start" />
              Genindlæs siden
            </Button>
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  if (!activeOrganizationId) {
    if (staysWithoutOrganization && firstOrganizationId === null) return withoutOrganization;
    return fallback;
  }

  return children;
}
