"use client";

import { useEffect, useState } from "react";
import {
  getFunctionName,
  makeFunctionReference,
  type PaginationResult,
} from "convex/server";
import { convexToJson, jsonToConvex, type JSONValue, type Value } from "convex/values";
import {
  useConvex,
  type PaginatedQueryArgs,
  type PaginatedQueryItem,
  type PaginatedQueryReference,
} from "convex/react";
import { useQueries } from "convex-helpers/react/cache/hooks";
import { useActiveOrganization } from "@/lib/active-organization";
import { useShellBoot } from "@/lib/shell-boot";

// Each query may return smaller pages than this.
const COMPLETE_CATALOG_PAGE_SIZE = 250;

type ListArgs<Query extends PaginatedQueryReference> =
  PaginatedQueryArgs<Query> & Record<string, Value | undefined>;

// Registration forms need the complete catalog before choosing products or units.
// usePaginatedQuery gives every visit its own arguments. These are the same each
// time, so a catalog that is already loaded shows at once.
export function useCompleteCatalog<Query extends PaginatedQueryReference>(
  query: Query,
  // Several arguments load at the same time and are joined into one list.
  args: ListArgs<Query> | ListArgs<Query>[] | "skip",
  pageSize = COMPLETE_CATALOG_PAGE_SIZE,
) {
  const organizationId = useActiveOrganization().data?.id;
  const userId = useShellBoot()?.data?.userId ?? null;
  const parts = args === "skip" ? [] : Array.isArray(args) ? args : [args];
  const key = args !== "skip" && organizationId
    ? JSON.stringify([
        getFunctionName(query),
        parts.map((part) => convexToJson(part)),
        userId,
        organizationId,
      ])
    : null;
  type Page = PaginatedQueryItem<Query>[];
  type State = {
    key: string | null;
    // Raised when a deploy makes the known cursors invalid.
    attempt: number;
    // The cursors of the pages known so far, for each of the arguments.
    cursors: (string | null)[][];
    // The last complete list, and the pages it was made from.
    pages: Page[];
    products: Page | undefined;
  };
  const empty = (attempt = 0): State => ({
    key,
    attempt,
    cursors: parts.map(() => [null]),
    pages: [],
    products: undefined,
  });
  const [state, setState] = useState<State>(empty);
  const current = state.key === key ? state : empty();

  const results = useQueries(
    key === null
      ? {}
      : Object.fromEntries(
          current.cursors.flatMap((cursors, part) =>
            cursors.map((cursor, index) => [
              `${part}:${index}`,
              {
                query,
                args: {
                  ...parts[part],
                  paginationOpts: {
                    numItems: pageSize,
                    cursor,
                    ...(current.attempt ? { id: current.attempt } : {}),
                  },
                },
              },
            ]),
          ),
        ),
  );

  // Follow each page to the next. A page that changes its end moves the rest.
  const pages: Page[] = [];
  let complete = key !== null;
  let restart = false;
  let moved = false;
  const nextCursors = current.cursors.map((known, part) => {
    const cursors: (string | null)[] = [null];
    for (let index = 0; index < known.length; index += 1) {
      const result = results[`${part}:${index}`] as
        | PaginationResult<PaginatedQueryItem<Query>>
        | Error
        | undefined;
      if (result instanceof Error) {
        if (!result.message.includes("InvalidCursor")) throw result;
        restart = true;
        break;
      }
      if (!result || known[index] !== cursors[index]) break;
      pages.push(result.page);
      if (result.isDone) return known;
      cursors.push(result.continueCursor);
    }
    complete = false;
    if (
      cursors.length <= known.length &&
      cursors.every((cursor, index) => cursor === known[index])
    )
      return known;
    moved = true;
    return cursors;
  });
  const samePages =
    current.products !== undefined &&
    pages.length === current.pages.length &&
    pages.every((page, index) => page === current.pages[index]);
  const products =
    !complete || samePages ? current.products : pages.flat();
  if (restart) {
    setState({ ...empty(current.attempt + 1), products: current.products });
  } else if (current !== state || moved || products !== current.products) {
    setState({
      key,
      attempt: current.attempt,
      cursors: moved ? nextCursors : current.cursors,
      pages: complete ? pages : current.pages,
      products,
    });
  }
  return products;
}

const HISTORICAL_CACHE_TTL_MS = 2 * 60 * 60 * 1_000;
const HISTORICAL_CACHE_MAX_ENTRIES = 60;
const historicalCache = new Map<string, { data: unknown[]; expiresAt: number }>();
const historicalInFlight = new Map<string, Promise<unknown[]>>();

function readHistoricalCache<T>(key: string): T[] | undefined {
  const entry = historicalCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    historicalCache.delete(key);
    return undefined;
  }
  return entry.data as T[];
}

