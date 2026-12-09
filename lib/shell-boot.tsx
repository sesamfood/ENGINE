"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";

type ShellBoot = {
  /** undefined while loading, null when signed out. */
  data: FunctionReturnType<typeof api.shell.getBootContext> | undefined;
};

const ShellBootContext = createContext<ShellBoot | null>(null);

// AppShell loads its whole boot state in one query. Shared hooks read it from here
// and fall back to their own queries outside AppShell.
export function ShellBootProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const result = useQuery(
    api.shell.getBootContext,
    isAuthenticated ? {} : "skip",
  );
  const data = isLoading ? undefined : isAuthenticated ? result : null;
  const value = useMemo(() => ({ data }), [data]);
  return (
    <ShellBootContext.Provider value={value}>{children}</ShellBootContext.Provider>
  );
}

/** The boot state inside AppShell, or null outside it. */
export function useShellBoot() {
  return useContext(ShellBootContext);
}
