import { ConvexReactClient } from "convex/react";
import {
  getFunctionName,
  makeFunctionReference,
  type FunctionReference,
} from "convex/server";
import { convexToJson, jsonToConvex, type Value } from "convex/values";

// Pages often ask one query before they know what to ask next, and none of them
// starts until the page's code and the shell are ready. This remembers what
// each page asked for last time on this device, so the next visit can ask for
// all of it at once. It only stores questions, never answers. A wrong guess
// costs one unused query, and the page still asks for what it really needs.

export const LAST_VIEWED_DASHBOARD_KEY = "engine.dashboard.last-viewed";
const STORAGE_KEY = "engine:page-queries";
const RECORD_MS = 4_000;
const KEEP_MS = 10_000;
const MAX_PAGES = 40;
const MAX_QUERIES = 40;
const HOUR_MS = 3_600_000;

type Stored = {
  session: string | null;
  // Newest last. Each query is [name, args] as JSON.
  pages: Array<[path: string, queries: string[]]>;
};

let session: string | null = null;
let preparing = false;
let recording: { path: string; until: number; queries: Set<string> } | null =
  null;

const currentHour = () => Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
const today = () => new Intl.DateTimeFormat("sv-SE").format(new Date());

// Pages ask for "this hour" and "today", which must follow the clock.
const HOUR_MARK = "\u0000hour";
const TODAY_MARK = "\u0000today";

function pack(name: string, args: Value) {
  const hour = currentHour();
  const day = today();
  return JSON.stringify([name, convexToJson(args)], (_, value: unknown) =>
    value === hour ? HOUR_MARK : value === day ? TODAY_MARK : value,
  );
}

function unpack(packed: string) {
  const [name, args] = JSON.parse(packed, (_, value: unknown) =>
    value === HOUR_MARK
      ? currentHour()
      : value === TODAY_MARK
        ? today()
        : value,
  ) as [string, Parameters<typeof jsonToConvex>[0]];
  return { name, args: jsonToConvex(args) as Record<string, Value> };
}

function read(): Stored {
  try {
    const stored = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "null",
    ) as Stored | null;
    if (stored && stored.session === session) return stored;
  } catch {}
  return { session, pages: [] };
}

function save() {
  if (!recording?.queries.size) return;
  const { path, queries } = recording;
  const pages = read().pages.filter(([stored]) => stored !== path);
  pages.push([path, [...queries]]);
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ session, pages: pages.slice(-MAX_PAGES) }),
    );
  } catch {}
}

// One-shot historical/ranking/catalog queries that should never be recorded for 10s reactive prewarming.
const NEVER_RECORD = new Set([
  "ordering:listConsumption",
  "ordering:listOperationalConsumption",
  "waste:listCatalogPage",
  "waste:listProductRankingsPage",
]);

/** Remembers the queries of the page being opened. */
export class PageQueryClient extends ConvexReactClient {
  override watchQuery<Query extends FunctionReference<"query">>(
    ...params: Parameters<typeof ConvexReactClient.prototype.watchQuery<Query>>
  ) {
    const [query, args] = params;
    const name = getFunctionName(query);
    if (
      recording &&
      !preparing &&
      !NEVER_RECORD.has(name) &&
      Date.now() < recording.until &&
      recording.queries.size < MAX_QUERIES &&
      window.location.pathname === recording.path
    ) {
      recording.queries.add(pack(name, args ?? {}));
    }
    return super.watchQuery(...params);
  }
}

// Heavy queries that should not fire from accidental mouse hovers over sidebar links.
const SKIP_ON_HOVER = new Set([
  "dashboard:getMetrics",
  "waste:listCatalogPage",
  "waste:listProductViewStatePage",
  "waste:listProductConfigsPage",
  "waste:listProductRankingsPage",
  "ordering:listProducts",
  "ordering:listOperationalConsumption",
  "ordering:listConsumption",
]);

/** Asks for what a page needed last time, without waiting for the page. */
export function preparePage(
  client: ConvexReactClient,
  path: string,
  options?: { trigger?: "hover" | "press" | "open" },
) {
  if (path === "/dashboard") {
    // It moves on to the dashboard shown last time.
    const last = window.localStorage.getItem(LAST_VIEWED_DASHBOARD_KEY);
    if (last) preparePage(client, `/dashboard/${last}`, options);
  }
  const queries = read().pages.find(([stored]) => stored === path)?.[1];
  const isHover = options?.trigger === "hover";
  preparing = true;
  for (const packed of queries ?? []) {
    const { name, args } = unpack(packed);
    if (isHover && SKIP_ON_HOVER.has(name)) continue;
    client.prewarmQuery({
      query: makeFunctionReference<"query">(name),
      args,
      extendSubscriptionFor: KEEP_MS,
    });
  }
  preparing = false;
}

/** Call when a page opens. Returns the cleanup. */
export function openPage(
  client: ConvexReactClient,
  path: string,
  sessionId: string | null,
) {
  session = sessionId;
  preparePage(client, path);
  recording = { path, until: Date.now() + RECORD_MS, queries: new Set() };
  const timer = window.setTimeout(save, RECORD_MS);
  return () => window.clearTimeout(timer);
}

/** The remembered ids belong to one user and organization. */
export function forgetPageQueries() {
  recording = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {}
}
