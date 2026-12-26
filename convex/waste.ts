import { requireOrganizationLocation as requireLocation } from "./lib/locations";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import { paginator } from "convex-helpers/server/pagination";
import schema from "./schema";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import { hasPermission } from "../lib/auth-permissions";
import {
  requireFeatureEnabled,
  requireKioskDestination,
  requireLocationAccess,
  requireOrganization,
  requireWasteRegistrar,
  requireWasteExporter,
  requireWasteReporter,
  requireWasteSettings,
  isMultiLocationFilter,
  isSingleLocationFilter,
  resolveLocationFilter,
} from "./lib/auth";
import {
  DEFAULT_BAD_DELIVERY_EMAIL_BODY,
  DEFAULT_BAD_DELIVERY_EMAIL_SUBJECT,
  validateBadDeliveryEmailBody,
  validateBadDeliveryEmailSubject,
  validateBadDeliveryRecipients,
} from "./lib/badDeliverySettings";
import { addStock, normalizeStock } from "./lib/stock";
import { invalidateSalesStockMappings } from "./lib/salesStock";
import { recordAudit, requireAuditReason } from "./lib/audit";
import {
  activeProductCatalogValidator,
  catalogPaginationOptions,
  listActiveProductPage,
  paginateActiveProducts,
  listLocationActiveProductCatalog,
} from "./lib/productCatalog";
import { requireLocationProduct } from "./lib/locationProducts";
import {
  dashboardSummaryTimeZone,
  reconcileDashboardSummary,
} from "./lib/dashboardSummaries";
import { rowsByProduct } from "./lib/rowsByProduct";
import { getCatalogRevision } from "./lib/catalogRevision";

const MAX_PRODUCTS = 500;
const TOP_AMOUNT_CANDIDATES = 10;
const MAX_TIED_AMOUNT_CANDIDATES = 200;
const EXPIRY_BATCH_SIZE = 50;
const MAX_REBUILD_ROWS = 1_000;
const MAX_QUANTITY = 1_000_000;
const MIN_PRODUCT_HISTORY = 20;
const UNDO_WINDOW_MS = 30_000;
const UNDO_REASON_GRACE_MS = 30_000;
const DAYS_30_MS = 30 * 24 * 60 * 60 * 1000;
const DAYS_90_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_PUBLIC_PAGE_SIZE = 100;
const REPORT_SUMMARY_BUILD_PAGE_SIZE = 50;
const REPORT_SUMMARY_BUILD_TIMEOUT_MS = 10 * 60 * 1_000;
const MAX_REPORT_SUMMARY_ROWS = 8_000;
const REPORT_SUMMARY_SHARD_COUNT = 2;
const MAX_REPORT_SUMMARY_DOCUMENTS =
  MAX_REPORT_SUMMARY_ROWS * (REPORT_SUMMARY_SHARD_COUNT + 1);
const MAX_REPORT_BOUNDARY_ROWS = 5_000;
const MAX_REPORT_GROUPS = 5_000;
const REPORT_READ_HEADROOM_BYTES = 1024 * 1024;
const UTC_DAY_MS = 24 * 60 * 60 * 1_000;

function requirePageSize(numItems: number, maximum: number) {
  if (!Number.isInteger(numItems) || numItems <= 0 || numItems > maximum) {
    throw new ConvexError("Siden er for stor");
  }
}

function requireCompleteProductSet<T>(rows: T[]) {
  if (rows.length > MAX_PRODUCTS) {
    throw new ConvexError(
      "Der er over 500 produkter. Arkivér produkter, du ikke bruger, eller kontakt en bruger med rollen Administrator",
    );
  }
  return rows;
}

const popularityPeriodValidator = v.union(
  v.literal("allTime"),
  v.literal("30Days"),
  v.literal("90Days"),
);
const historyScopeValidator = v.union(
  v.literal("location"),
  v.literal("organization"),
);
const sourceValidator = v.union(v.literal("shortcut"), v.literal("custom"));
const statusValidator = v.union(v.literal("active"), v.literal("voided"));
const shortcutValidator = v.object({
  unitId: v.id("units"),
  quantity: v.number(),
});
const viewSettingsValidator = v.object({
  popularityPeriod: popularityPeriodValidator,
  historyScope: historyScopeValidator,
});
const settingsValidator = viewSettingsValidator.extend({
  badDeliveryDeductFromStock: v.boolean(),
  badDeliveryShowStockChoice: v.boolean(),
  badDeliveryTo: v.array(v.string()),
  badDeliveryCc: v.array(v.string()),
  badDeliveryBcc: v.array(v.string()),
  badDeliveryEmailSubject: v.string(),
  badDeliveryEmailBody: v.string(),
});
const reportRowValidator = v.object({
  id: v.id("wasteRegistrations"),
  locationId: v.id("locations"),
  locationName: v.string(),
  productId: v.id("products"),
  productName: v.string(),
  unitId: v.id("units"),
  unitName: v.string(),
  quantity: v.number(),
  defaultUnitId: v.id("units"),
  defaultUnitName: v.string(),
  defaultQuantity: v.number(),
  registeredAt: v.number(),
  registeredByName: v.string(),
  source: v.union(sourceValidator, v.literal("onlinePos")),
  status: statusValidator,
  voidedAt: v.union(v.number(), v.null()),
  voidedByName: v.union(v.string(), v.null()),
});
const reportSummaryRowValidator = v.object({
  locationId: v.id("locations"),
  locationName: v.string(),
  productId: v.id("products"),
  productName: v.string(),
  defaultUnitId: v.id("units"),
  defaultUnitName: v.string(),
  quantity: v.number(),
  count: v.number(),
});
const reportSummaryStateValidator = v.union(
  v.literal("building"),
  v.literal("ready"),
  v.literal("fallback"),
);

type WasteContext = QueryCtx | MutationCtx;
type PopularityPeriod = "allTime" | "30Days" | "90Days";

function normalizeQuantity(quantity: number) {
  return normalizeStock(quantity);
}

function quantityKey(quantity: number) {
  return String(normalizeQuantity(quantity));
}

function requireQuantity(quantity: number) {
  const normalized = normalizeQuantity(quantity);
  if (
    !Number.isFinite(quantity) ||
    normalized <= 0 ||
    normalized > MAX_QUANTITY
  ) {
    throw new ConvexError(
      `Mængden skal være større end nul og højst ${MAX_QUANTITY}`,
    );
  }
  return normalized;
}

function validateRange(startAt: number, endAt: number) {
  if (
    !Number.isFinite(startAt) ||
    !Number.isFinite(endAt) ||
    startAt <= 0 ||
    endAt <= 0 ||
    startAt > endAt
  ) {
    throw new ConvexError("Perioden er ugyldig");
  }
}

async function requireActiveProduct(
  ctx: WasteContext,
  organizationId: string,
  productId: Id<"products">,
) {
  const product = await ctx.db.get("products", productId);
  if (
    !product ||
    product.organizationId !== organizationId ||
    product.status !== "active"
  ) {
    throw new ConvexError("Produktet blev ikke fundet");
  }
  return product;
}

async function settingsFor(ctx: WasteContext, organizationId: string) {
  const settings = await ctx.db
    .query("wasteSettings")
    .withIndex("by_org", (q) => q.eq("organizationId", organizationId))
    .unique();
  return {
    popularityPeriod: settings?.popularityPeriod ?? ("allTime" as const),
    historyScope: settings?.historyScope ?? ("location" as const),
    badDeliveryDeductFromStock: settings?.badDeliveryDeductFromStock ?? true,
    badDeliveryShowStockChoice: settings?.badDeliveryShowStockChoice ?? true,
    badDeliveryTo: settings?.badDeliveryTo ?? [],
    badDeliveryCc: settings?.badDeliveryCc ?? [],
    badDeliveryBcc: settings?.badDeliveryBcc ?? [],
    badDeliveryEmailSubject:
      settings?.badDeliveryEmailSubject ?? DEFAULT_BAD_DELIVERY_EMAIL_SUBJECT,
    badDeliveryEmailBody:
      settings?.badDeliveryEmailBody ?? DEFAULT_BAD_DELIVERY_EMAIL_BODY,
  };
}

async function productStats(
  ctx: WasteContext,
  registration: Pick<
    Doc<"wasteRegistrations">,
    "organizationId" | "locationId" | "productId"
  >,
) {
  return await ctx.db
    .query("wasteProductStats")
    .withIndex("by_org_location_product", (q) =>
      q
        .eq("organizationId", registration.organizationId)
        .eq("locationId", registration.locationId)
        .eq("productId", registration.productId),
    )
    .unique();
}

async function amountStats(
  ctx: WasteContext,
  registration: Pick<
    Doc<"wasteRegistrations">,
    "organizationId" | "locationId" | "productId" | "unitId" | "quantityKey"
  >,
) {
  return await ctx.db
    .query("wasteAmountStats")
    .withIndex("by_org_location_product_unit_qty", (q) =>
      q
        .eq("organizationId", registration.organizationId)
        .eq("locationId", registration.locationId)
        .eq("productId", registration.productId)
        .eq("unitId", registration.unitId)
        .eq("quantityKey", registration.quantityKey),
    )
    .unique();
}

async function organizationProductStats(
  ctx: WasteContext,
  organizationId: string,
  productId: Id<"products">,
) {
  return await ctx.db
    .query("wasteOrganizationProductStats")
    .withIndex("by_org_product", (q) =>
      q.eq("organizationId", organizationId).eq("productId", productId),
    )
    .unique();
}

async function organizationAmountStats(
  ctx: WasteContext,
  registration: Pick<
    Doc<"wasteRegistrations">,
    "organizationId" | "productId" | "unitId" | "quantityKey"
  >,
) {
  return await ctx.db
    .query("wasteOrganizationAmountStats")
    .withIndex("by_org_product_unit_qty", (q) =>
      q
        .eq("organizationId", registration.organizationId)
        .eq("productId", registration.productId)
        .eq("unitId", registration.unitId)
        .eq("quantityKey", registration.quantityKey),
    )
    .unique();
}

type PeriodCounts = {
  allTimeCount: number;
  count30Days: number;
  count90Days: number;
};

type AmountStat = PeriodCounts & {
  unitId: Id<"units">;
  quantity: number;
  lastRegisteredAt: number;
};

function countForPeriod(row: PeriodCounts, period: PopularityPeriod) {
  return period === "30Days"
    ? row.count30Days
    : period === "90Days"
      ? row.count90Days
      : row.allTimeCount;
}

type Shortcut = { unitId: Id<"units">; quantity: number };

function sameShortcuts(
  left: readonly Shortcut[],
  right: readonly Shortcut[],
) {
  return (
    left.length === right.length &&
    left.every(
      (item, index) =>
        item.unitId === right[index]?.unitId &&
        item.quantity === right[index]?.quantity,
    )
  );
}