function writeHistoricalCache(key: string, data: unknown[], ttlMs: number) {
  if (historicalCache.size >= HISTORICAL_CACHE_MAX_ENTRIES) {
    const oldest = historicalCache.keys().next().value;
    if (oldest !== undefined) historicalCache.delete(oldest);
  }
  historicalCache.set(key, {
    data,
    expiresAt: Date.now() + ttlMs,
  });
}

// Point-in-time paginated fetch for completed historical windows (such as
// 90-day ordering history) or rankings that do not need live reactive subscriptions.
export function useHistoricalCatalog<Query extends PaginatedQueryReference>(
  query: Query,
  args: ListArgs<Query> | ListArgs<Query>[] | "skip",
  pageSize = COMPLETE_CATALOG_PAGE_SIZE,
  options?: { ttlMs?: number; cacheTag?: string },
): PaginatedQueryItem<Query>[] | undefined {
  const convex = useConvex();
  const organizationId = useActiveOrganization().data?.id;
  const userId = useShellBoot()?.data?.userId ?? null;
  const ttlMs = options?.ttlMs ?? HISTORICAL_CACHE_TTL_MS;
  const cacheTag = options?.cacheTag ?? "";
  const functionName = getFunctionName(query);
  const parts = args === "skip" ? [] : Array.isArray(args) ? args : [args];
  const partsJson =
    args !== "skip" ? JSON.stringify(parts.map((part) => convexToJson(part))) : null;
  const key =
    partsJson !== null && organizationId
      ? JSON.stringify([
          functionName,
          partsJson,
          userId,
          organizationId,
          pageSize,
          cacheTag,
        ])
      : null;

  type Item = PaginatedQueryItem<Query>;
  const [state, setState] = useState<{
    key: string | null;
    items: Item[] | undefined;
    error: Error | null;
  }>(() => ({
    key,
    items: key && ttlMs > 0 ? readHistoricalCache<Item>(key) : undefined,
    error: null,
  }));

  useEffect(() => {
    if (key === null || partsJson === null) return;
    let cancelled = false;

    const cached = ttlMs > 0 ? readHistoricalCache<Item>(key) : undefined;
    if (cached !== undefined) {
      queueMicrotask(() => {
        if (!cancelled) {
          setState((prev) =>
            prev.key === key && prev.items === cached && prev.error === null
              ? prev
              : { key, items: cached, error: null },
          );
        }
      });
      return () => {
        cancelled = true;
      };
    }

    const currentParts = (JSON.parse(partsJson) as JSONValue[]).map(
      (part) => jsonToConvex(part) as ListArgs<Query>,
    );
    const queryRef = makeFunctionReference<"query">(functionName);
    let promise = historicalInFlight.get(key) as Promise<Item[]> | undefined;
    if (!promise) {
      const fetchPart = async (part: ListArgs<Query>): Promise<Item[]> => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const collected: Item[] = [];
          let cursor: string | null = null;
          try {
            while (true) {
              const result = (await convex.query(queryRef, {
                ...part,
                paginationOpts: {
                  numItems: pageSize,
                  cursor,
                  ...(attempt ? { id: attempt } : {}),
                },
              })) as PaginationResult<Item>;
              collected.push(...result.page);
              if (result.isDone) return collected;
              cursor = result.continueCursor;
            }
          } catch (error) {
            if (
              attempt === 0 &&
              error instanceof Error &&
              error.message.includes("InvalidCursor")
            ) {
              continue;
            }
            throw error;
          }
        }
        return [];
      };
      promise = Promise.all(currentParts.map(fetchPart))
        .then((pages) => {
          const merged = pages.flat();
          if (ttlMs > 0) writeHistoricalCache(key, merged, ttlMs);
          return merged;
        })
        .finally(() => {
          historicalInFlight.delete(key);
        });
      historicalInFlight.set(key, promise);
    }

    promise.then(
      (items) => {
        if (!cancelled) setState({ key, items, error: null });
      },
      (error: unknown) => {
        if (!cancelled) {
          setState((prev) =>
            // Keep previously loaded data for this key rather than crashing on a background refresh failure.
            prev.key === key && prev.items !== undefined
              ? prev
              : {
                  key,
                  items: undefined,
                  error: error instanceof Error ? error : new Error(String(error)),
                },
          );
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [convex, functionName, key, pageSize, partsJson, ttlMs]);

  if (state.key === key && state.error) throw state.error;
  if (key === null) return undefined;
  if (state.key === key && state.items !== undefined) return state.items;
  return ttlMs > 0 ? readHistoricalCache<Item>(key) : undefined;
}
