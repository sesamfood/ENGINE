"use client";

import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useEffect, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { getOrganizationThemeCssVariables } from "@/convex/lib/organizationTheme";
import { useActiveOrganization } from "@/lib/active-organization";
import { useShellBoot } from "@/lib/shell-boot";

const STORED_THEME_KEY = "engine.organization-theme";

function readStoredVariables(): Record<string, string> | null {
  try {
    const raw = window.localStorage.getItem(STORED_THEME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const entries = Object.entries(parsed).filter(
      (entry): entry is [string, string] =>
        entry[0].startsWith("--") && typeof entry[1] === "string",
    );
    return entries.length ? Object.fromEntries(entries) : null;
  } catch {
    return null;
  }
}

/** Reuses the last signed-in organization's colors on signed-out routes. */
export function StoredOrganizationTheme({ children }: { children: ReactNode }) {
  useEffect(() => {
    const variables = readStoredVariables();
    if (!variables) return;
    const root = document.documentElement;
    const previous = new Map<string, string>();
    for (const [name, value] of Object.entries(variables)) {
      previous.set(name, root.style.getPropertyValue(name));
      root.style.setProperty(name, value);
    }
    return () => {
      for (const [name, value] of previous) {
        if (value) root.style.setProperty(name, value);
        else root.style.removeProperty(name);
      }
    };
  }, []);

  return children;
}

type Branding = { theme: Parameters<typeof getOrganizationThemeCssVariables>[0] | null };

export function OrganizationTheme({ children }: { children: ReactNode }) {
  const boot = useShellBoot();
  const organization = useActiveOrganization();
  const { isAuthenticated } = useConvexAuth();
  const standaloneBranding = useQuery(
    api.organization.getBranding,
    !boot && organization.data && isAuthenticated ? {} : "skip",
  );
  // Without an organization this stays undefined and keeps the stored theme.
  useBrandingTheme(boot ? boot.data?.organization?.branding : standaloneBranding);
  return children;
}

/** Applies the organization's colors. Pass undefined while the branding loads. */
export function useBrandingTheme(branding: Branding | undefined) {
  useEffect(() => {
    const root = document.documentElement;
    let variables: Record<string, string> | null = null;

    if (branding === undefined) {
      // Pre-apply the cached theme while branding loads to avoid a default-theme flash.
      variables = readStoredVariables();
    } else if (branding.theme) {
      variables = getOrganizationThemeCssVariables(branding.theme);
      try {
        window.localStorage.setItem(STORED_THEME_KEY, JSON.stringify(variables));
      } catch {}
    } else {
      try {
        window.localStorage.removeItem(STORED_THEME_KEY);
      } catch {}
      return;
    }

    if (!variables) return;
    const previous = new Map<string, string>();
    for (const [name, value] of Object.entries(variables)) {
      previous.set(name, root.style.getPropertyValue(name));
      root.style.setProperty(name, value);
    }
    return () => {
      for (const [name, value] of previous) {
        if (value) root.style.setProperty(name, value);
        else root.style.removeProperty(name);
      }
    };
  }, [branding]);
}
