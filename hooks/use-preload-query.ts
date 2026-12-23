"use client";

import { useConvex } from "convex/react";
import type { FunctionArgs, FunctionReference } from "convex/server";
import { useRef } from "react";

const REST_MS = 50;

/**
 * Asks for something the user is about to choose, so it is ready when they do.
 * Waits until the pointer or keyboard rests on it for a moment.
 */
export function usePreloadQuery<Query extends FunctionReference<"query">>(
  query: Query,
) {
  const convex = useConvex();
  const timer = useRef<number>(undefined);
  return (args: FunctionArgs<Query>) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => convex.prewarmQuery({ query, args }),
      REST_MS,
    );
  };
}
