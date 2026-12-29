"use client";

import { useSearchParams } from "next/navigation";

/** Keeps the plan being read or edited in the address, since a module can be in several. */
export function usePlanLink() {
  const planId = useSearchParams().get("plan") ?? undefined;
  return { planId, planHref: (path: string) => planHref(path, planId) };
}

export const planHref = (path: string, planId?: string | null) =>
  planId ? `${path}?plan=${planId}` : path;
