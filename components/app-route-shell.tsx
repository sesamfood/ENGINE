"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useConvexAuth } from "convex/react";
import { AppShellSkeleton } from "@/components/app-shell-skeleton";
import { AuthenticationRecovery } from "@/components/auth/auth-gate";
import { StoredOrganizationTheme } from "@/components/organization/organization-theme";

const shelllessRoutes = [
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/invitation",
  "/onboarding",
  "/share",
  "/screen",
  "/help",
  "/platform",
  "/oauth",
];

// Only these may reuse the last organization's colors. Shared dashboards and
// invitations belong to another organization, and /platform to none.
const storedThemeRoutes = [
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/help",
  "/oauth",
];

function matchesRoute(routes: string[], pathname: string | null) {
  return Boolean(
    pathname &&
      routes.some(
        (path) => pathname === path || pathname.startsWith(`${path}/`),
      ),
  );
}

const AuthenticatedAppShell = dynamic(
  () => import("./app-shell").then((module) => module.AppShell),
  {
    loading: () => <AppShellSkeleton label="Indlæser program" />,
  },
);

export function AppRouteShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const shellless = matchesRoute(shelllessRoutes, pathname);
  const requiresAuth =
    !shellless ||
    matchesRoute(["/onboarding", "/platform"], pathname);

  if (requiresAuth && !isLoading && !isAuthenticated) {
    return <AuthenticationRecovery />;
  }

  if (shellless) {
    return matchesRoute(storedThemeRoutes, pathname) ? (
      <StoredOrganizationTheme>{children}</StoredOrganizationTheme>
    ) : (
      children
    );
  }

  return (
    <AuthenticatedAppShell>{children}</AuthenticatedAppShell>
  );
}