function needsUnitNamesForTieBreak(
  rows: AmountStat[],
  period: PopularityPeriod,
) {
  if (rows.length <= 1) return false;
  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${countForPeriod(row, period)}:${row.lastRegisteredAt}:${row.quantity}`;
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

async function loadUnitNames(
  ctx: MutationCtx,
  rows: AmountStat[],
  period: PopularityPeriod,
  cache?: Map<Id<"units">, string>,
) {
  const unitNames = cache ?? new Map<Id<"units">, string>();
  if (!needsUnitNamesForTieBreak(rows, period)) {
    return unitNames;
  }
  const missing = [...new Set(rows.map((row) => row.unitId))].filter(
    (unitId) => !unitNames.has(unitId),
  );
  await Promise.all(
    missing.map(async (unitId) => {
      const unit = await ctx.db.get("units", unitId);
      unitNames.set(unitId, unit?.name ?? "");
    }),
  );
  return unitNames;
}

function selectTopAmounts(
  rows: AmountStat[],
  period: PopularityPeriod,
  unitNames: Map<Id<"units">, string>,
) {
  return rows
    .filter((row) => countForPeriod(row, period) > 0)
    .sort(
      (a, b) =>
        countForPeriod(b, period) - countForPeriod(a, period) ||
        b.lastRegisteredAt - a.lastRegisteredAt ||
        a.quantity - b.quantity ||
        (unitNames.get(a.unitId) ?? "").localeCompare(
          unitNames.get(b.unitId) ?? "",
          "da",
        ),
    )
    .slice(0, 2)
    .map((row) => ({ unitId: row.unitId, quantity: row.quantity }));
}

// Few amounts per product compete for top-2. Read more only when ties at the
// second place could continue past the first batch.
async function topCandidates(
  load: (limit: number) => Promise<AmountStat[]>,
  period: PopularityPeriod,
) {
  const rows = await load(TOP_AMOUNT_CANDIDATES);
  return rows.length === TOP_AMOUNT_CANDIDATES &&
    countForPeriod(rows[rows.length - 1], period) ===
      countForPeriod(rows[1], period)
    ? await load(MAX_TIED_AMOUNT_CANDIDATES)
    : rows;
}

async function topAmounts(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
  period: PopularityPeriod,
  unitNamesCache?: Map<Id<"units">, string>,
) {
  const load = async (limit: number) =>
    period === "30Days"
      ? await ctx.db
          .query("wasteAmountStats")
          .withIndex("by_org_location_product_30_count", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("locationId", locationId)
              .eq("productId", productId)
              .gt("count30Days", 0),
          )
          .order("desc")
          .take(limit)
      : period === "90Days"
        ? await ctx.db
            .query("wasteAmountStats")
            .withIndex("by_org_location_product_90_count", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", locationId)
                .eq("productId", productId)
                .gt("count90Days", 0),
            )
            .order("desc")
            .take(limit)
        : await ctx.db
            .query("wasteAmountStats")
            .withIndex("by_org_location_product_all_count", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", locationId)
                .eq("productId", productId)
                .gt("allTimeCount", 0),
            )
            .order("desc")
            .take(limit);
  const rows = await topCandidates(load, period);
  const unitNames = await loadUnitNames(ctx, rows, period, unitNamesCache);
  return selectTopAmounts(rows, period, unitNames);
}

async function topOrganizationAmounts(
  ctx: MutationCtx,
  organizationId: string,
  productId: Id<"products">,
  period: PopularityPeriod,
  unitNamesCache?: Map<Id<"units">, string>,
) {
  const load = async (limit: number) =>
    period === "30Days"
      ? await ctx.db
          .query("wasteOrganizationAmountStats")
          .withIndex("by_org_product_30_count", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", productId)
              .gt("count30Days", 0),
          )
          .order("desc")
          .take(limit)
      : period === "90Days"
        ? await ctx.db
            .query("wasteOrganizationAmountStats")
            .withIndex("by_org_product_90_count", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("productId", productId)
                .gt("count90Days", 0),
            )
            .order("desc")
            .take(limit)
        : await ctx.db
            .query("wasteOrganizationAmountStats")
            .withIndex("by_org_product_all_count", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("productId", productId)
                .gt("allTimeCount", 0),
            )
            .order("desc")
            .take(limit);
  const rows = await topCandidates(load, period);
  const unitNames = await loadUnitNames(ctx, rows, period, unitNamesCache);
  return selectTopAmounts(rows, period, unitNames);
}

async function computeTopAmounts(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
  periods: readonly PopularityPeriod[],
  unitNamesCache: Map<Id<"units">, string>,
) {
  const entries = await Promise.all(
    periods.map(
      async (period) =>
        [
          period,
          await topAmounts(
            ctx,
            organizationId,
            locationId,
            productId,
            period,
            unitNamesCache,
          ),
        ] as const,
    ),
  );
  return Object.fromEntries(entries) as Partial<
    Record<PopularityPeriod, Shortcut[]>
  >;
}

async function computeOrganizationTopAmounts(
  ctx: MutationCtx,
  organizationId: string,
  productId: Id<"products">,
  periods: readonly PopularityPeriod[],
  unitNamesCache: Map<Id<"units">, string>,
) {
  const entries = await Promise.all(
    periods.map(
      async (period) =>
        [
          period,
          await topOrganizationAmounts(
            ctx,
            organizationId,
            productId,
            period,
            unitNamesCache,
          ),
        ] as const,
    ),
  );
  return Object.fromEntries(entries) as Partial<
    Record<PopularityPeriod, Shortcut[]>
  >;
}

function buildProductStatsPatch<
  T extends Pick<
    Doc<"wasteProductStats">,
    | "allTimeCount"
    | "count30Days"
    | "count90Days"
    | "lastRegisteredAt"
    | "topAllTime"
    | "top30Days"
    | "top90Days"
  >,
>(
  current: T,
  next: {
    allTimeCount?: number;
    count30Days?: number;
    count90Days?: number;
    lastRegisteredAt?: number;
    tops?: Partial<Record<PopularityPeriod, Shortcut[]>>;
  },
) {
  const patch: Partial<
    Pick<
      Doc<"wasteProductStats">,
      | "allTimeCount"
      | "count30Days"
      | "count90Days"
      | "lastRegisteredAt"
      | "topAllTime"
      | "top30Days"
      | "top90Days"
    >
  > = {};
  if (
    next.allTimeCount !== undefined &&
    next.allTimeCount !== current.allTimeCount
  ) {
    patch.allTimeCount = next.allTimeCount;
  }
  if (
    next.count30Days !== undefined &&
    next.count30Days !== current.count30Days
  ) {
    patch.count30Days = next.count30Days;
  }
  if (
    next.count90Days !== undefined &&
    next.count90Days !== current.count90Days
  ) {
    patch.count90Days = next.count90Days;
  }
  if (
    next.lastRegisteredAt !== undefined &&
    next.lastRegisteredAt !== current.lastRegisteredAt
  ) {
    patch.lastRegisteredAt = next.lastRegisteredAt;
  }
  if (
    next.tops?.allTime &&
    !sameShortcuts(current.topAllTime, next.tops.allTime)
  ) {
    patch.topAllTime = next.tops.allTime;
  }
  if (
    next.tops?.["30Days"] &&
    !sameShortcuts(current.top30Days, next.tops["30Days"])
  ) {
    patch.top30Days = next.tops["30Days"];
  }
  if (
    next.tops?.["90Days"] &&
    !sameShortcuts(current.top90Days, next.tops["90Days"])
  ) {
    patch.top90Days = next.tops["90Days"];
  }
  return patch;
}

async function addRegistrationStats(
  ctx: MutationCtx,
  registration: Doc<"wasteRegistrations">,
) {
  const [
    currentProduct,
    currentAmount,
    currentOrganizationProduct,
    currentOrganizationAmount,
  ] = await Promise.all([
    productStats(ctx, registration),
    amountStats(ctx, registration),
    organizationProductStats(
      ctx,
      registration.organizationId,
      registration.productId,
    ),
    organizationAmountStats(ctx, registration),
  ]);
  const delta30 = Number(registration.activeIn30Days);
  const delta90 = Number(registration.activeIn90Days);

  // Update amount stats first so top-2 queries see the updated counts in one pass.
  await Promise.all([
    currentAmount
      ? ctx.db.patch("wasteAmountStats", currentAmount._id, {
          allTimeCount: currentAmount.allTimeCount + 1,
          count30Days: currentAmount.count30Days + delta30,
          count90Days: currentAmount.count90Days + delta90,
          lastRegisteredAt: Math.max(
            currentAmount.lastRegisteredAt,
            registration.registeredAt,
          ),
        })
      : ctx.db.insert("wasteAmountStats", {
          organizationId: registration.organizationId,
          locationId: registration.locationId,
          productId: registration.productId,
          unitId: registration.unitId,
          quantity: registration.quantity,
          quantityKey: registration.quantityKey,
          allTimeCount: 1,
          count30Days: delta30,
          count90Days: delta90,
          lastRegisteredAt: registration.registeredAt,
        }),
    currentOrganizationAmount
      ? ctx.db.patch(
          "wasteOrganizationAmountStats",
          currentOrganizationAmount._id,
          {
            allTimeCount: currentOrganizationAmount.allTimeCount + 1,
            count30Days: currentOrganizationAmount.count30Days + delta30,
            count90Days: currentOrganizationAmount.count90Days + delta90,
            lastRegisteredAt: Math.max(
              currentOrganizationAmount.lastRegisteredAt,
              registration.registeredAt,
            ),
          },
        )
      : ctx.db.insert("wasteOrganizationAmountStats", {
          organizationId: registration.organizationId,
          productId: registration.productId,
          unitId: registration.unitId,
          quantity: registration.quantity,
          quantityKey: registration.quantityKey,
          allTimeCount: 1,
          count30Days: delta30,
          count90Days: delta90,
          lastRegisteredAt: registration.registeredAt,
        }),
  ]);

  const periods: PopularityPeriod[] = ["allTime"];
  if (delta30 > 0) periods.push("30Days");
  if (delta90 > 0) periods.push("90Days");

  const unitNamesCache = new Map<Id<"units">, string>();
  const [locationTops, organizationTops] = await Promise.all([
    computeTopAmounts(
      ctx,
      registration.organizationId,
      registration.locationId,
      registration.productId,
      periods,
      unitNamesCache,
    ),
    computeOrganizationTopAmounts(
      ctx,
      registration.organizationId,
      registration.productId,
      periods,
      unitNamesCache,
    ),
  ]);

  const writes: Promise<unknown>[] = [];
  if (currentProduct) {
    const patch = buildProductStatsPatch(currentProduct, {
      allTimeCount: currentProduct.allTimeCount + 1,
      count30Days: currentProduct.count30Days + delta30,
      count90Days: currentProduct.count90Days + delta90,
      lastRegisteredAt: Math.max(
        currentProduct.lastRegisteredAt,
        registration.registeredAt,
      ),
      tops: locationTops,
    });
    if (Object.keys(patch).length > 0) {
      writes.push(ctx.db.patch("wasteProductStats", currentProduct._id, patch));
    }
  } else {
    writes.push(
      ctx.db.insert("wasteProductStats", {
        organizationId: registration.organizationId,
        locationId: registration.locationId,
        productId: registration.productId,
        allTimeCount: 1,
        count30Days: delta30,
        count90Days: delta90,
        lastRegisteredAt: registration.registeredAt,
        topAllTime: locationTops.allTime ?? [],
        top30Days: locationTops["30Days"] ?? [],
        top90Days: locationTops["90Days"] ?? [],
      }),
    );
  }

  if (currentOrganizationProduct) {
    const patch = buildProductStatsPatch(currentOrganizationProduct, {
      allTimeCount: currentOrganizationProduct.allTimeCount + 1,
      count30Days: currentOrganizationProduct.count30Days + delta30,
      count90Days: currentOrganizationProduct.count90Days + delta90,
      lastRegisteredAt: Math.max(
        currentOrganizationProduct.lastRegisteredAt,
        registration.registeredAt,
      ),
      tops: organizationTops,
    });
    if (Object.keys(patch).length > 0) {
      writes.push(
        ctx.db.patch(
          "wasteOrganizationProductStats",
          currentOrganizationProduct._id,
          patch,
        ),
      );
    }
  } else {
    writes.push(
      ctx.db.insert("wasteOrganizationProductStats", {
        organizationId: registration.organizationId,
        productId: registration.productId,
        allTimeCount: 1,
        count30Days: delta30,
        count90Days: delta90,
        lastRegisteredAt: registration.registeredAt,
        topAllTime: organizationTops.allTime ?? [],
        top30Days: organizationTops["30Days"] ?? [],
        top90Days: organizationTops["90Days"] ?? [],
      }),
    );
  }

  await Promise.all(writes);
}

async function latestActiveRegistration(
  ctx: MutationCtx,
  registration: Doc<"wasteRegistrations">,
  forAmount: boolean,
) {
  return forAmount
    ? await ctx.db
        .query("wasteRegistrations")
        .withIndex("by_org_location_product_unit_qty_status_time", (q) =>
          q
            .eq("organizationId", registration.organizationId)
            .eq("locationId", registration.locationId)
            .eq("productId", registration.productId)
            .eq("unitId", registration.unitId)
            .eq("quantityKey", registration.quantityKey)
            .eq("status", "active"),
        )
        .order("desc")
        .first()
    : await ctx.db
        .query("wasteRegistrations")
        .withIndex("by_org_location_product_status_time", (q) =>
          q
            .eq("organizationId", registration.organizationId)
            .eq("locationId", registration.locationId)
            .eq("productId", registration.productId)
            .eq("status", "active"),
        )
        .order("desc")
        .first();
}

async function latestActiveOrganizationRegistration(
  ctx: MutationCtx,
  registration: Doc<"wasteRegistrations">,
  forAmount: boolean,
) {
  return forAmount
    ? await ctx.db
        .query("wasteRegistrations")
        .withIndex("by_org_product_unit_qty_status_time", (q) =>
          q
            .eq("organizationId", registration.organizationId)
            .eq("productId", registration.productId)
            .eq("unitId", registration.unitId)
            .eq("quantityKey", registration.quantityKey)
            .eq("status", "active"),
        )
        .order("desc")
        .first()
    : await ctx.db
        .query("wasteRegistrations")
        .withIndex("by_org_product_status_time", (q) =>
          q
            .eq("organizationId", registration.organizationId)
            .eq("productId", registration.productId)
            .eq("status", "active"),
        )
        .order("desc")
        .first();
}

async function decrementStats(
  ctx: MutationCtx,
  registration: Doc<"wasteRegistrations">,
  periods: PopularityPeriod[],
  refreshLatest: boolean,
) {
  const [
    currentProduct,
    currentAmount,
    currentOrganizationProduct,
    currentOrganizationAmount,
    latestProduct,
    latestAmount,
    latestOrganizationProduct,
    latestOrganizationAmount,
  ] = await Promise.all([
    productStats(ctx, registration),
    amountStats(ctx, registration),
    organizationProductStats(
      ctx,
      registration.organizationId,
      registration.productId,
    ),
    organizationAmountStats(ctx, registration),
    refreshLatest ? latestActiveRegistration(ctx, registration, false) : null,
    refreshLatest ? latestActiveRegistration(ctx, registration, true) : null,
    refreshLatest
      ? latestActiveOrganizationRegistration(ctx, registration, false)
      : null,
    refreshLatest
      ? latestActiveOrganizationRegistration(ctx, registration, true)
      : null,
  ]);
  const amountWrites: Promise<unknown>[] = [];
  if (currentAmount) {
    const nextAllTime = periods.includes("allTime")
      ? Math.max(0, currentAmount.allTimeCount - 1)
      : currentAmount.allTimeCount;
    const next30 = periods.includes("30Days")
      ? Math.max(0, currentAmount.count30Days - 1)
      : currentAmount.count30Days;
    const next90 = periods.includes("90Days")
      ? Math.max(0, currentAmount.count90Days - 1)
      : currentAmount.count90Days;
    const nextLast = refreshLatest
      ? (latestAmount?.registeredAt ?? 0)
      : currentAmount.lastRegisteredAt;
    if (
      nextAllTime !== currentAmount.allTimeCount ||
      next30 !== currentAmount.count30Days ||
      next90 !== currentAmount.count90Days ||
      nextLast !== currentAmount.lastRegisteredAt
    ) {
      amountWrites.push(
        ctx.db.patch("wasteAmountStats", currentAmount._id, {
          allTimeCount: nextAllTime,
          count30Days: next30,
          count90Days: next90,
          lastRegisteredAt: nextLast,
        }),
      );
    }
  }
  if (currentOrganizationAmount) {
    const nextAllTime = periods.includes("allTime")
      ? Math.max(0, currentOrganizationAmount.allTimeCount - 1)
      : currentOrganizationAmount.allTimeCount;
    const next30 = periods.includes("30Days")
      ? Math.max(0, currentOrganizationAmount.count30Days - 1)
      : currentOrganizationAmount.count30Days;
    const next90 = periods.includes("90Days")
      ? Math.max(0, currentOrganizationAmount.count90Days - 1)
      : currentOrganizationAmount.count90Days;
    const nextLast = refreshLatest
      ? (latestOrganizationAmount?.registeredAt ?? 0)
      : currentOrganizationAmount.lastRegisteredAt;
    if (
      nextAllTime !== currentOrganizationAmount.allTimeCount ||
      next30 !== currentOrganizationAmount.count30Days ||
      next90 !== currentOrganizationAmount.count90Days ||
      nextLast !== currentOrganizationAmount.lastRegisteredAt
    ) {
      amountWrites.push(
        ctx.db.patch(
          "wasteOrganizationAmountStats",
          currentOrganizationAmount._id,
          {
            allTimeCount: nextAllTime,
            count30Days: next30,
            count90Days: next90,
            lastRegisteredAt: nextLast,
          },
        ),
      );
    }
  }
  await Promise.all(amountWrites);

  const unitNamesCache = new Map<Id<"units">, string>();
  const [locationTops, organizationTops] = await Promise.all([
    currentProduct
      ? computeTopAmounts(
          ctx,
          registration.organizationId,
          registration.locationId,
          registration.productId,
          periods,
          unitNamesCache,
        )
      : Promise.resolve(undefined),
    currentOrganizationProduct
      ? computeOrganizationTopAmounts(
          ctx,
          registration.organizationId,
          registration.productId,
          periods,
          unitNamesCache,
        )
      : Promise.resolve(undefined),
  ]);

  const productWrites: Promise<unknown>[] = [];
  if (currentProduct) {
    const patch = buildProductStatsPatch(currentProduct, {
      allTimeCount: periods.includes("allTime")
        ? Math.max(0, currentProduct.allTimeCount - 1)
        : currentProduct.allTimeCount,
      count30Days: periods.includes("30Days")
        ? Math.max(0, currentProduct.count30Days - 1)
        : currentProduct.count30Days,
      count90Days: periods.includes("90Days")
        ? Math.max(0, currentProduct.count90Days - 1)
        : currentProduct.count90Days,
      lastRegisteredAt: refreshLatest
        ? (latestProduct?.registeredAt ?? 0)
        : currentProduct.lastRegisteredAt,
      tops: locationTops,
    });
    if (Object.keys(patch).length > 0) {
      productWrites.push(
        ctx.db.patch("wasteProductStats", currentProduct._id, patch),
      );
    }
  }
  if (currentOrganizationProduct) {
    const patch = buildProductStatsPatch(currentOrganizationProduct, {
      allTimeCount: periods.includes("allTime")
        ? Math.max(0, currentOrganizationProduct.allTimeCount - 1)
        : currentOrganizationProduct.allTimeCount,
      count30Days: periods.includes("30Days")
        ? Math.max(0, currentOrganizationProduct.count30Days - 1)
        : currentOrganizationProduct.count30Days,
      count90Days: periods.includes("90Days")
        ? Math.max(0, currentOrganizationProduct.count90Days - 1)
        : currentOrganizationProduct.count90Days,
      lastRegisteredAt: refreshLatest
        ? (latestOrganizationProduct?.registeredAt ?? 0)
        : currentOrganizationProduct.lastRegisteredAt,
      tops: organizationTops,
    });
    if (Object.keys(patch).length > 0) {
      productWrites.push(
        ctx.db.patch(
          "wasteOrganizationProductStats",
          currentOrganizationProduct._id,
          patch,
        ),
      );
    }
  }
  await Promise.all(productWrites);
}

function reportRow(registration: Doc<"wasteRegistrations">) {
  return {
    id: registration._id,
    locationId: registration.locationId,
    locationName: registration.locationName,
    productId: registration.productId,
    productName: registration.productName,
    unitId: registration.unitId,
    unitName: registration.unitName,
    quantity: registration.quantity,
    defaultUnitId: registration.defaultUnitId,
    defaultUnitName: registration.defaultUnitName,
    defaultQuantity: registration.defaultQuantity,
    registeredAt: registration.registeredAt,
    registeredByName: registration.registeredByName,
    source: registration.source,
    status: registration.status,
    voidedAt: registration.voidedAt ?? null,
    voidedByName: registration.voidedByName ?? null,
  };
}

function reportSummaryDayStart(registeredAt: number) {
  return Math.floor(registeredAt / UTC_DAY_MS) * UTC_DAY_MS;
}

function reportSummaryShard(id: Id<"wasteRegistrations">) {
  let hash = 2_166_136_261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0) % REPORT_SUMMARY_SHARD_COUNT;
}

async function adjustReportSummary(
  ctx: MutationCtx,
  registration: Doc<"wasteRegistrations">,
  direction: 1 | -1,
) {
  const dayStartAt = reportSummaryDayStart(registration.registeredAt);
  const shard = reportSummaryShard(registration._id);
  const current = await ctx.db
    .query("wasteReportDailySummaries")
    .withIndex(
      "by_org_location_product_defaultUnit_dayStartAt_shard",
      (q) =>
        q
          .eq("organizationId", registration.organizationId)
          .eq("locationId", registration.locationId)
          .eq("productId", registration.productId)
          .eq("defaultUnitId", registration.defaultUnitId)
          .eq("dayStartAt", dayStartAt)
          .eq("shard", shard),
    )
    .unique();

  if (!current) {
    await ctx.db.insert("wasteReportDailySummaries", {
      organizationId: registration.organizationId,
      locationId: registration.locationId,
      locationName: registration.locationName,
      productId: registration.productId,
      productName: registration.productName,
      defaultUnitId: registration.defaultUnitId,
      defaultUnitName: registration.defaultUnitName,
      dayStartAt,
      shard,
      count: direction,
      quantity: normalizeQuantity(direction * registration.defaultQuantity),
      latestRegisteredAt: direction > 0 ? registration.registeredAt : 0,
    });
    return;
  }

  const count = current.count + direction;
  if (count === 0) {
    await ctx.db.delete("wasteReportDailySummaries", current._id);
    return;
  }

  const useRegistrationNames =
    direction > 0 && registration.registeredAt >= current.latestRegisteredAt;
  const currentNames =
    direction < 0 &&
    count > 0 &&
    registration.registeredAt >= current.latestRegisteredAt
      ? await Promise.all([
          ctx.db.get("locations", registration.locationId),
          ctx.db.get("products", registration.productId),
          ctx.db.get("units", registration.defaultUnitId),
        ])
      : null;
  await ctx.db.patch("wasteReportDailySummaries", current._id, {
    count,
    quantity: normalizeQuantity(
      current.quantity + direction * registration.defaultQuantity,
    ),
    ...(useRegistrationNames
      ? {
          locationName: registration.locationName,
          productName: registration.productName,
          defaultUnitName: registration.defaultUnitName,
          latestRegisteredAt: registration.registeredAt,
        }
      : currentNames
        ? {
            locationName:
              currentNames[0]?.organizationId === registration.organizationId
                ? currentNames[0].name
                : current.locationName,
            productName:
              currentNames[1]?.organizationId === registration.organizationId
                ? currentNames[1].name
                : current.productName,
            defaultUnitName:
              currentNames[2]?.organizationId === registration.organizationId
                ? currentNames[2].name
                : current.defaultUnitName,
            latestRegisteredAt: 0,
          }
      : {}),
  });
}

export const getSettings = query({
  args: {},
  returns: settingsValidator,
  handler: async (ctx) => {
    const { organizationId } = await requireWasteSettings(ctx);
    return await settingsFor(ctx, organizationId);
  },
});

export const setSettings = mutation({
  args: settingsValidator.fields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId } = await requireWasteSettings(ctx);
    const recipients = validateBadDeliveryRecipients({
      to: args.badDeliveryTo,
      cc: args.badDeliveryCc,
      bcc: args.badDeliveryBcc,
    });
    const next = {
      ...args,
      badDeliveryEmailSubject: validateBadDeliveryEmailSubject(
        args.badDeliveryEmailSubject,
      ),
      badDeliveryEmailBody: validateBadDeliveryEmailBody(
        args.badDeliveryEmailBody,
      ),
      badDeliveryTo: recipients.to,
      badDeliveryCc: recipients.cc,
      badDeliveryBcc: recipients.bcc,
    };
    const current = await ctx.db
      .query("wasteSettings")
      .withIndex("by_org", (q) => q.eq("organizationId", organizationId))
      .unique();
    if (current) await ctx.db.patch("wasteSettings", current._id, next);
    else await ctx.db.insert("wasteSettings", { organizationId, ...next });
    if (
      args.historyScope === "organization" &&
      (current?.historyScope ?? "location") !== "organization"
    ) {
      const products = await ctx.db
        .query("products")
        .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId).eq("status", "active"),
        )
        .take(MAX_PRODUCTS + 1);
      requireCompleteProductSet(products);
      await Promise.all(
        products.map((product) =>
          ctx.scheduler.runAfter(
            0,
            internal.waste.rebuildOrganizationStatsForProduct,
            { organizationId, productId: product._id },
          ),
        ),
      );
    }
    return null;
  },
});

export const listCatalogPage = query({
  args: { locationId: v.id("locations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(activeProductCatalogValidator),
  handler: async (ctx, args) => {
    const auth = await requireWasteRegistrar(
      ctx,
      "waste.register",
    );
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, auth.organizationId, args.locationId);
    return await listActiveProductPage(
      ctx,
      auth.organizationId,
      args.paginationOpts,
      args.locationId,
      { includeContainers: false },
    );
  },
});

export const listCatalog = query({
  args: { locationId: v.id("locations") },
  returns: v.array(activeProductCatalogValidator),
  handler: async (ctx, args) => {
    const auth = await requireWasteRegistrar(
      ctx,
      "waste.register",
    );
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, auth.organizationId, args.locationId);
    return await listLocationActiveProductCatalog(
      ctx,
      auth.organizationId,
      args.locationId,
    );
  },
});

const productRankingValidator = v.object({
  productId: v.id("products"),
  count: v.number(),
  lastRegisteredAt: v.number(),
  learnedShortcuts: v.array(shortcutValidator),
});
const productViewConfigValidator = v.object({
  productId: v.id("products"),
  pinnedAt: v.union(v.number(), v.null()),
  shortcutOverrides: v.union(v.array(shortcutValidator), v.null()),
});

export const listProductConfigsPage = query({
  args: { locationId: v.id("locations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(productViewConfigValidator),
  handler: async (ctx, args) => {
    const auth = await requireWasteRegistrar(ctx, "waste.register");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, organizationId, args.locationId);
    const result = await ctx.db
      .query("wasteProductConfigs")
      .withIndex("by_org_location_product", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", args.locationId),
      )
      .paginate(catalogPaginationOptions(args.paginationOpts));
    return {
      ...result,
      page: result.page.map((config) => ({
        productId: config.productId,
        pinnedAt: config.pinnedAt ?? null,
        shortcutOverrides: config.shortcutOverrides ?? null,
      })),
    };
  },
});

export const listProductRankingsPage = query({
  args: {
    locationId: v.id("locations"),
    scope: v.union(v.literal("location"), v.literal("organization")),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(productRankingValidator),
  handler: async (ctx, args) => {
    const auth = await requireWasteRegistrar(ctx, "waste.register");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const [, settings, result] = await Promise.all([
      requireLocation(ctx, organizationId, args.locationId),
      settingsFor(ctx, organizationId),
      args.scope === "location"
        ? ctx.db
            .query("wasteProductStats")
            .withIndex("by_org_location_product", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", args.locationId),
            )
            .paginate(catalogPaginationOptions(args.paginationOpts))
        : ctx.db
            .query("wasteOrganizationProductStats")
            .withIndex("by_org_product", (q) =>
              q.eq("organizationId", organizationId),
            )
            .paginate(catalogPaginationOptions(args.paginationOpts)),
    ]);
    return {
      ...result,
      page: result.page.flatMap((stat) => {
        const count = countForPeriod(stat, settings.popularityPeriod);
        if (count <= 0) return [];
        return [
          {
            productId: stat.productId,
            count,
            lastRegisteredAt: stat.lastRegisteredAt,
            learnedShortcuts:
              settings.popularityPeriod === "30Days"
                ? stat.top30Days
                : settings.popularityPeriod === "90Days"
                  ? stat.top90Days
                  : stat.topAllTime,
          },
        ];
      }),
    };
  },
});

export const listProductViewStatePage = query({
  args: { locationId: v.id("locations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(v.object({
    productId: v.id("products"),
    ranking: v.union(productRankingValidator, v.null()),
    config: v.union(productViewConfigValidator, v.null()),
  })),
  handler: async (ctx, args) => {
    const auth = await requireWasteRegistrar(ctx, "waste.register");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const [, settings, result] = await Promise.all([
      requireLocation(ctx, organizationId, args.locationId),
      settingsFor(ctx, organizationId),
      paginateActiveProducts(
        ctx,
        organizationId,
        args.paginationOpts,
        args.locationId,
      ),
    ]);
    const products = result.page;
    const [configs, locationStats, organizationStats] = await Promise.all([
      rowsByProduct(
        products,
        (limit) =>
          ctx.db
            .query("wasteProductConfigs")
            .withIndex("by_org_location_product", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", args.locationId),
            )
            .take(limit),
        (productId) =>
          ctx.db
            .query("wasteProductConfigs")
            .withIndex("by_org_location_product", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", args.locationId)
                .eq("productId", productId),
            )
            .take(1),
      ),
      settings.historyScope === "organization"
        ? null
        : rowsByProduct(
            products,
            (limit) =>
              ctx.db
                .query("wasteProductStats")
                .withIndex("by_org_location_product", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("locationId", args.locationId),
                )
                .take(limit),
            (productId) =>
              ctx.db
                .query("wasteProductStats")
                .withIndex("by_org_location_product", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("locationId", args.locationId)
                    .eq("productId", productId),
                )
                .take(1),
          ),
      rowsByProduct(
        products,
        (limit) =>
          ctx.db
            .query("wasteOrganizationProductStats")
            .withIndex("by_org_product", (q) =>
              q.eq("organizationId", organizationId),
            )
            .take(limit),
        (productId) =>
          ctx.db
            .query("wasteOrganizationProductStats")
            .withIndex("by_org_product", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("productId", productId),
            )
            .take(1),
      ),
    ]);
    return {
      ...result,
      page: products.map((product, index) => {
          const config = configs[index][0];
          const locationStat = locationStats?.[index][0];
          const stat =
            locationStat &&
            countForPeriod(locationStat, settings.popularityPeriod) >=
              MIN_PRODUCT_HISTORY
              ? locationStat
              : (organizationStats[index][0] ?? locationStat);
          return {
            productId: product._id,
            ranking:
              stat && countForPeriod(stat, settings.popularityPeriod) > 0
                ? {
                    productId: product._id,
                    count: countForPeriod(stat, settings.popularityPeriod),
                    lastRegisteredAt: stat.lastRegisteredAt,
                    learnedShortcuts:
                      settings.popularityPeriod === "30Days"
                        ? stat.top30Days
                        : settings.popularityPeriod === "90Days"
                          ? stat.top90Days
                          : stat.topAllTime,
                  }
                : null,
            config: config
              ? {
                  productId: product._id,
                  pinnedAt: config.pinnedAt ?? null,
                  shortcutOverrides: config.shortcutOverrides ?? null,
                }
              : null,
          };
        }),
    };
  },
});

export const getViewState = query({
  args: { locationId: v.id("locations"), omitProducts: v.optional(v.boolean()) },
  returns: v.object({
    settings: viewSettingsValidator,
    catalogRevision: v.number(),
    rankings: v.array(productRankingValidator),
    configs: v.array(productViewConfigValidator),
  }),
  handler: async (ctx, args) => {
    const auth = await requireWasteRegistrar(ctx, "waste.register");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const [, settings, catalogRevision, configs] = await Promise.all([
      requireLocation(ctx, organizationId, args.locationId),
      settingsFor(ctx, organizationId),
      getCatalogRevision(ctx, organizationId),
      args.omitProducts
        ? Promise.resolve(null)
        : ctx.db
            .query("wasteProductConfigs")
            .withIndex("by_org_location_pinned", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", args.locationId),
            )
            .take(MAX_PRODUCTS + 1),
    ]);
    if (args.omitProducts || !configs) {
      return {
        settings: {
          popularityPeriod: settings.popularityPeriod,
          historyScope: settings.historyScope,
        },
        catalogRevision,
        rankings: [],
        configs: [],
      };
    }
    const [locationStats, organizationStats] = await Promise.all([
      settings.historyScope === "location"
        ? settings.popularityPeriod === "30Days"
          ? ctx.db
              .query("wasteProductStats")
              .withIndex("by_org_location_30_count", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .eq("locationId", args.locationId)
                  .gt("count30Days", 0),
              )
              .order("desc")
              .take(MAX_PRODUCTS + 1)
          : settings.popularityPeriod === "90Days"
            ? ctx.db
                .query("wasteProductStats")
                .withIndex("by_org_location_90_count", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("locationId", args.locationId)
                    .gt("count90Days", 0),
                )
                .order("desc")
                .take(MAX_PRODUCTS + 1)
            : ctx.db
                .query("wasteProductStats")
                .withIndex("by_org_location_all_count", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("locationId", args.locationId)
                    .gt("allTimeCount", 0),
                )
                .order("desc")
                .take(MAX_PRODUCTS + 1)
        : Promise.resolve(null),
      settings.popularityPeriod === "30Days"
        ? ctx.db
            .query("wasteOrganizationProductStats")
            .withIndex("by_org_30_count", (q) =>
              q.eq("organizationId", organizationId).gt("count30Days", 0),
            )
            .order("desc")
            .take(MAX_PRODUCTS + 1)
        : settings.popularityPeriod === "90Days"
          ? ctx.db
              .query("wasteOrganizationProductStats")
              .withIndex("by_org_90_count", (q) =>
                q.eq("organizationId", organizationId).gt("count90Days", 0),
              )
              .order("desc")
              .take(MAX_PRODUCTS + 1)
          : ctx.db
              .query("wasteOrganizationProductStats")
              .withIndex("by_org_all_count", (q) =>
                q.eq("organizationId", organizationId).gt("allTimeCount", 0),
              )
              .order("desc")
              .take(MAX_PRODUCTS + 1),
    ]);
    requireCompleteProductSet(locationStats ?? []);
    requireCompleteProductSet(organizationStats);
    requireCompleteProductSet(configs);
    const locationByProduct = new Map(
      (locationStats ?? []).map((row) => [row.productId, row]),
    );
    const organizationProductIds = new Set(
      organizationStats.map((row) => row.productId),
    );
    const stats =
      settings.historyScope === "organization"
        ? organizationStats
        : [
            ...organizationStats.map((organizationRow) => {
              const locationRow = locationByProduct.get(
                organizationRow.productId,
              );
              return locationRow &&
                countForPeriod(locationRow, settings.popularityPeriod) >=
                  MIN_PRODUCT_HISTORY
                ? locationRow
                : organizationRow;
            }),
            ...(locationStats ?? []).filter(
              (row) => !organizationProductIds.has(row.productId),
            ),
          ];
    return {
      settings: {
        popularityPeriod: settings.popularityPeriod,
        historyScope: settings.historyScope,
      },
      catalogRevision,
      rankings: stats
        .filter((row) =>
          settings.popularityPeriod === "30Days"
            ? row.count30Days > 0
            : settings.popularityPeriod === "90Days"
              ? row.count90Days > 0
              : row.allTimeCount > 0,
        )
        .map((row) => ({
          productId: row.productId,
          count:
            settings.popularityPeriod === "30Days"
              ? row.count30Days
              : settings.popularityPeriod === "90Days"
                ? row.count90Days
                : row.allTimeCount,
          lastRegisteredAt: row.lastRegisteredAt,
          learnedShortcuts:
            settings.popularityPeriod === "30Days"
              ? row.top30Days
              : settings.popularityPeriod === "90Days"
                ? row.top90Days
                : row.topAllTime,
        })),
      configs: configs.map((row) => ({
        productId: row.productId,
        pinnedAt: row.pinnedAt ?? null,
        shortcutOverrides: row.shortcutOverrides ?? null,
      })),
    };
  },
});

// Stock changes are applied by the sales worker in the same transaction.
export async function reconcileOnlinePosWaste(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  previous: Doc<"wasteRegistrations">[],
  refunds: Array<{ productId: Id<"products">; quantity: number; registeredAt: number }>,
) {
  const summaryTimeZone = await dashboardSummaryTimeZone(ctx, organizationId);
  const now = Date.now();
  const ids: Id<"wasteRegistrations">[] = [];
  const remaining = new Map(previous.map(row => [`${row.productId}:${row.registeredAt}`, row]));
  for (const refund of refunds) {
    if (refund.quantity <= 0) continue;
    const [product, location] = await Promise.all([
      ctx.db.get("products", refund.productId),
      ctx.db.get("locations", locationId),
    ]);
    if (product?.organizationId !== organizationId || location?.organizationId !== organizationId)
      throw new ConvexError("Refunderingens Produkt eller Lokation blev ikke fundet");
    const key = `${refund.productId}:${refund.registeredAt}`;
    const existing = remaining.get(key);
    if (existing?.status === "active" && existing.defaultUnitId === product.defaultUnitId && existing.defaultQuantity === refund.quantity) {
      ids.push(existing._id);
      remaining.delete(key);
      continue;
    }
    const unit = await ctx.db.get("units", product.defaultUnitId);
    if (unit?.organizationId !== organizationId) throw new ConvexError("Refunderingens lagerenhed blev ikke fundet");
    const registrationId = await ctx.db.insert("wasteRegistrations", {
      organizationId, locationId, locationName: location.name,
      productId: product._id, productName: product.name,
      unitId: unit._id, unitName: unit.name,
      quantity: refund.quantity, quantityKey: quantityKey(refund.quantity),
      factorToDefault: 1, defaultUnitId: unit._id, defaultUnitName: unit.name,
      defaultQuantity: refund.quantity, registeredAt: refund.registeredAt,
      registeredBy: "onlinePos", registeredByName: "OnlinePOS",
      source: "onlinePos", status: "active",
      activeIn30Days: refund.registeredAt + DAYS_30_MS > now,
      activeIn90Days: refund.registeredAt + DAYS_90_MS > now,
      reportSummaryApplied: true, dashboardSummaryTimeZone: summaryTimeZone,
    });
    const registration = (await ctx.db.get("wasteRegistrations", registrationId))!;
    await adjustReportSummary(ctx, registration, 1);
    await reconcileDashboardSummary(ctx, "waste", null, registration, summaryTimeZone);
    await addRegistrationStats(ctx, registration);
    ids.push(registrationId);
  }
  for (const registration of remaining.values()) {
    if (registration.status !== "active") continue;
    const next = {
      ...registration, status: "voided" as const,
      activeIn30Days: false, activeIn90Days: false,
      voidedAt: now, voidedBy: "onlinePos", voidedByName: "OnlinePOS",
      reportSummaryApplied: true, dashboardSummaryTimeZone: summaryTimeZone,
    };
    await ctx.db.replace(registration._id, next);
    if (registration.reportSummaryApplied) await adjustReportSummary(ctx, registration, -1);
    await reconcileDashboardSummary(ctx, "waste", registration, next, summaryTimeZone);
    const periods: PopularityPeriod[] = ["allTime"];
    if (registration.activeIn30Days) periods.push("30Days");
    if (registration.activeIn90Days) periods.push("90Days");
    await decrementStats(ctx, registration, periods, true);
  }
  return ids;
}

export const registerWaste = mutation({
  args: {
    locationId: v.id("locations"),
    productId: v.id("products"),
    unitId: v.id("units"),
    quantity: v.number(),
    source: sourceValidator,
  },
  returns: v.object({
    registrationId: v.id("wasteRegistrations"),
    productName: v.string(),
    unitName: v.string(),
    quantity: v.number(),
    registeredAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireWasteRegistrar(ctx, "waste.register");
    const { organizationId, userIdentifier, userName } = auth;
    requireLocationAccess(auth, args.locationId);
    const quantity = requireQuantity(args.quantity);
    const [location, product, productUnit, unit] = await Promise.all([
      requireLocation(ctx, organizationId, args.locationId),
      requireActiveProduct(ctx, organizationId, args.productId),
      ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", args.productId)
            .eq("unitId", args.unitId),
        )
        .unique(),
      ctx.db.get("units", args.unitId),
    ]);
    if (!productUnit || !unit || unit.organizationId !== organizationId) {
      throw new ConvexError("Produktets enhed blev ikke fundet");
    }
    const [, defaultUnit, summaryTimeZone] = await Promise.all([
      requireLocationProduct(
        ctx,
        organizationId,
        location._id,
        product._id,
      ),
      ctx.db.get("units", product.defaultUnitId),
      dashboardSummaryTimeZone(ctx, organizationId),
    ]);
    if (!defaultUnit || defaultUnit.organizationId !== organizationId) {
      throw new ConvexError("Produktets standardenhed blev ikke fundet");
    }
    const now = Date.now();
    const defaultQuantity = normalizeStock(
      quantity * productUnit.factorToDefault,
    );
    const registrationId = await ctx.db.insert("wasteRegistrations", {
      organizationId,
      locationId: location._id,
      locationName: location.name,
      productId: product._id,
      productName: product.name,
      unitId: unit._id,
      unitName: unit.name,
      quantity,
      quantityKey: quantityKey(quantity),
      factorToDefault: productUnit.factorToDefault,
      defaultUnitId: defaultUnit._id,
      defaultUnitName: defaultUnit.name,
      defaultQuantity,
      registeredAt: now,
      registeredBy: userIdentifier,
      registeredByName: userName,
      source: args.source,
      status: "active",
      activeIn30Days: true,
      activeIn90Days: true,
      reportSummaryApplied: true,
      dashboardSummaryTimeZone: summaryTimeZone,
    });
    const registration = (await ctx.db.get(
      "wasteRegistrations",
      registrationId,
    ))!;
    await adjustReportSummary(ctx, registration, 1);
    await reconcileDashboardSummary(
      ctx,
      "waste",
      null,
      registration,
      summaryTimeZone,
    );
    await addStock(
      ctx,
      organizationId,
      location._id,
      product._id,
      -defaultQuantity,
      { kind: "waste", occurredAt: now, sourceId: registrationId },
    );
    await addRegistrationStats(ctx, registration);
    return {
      registrationId,
      productName: product.name,
      unitName: unit.name,
      quantity,
      registeredAt: now,
    };
  },
});

export const setPinned = mutation({
  args: {
    locationId: v.id("locations"),
    productId: v.id("products"),
    pinned: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireWasteRegistrar(ctx, "waste.register");
    const { organizationId, userIdentifier } = auth;
    requireLocationAccess(auth, args.locationId);
    await Promise.all([
      requireLocation(ctx, organizationId, args.locationId),
      requireActiveProduct(ctx, organizationId, args.productId),
      requireLocationProduct(
        ctx,
        organizationId,
        args.locationId,
        args.productId,
      ),
    ]);
    const current = await ctx.db
      .query("wasteProductConfigs")
      .withIndex("by_org_location_product", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", args.locationId)
          .eq("productId", args.productId),
      )
      .unique();
    if (args.pinned) {
      if (current) {
        if (!current.pinnedAt) {
          await ctx.db.patch("wasteProductConfigs", current._id, {
            pinnedAt: Date.now(),
            pinnedBy: userIdentifier,
          });
        }
      } else {
        await ctx.db.insert("wasteProductConfigs", {
          organizationId,
          locationId: args.locationId,
          productId: args.productId,
          pinnedAt: Date.now(),
          pinnedBy: userIdentifier,
        });
      }
    } else if (current) {
      if (current.shortcutOverrides) {
        await ctx.db.patch("wasteProductConfigs", current._id, {
          pinnedAt: undefined,
          pinnedBy: undefined,
        });
      } else {
        await ctx.db.delete("wasteProductConfigs", current._id);
      }
    }
    return null;
  },
});

export const setShortcutOverride = mutation({
  args: {
    locationId: v.id("locations"),
    productId: v.id("products"),
    shortcuts: v.array(shortcutValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireWasteSettings(ctx);
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, organizationId, args.locationId);
    const product = await requireActiveProduct(
      ctx,
      organizationId,
      args.productId,
    );
    await requireLocationProduct(
      ctx,
      organizationId,
      args.locationId,
      product._id,
    );
    if (args.shortcuts.length < 1 || args.shortcuts.length > 2) {
      throw new ConvexError("Angiv en eller to genveje");
    }
    const normalized = [] as Array<{ unitId: Id<"units">; quantity: number }>;
    for (const shortcut of args.shortcuts) {
      const quantity = requireQuantity(shortcut.quantity);
      const productUnit = await ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", product._id)
            .eq("unitId", shortcut.unitId),
        )
        .unique();
      if (!productUnit) throw new ConvexError("Enheden blev ikke fundet");
      normalized.push({ unitId: shortcut.unitId, quantity });
    }
    if (
      normalized.length === 2 &&
      normalized[0].unitId === normalized[1].unitId &&
      normalized[0].quantity === normalized[1].quantity
    ) {
      throw new ConvexError("De to genveje skal være forskellige");
    }
    const current = await ctx.db
      .query("wasteProductConfigs")
      .withIndex("by_org_location_product", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", args.locationId)
          .eq("productId", product._id),
      )
      .unique();
    if (current) {
      await ctx.db.patch("wasteProductConfigs", current._id, {
        shortcutOverrides: normalized,
      });
    } else {
      await ctx.db.insert("wasteProductConfigs", {
        organizationId,
        locationId: args.locationId,
        productId: product._id,
        shortcutOverrides: normalized,
      });
    }
    return null;
  },
});

export const clearShortcutOverride = mutation({
  args: { locationId: v.id("locations"), productId: v.id("products") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireWasteSettings(ctx);
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, organizationId, args.locationId);
    const current = await ctx.db
      .query("wasteProductConfigs")
      .withIndex("by_org_location_product", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", args.locationId)
          .eq("productId", args.productId),
      )
      .unique();
    if (current) {
      if (current.pinnedAt) {
        await ctx.db.patch("wasteProductConfigs", current._id, {
          shortcutOverrides: undefined,
        });
      } else {
        await ctx.db.delete("wasteProductConfigs", current._id);
      }
    }
    return null;
  },
});

type VoidWasteOptions = {
  registrationId: Id<"wasteRegistrations">;
  /** Kun fortryd inden for eget undo-vindue må mangle en begrundelse. */
  reason?: string;
  requireUndoWindow: boolean;
};

async function voidRegistration(
  ctx: MutationCtx,
  { registrationId, reason, requireUndoWindow }: VoidWasteOptions,
) {
  const auth = await requireOrganization(ctx);
  requireFeatureEnabled(auth, "waste");
  const kioskBypass = await requireKioskDestination(ctx, auth, [
    "waste.register",
    "waste.report",
  ]);
  const canRegister = hasPermission(
    auth.role,
    auth.permissions,
    "waste.register",
  );
  const canReport = hasPermission(auth.role, auth.permissions, "waste.report");
  if (!kioskBypass && !canRegister && !canReport) {
    throw new ConvexError("Du har ikke adgang");
  }
  const registration = await ctx.db.get("wasteRegistrations", registrationId);
  if (!registration || registration.organizationId !== auth.organizationId) {
    throw new ConvexError("Registreringen blev ikke fundet");
  }
  requireLocationAccess(auth, registration.locationId);
  if (registration.source === "onlinePos") {
    throw new ConvexError("Ret refunderingen i OnlinePOS. Waste opdateres automatisk ved næste synkronisering");
  }
  if (registration.status === "voided") {
    throw new ConvexError("Registreringen er allerede annulleret");
  }
  const now = Date.now();
  const summaryTimeZone = await dashboardSummaryTimeZone(
    ctx,
    auth.organizationId,
  );
  const nextRegistration = {
    ...registration,
    status: "voided" as const,
    reportSummaryApplied: true,
    dashboardSummaryTimeZone: summaryTimeZone,
  };
  const canUndoOwn =
    registration.registeredBy === auth.userIdentifier &&
    now - registration.registeredAt <= UNDO_WINDOW_MS + UNDO_REASON_GRACE_MS;
  if (requireUndoWindow && !canUndoOwn) {
    throw new ConvexError("Fortrydelsesfristen er udløbet");
  }
  if (!canUndoOwn && !canReport) {
    throw new ConvexError("Du har ikke adgang til at annullere registreringen");
  }
  const periods: PopularityPeriod[] = ["allTime"];
  if (registration.activeIn30Days) periods.push("30Days");
  if (registration.activeIn90Days) periods.push("90Days");
  await ctx.db.patch("wasteRegistrations", registration._id, {
    status: "voided",
    activeIn30Days: false,
    activeIn90Days: false,
    voidedAt: now,
    voidedBy: auth.userIdentifier,
    voidedByName: auth.userName,
    reportSummaryApplied: true,
    dashboardSummaryTimeZone: summaryTimeZone,
  });
  if (registration.reportSummaryApplied) {
    await adjustReportSummary(ctx, registration, -1);
  }
  await reconcileDashboardSummary(
    ctx,
    "waste",
    registration,
    nextRegistration,
    summaryTimeZone,
  );
  await addStock(
    ctx,
    auth.organizationId,
    registration.locationId,
    registration.productId,
    registration.defaultQuantity,
    { kind: "waste", occurredAt: registration.registeredAt, sourceId: registration._id, unitId: registration.defaultUnitId },
  );
  await decrementStats(ctx, registration, periods, true);
  await recordAudit(ctx, auth, {
    action: "waste.void",
    entityTable: "wasteRegistrations",
    entityId: registration._id,
    locationId: registration.locationId,
    summary: `Waste-registrering for ${registration.productName} annulleret`,
    reason,
  });
}

/** Fortryd egen registrering inden for undo-vinduet. Ingen begrundelse. */
export const undoWasteRegistration = mutation({
  args: { registrationId: v.id("wasteRegistrations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await voidRegistration(ctx, {
      registrationId: args.registrationId,
      requireUndoWindow: true,
    });
    return null;
  },
});

/** Annullér en registrering fra Waste-rapporten. Kræver begrundelse. */
export const voidWasteRegistration = mutation({
  args: {
    registrationId: v.id("wasteRegistrations"),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await voidRegistration(ctx, {
      registrationId: args.registrationId,
      reason: requireAuditReason(args.reason),
      requireUndoWindow: false,
    });
    return null;
  },
});

// Kept as zero-read compatibility handlers for already-scheduled legacy jobs.
// Actual 30-day and 90-day expirations are processed in batches by expireStaleStatsBatch.
export const expireRegistrationFrom30DayStats = internalMutation({
  args: { registrationId: v.id("wasteRegistrations") },
  returns: v.null(),
  handler: async () => null,
});

export const expireRegistrationFrom90DayStats = internalMutation({
  args: { registrationId: v.id("wasteRegistrations") },
  returns: v.null(),
  handler: async () => null,
});

export const expireStaleStatsBatch = internalMutation({
  args: {},
  returns: v.object({
    expired30Count: v.number(),
    expired90Count: v.number(),
    hasMore: v.boolean(),
  }),
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff30 = now - DAYS_30_MS;
    const cutoff90 = now - DAYS_90_MS;

    const [expired30, expired90] = await Promise.all([
      ctx.db
        .query("wasteRegistrations")
        .withIndex("by_status_and_activeIn30Days_and_registeredAt", (q) =>
          q
            .eq("status", "active")
            .eq("activeIn30Days", true)
            .lte("registeredAt", cutoff30),
        )
        .take(EXPIRY_BATCH_SIZE),
      ctx.db
        .query("wasteRegistrations")
        .withIndex("by_status_and_activeIn90Days_and_registeredAt", (q) =>
          q
            .eq("status", "active")
            .eq("activeIn90Days", true)
            .lte("registeredAt", cutoff90),
        )
        .take(EXPIRY_BATCH_SIZE),
    ]);

    if (expired30.length === 0 && expired90.length === 0) {
      return { expired30Count: 0, expired90Count: 0, hasMore: false };
    }

    const byRegistrationId = new Map<
      Id<"wasteRegistrations">,
      {
        registration: Doc<"wasteRegistrations">;
        expire30: boolean;
        expire90: boolean;
      }
    >();
    for (const registration of expired30) {
      byRegistrationId.set(registration._id, {
        registration,
        expire30: true,
        expire90: false,
      });
    }
    for (const registration of expired90) {
      const existing = byRegistrationId.get(registration._id);
      if (existing) {
        existing.expire90 = true;
      } else {
        byRegistrationId.set(registration._id, {
          registration,
          expire30: false,
          expire90: true,
        });
      }
    }

    await Promise.all(
      [...byRegistrationId.values()].map(
        ({ registration, expire30, expire90 }) =>
          ctx.db.patch("wasteRegistrations", registration._id, {
            ...(expire30 ? { activeIn30Days: false } : {}),
            ...(expire90 ? { activeIn90Days: false } : {}),
          }),
      ),
    );

    const amountDeltas = new Map<
      string,
      { registration: Doc<"wasteRegistrations">; d30: number; d90: number }
    >();
    const orgAmountDeltas = new Map<
      string,
      { registration: Doc<"wasteRegistrations">; d30: number; d90: number }
    >();
    const productDeltas = new Map<
      string,
      { registration: Doc<"wasteRegistrations">; d30: number; d90: number }
    >();
    const orgProductDeltas = new Map<
      string,
      { registration: Doc<"wasteRegistrations">; d30: number; d90: number }
    >();

    for (const { registration, expire30, expire90 } of byRegistrationId.values()) {
      const d30 = Number(expire30);
      const d90 = Number(expire90);

      const amountKey = `${registration.organizationId}:${registration.locationId}:${registration.productId}:${registration.unitId}:${registration.quantityKey}`;
      const amountEntry = amountDeltas.get(amountKey);
      if (amountEntry) {
        amountEntry.d30 += d30;
        amountEntry.d90 += d90;
      } else {
        amountDeltas.set(amountKey, { registration, d30, d90 });
      }

      const orgAmountKey = `${registration.organizationId}:${registration.productId}:${registration.unitId}:${registration.quantityKey}`;
      const orgAmountEntry = orgAmountDeltas.get(orgAmountKey);
      if (orgAmountEntry) {
        orgAmountEntry.d30 += d30;
        orgAmountEntry.d90 += d90;
      } else {
        orgAmountDeltas.set(orgAmountKey, { registration, d30, d90 });
      }

      const productKey = `${registration.organizationId}:${registration.locationId}:${registration.productId}`;
      const productEntry = productDeltas.get(productKey);
      if (productEntry) {
        productEntry.d30 += d30;
        productEntry.d90 += d90;
      } else {
        productDeltas.set(productKey, { registration, d30, d90 });
      }

      const orgProductKey = `${registration.organizationId}:${registration.productId}`;
      const orgProductEntry = orgProductDeltas.get(orgProductKey);
      if (orgProductEntry) {
        orgProductEntry.d30 += d30;
        orgProductEntry.d90 += d90;
      } else {
        orgProductDeltas.set(orgProductKey, { registration, d30, d90 });
      }
    }

    await Promise.all([
      ...[...amountDeltas.values()].map(async ({ registration, d30, d90 }) => {
        const current = await amountStats(ctx, registration);
        if (!current) return;
        const next30 = Math.max(0, current.count30Days - d30);
        const next90 = Math.max(0, current.count90Days - d90);
        if (next30 === current.count30Days && next90 === current.count90Days) {
          return;
        }
        await ctx.db.patch("wasteAmountStats", current._id, {
          count30Days: next30,
          count90Days: next90,
        });
      }),
      ...[...orgAmountDeltas.values()].map(
        async ({ registration, d30, d90 }) => {
          const current = await organizationAmountStats(ctx, registration);
          if (!current) return;
          const next30 = Math.max(0, current.count30Days - d30);
          const next90 = Math.max(0, current.count90Days - d90);
          if (
            next30 === current.count30Days &&
            next90 === current.count90Days
          ) {
            return;
          }
          await ctx.db.patch("wasteOrganizationAmountStats", current._id, {
            count30Days: next30,
            count90Days: next90,
          });
        },
      ),
    ]);

    const unitNamesCache = new Map<Id<"units">, string>();
    await Promise.all([
      ...[...productDeltas.values()].map(async ({ registration, d30, d90 }) => {
        const current = await productStats(ctx, registration);
        if (!current) return;
        const periods: PopularityPeriod[] = [];
        if (d30 > 0) periods.push("30Days");
        if (d90 > 0) periods.push("90Days");
        const tops = await computeTopAmounts(
          ctx,
          registration.organizationId,
          registration.locationId,
          registration.productId,
          periods,
          unitNamesCache,
        );
        const patch = buildProductStatsPatch(current, {
          count30Days: Math.max(0, current.count30Days - d30),
          count90Days: Math.max(0, current.count90Days - d90),
          tops,
        });
        if (Object.keys(patch).length > 0) {
          await ctx.db.patch("wasteProductStats", current._id, patch);
        }
      }),
      ...[...orgProductDeltas.values()].map(
        async ({ registration, d30, d90 }) => {
          const current = await organizationProductStats(
            ctx,
            registration.organizationId,
            registration.productId,
          );
          if (!current) return;
          const periods: PopularityPeriod[] = [];
          if (d30 > 0) periods.push("30Days");
          if (d90 > 0) periods.push("90Days");
          const tops = await computeOrganizationTopAmounts(
            ctx,
            registration.organizationId,
            registration.productId,
            periods,
            unitNamesCache,
          );
          const patch = buildProductStatsPatch(current, {
            count30Days: Math.max(0, current.count30Days - d30),
            count90Days: Math.max(0, current.count90Days - d90),
            tops,
          });
          if (Object.keys(patch).length > 0) {
            await ctx.db.patch(
              "wasteOrganizationProductStats",
              current._id,
              patch,
            );
          }
        },
      ),
    ]);

    const hasMore =
      expired30.length === EXPIRY_BATCH_SIZE ||
      expired90.length === EXPIRY_BATCH_SIZE;
    if (hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.waste.expireStaleStatsBatch,
        {},
      );
    }
    return {
      expired30Count: expired30.length,
      expired90Count: expired90.length,
      hasMore,
    };
  },
});

export const rebuildOrganizationStatsForProduct = internalMutation({
  args: {
    organizationId: v.string(),
    productId: v.id("products"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const product = await ctx.db.get("products", args.productId);
    if (!product || product.organizationId !== args.organizationId) return null;
    const [locationProducts, locationAmounts, currentProduct, currentAmounts] =
      await Promise.all([
        ctx.db
          .query("wasteProductStats")
          .withIndex("by_org_product", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("productId", args.productId),
          )
          .take(MAX_REBUILD_ROWS + 1),
        ctx.db
          .query("wasteAmountStats")
          .withIndex("by_org_product", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("productId", args.productId),
          )
          .take(MAX_REBUILD_ROWS + 1),
        organizationProductStats(ctx, args.organizationId, args.productId),
        ctx.db
          .query("wasteOrganizationAmountStats")
          .withIndex("by_org_product", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("productId", args.productId),
          )
          .take(MAX_REBUILD_ROWS + 1),
      ]);
    if (
      locationProducts.length > MAX_REBUILD_ROWS ||
      locationAmounts.length > MAX_REBUILD_ROWS ||
      currentAmounts.length > MAX_REBUILD_ROWS
    ) {
      throw new ConvexError(
        "Organisationens Waste-historik er for stor til at blive samlet automatisk",
      );
    }
    const totals = locationProducts.reduce(
      (result, row) => ({
        allTimeCount: result.allTimeCount + row.allTimeCount,
        count30Days: result.count30Days + row.count30Days,
        count90Days: result.count90Days + row.count90Days,
        lastRegisteredAt: Math.max(
          result.lastRegisteredAt,
          row.lastRegisteredAt,
        ),
      }),
      {
        allTimeCount: 0,
        count30Days: 0,
        count90Days: 0,
        lastRegisteredAt: 0,
      },
    );
    const amountsByKey = new Map<
      string,
      Omit<Doc<"wasteOrganizationAmountStats">, "_id" | "_creationTime">
    >();
    for (const row of locationAmounts) {
      const key = `${row.unitId}:${row.quantityKey}`;
      const current = amountsByKey.get(key);
      amountsByKey.set(key, {
        organizationId: args.organizationId,
        productId: args.productId,
        unitId: row.unitId,
        quantity: row.quantity,
        quantityKey: row.quantityKey,
        allTimeCount: (current?.allTimeCount ?? 0) + row.allTimeCount,
        count30Days: (current?.count30Days ?? 0) + row.count30Days,
        count90Days: (current?.count90Days ?? 0) + row.count90Days,
        lastRegisteredAt: Math.max(
          current?.lastRegisteredAt ?? 0,
          row.lastRegisteredAt,
        ),
      });
    }
    const amounts = [...amountsByKey.values()];
    const unitNames = new Map<Id<"units">, string>();
    await Promise.all(
      [...new Set(amounts.map((row) => row.unitId))].map(async (unitId) => {
        const unit = await ctx.db.get("units", unitId);
        unitNames.set(unitId, unit?.name ?? "");
      }),
    );
    if (totals.allTimeCount > 0) {
      const values = {
        organizationId: args.organizationId,
        productId: args.productId,
        ...totals,
        topAllTime: selectTopAmounts(amounts, "allTime", unitNames),
        top30Days: selectTopAmounts(amounts, "30Days", unitNames),
        top90Days: selectTopAmounts(amounts, "90Days", unitNames),
      };
      if (currentProduct) {
        await ctx.db.replace(
          "wasteOrganizationProductStats",
          currentProduct._id,
          values,
        );
      } else {
        await ctx.db.insert("wasteOrganizationProductStats", values);
      }
    } else if (currentProduct) {
      await ctx.db.delete("wasteOrganizationProductStats", currentProduct._id);
    }
    const currentAmountsByKey = new Map(
      currentAmounts.map((row) => [`${row.unitId}:${row.quantityKey}`, row]),
    );
    for (const amount of amounts) {
      const key = `${amount.unitId}:${amount.quantityKey}`;
      const current = currentAmountsByKey.get(key);
      if (current) {
        await ctx.db.replace(
          "wasteOrganizationAmountStats",
          current._id,
          amount,
        );
        currentAmountsByKey.delete(key);
      } else {
        await ctx.db.insert("wasteOrganizationAmountStats", amount);
      }
    }
    for (const stale of currentAmountsByKey.values()) {
      await ctx.db.delete("wasteOrganizationAmountStats", stale._id);
    }
    return null;
  },
});

export const cleanupProductData = internalMutation({
  args: {
    organizationId: v.string(),
    productId: v.id("products"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const limit = 100;
    const [
      productStats,
      amountStatsRows,
      organizationProductStatsRows,
      organizationAmountStatsRows,
      configs,
      onlinePosMappings,
    ] = await Promise.all([
      ctx.db
        .query("wasteProductStats")
        .withIndex("by_org_product", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("productId", args.productId),
        )
        .take(limit),
      ctx.db
        .query("wasteAmountStats")
        .withIndex("by_org_product", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("productId", args.productId),
        )
        .take(limit),
      ctx.db
        .query("wasteOrganizationProductStats")
        .withIndex("by_org_product", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("productId", args.productId),
        )
        .take(limit),
      ctx.db
        .query("wasteOrganizationAmountStats")
        .withIndex("by_org_product", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("productId", args.productId),
        )
        .take(limit),
      ctx.db
        .query("wasteProductConfigs")
        .withIndex("by_org_product", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("productId", args.productId),
        )
        .take(limit),
      ctx.db
        .query("onlinePosProductMappings")
        .withIndex("by_organizationId_and_productId", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("productId", args.productId),
        )
        .take(limit),
    ]);
    for (const row of productStats)
      await ctx.db.delete("wasteProductStats", row._id);
    for (const row of amountStatsRows)
      await ctx.db.delete("wasteAmountStats", row._id);
    for (const row of organizationProductStatsRows) {
      await ctx.db.delete("wasteOrganizationProductStats", row._id);
    }
    for (const row of organizationAmountStatsRows) {
      await ctx.db.delete("wasteOrganizationAmountStats", row._id);
    }
    for (const row of configs)
      await ctx.db.delete("wasteProductConfigs", row._id);
    for (const row of onlinePosMappings) {
      await ctx.db.delete("onlinePosProductMappings", row._id);
    }
    if (onlinePosMappings.length > 0) {
      await invalidateSalesStockMappings(ctx, args.organizationId);
    }
    if (
      productStats.length === limit ||
      amountStatsRows.length === limit ||
      organizationProductStatsRows.length === limit ||
      organizationAmountStatsRows.length === limit ||
      configs.length === limit ||
      onlinePosMappings.length === limit
    ) {
      await ctx.scheduler.runAfter(0, internal.waste.cleanupProductData, args);
    }
    return null;
  },
});

function newReportSummaryRunToken() {
  return `${Date.now()}-${crypto.randomUUID()}`;
}

export const requestReportSummaryRebuild = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const { organizationId } = await requireWasteExporter(ctx);
    const status = await ctx.db
      .query("wasteReportSummaryStatuses")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique();
    const now = Date.now();
    if (status?.state === "ready") return null;
    if (
      status?.state === "building" &&
      now - status.updatedAt <= REPORT_SUMMARY_BUILD_TIMEOUT_MS
    ) {
      return null;
    }

    const runToken = newReportSummaryRunToken();
    if (status) {
      await ctx.db.patch("wasteReportSummaryStatuses", status._id, {
        state: "building",
        runToken,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("wasteReportSummaryStatuses", {
        organizationId,
        state: "building",
        runToken,
        updatedAt: now,
      });
    }
    await ctx.scheduler.runAfter(
      0,
      internal.waste.rebuildReportSummary,
      {
        organizationId,
        runToken,
        cursor: null,
      },
    );
    return null;
  },
});

export const rebuildReportSummary = internalMutation({
  args: {
    organizationId: v.string(),
    runToken: v.string(),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const status = await ctx.db
      .query("wasteReportSummaryStatuses")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (
      !status ||
      status.state !== "building" ||
      status.runToken !== args.runToken
    ) {
      return null;
    }

    const result = await ctx.db
      .query("wasteRegistrations")
      .withIndex("by_org_and_time", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .paginate({
        numItems: REPORT_SUMMARY_BUILD_PAGE_SIZE,
        cursor: args.cursor,
        maximumRowsRead: REPORT_SUMMARY_BUILD_PAGE_SIZE,
      });
    for (const registration of result.page) {
      if (registration.reportSummaryApplied) continue;
      if (registration.status === "active") {
        await adjustReportSummary(ctx, registration, 1);
      }
      await ctx.db.patch("wasteRegistrations", registration._id, {
        reportSummaryApplied: true,
      });
    }

    await ctx.db.patch("wasteReportSummaryStatuses", status._id, {
      state: result.isDone ? "ready" : "building",
      runToken: result.isDone ? undefined : args.runToken,
      updatedAt: Date.now(),
    });
    if (!result.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.waste.rebuildReportSummary,
        {
          ...args,
          cursor: result.continueCursor,
        },
      );
    }
    return null;
  },
});

type WasteReportLocationFilter = ReturnType<typeof resolveLocationFilter>;

type ReportSummaryContribution = {
  locationId: Id<"locations">;
  locationName: string;
  productId: Id<"products">;
  productName: string;
  defaultUnitId: Id<"units">;
  defaultUnitName: string;
  quantity: number;
  count: number;
  latestRegisteredAt: number;
};

function addReportSummaryContribution(
  groups: Map<string, ReportSummaryContribution>,
  contribution: ReportSummaryContribution,
) {
  const key = `${contribution.locationId}:${contribution.productId}:${contribution.defaultUnitId}`;
  const current = groups.get(key);
  if (!current) {
    groups.set(key, contribution);
    return;
  }
  groups.set(key, {
    ...current,
    ...(contribution.count > 0 &&
      contribution.latestRegisteredAt >= current.latestRegisteredAt
      ? {
          locationName: contribution.locationName,
          productName: contribution.productName,
          defaultUnitName: contribution.defaultUnitName,
          latestRegisteredAt: contribution.latestRegisteredAt,
        }
      : {}),
    quantity: normalizeQuantity(current.quantity + contribution.quantity),
    count: current.count + contribution.count,
  });
}

type ReportReadResult<T> = {
  rows: T[];
  complete: boolean;
};

async function reportPaginationOptions(ctx: QueryCtx, maximumRowsRead: number) {
  const metrics = await ctx.meta.getTransactionMetrics();
  const maximumBytesRead =
    metrics.bytesRead.remaining - REPORT_READ_HEADROOM_BYTES;
  return maximumRowsRead > 0 && maximumBytesRead > 0
    ? {
        numItems: maximumRowsRead,
        cursor: null,
        maximumRowsRead,
        maximumBytesRead,
      }
    : null;
}

async function reportDailySummariesInRange(
  ctx: QueryCtx,
  organizationId: string,
  locationFilter: WasteReportLocationFilter,
  startAt: number,
  endAtExclusive: number,
): Promise<ReportReadResult<Doc<"wasteReportDailySummaries">>> {
  if (isMultiLocationFilter(locationFilter) && !locationFilter.locationIds.length) {
    return { rows: [], complete: true };
  }
  if (isSingleLocationFilter(locationFilter)) {
    const options = await reportPaginationOptions(
      ctx,
      MAX_REPORT_SUMMARY_DOCUMENTS + 1,
    );
    if (!options) return { rows: [], complete: false };
    const result = await paginator(ctx.db, schema)
      .query("wasteReportDailySummaries")
      .withIndex(
        "by_organizationId_and_locationId_and_dayStartAt",
        (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", locationFilter.locationId)
            .gte("dayStartAt", startAt)
            .lt("dayStartAt", endAtExclusive),
      )
      .paginate(options);
    return {
      rows: result.page,
      complete:
        result.isDone && result.page.length <= MAX_REPORT_SUMMARY_DOCUMENTS,
    };
  }
  if (isMultiLocationFilter(locationFilter)) {
    const rows: Doc<"wasteReportDailySummaries">[] = [];
    for (const locationId of locationFilter.locationIds) {
      const remaining = MAX_REPORT_SUMMARY_DOCUMENTS - rows.length;
      const options = await reportPaginationOptions(ctx, remaining + 1);
      if (!options) return { rows, complete: false };
      const result = await paginator(ctx.db, schema)
        .query("wasteReportDailySummaries")
        .withIndex(
          "by_organizationId_and_locationId_and_dayStartAt",
          (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("locationId", locationId)
              .gte("dayStartAt", startAt)
              .lt("dayStartAt", endAtExclusive),
        )
        .paginate(options);
      rows.push(...result.page);
      if (!result.isDone || rows.length > MAX_REPORT_SUMMARY_DOCUMENTS) {
        return { rows, complete: false };
      }
    }
    return { rows, complete: true };
  }
  const options = await reportPaginationOptions(
    ctx,
    MAX_REPORT_SUMMARY_DOCUMENTS + 1,
  );
  if (!options) return { rows: [], complete: false };
  const result = await paginator(ctx.db, schema)
    .query("wasteReportDailySummaries")
    .withIndex("by_organizationId_and_dayStartAt", (q) =>
      q
        .eq("organizationId", organizationId)
        .gte("dayStartAt", startAt)
        .lt("dayStartAt", endAtExclusive),
    )
    .paginate(options);
  return {
    rows: result.page,
    complete:
      result.isDone && result.page.length <= MAX_REPORT_SUMMARY_DOCUMENTS,
  };
}

async function activeReportRegistrationsInRange(
  ctx: QueryCtx,
  organizationId: string,
  locationFilter: WasteReportLocationFilter,
  startAt: number,
  endAt: number,
  limit: number,
): Promise<ReportReadResult<Doc<"wasteRegistrations">>> {
  if (isMultiLocationFilter(locationFilter) && !locationFilter.locationIds.length) {
    return { rows: [], complete: true };
  }
  if (isSingleLocationFilter(locationFilter)) {
    const options = await reportPaginationOptions(ctx, limit + 1);
    if (!options) return { rows: [], complete: false };
    const result = await paginator(ctx.db, schema)
      .query("wasteRegistrations")
      .withIndex("by_org_location_status_time", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationFilter.locationId)
          .eq("status", "active")
          .gte("registeredAt", startAt)
          .lte("registeredAt", endAt),
      )
      .order("desc")
      .paginate(options);
    return {
      rows: result.page,
      complete: result.isDone && result.page.length <= limit,
    };
  }
  if (isMultiLocationFilter(locationFilter)) {
    const rows: Doc<"wasteRegistrations">[] = [];
    for (const locationId of locationFilter.locationIds) {
      const remaining = limit - rows.length;
      const options = await reportPaginationOptions(ctx, remaining + 1);
      if (!options) return { rows, complete: false };
      const result = await paginator(ctx.db, schema)
        .query("wasteRegistrations")
        .withIndex("by_org_location_status_time", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", locationId)
            .eq("status", "active")
            .gte("registeredAt", startAt)
            .lte("registeredAt", endAt),
        )
        .order("desc")
        .paginate(options);
      rows.push(...result.page);
      if (!result.isDone || rows.length > limit) {
        return { rows, complete: false };
      }
    }
    return { rows, complete: true };
  }
  const options = await reportPaginationOptions(ctx, limit + 1);
  if (!options) return { rows: [], complete: false };
  const result = await paginator(ctx.db, schema)
    .query("wasteRegistrations")
    .withIndex("by_org_status_time", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("status", "active")
        .gte("registeredAt", startAt)
        .lte("registeredAt", endAt),
    )
    .order("desc")
    .paginate(options);
  return {
    rows: result.page,
    complete: result.isDone && result.page.length <= limit,
  };
}

export const getReportSummary = query({
  args: {
    startAt: v.number(),
    endAt: v.number(),
    locationId: v.optional(v.id("locations")),
  },
  returns: v.object({
    state: reportSummaryStateValidator,
    rows: v.array(reportSummaryRowValidator),
  }),
  handler: async (ctx, args) => {
    const auth = await requireWasteExporter(ctx);
    const { organizationId } = auth;
    const locationFilter = resolveLocationFilter(auth, args.locationId);
    validateRange(args.startAt, args.endAt);
    if (args.locationId) {
      await requireLocation(ctx, organizationId, args.locationId);
    }
    const status = await ctx.db
      .query("wasteReportSummaryStatuses")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique();
    if (status?.state !== "ready") {
      return { state: "building" as const, rows: [] };
    }

    const groups = new Map<string, ReportSummaryContribution>();
    const endAtExclusive = Math.floor(args.endAt) + 1;
    const firstFullDayStart =
      Math.ceil(args.startAt / UTC_DAY_MS) * UTC_DAY_MS;
    const fullDaysEndExclusive =
      Math.floor(endAtExclusive / UTC_DAY_MS) * UTC_DAY_MS;
    const rawRanges: Array<{ startAt: number; endAt: number }> = [];

    if (firstFullDayStart < fullDaysEndExclusive) {
      const dailyRead = await reportDailySummariesInRange(
        ctx,
        organizationId,
        locationFilter,
        firstFullDayStart,
        fullDaysEndExclusive,
      );
      if (!dailyRead.complete) {
        return { state: "fallback" as const, rows: [] };
      }
      const dailySummaryKeys = new Set<string>();
      for (const row of dailyRead.rows) {
        dailySummaryKeys.add(
          `${row.locationId}:${row.productId}:${row.defaultUnitId}:${row.dayStartAt}`,
        );
        if (dailySummaryKeys.size > MAX_REPORT_SUMMARY_ROWS) {
          return { state: "fallback" as const, rows: [] };
        }
        addReportSummaryContribution(groups, row);
      }
      if (args.startAt < firstFullDayStart) {
        rawRanges.push({
          startAt: args.startAt,
          endAt: firstFullDayStart - 1,
        });
      }
      if (fullDaysEndExclusive < endAtExclusive) {
        rawRanges.push({
          startAt: fullDaysEndExclusive,
          endAt: args.endAt,
        });
      }
    } else {
      rawRanges.push({ startAt: args.startAt, endAt: args.endAt });
    }

    let boundaryRowsRead = 0;
    for (const range of rawRanges) {
      const remaining = MAX_REPORT_BOUNDARY_ROWS - boundaryRowsRead;
      const boundaryRead = await activeReportRegistrationsInRange(
        ctx,
        organizationId,
        locationFilter,
        range.startAt,
        range.endAt,
        remaining,
      );
      if (!boundaryRead.complete) {
        return { state: "fallback" as const, rows: [] };
      }
      boundaryRowsRead += boundaryRead.rows.length;
      for (const row of boundaryRead.rows) {
        addReportSummaryContribution(groups, {
          locationId: row.locationId,
          locationName: row.locationName,
          productId: row.productId,
          productName: row.productName,
          defaultUnitId: row.defaultUnitId,
          defaultUnitName: row.defaultUnitName,
          quantity: row.defaultQuantity,
          count: 1,
          latestRegisteredAt: row.registeredAt,
        });
      }
    }

    const activeGroups = [...groups.values()].filter((row) => row.count > 0);
    if (activeGroups.length > MAX_REPORT_GROUPS) {
      return { state: "fallback" as const, rows: [] };
    }
    const rows = activeGroups
      .sort(
        (left, right) =>
          left.locationName.localeCompare(right.locationName, "da") ||
          left.productName.localeCompare(right.productName, "da"),
      )
      .map((row) => ({
        locationId: row.locationId,
        locationName: row.locationName,
        productId: row.productId,
        productName: row.productName,
        defaultUnitId: row.defaultUnitId,
        defaultUnitName: row.defaultUnitName,
        quantity: row.quantity,
        count: row.count,
      }));
    return { state: "ready" as const, rows };
  },
});

export const listRegistrations = query({
  args: {
    paginationOpts: paginationOptsValidator,
    startAt: v.number(),
    endAt: v.number(),
    locationId: v.optional(v.id("locations")),
  },
  returns: paginationResultValidator(reportRowValidator),
  handler: async (ctx, args) => {
    const auth = await requireWasteReporter(ctx);
    const { organizationId } = auth;
    const locationFilter = resolveLocationFilter(auth, args.locationId);
    validateRange(args.startAt, args.endAt);
    requirePageSize(args.paginationOpts.numItems, MAX_PUBLIC_PAGE_SIZE);
    if (args.locationId) {
      await requireLocation(ctx, organizationId, args.locationId);
    }
    const results = isSingleLocationFilter(locationFilter)
      ? await ctx.db
          .query("wasteRegistrations")
          .withIndex("by_org_location_time", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("locationId", locationFilter.locationId)
              .gte("registeredAt", args.startAt)
              .lte("registeredAt", args.endAt),
          )
          .order("desc")
          .paginate(args.paginationOpts)
      : isMultiLocationFilter(locationFilter)
        ? await ctx.db
            .query("wasteRegistrations")
            .withIndex("by_org_and_time", (q) =>
              q
                .eq("organizationId", organizationId)
                .gte("registeredAt", args.startAt)
                .lte("registeredAt", args.endAt),
            )
            .filter((q) =>
              q.or(
                ...locationFilter.locationIds.map((locationId) =>
                  q.eq(q.field("locationId"), locationId),
                ),
              ),
            )
            .order("desc")
            .paginate(args.paginationOpts)
        : await ctx.db
            .query("wasteRegistrations")
            .withIndex("by_org_and_time", (q) =>
              q
                .eq("organizationId", organizationId)
                .gte("registeredAt", args.startAt)
                .lte("registeredAt", args.endAt),
            )
            .order("desc")
            .paginate(args.paginationOpts);
    return { ...results, page: results.page.map(reportRow) };
  },
});

export const exportRegistrations = query({
  args: {
    paginationOpts: paginationOptsValidator,
    startAt: v.number(),
    endAt: v.number(),
    locationId: v.optional(v.id("locations")),
    activeOnly: v.boolean(),
  },
  returns: paginationResultValidator(reportRowValidator),
  handler: async (ctx, args) => {
    const auth = await requireWasteExporter(ctx);
    const { organizationId } = auth;
    const locationFilter = resolveLocationFilter(auth, args.locationId);
    validateRange(args.startAt, args.endAt);
    requirePageSize(args.paginationOpts.numItems, MAX_PUBLIC_PAGE_SIZE);
    if (args.locationId) {
      await requireLocation(ctx, organizationId, args.locationId);
    }
    const results = args.activeOnly
      ? isSingleLocationFilter(locationFilter)
        ? await ctx.db
            .query("wasteRegistrations")
            .withIndex("by_org_location_status_time", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", locationFilter.locationId)
                .eq("status", "active")
                .gte("registeredAt", args.startAt)
                .lte("registeredAt", args.endAt),
            )
            .order("desc")
            .paginate(args.paginationOpts)
        : isMultiLocationFilter(locationFilter)
          ? await ctx.db
              .query("wasteRegistrations")
              .withIndex("by_org_status_time", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .eq("status", "active")
                  .gte("registeredAt", args.startAt)
                  .lte("registeredAt", args.endAt),
              )
              .filter((q) =>
                q.or(
                  ...locationFilter.locationIds.map((locationId) =>
                    q.eq(q.field("locationId"), locationId),
                  ),
                ),
              )
              .order("desc")
              .paginate(args.paginationOpts)
          : await ctx.db
              .query("wasteRegistrations")
              .withIndex("by_org_status_time", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .eq("status", "active")
                  .gte("registeredAt", args.startAt)
                  .lte("registeredAt", args.endAt),
              )
              .order("desc")
              .paginate(args.paginationOpts)
      : isSingleLocationFilter(locationFilter)
        ? await ctx.db
            .query("wasteRegistrations")
            .withIndex("by_org_location_time", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", locationFilter.locationId)
                .gte("registeredAt", args.startAt)
                .lte("registeredAt", args.endAt),
            )
            .order("desc")
            .paginate(args.paginationOpts)
        : isMultiLocationFilter(locationFilter)
          ? await ctx.db
              .query("wasteRegistrations")
              .withIndex("by_org_and_time", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .gte("registeredAt", args.startAt)
                  .lte("registeredAt", args.endAt),
              )
              .filter((q) =>
                q.or(
                  ...locationFilter.locationIds.map((locationId) =>
                    q.eq(q.field("locationId"), locationId),
                  ),
                ),
              )
              .order("desc")
              .paginate(args.paginationOpts)
          : await ctx.db
              .query("wasteRegistrations")
              .withIndex("by_org_and_time", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .gte("registeredAt", args.startAt)
                  .lte("registeredAt", args.endAt),
              )
              .order("desc")
              .paginate(args.paginationOpts);
    return { ...results, page: results.page.map(reportRow) };
  },
});
