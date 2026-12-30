import { getOnlinePosOrganizationSettings } from "./integrations/onlinepos/lib/connections";
import { parseDateKey } from "../lib/date";
import { requireOrganizationLocation as requireLocation } from "./lib/locations";
import { listScopedLocationOptions } from "./locations";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery, mutation, query } from "./_generated/server";
import {
  requireCounter,
  requireLocationAccess,
  requireNormalOrganization,
  requireOrganization,
  requirePermission,
  requireStockViewer,
} from "./lib/auth";
import { otherFeaturesLockState } from "./lib/countLock";
import {
  listCountAreas,
  MAX_COUNT_AREAS,
  MAX_COUNT_AREA_PRODUCTS,
  requireCountArea,
} from "./lib/countAreas";
import { countScheduleValidator } from "./lib/countSettings";
import {
  getCountConfiguration,
  getCurrentCount,
  getOpenAdHocCount,
} from "./lib/countWindow";
import {
  addStock,
  findCountMovement,
  normalizeStock,
  setStock,
  toDefaultUnit,
} from "./lib/stock";
import {
  createProductStockResolver,
  loadInternallySuppliedProducts,
} from "./lib/productStock";
import { unitNameFor } from "../lib/unit-system";
import { recordAudit, requireAuditReason } from "./lib/audit";
import {
  getLocationProductAccess,
  locationHasProduct,
  requireLocationProduct,
} from "./lib/locationProducts";
import {
  getCountExcludedProductIds,
  requireCountedProduct,
} from "./lib/countExclusions";
import {
  activeProductCatalogValidator,
  catalogPaginationOptions,
  listActiveProductPage,
  listLocationActiveProductCatalog,
} from "./lib/productCatalog";
import {
  productUnitsByProduct,
  recipesByProduct,
  stockByProduct,
} from "./lib/rowsByProduct";

const MAX_PRODUCTS = 500;
const MAX_PRODUCT_UNITS = 200;
const MAX_COUNT_ITEMS = 5000;
const MAX_LOCATION_STOCK_ROWS = 5000;
const MAX_LOCATIONS = 200;
const MAX_PENDING_INCOMING_DOCS = 100;
const MAX_PENDING_INCOMING_LINES = 200;
const MAX_USAGE_MOVEMENTS = 5000;
const MAX_PRODUCT_MOVEMENTS = 100;
const MAX_CROSS_LOCATION_COLUMNS = 30;
const USAGE_LOOKBACK_DAYS = 14;
const DAY_MS = 86_400_000;

const settingsValidator = v.object({
  allowOutsideWindow: v.boolean(),
  lockOtherFeaturesDuringCount: v.boolean(),
  requireCountBeforeOpening: v.boolean(),
  countSchedule: countScheduleValidator,
});

const countSummaryValidator = v.object({
  id: v.id("counts"),
  status: v.union(v.literal("open"), v.literal("submitted")),
  completedCountAreaIds: v.array(v.id("countAreas")),
  countAreaProgress: v.array(
    v.object({
      countAreaId: v.id("countAreas"),
      countedProductIds: v.array(v.id("products")),
    }),
  ),
  submittedAt: v.union(v.number(), v.null()),
  submittedByName: v.union(v.string(), v.null()),
});

const countStateValidator = v.object({
  timeZone: v.string(),
  periodKey: v.string(),
  opensAt: v.number(),
  closesAt: v.number(),
  nextTransitionAt: v.union(v.number(), v.null()),
  isOpen: v.boolean(),
  outsideWindowAllowed: v.boolean(),
  adHoc: v.boolean(),
  canOpenEarly: v.boolean(),
  count: v.union(countSummaryValidator, v.null()),
});

const countQuantityValidator = v.object({
  countAreaId: v.union(v.id("countAreas"), v.null()),
  productId: v.id("products"),
  unitId: v.id("units"),
  quantity: v.number(),
});

const changedCountItemValidator = v.object({
  id: v.id("countItems"),
  countAreaId: v.union(v.id("countAreas"), v.null()),
  countAreaName: v.union(v.string(), v.null()),
  productId: v.id("products"),
  productName: v.string(),
  unitName: v.string(),
  quantity: v.number(),
  defaultUnitId: v.union(v.id("units"), v.null()),
  units: v.array(v.object({ id: v.id("units"), name: v.string() })),
});

const locationStockValidator = v.object({
  productId: v.id("products"),
  productName: v.string(),
  categoryName: v.union(v.string(), v.null()),
  imageUrl: v.union(v.string(), v.null()),
  quantity: v.number(),
  defaultUnitName: v.string(),
  units: v.array(
    v.object({
      id: v.id("units"),
      name: v.string(),
      pluralName: v.optional(v.string()),
      factorToDefault: v.number(),
    }),
  ),
  lastCountedAt: v.union(v.number(), v.null()),
  hasIngredients: v.boolean(),
  isSellableRecipe: v.optional(v.boolean()),
  isUnused: v.optional(v.boolean()),
  costPrice: v.optional(v.union(v.number(), v.null())),
});

const stockMovementKindValidator = v.union(
  v.literal("count"),
  v.literal("correction"),
  v.literal("sale"),
  v.literal("transfer"),
  v.literal("goodsReceipt"),
  v.literal("waste"),
  v.literal("staffFood"),
  v.literal("badDelivery"),
  v.literal("purchase"),
  v.literal("invoice"),
  v.literal("recipe"),
);

const stockInsightsValidator = v.object({
  pendingTransferCount: v.number(),
  pendingOrderCount: v.number(),
  incoming: v.array(
    v.object({
      productId: v.id("products"),
      transferQuantity: v.number(),
      orderQuantity: v.number(),
      totalQuantity: v.number(),
    }),
  ),
  dailyUsage: v.array(
    v.object({
      productId: v.id("products"),
      averageDailyUsage: v.number(),
    }),
  ),
  truncated: v.boolean(),
});

const productStockMovementsValidator = v.object({
  productId: v.id("products"),
  productName: v.string(),
  categoryName: v.union(v.string(), v.null()),
  defaultUnitName: v.string(),
  units: v.array(
    v.object({
      id: v.id("units"),
      name: v.string(),
      pluralName: v.optional(v.string()),
      factorToDefault: v.number(),
    }),
  ),
  quantity: v.number(),
  lastCountedAt: v.union(v.number(), v.null()),
  costPrice: v.union(v.number(), v.null()),
  movements: v.array(
    v.object({
      id: v.id("stockMovements"),
      kind: stockMovementKindValidator,
      quantity: v.number(),
      unitName: v.string(),
      inDefaultUnit: v.boolean(),
      occurredAt: v.number(),
      sourceId: v.union(v.string(), v.null()),
      previousCountAt: v.union(v.number(), v.null()),
      previousCountQuantity: v.union(v.number(), v.null()),
      salesDeducted: v.union(v.boolean(), v.null()),
      beforeLastCount: v.boolean(),
    }),
  ),
  hasMore: v.boolean(),
});

const crossLocationStockValidator = v.object({
  locations: v.array(
    v.object({
      id: v.id("locations"),
      name: v.string(),
    }),
  ),
  rows: v.array(
    v.object({
      productId: v.id("products"),
      productName: v.string(),
      categoryName: v.union(v.string(), v.null()),
      defaultUnitName: v.string(),
      costPrice: v.union(v.number(), v.null()),
      isSellableRecipe: v.boolean(),
      quantities: v.array(
        v.object({
          locationId: v.id("locations"),
          quantity: v.number(),
          lastCountedAt: v.union(v.number(), v.null()),
        }),
      ),
      totalQuantity: v.number(),
    }),
  ),
  truncatedLocations: v.boolean(),
});

const reconciliationRowValidator = v.object({
  productId: v.id("products"),
  productName: v.string(),
  defaultUnitName: v.string(),
  defaultUnitId: v.optional(v.id("units")),
  expectedQuantity: v.number(),
  countedQuantity: v.number(),
  expectedSinceAt: v.number(),
  onlinePosStockAccounting: v.optional(v.boolean()),
  onlinePosAppliedSalesQuantity: v.optional(v.number()),
});

type CountContext = QueryCtx | MutationCtx;

function requireNow(now: number) {
  if (!Number.isFinite(now) || now <= 0) {
    throw new ConvexError("Tidspunktet er ugyldigt");
  }
}

function windowIsOpen(
  now: number,
  window: {
    opensAt: number;
    closesAt: number;
    requireCountBeforeOpening: boolean;
  },
) {
  return (
    now >= window.opensAt &&
    (window.requireCountBeforeOpening || now < window.closesAt)
  );
}

// A Count registered before its window opened may be replaced; one from the window may not.
function canOpenScheduledCount(
  now: number,
  window: {
    opensAt: number;
    closesAt: number;
    requireCountBeforeOpening: boolean;
    allowOutsideWindow: boolean;
  },
  count: Doc<"counts"> | null,
  hasSubmitted: boolean,
) {
  if (count?.status === "submitted") {
    return (count.submittedAt ?? 0) < window.opensAt;
  }
  return (
    !count?.adHoc &&
    !count?.openedEarly &&
    !window.allowOutsideWindow &&
    hasSubmitted &&
    !windowIsOpen(now, window)
  );
}

function requireCountSchedule(
  schedule:
    | { type: "monthly"; day: number }
    | { type: "interval"; intervalDays: number; anchorDate: string },
) {
  if (schedule.type === "monthly") {
    if (
      !Number.isInteger(schedule.day) ||
      schedule.day < 0 ||
      schedule.day > 31
    ) {
      throw new ConvexError("Count-dagen er ugyldig");
    }
    return;
  }
  if (
    !Number.isInteger(schedule.intervalDays) ||
    schedule.intervalDays < 1 ||
    schedule.intervalDays > 365
  ) {
    throw new ConvexError("Intervallet skal være mellem 1 og 365 dage");
  }
  try {
    parseDateKey(schedule.anchorDate);
  } catch {
    throw new ConvexError("Første Count-dato er ugyldig");
  }
}

async function getLatestSubmittedCount(
  ctx: CountContext,
  organizationId: string,
  locationId: Id<"locations">,
) {
  return await ctx.db
    .query("counts")
    .withIndex("by_organizationId_and_locationId_and_submittedAt", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("locationId", locationId)
        .gt("submittedAt", 0),
    )
    .order("desc")
    .first();
}

async function hasSubmittedCount(
  ctx: CountContext,
  organizationId: string,
  locationId: Id<"locations">,
) {
  return (
    (await getLatestSubmittedCount(ctx, organizationId, locationId)) !== null
  );
}

async function getCountItems(
  ctx: CountContext,
  organizationId: string,
  countId: Id<"counts">,
) {
  const items = await ctx.db
    .query("countItems")
    .withIndex("by_organizationId_and_countId", (q) =>
      q.eq("organizationId", organizationId).eq("countId", countId),
    )
    .take(MAX_COUNT_ITEMS + 1);
  if (items.length > MAX_COUNT_ITEMS) {
    throw new ConvexError("Count har for mange enhedslinjer");
  }
  return items;
}

async function requireChangedCountItem(
  ctx: MutationCtx,
  organizationId: string,
  countId: Id<"counts">,
  itemId: Id<"countItems">,
) {
  const item = await ctx.db.get("countItems", itemId);
  if (
    !item ||
    item.organizationId !== organizationId ||
    item.countId !== countId ||
    (await toDefaultUnit(
      ctx,
      organizationId,
      item.productId,
      item.unitId,
      item.quantity,
    )) !== null
  ) {
    throw new ConvexError("Produktet er allerede tjekket");
  }
  return item;
}

async function listCountAreaProgress(
  ctx: CountContext,
  organizationId: string,
  countId: Id<"counts">,
) {
  const progress = await ctx.db
    .query("countAreaProgress")
    .withIndex("by_organizationId_and_countId", (q) =>
      q.eq("organizationId", organizationId).eq("countId", countId),
    )
    .take(MAX_COUNT_AREAS + 1);
  if (progress.length > MAX_COUNT_AREAS) {
    throw new ConvexError("Count har status for for mange Områder");
  }
  return progress;
}

async function getCountAreaProgress(
  ctx: CountContext,
  organizationId: string,
  countId: Id<"counts">,
  countAreaId: Id<"countAreas">,
) {
  return await ctx.db
    .query("countAreaProgress")
    .withIndex(
      "by_organizationId_and_countId_and_countAreaId",
      (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("countId", countId)
          .eq("countAreaId", countAreaId),
    )
    .unique();
}

async function getWritableCount(
  ctx: MutationCtx,
  args: {
    organizationId: string;
    userIdentifier: string;
    location: Doc<"locations">;
    create: boolean;
  },
) {
  const now = Date.now();
  const { window, count } = await getCurrentCount(
    ctx,
    args.organizationId,
    args.location,
    now,
  );
  if (
    !count?.adHoc &&
    !count?.openedEarly &&
    !window.allowOutsideWindow &&
    !windowIsOpen(now, window) &&
    (await hasSubmittedCount(ctx, args.organizationId, args.location._id))
  ) {
    throw new ConvexError("Count-vinduet er lukket");
  }
  if (count?.status === "submitted") {
    throw new ConvexError("Count er allerede registreret");
  }
  if (count || !args.create) return count;

  const countId = await ctx.db.insert("counts", {
    organizationId: args.organizationId,
    locationId: args.location._id,
    periodKey: window.periodKey,
    status: "open",
    createdBy: args.userIdentifier,
  });
  const created = await ctx.db.get("counts", countId);
  if (!created) throw new ConvexError("Count kunne ikke oprettes");
  return created;
}

async function hasOnlinePosStockConnection(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
) {
  const onlinePos = await getOnlinePosOrganizationSettings(ctx, organizationId);
  if (!onlinePos?.enabled || !onlinePos.stockSyncEnabled) return false;
  const connection = await ctx.db
    .query("onlinePosLocationIntegrations")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .unique();
  return connection !== null;
}

// Overwrites stock with the counted quantity and returns the deviation for the Waste-rapport.
async function reconcileStock(
  ctx: MutationCtx,
  args: {
    organizationId: string;
    locationId: Id<"locations">;
    countId: Id<"counts">;
    productId: Id<"products">;
    quantity: number;
    now: number;
    onlinePosConnected: boolean;
  },
) {
  const { organizationId, productId, quantity } = args;
  const product = await ctx.db.get("products", productId);
  const defaultUnit = product
    ? await ctx.db.get("units", product.defaultUnitId)
    : null;
  if (
    !product ||
    product.organizationId !== organizationId ||
    !defaultUnit ||
    defaultUnit.organizationId !== organizationId
  ) {
    throw new ConvexError("Produktet eller standardenheden blev ikke fundet");
  }
  const previousStock = await setStock(
    ctx,
    organizationId,
    args.locationId,
    productId,
    quantity,
    args.now,
    {
      countId: args.countId,
      unitId: defaultUnit._id,
      salesDeducted: args.onlinePosConnected,
    },
  );
  // Svind is read from stockMovements; this frozen row serves the Count waste
  // report and Counts whose previous Count predates the log.
  if (!previousStock?.lastCountedAt) return null;
  return {
    organizationId,
    countId: args.countId,
    productId,
    productName: product.name,
    defaultUnitName: defaultUnit.name,
    defaultUnitId: defaultUnit._id,
    expectedQuantity:
      previousStock.quantity + (previousStock.onlinePosSalesQuantity ?? 0),
    countedQuantity: quantity,
    expectedSinceAt: previousStock.lastCountedAt,
    onlinePosStockAccounting:
      args.onlinePosConnected ||
      previousStock.onlinePosSalesQuantity !== undefined,
    onlinePosAppliedSalesQuantity: previousStock.onlinePosSalesQuantity,
  };
}

async function markCountAreaProduct(
  ctx: MutationCtx,
  args: {
    organizationId: string;
    locationId: Id<"locations">;
    countId: Id<"counts">;
    countAreaId: Id<"countAreas">;
    productId: Id<"products">;
  },
) {
  const progress = await getCountAreaProgress(
    ctx,
    args.organizationId,
    args.countId,
    args.countAreaId,
  );
  if (progress?.countedProductIds.includes(args.productId)) return;
  if (
    progress &&
    progress.countedProductIds.length >= MAX_COUNT_AREA_PRODUCTS
  ) {
    throw new ConvexError("Området har for mange optalte Produkter");
  }
  if (progress) {
    await ctx.db.patch("countAreaProgress", progress._id, {
      countedProductIds: [...progress.countedProductIds, args.productId],
    });
    return;
  }
  await ctx.db.insert("countAreaProgress", {
    organizationId: args.organizationId,
    locationId: args.locationId,
    countId: args.countId,
    countAreaId: args.countAreaId,
    countedProductIds: [args.productId],
  });
}

async function activeProducts(
  ctx: QueryCtx,
  organizationId: string,
  categoryId?: Id<"categories">,
) {
  const products = categoryId
    ? await ctx.db
        .query("products")
        .withIndex(
          "by_organizationId_and_status_and_categoryId_and_normalizedName",
          (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("status", "active")
              .eq("categoryId", categoryId),
        )
        .take(MAX_PRODUCTS + 1)
    : await ctx.db
        .query("products")
        .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId).eq("status", "active"),
        )
        .take(MAX_PRODUCTS + 1);

  if (products.length > MAX_PRODUCTS) {
    throw new ConvexError(
      "Der er over 500 aktive produkter. Arkivér produkter, du ikke bruger, eller vælg en kategori for at afgrænse listen",
    );
  }
  return products;
}

export const getCountSettings = query({
  args: {},
  returns: settingsValidator,
  handler: async (ctx) => {
    const { organizationId } = await requireNormalOrganization(ctx);
    return await getCountConfiguration(ctx, organizationId);
  },
});

export const getOtherFeaturesLockEnabled = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const { organizationId, disabledFeatures } = await requireOrganization(ctx);
    if (disabledFeatures.has("count")) return false;
    const settings = await getCountConfiguration(ctx, organizationId);
    return settings.lockOtherFeaturesDuringCount;
  },
});

export const setCountSettings = mutation({
  args: settingsValidator.fields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.settings");
    if (auth.kioskModeEnabled) throw new ConvexError("Du har ikke adgang");
    const { organizationId } = auth;
    requireCountSchedule(args.countSchedule);
    const current = await ctx.db
      .query("countSettings")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique();

    if (current) {
      await ctx.db.patch("countSettings", current._id, args);
    } else {
      await ctx.db.insert("countSettings", { organizationId, ...args });
    }
    return null;
  },
});

export const getOtherFeaturesLockState = query({
  args: { locationId: v.id("locations"), now: v.number() },
  returns: v.object({
    isLocked: v.boolean(),
    nextTransitionAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => {
    const auth = await requireOrganization(ctx);
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    requireNow(args.now);
    return await otherFeaturesLockState(
      ctx,
      organizationId,
      args.locationId,
      args.now,
      auth.disabledFeatures,
    );
  },
});

export const getCountState = query({
  args: { locationId: v.id("locations"), now: v.number() },
  returns: countStateValidator,
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    requireNow(args.now);
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    const [{ window, count }, hasSubmitted] = await Promise.all([
      getCurrentCount(ctx, organizationId, location, args.now),
      hasSubmittedCount(ctx, organizationId, args.locationId),
    ]);
    const adHoc = count?.adHoc === true;
    const countAreaProgress = count
      ? await listCountAreaProgress(ctx, organizationId, count._id)
      : [];

    return {
      timeZone: window.timeZone,
      periodKey: count?.periodKey ?? window.periodKey,
      opensAt: window.opensAt,
      closesAt: window.closesAt,
      nextTransitionAt:
        args.now < window.opensAt
          ? window.opensAt
          : args.now < window.closesAt
            ? window.closesAt
            : null,
      isOpen:
        adHoc ||
        count?.openedEarly === true ||
        window.allowOutsideWindow ||
        !hasSubmitted ||
        windowIsOpen(args.now, window),
      outsideWindowAllowed: window.allowOutsideWindow,
      adHoc,
      canOpenEarly: canOpenScheduledCount(args.now, window, count, hasSubmitted),
      count: count
        ? {
            id: count._id,
            status: count.status,
            completedCountAreaIds: count.completedCountAreaIds ?? [],
            countAreaProgress: countAreaProgress.map((progress) => ({
              countAreaId: progress.countAreaId,
              countedProductIds: progress.countedProductIds,
            })),
            submittedAt: count.submittedAt ?? null,
            submittedByName: count.submittedByName ?? null,
          }
        : null,
    };
  },
});

export const getCountQuantities = query({
  args: {
    locationId: v.id("locations"),
    countId: v.id("counts"),
  },
  returns: v.array(countQuantityValidator),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const count = await ctx.db.get("counts", args.countId);
    if (
      !count ||
      count.organizationId !== organizationId ||
      count.locationId !== args.locationId
    ) {
      throw new ConvexError("Count blev ikke fundet");
    }
    const items = await getCountItems(ctx, organizationId, count._id);
    return items.map((item) => ({
      countAreaId: item.countAreaId ?? null,
      productId: item.productId,
      unitId: item.unitId,
      quantity: item.quantity,
    }));
  },
});

export const listChangedCountItems = query({
  args: {
    locationId: v.id("locations"),
    countId: v.id("counts"),
  },
  returns: v.array(changedCountItemValidator),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const count = await ctx.db.get("counts", args.countId);
    if (
      !count ||
      count.organizationId !== organizationId ||
      count.locationId !== args.locationId
    ) {
      throw new ConvexError("Count blev ikke fundet");
    }
    const items = await getCountItems(ctx, organizationId, count._id);
    // Only convertibility matters here, so one lookup per product and unit is enough.
    const convertible = new Map<string, Promise<boolean>>();
    const isConvertible = (item: (typeof items)[number]) => {
      const key = `${item.productId}:${item.unitId}`;
      if (!convertible.has(key)) {
        convertible.set(
          key,
          toDefaultUnit(ctx, organizationId, item.productId, item.unitId, 1).then(
            (quantity) => quantity !== null,
          ),
        );
      }
      return convertible.get(key)!;
    };
    const unitNames = new Map<Id<"units">, Promise<string>>();
    const unitName = (unitId: Id<"units">) => {
      if (!unitNames.has(unitId)) {
        unitNames.set(
          unitId,
          ctx.db.get("units", unitId).then((unit) => unit?.name ?? ""),
        );
      }
      return unitNames.get(unitId)!;
    };
    const changedItems = await Promise.all(items.map(async (item) => {
      if (await isConvertible(item)) return null;
      const [product, unit, countArea, productUnits] = await Promise.all([
        ctx.db.get("products", item.productId),
        ctx.db.get("units", item.unitId),
        item.countAreaId ? ctx.db.get("countAreas", item.countAreaId) : null,
        ctx.db
          .query("productUnits")
          .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", item.productId),
          )
          .take(MAX_PRODUCT_UNITS),
      ]);
      const active = product?.status === "active";
      const units = await Promise.all(
        (active ? productUnits : []).map(async ({ unitId }) => ({
          id: unitId,
          name: await unitName(unitId),
        })),
      );
      return {
        id: item._id,
        countAreaId: item.countAreaId ?? null,
        countAreaName: countArea?.name ?? null,
        productId: item.productId,
        productName: product?.name ?? "Slettet produkt",
        unitName: unit ? unitNameFor(unit, item.quantity) : "fjernet enhed",
        quantity: item.quantity,
        defaultUnitId: active ? product.defaultUnitId : null,
        units,
      };
    }));
    return changedItems.filter((item) => item !== null);
  },
});

export const listCatalogPage = query({
  args: { locationId: v.id("locations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(activeProductCatalogValidator),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, auth.organizationId, args.locationId);
    const [result, excludedProductIds] = await Promise.all([
      listActiveProductPage(
        ctx,
        auth.organizationId,
        args.paginationOpts,
        args.locationId,
      ),
      getCountExcludedProductIds(ctx, auth.organizationId, args.locationId),
    ]);
    return {
      ...result,
      page: result.page.filter(
        (product) => !excludedProductIds.has(product.id),
      ),
    };
  },
});

export const listCatalog = query({
  args: { locationId: v.id("locations") },
  returns: v.array(activeProductCatalogValidator),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    requireLocationAccess(auth, args.locationId);
    const [, excludedProductIds] = await Promise.all([
      requireLocation(ctx, auth.organizationId, args.locationId),
      getCountExcludedProductIds(ctx, auth.organizationId, args.locationId),
    ]);
    return await listLocationActiveProductCatalog(
      ctx,
      auth.organizationId,
      args.locationId,
      excludedProductIds,
    );
  },
});

export const setCountQuantity = mutation({
  args: {
    locationId: v.id("locations"),
    countAreaId: v.union(v.id("countAreas"), v.null()),
    productId: v.id("products"),
    unitId: v.id("units"),
    quantity: v.number(),
    replacesCountItemId: v.optional(v.id("countItems")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId, userIdentifier } = auth;
    requireLocationAccess(auth, args.locationId);
    if (!Number.isFinite(args.quantity) || args.quantity < 0) {
      throw new ConvexError("Mængden skal være nul eller større");
    }
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    const [product, productUnit, countAreas] = await Promise.all([
      ctx.db.get("products", args.productId),
      ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", args.productId)
            .eq("unitId", args.unitId),
        )
        .unique(),
      listCountAreas(ctx, organizationId, location._id),
    ]);
    if (
      !product ||
      product.organizationId !== organizationId ||
      product.status !== "active" ||
      !productUnit
    ) {
      throw new ConvexError("Produktet eller enheden blev ikke fundet");
    }
    await requireLocationProduct(
      ctx,
      organizationId,
      location._id,
      product._id,
    );
    await requireCountedProduct(
      ctx,
      organizationId,
      location._id,
      product._id,
    );
    if (countAreas.length > 0) {
      if (!args.countAreaId) throw new ConvexError("Vælg et Område");
      const countArea = await requireCountArea(
        ctx,
        organizationId,
        location._id,
        args.countAreaId,
      );
      const areaProduct = await ctx.db
        .query("countAreaProducts")
        .withIndex(
          "by_organizationId_and_countAreaId_and_productId",
          (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("countAreaId", countArea._id)
              .eq("productId", product._id),
        )
        .unique();
      if (!areaProduct) {
        throw new ConvexError("Produktet bruges ikke i det valgte Område");
      }
    } else if (args.countAreaId) {
      throw new ConvexError("Området blev ikke fundet");
    }

    const count = await getWritableCount(ctx, {
      organizationId,
      userIdentifier,
      location,
      create: args.quantity > 0,
    });
    if (!count) return null;

    const replacedItem = args.replacesCountItemId
      ? await requireChangedCountItem(
          ctx,
          organizationId,
          count._id,
          args.replacesCountItemId,
        )
      : null;
    if (
      replacedItem &&
      (replacedItem.productId !== args.productId ||
        (replacedItem.countAreaId ?? null) !== args.countAreaId)
    ) {
      throw new ConvexError("Mængden hører til et andet produkt");
    }

    const itemCandidates = await ctx.db
      .query("countItems")
      .withIndex(
        "by_organizationId_and_countId_and_productId_and_unitId",
        (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("countId", count._id)
            .eq("productId", args.productId)
            .eq("unitId", args.unitId),
      )
      .take(MAX_COUNT_AREAS + 2);
    if (itemCandidates.length > MAX_COUNT_AREAS + 1) {
      throw new ConvexError(
        "Count har for mange Område-linjer for Produktet",
      );
    }
    const matchingItems = itemCandidates.filter(
      (item) => (item.countAreaId ?? null) === args.countAreaId,
    );
    if (matchingItems.length > 1) {
      throw new ConvexError(
        "Produktet findes flere gange i det valgte Område",
      );
    }
    const item = matchingItems[0] ?? null;
    // A replaced line was counted separately, so it adds to the line in this unit.
    const quantity = args.quantity + (replacedItem ? (item?.quantity ?? 0) : 0);

    if (replacedItem) await ctx.db.delete("countItems", replacedItem._id);
    if (quantity === 0) {
      if (item) await ctx.db.delete("countItems", item._id);
    } else if (item) {
      await ctx.db.patch("countItems", item._id, { quantity });
    } else {
      await ctx.db.insert("countItems", {
        organizationId,
        countId: count._id,
        countAreaId: args.countAreaId ?? undefined,
        productId: args.productId,
        unitId: args.unitId,
        quantity,
      });
    }
    if (args.countAreaId) {
      await markCountAreaProduct(ctx, {
        organizationId,
        locationId: location._id,
        countId: count._id,
        countAreaId: args.countAreaId,
        productId: args.productId,
      });
    }
    if (
      args.countAreaId &&
      count.completedCountAreaIds?.includes(args.countAreaId)
    ) {
      await ctx.db.patch("counts", count._id, {
        completedCountAreaIds: count.completedCountAreaIds.filter(
          (countAreaId) => countAreaId !== args.countAreaId,
        ),
      });
    }
    return null;
  },
});

export const removeChangedCountItem = mutation({
  args: {
    locationId: v.id("locations"),
    countItemId: v.id("countItems"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId, userIdentifier } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    const count = await getWritableCount(ctx, {
      organizationId,
      userIdentifier,
      location,
      create: false,
    });
    if (!count) throw new ConvexError("Count blev ikke fundet");
    await requireChangedCountItem(
      ctx,
      organizationId,
      count._id,
      args.countItemId,
    );
    await ctx.db.delete("countItems", args.countItemId);
    return null;
  },
});

export const startCountArea = mutation({
  args: {
    locationId: v.id("locations"),
    countAreaId: v.id("countAreas"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId, userIdentifier } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    await requireCountArea(
      ctx,
      organizationId,
      location._id,
      args.countAreaId,
    );
    const count = await getWritableCount(ctx, {
      organizationId,
      userIdentifier,
      location,
      create: true,
    });
    if (!count) throw new ConvexError("Count kunne ikke oprettes");

    const progress = await getCountAreaProgress(
      ctx,
      organizationId,
      count._id,
      args.countAreaId,
    );
    if (!progress) {
      await ctx.db.insert("countAreaProgress", {
        organizationId,
        locationId: location._id,
        countId: count._id,
        countAreaId: args.countAreaId,
        countedProductIds: [],
      });
    }
    return null;
  },
});

export const markCountAreaProductCounted = mutation({
  args: {
    locationId: v.id("locations"),
    countAreaId: v.id("countAreas"),
    productId: v.id("products"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId, userIdentifier } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    const [product, countArea] = await Promise.all([
      ctx.db.get("products", args.productId),
      requireCountArea(
        ctx,
        organizationId,
        location._id,
        args.countAreaId,
      ),
    ]);
    if (
      !product ||
      product.organizationId !== organizationId ||
      product.status !== "active"
    ) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    const areaProduct = await ctx.db
      .query("countAreaProducts")
      .withIndex(
        "by_organizationId_and_countAreaId_and_productId",
        (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("countAreaId", countArea._id)
            .eq("productId", product._id),
      )
      .unique();
    if (!areaProduct) {
      throw new ConvexError("Produktet bruges ikke i det valgte Område");
    }
    await requireLocationProduct(
      ctx,
      organizationId,
      location._id,
      product._id,
    );
    await requireCountedProduct(
      ctx,
      organizationId,
      location._id,
      product._id,
    );

    const count = await getWritableCount(ctx, {
      organizationId,
      userIdentifier,
      location,
      create: true,
    });
    if (!count) throw new ConvexError("Count kunne ikke oprettes");
    await markCountAreaProduct(ctx, {
      organizationId,
      locationId: location._id,
      countId: count._id,
      countAreaId: countArea._id,
      productId: product._id,
    });
    if (count.completedCountAreaIds?.includes(countArea._id)) {
      await ctx.db.patch("counts", count._id, {
        completedCountAreaIds: count.completedCountAreaIds.filter(
          (countAreaId) => countAreaId !== countArea._id,
        ),
      });
    }
    return null;
  },
});

export const completeCountArea = mutation({
  args: {
    locationId: v.id("locations"),
    countAreaId: v.id("countAreas"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId, userIdentifier } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    await requireCountArea(
      ctx,
      organizationId,
      location._id,
      args.countAreaId,
    );

    const count = await getWritableCount(ctx, {
      organizationId,
      userIdentifier,
      location,
      create: true,
    });
    if (!count) throw new ConvexError("Count kunne ikke oprettes");
    if (count.completedCountAreaIds?.includes(args.countAreaId)) {
      return null;
    }
    await ctx.db.patch("counts", count._id, {
      completedCountAreaIds: [
        ...(count.completedCountAreaIds ?? []),
        args.countAreaId,
      ],
    });
    return null;
  },
});

export const submitCount = mutation({
  args: {
    locationId: v.id("locations"),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCounter(ctx, "count.register");
    const { organizationId, userName } = auth;
    const reason = requireAuditReason(args.reason);
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    const now = Date.now();
    const count = await getWritableCount(ctx, {
      organizationId,
      userIdentifier: auth.userIdentifier,
      location,
      create: false,
    });
    if (!count) {
      throw new ConvexError("Indtast mindst én mængde før registrering");
    }
    const items = await getCountItems(ctx, organizationId, count._id);
    if (items.length === 0) {
      throw new ConvexError("Indtast mindst én mængde før registrering");
    }

    const totals = new Map<Id<"products">, number>();
    const onlinePosConnected = await hasOnlinePosStockConnection(
      ctx,
      organizationId,
      args.locationId,
    );
    const quantities = await Promise.all(
      items.map((item) =>
        toDefaultUnit(
          ctx,
          organizationId,
          item.productId,
          item.unitId,
          item.quantity,
        ),
      ),
    );
    items.forEach((item, index) => {
      const quantity = quantities[index];
      if (quantity === null) {
        throw new ConvexError(
          "Et produkt har fået ændret sine enheder. Tjek produktet, og prøv igen",
        );
      }
      totals.set(item.productId, (totals.get(item.productId) ?? 0) + quantity);
    });
    const deviations = await Promise.all(
      [...totals].map(([productId, quantity]) =>
        reconcileStock(ctx, {
          organizationId,
          locationId: args.locationId,
          countId: count._id,
          productId,
          quantity,
          now,
          onlinePosConnected,
        }),
      ),
    );
    // The report lists them in this order.
    for (const deviation of deviations) {
      if (deviation) await ctx.db.insert("countReconciliationItems", deviation);
    }
    await ctx.db.patch("counts", count._id, {
      status: "submitted",
      submittedAt: now,
      submittedByName: userName,
    });
    await recordAudit(ctx, auth, {
      action: "count.reconciled",
      entityTable: "counts",
      entityId: count._id,
      locationId: args.locationId,
      summary: "Count registreret og lageret afstemt",
      reason,
    });
    return null;
  },
});

export const listAdHocCountLocations = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("locations"),
      name: v.string(),
      openedAt: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx) => {
    const auth = await requirePermission(ctx, "count.manage");
    const { organizationId } = auth;
    const locations = await ctx.db
      .query("locations")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_LOCATIONS + 1);
    if (locations.length > MAX_LOCATIONS) {
      throw new ConvexError("Organisationen har for mange lokationer");
    }
    const accessible = locations.filter(
      (location) =>
        (!auth.isKioskAccount || auth.kioskLocationId === location._id) &&
        (auth.locationScope.all || auth.locationScope.ids.has(location._id)),
    );
    return await Promise.all(
      accessible.map(async (location) => {
        const count = await getOpenAdHocCount(
          ctx,
          organizationId,
          location._id,
        );
        return {
          id: location._id,
          name: location.name,
          openedAt: count?._creationTime ?? null,
        };
      }),
    );
  },
});

export const openAdHocCount = mutation({
  args: {
    locationId: v.id("locations"),
    continueFromLatest: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.manage");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    const now = Date.now();
    const [{ window, count }, hasSubmitted] = await Promise.all([
      getCurrentCount(ctx, organizationId, location, now),
      hasSubmittedCount(ctx, organizationId, location._id),
    ]);
    if (count?.adHoc) {
      throw new ConvexError("Der er allerede en åben ekstra Count");
    }
    if (
      count?.status !== "submitted" &&
      (count?.openedEarly ||
        window.allowOutsideWindow ||
        !hasSubmitted ||
        windowIsOpen(now, window))
    ) {
      throw new ConvexError("Count-vinduet er allerede åbent");
    }
    const countId = await ctx.db.insert("counts", {
      organizationId,
      locationId: location._id,
      periodKey: `adhoc-${now}`,
      status: "open",
      adHoc: true,
      createdBy: auth.userIdentifier,
    });
    if (args.continueFromLatest) {
      const latest = await getLatestSubmittedCount(
        ctx,
        organizationId,
        location._id,
      );
      const items = latest
        ? await getCountItems(ctx, organizationId, latest._id)
        : [];
      const products = new Map<Id<"products">, boolean>();
      for (const item of items) {
        if (!products.has(item.productId)) {
          const product = await ctx.db.get("products", item.productId);
          products.set(item.productId, product?.status === "active");
        }
        if (
          !products.get(item.productId) ||
          (await toDefaultUnit(
            ctx,
            organizationId,
            item.productId,
            item.unitId,
            item.quantity,
          )) === null
        ) {
          continue;
        }
        await ctx.db.insert("countItems", {
          organizationId,
          countId,
          countAreaId: item.countAreaId,
          productId: item.productId,
          unitId: item.unitId,
          quantity: item.quantity,
        });
      }
      // Keep which Produkter were counted per Område, but let areas be completed again.
      const progress = latest
        ? await listCountAreaProgress(ctx, organizationId, latest._id)
        : [];
      for (const row of progress) {
        await ctx.db.insert("countAreaProgress", {
          organizationId,
          locationId: location._id,
          countId,
          countAreaId: row.countAreaId,
          countedProductIds: row.countedProductIds,
        });
      }
    }
    await recordAudit(ctx, auth, {
      action: "count.adHocOpened",
      entityTable: "counts",
      entityId: countId,
      locationId: location._id,
      summary: "Ekstra Count åbnet",
    });
    return null;
  },
});

export const openScheduledCount = mutation({
  args: {
    locationId: v.id("locations"),
    // The period the user confirmed, so a late confirmation cannot open the next one.
    periodKey: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.manage");
    if (auth.kioskModeEnabled) throw new ConvexError("Du har ikke adgang");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    const now = Date.now();
    const [{ window, count }, hasSubmitted] = await Promise.all([
      getCurrentCount(ctx, organizationId, location, now),
      hasSubmittedCount(ctx, organizationId, location._id),
    ]);
    if (count?.adHoc) {
      throw new ConvexError(
        "Registrér eller annullér den åbne ekstra Count først",
      );
    }
    if (window.periodKey !== args.periodKey) {
      throw new ConvexError(
        "Count-perioden har ændret sig. Hent Count igen, og prøv igen",
      );
    }
    if (!canOpenScheduledCount(now, window, count, hasSubmitted)) {
      throw new ConvexError(
        count?.status === "submitted"
          ? "Count er allerede registreret"
          : "Count er allerede åben",
      );
    }
    if (count?.status === "submitted") {
      await ctx.db.patch("counts", count._id, {
        periodKey: `adhoc-${count.submittedAt ?? now}`,
        adHoc: true,
        openedEarly: undefined,
      });
      await recordAudit(ctx, auth, {
        action: "count.convertedToAdHoc",
        entityTable: "counts",
        entityId: count._id,
        locationId: location._id,
        summary: `Registreret Count for ${args.periodKey} ændret til ekstra Count`,
      });
    }
    let countId = count?.status === "open" ? count._id : null;
    if (countId) {
      await ctx.db.patch("counts", countId, { openedEarly: true });
    } else {
      countId = await ctx.db.insert("counts", {
        organizationId,
        locationId: location._id,
        periodKey: window.periodKey,
        status: "open",
        openedEarly: true,
        createdBy: auth.userIdentifier,
      });
    }
    await recordAudit(ctx, auth, {
      action: "count.scheduledOpened",
      entityTable: "counts",
      entityId: countId,
      locationId: location._id,
      summary: `Planlagt Count for ${args.periodKey} åbnet før tid`,
    });
    return null;
  },
});

export const cancelAdHocCount = mutation({
  args: { locationId: v.id("locations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.manage");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, organizationId, args.locationId);
    const count = await getOpenAdHocCount(
      ctx,
      organizationId,
      args.locationId,
    );
    if (!count) throw new ConvexError("Der er ingen åben ekstra Count");
    const [items, progress] = await Promise.all([
      getCountItems(ctx, organizationId, count._id),
      listCountAreaProgress(ctx, organizationId, count._id),
    ]);
    for (const item of items) await ctx.db.delete("countItems", item._id);
    for (const row of progress) {
      await ctx.db.delete("countAreaProgress", row._id);
    }
    await ctx.db.delete("counts", count._id);
    await recordAudit(ctx, auth, {
      action: "count.adHocCancelled",
      entityTable: "counts",
      entityId: count._id,
      locationId: args.locationId,
      summary: "Ekstra Count annulleret",
    });
    return null;
  },
});

export const addProductToLatestCount = mutation({
  args: {
    locationId: v.id("locations"),
    productId: v.id("products"),
    quantities: v.array(
      v.object({ unitId: v.id("units"), quantity: v.number() }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.manage");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    if (
      args.quantities.length === 0 ||
      args.quantities.length > MAX_PRODUCT_UNITS ||
      new Set(args.quantities.map((row) => row.unitId)).size !==
        args.quantities.length
    ) {
      throw new ConvexError("Angiv en mængde");
    }
    if (
      args.quantities.some(
        (row) => !Number.isFinite(row.quantity) || row.quantity < 0,
      )
    ) {
      throw new ConvexError("Mængden skal være nul eller større");
    }
    const location = await requireLocation(
      ctx,
      organizationId,
      args.locationId,
    );
    const product = await ctx.db.get("products", args.productId);
    if (
      !product ||
      product.organizationId !== organizationId ||
      product.status !== "active"
    ) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    await requireLocationProduct(
      ctx,
      organizationId,
      location._id,
      product._id,
    );
    await requireCountedProduct(
      ctx,
      organizationId,
      location._id,
      product._id,
    );
    let quantity = 0;
    for (const row of args.quantities) {
      const converted = await toDefaultUnit(
        ctx,
        organizationId,
        product._id,
        row.unitId,
        row.quantity,
      );
      if (converted === null) throw new ConvexError("Enheden blev ikke fundet");
      quantity += converted;
    }
    const count = await getLatestSubmittedCount(
      ctx,
      organizationId,
      location._id,
    );
    if (!count) {
      throw new ConvexError("Lokationen har ingen registreret Count");
    }
    const counted = await ctx.db
      .query("countItems")
      .withIndex(
        "by_organizationId_and_countId_and_productId_and_unitId",
        (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("countId", count._id)
            .eq("productId", product._id),
      )
      .first();
    if (counted) {
      throw new ConvexError("Produktet er allerede talt i den seneste Count");
    }

    for (const row of args.quantities) {
      await ctx.db.insert("countItems", {
        organizationId,
        countId: count._id,
        productId: product._id,
        unitId: row.unitId,
        quantity: row.quantity,
      });
    }
    const deviation = await reconcileStock(ctx, {
      organizationId,
      locationId: location._id,
      countId: count._id,
      productId: product._id,
      quantity,
      now: Date.now(),
      onlinePosConnected: await hasOnlinePosStockConnection(
        ctx,
        organizationId,
        location._id,
      ),
    });
    if (deviation) await ctx.db.insert("countReconciliationItems", deviation);
    await recordAudit(ctx, auth, {
      action: "count.productAdded",
      entityTable: "counts",
      entityId: count._id,
      locationId: location._id,
      summary: `${product.name} tilføjet til seneste Count`,
    });
    return null;
  },
});

// Brings negative stock of a recipe product to zero by consuming its ingredients one level down.
// Covers a product's negative stock with its recipe ingredients so it stands
// at zero. Returns false when there is nothing to deduct.
async function deductIngredientsToZero(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
  resolver: ReturnType<typeof createProductStockResolver>,
) {
  const stock = await ctx.db
    .query("locationStock")
    .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("locationId", locationId)
        .eq("productId", productId),
    )
    .unique();
  const missing = -(stock?.quantity ?? 0);
  if (missing <= 0) return false;
  if (await resolver.isInternallySupplied(productId)) return false;
  const ingredients = await resolver.recipe(productId);
  if (!ingredients.length) return false;
  const batches = missing / (await resolver.recipeYield(productId));
  const deltas = [];
  for (const ingredient of ingredients) {
    const quantity = await toDefaultUnit(
      ctx,
      organizationId,
      ingredient.ingredientProductId,
      ingredient.unitId,
      ingredient.quantity * batches,
    );
    if (quantity === null) {
      throw new ConvexError("En ingrediens mangler en gyldig enhedsomregning");
    }
    deltas.push({ productId: ingredient.ingredientProductId, quantity });
  }
  const movement = { kind: "recipe" as const, occurredAt: Date.now(), sourceId: productId };
  await addStock(ctx, organizationId, locationId, productId, missing, movement);
  for (const delta of deltas) {
    await addStock(ctx, organizationId, locationId, delta.productId, -delta.quantity, movement);
  }
  return true;
}

export const deductIngredientsForNegativeStock = mutation({
  args: { locationId: v.id("locations"), productId: v.id("products") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.manage");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(ctx, organizationId, args.locationId);
    const product = await ctx.db.get("products", args.productId);
    if (
      !product ||
      product.organizationId !== organizationId ||
      product.status !== "active"
    ) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    const resolver = createProductStockResolver(
      ctx,
      organizationId,
      location._id,
    );
    if (await resolver.isInternallySupplied(product._id)) {
      throw new ConvexError(
        "Produktet leveres af en intern leverandør og kan ikke trækkes ned i ingredienser",
      );
    }
    if (!(await resolver.recipe(product._id)).length) {
      throw new ConvexError("Produktet har ingen ingredienser");
    }
    if (
      !(await deductIngredientsToZero(ctx, organizationId, location._id, product._id, resolver))
    ) {
      throw new ConvexError("Produktets lager er ikke i minus");
    }
    await recordAudit(ctx, auth, {
      action: "count.ingredientsDeducted",
      entityTable: "products",
      entityId: product._id,
      locationId: location._id,
      summary: `Ingredienser trukket fra lageret, så ${product.name} står på nul`,
    });
    return null;
  },
});

export const deductAllIngredientsForNegativeStock = mutation({
  args: { locationId: v.id("locations") },
  returns: v.number(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.manage");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(ctx, organizationId, args.locationId);
    const resolver = createProductStockResolver(
      ctx,
      organizationId,
      location._id,
    );
    const deducted = new Set<Id<"products">>();
    // Deducting can push an intermediate ingredient negative, so repeat until
    // nothing changes. Recipes are at most 20 levels deep.
    for (let pass = 0; pass < 20; pass++) {
      const rows = await ctx.db
        .query("locationStock")
        .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("locationId", location._id),
        )
        .take(MAX_LOCATION_STOCK_ROWS + 1);
      if (rows.length > MAX_LOCATION_STOCK_ROWS) {
        throw new ConvexError("Lokationen har for mange lagerlinjer");
      }
      let changed = false;
      for (const row of rows) {
        if (row.quantity >= 0) continue;
        const product = await ctx.db.get("products", row.productId);
        if (product?.organizationId !== organizationId || product.status !== "active") {
          continue;
        }
        if (
          await deductIngredientsToZero(ctx, organizationId, location._id, product._id, resolver)
        ) {
          deducted.add(product._id);
          changed = true;
        }
      }
      if (!changed) break;
    }
    if (deducted.size) {
      await recordAudit(ctx, auth, {
        action: "count.ingredientsDeducted",
        entityTable: "locations",
        entityId: location._id,
        locationId: location._id,
        summary: `Ingredienser trukket fra lageret for ${deducted.size} produkter i minus`,
      });
    }
    return deducted.size;
  },
});

export const adjustLocationStock = mutation({
  args: {
    locationId: v.id("locations"),
    productId: v.id("products"),
    quantity: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.manage");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(ctx, organizationId, args.locationId);
    const product = await ctx.db.get("products", args.productId);
    if (
      !product ||
      product.organizationId !== organizationId ||
      product.status !== "active"
    ) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    const quantity = normalizeStock(args.quantity);
    const stock = await ctx.db
      .query("locationStock")
      .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", location._id)
          .eq("productId", product._id),
      )
      .unique();
    const previous = stock?.quantity ?? 0;
    if (quantity === previous) return null;
    const delta = quantity - previous;
    const count =
      stock?.lastCountedAt === undefined
        ? null
        : await findCountMovement(
            ctx,
            organizationId,
            location._id,
            product._id,
            stock.lastCountedAt,
            stock.lastCountedAt,
          );
    // With no other movement since the product's last Count, the correction fixes
    // that Count: its counted quantity changes, so the svind report shows the
    // corrected Count instead of the correction as svind.
    let fixesCount = count !== null;
    if (count) {
      for await (const row of ctx.db
        .query("stockMovements")
        .withIndex("by_org_location_product_occurredAt", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", location._id)
            .eq("productId", product._id)
            .gte("occurredAt", count.occurredAt),
        )) {
        if (row.kind !== "count" && row.kind !== "correction") {
          fixesCount = false;
          break;
        }
      }
    }
    const factor = !count || !fixesCount
      ? null
      : count.unitId === product.defaultUnitId
        ? 1
        : await toDefaultUnit(ctx, organizationId, product._id, count.unitId, 1);
    if (count && factor) {
      const countDelta = delta / factor;
      await ctx.db.patch("stockMovements", count._id, {
        quantity: normalizeStock(count.quantity + countDelta),
      });
      const countId = count.sourceId as Id<"counts">;
      for await (const item of ctx.db
        .query("countReconciliationItems")
        .withIndex("by_organizationId_and_countId", (q) =>
          q.eq("organizationId", organizationId).eq("countId", countId),
        )) {
        if (item.productId !== product._id) continue;
        await ctx.db.patch("countReconciliationItems", item._id, {
          countedQuantity: normalizeStock(item.countedQuantity + countDelta),
        });
        break;
      }
    }
    // Logged as a correction, which the svind report does not count as a movement.
    await addStock(ctx, organizationId, location._id, product._id, delta, {
      kind: "correction",
      occurredAt: Date.now(),
      sourceId: factor ? count?.sourceId : undefined,
    });
    await recordAudit(ctx, auth, {
      action: "count.stockAdjusted",
      entityTable: "products",
      entityId: product._id,
      locationId: location._id,
      summary: `Lageret for ${product.name} ændret manuelt fra ${previous} til ${quantity}`,
    });
    return null;
  },
});

export const getWasteReportContext = internalQuery({
  args: { countId: v.id("counts") },
  returns: v.object({
    organizationId: v.string(),
    locationId: v.id("locations"),
    locationName: v.string(),
    submittedAt: v.number(),
    rows: v.array(reconciliationRowValidator),
  }),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.export");
    const count = await ctx.db.get("counts", args.countId);
    if (
      !count ||
      count.organizationId !== auth.organizationId ||
      count.status !== "submitted" ||
      !count.submittedAt
    ) {
      throw new ConvexError("Den registrerede Count blev ikke fundet");
    }
    requireLocationAccess(auth, count.locationId);
    const location = await requireLocation(
      ctx,
      auth.organizationId,
      count.locationId,
    );
    const rows = await ctx.db
      .query("countReconciliationItems")
      .withIndex("by_organizationId_and_countId", (q) =>
        q.eq("organizationId", auth.organizationId).eq("countId", count._id),
      )
      .take(MAX_COUNT_ITEMS + 1);
    if (rows.length > MAX_COUNT_ITEMS) {
      throw new ConvexError("Count har for mange produkter");
    }

    return {
      organizationId: auth.organizationId,
      locationId: location._id,
      locationName: location.name,
      submittedAt: count.submittedAt,
      rows: rows.map((row) => ({
        productId: row.productId,
        productName: row.productName,
        defaultUnitName: row.defaultUnitName,
        defaultUnitId: row.defaultUnitId,
        expectedQuantity: row.expectedQuantity,
        countedQuantity: row.countedQuantity,
        expectedSinceAt: row.expectedSinceAt,
        onlinePosStockAccounting: row.onlinePosStockAccounting,
        onlinePosAppliedSalesQuantity: row.onlinePosAppliedSalesQuantity,
      })),
    };
  },
});

export const listLocationStockPage = query({
  args: { locationId: v.id("locations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(locationStockValidator),
  handler: async (ctx, args) => {
    const auth = await requireStockViewer(ctx, "count.stock");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const [, access, result] = await Promise.all([
      requireLocation(ctx, organizationId, args.locationId),
      getLocationProductAccess(ctx, organizationId, args.locationId),
      ctx.db
        .query("products")
        .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId).eq("status", "active"),
        )
        .paginate(catalogPaginationOptions(args.paginationOpts)),
    ]);
    const stocks = await stockByProduct(
      ctx,
      organizationId,
      args.locationId,
      result.page,
    );
    const stockByProductId = new Map(stocks.flatMap((stock) =>
      stock ? [[stock.productId, stock] as const] : [],
    ));
    const products = result.page.filter((product) =>
      locationHasProduct(access, product._id) ||
      (stockByProductId.get(product._id)?.quantity ?? 0) > 0,
    );
    return {
      ...result,
      page: await hydrateLocationStock(
        ctx,
        organizationId,
        args.locationId,
        products,
        stockByProductId,
        access,
      ),
    };
  },
});

export const listLocationStock = query({
  args: { locationId: v.id("locations") },
  returns: v.array(locationStockValidator),
  handler: async (ctx, args) => {
    const auth = await requireStockViewer(ctx, "count.stock");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, organizationId, args.locationId);
    const [allProducts, productAccess, stockRows] = await Promise.all([
      activeProducts(ctx, organizationId),
      getLocationProductAccess(ctx, organizationId, args.locationId),
      ctx.db
        .query("locationStock")
        .withIndex(
          "by_organizationId_and_locationId_and_productId",
          (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("locationId", args.locationId),
        )
        .take(MAX_LOCATION_STOCK_ROWS + 1),
    ]);
    if (stockRows.length > MAX_LOCATION_STOCK_ROWS) {
      throw new ConvexError("Lokationen har for mange lagerlinjer");
    }
    const stockByProductId = new Map<
      Id<"products">,
      Doc<"locationStock">
    >();
    for (const stock of stockRows) {
      if (stockByProductId.has(stock.productId)) {
        throw new ConvexError("Produktets lager findes flere gange");
      }
      stockByProductId.set(stock.productId, stock);
    }
    const products = allProducts.filter(
      (product) =>
        locationHasProduct(productAccess, product._id) ||
        (stockByProductId.get(product._id)?.quantity ?? 0) > 0,
    );
    return await hydrateLocationStock(
      ctx,
      organizationId,
      args.locationId,
      products,
      stockByProductId,
      productAccess,
    );
  },
});

async function hydrateLocationStock(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  products: Doc<"products">[],
  stockByProductId: ReadonlyMap<Id<"products">, Doc<"locationStock">>,
  access: Awaited<ReturnType<typeof getLocationProductAccess>>,
) {
  const [suppliedProducts, unitRows, recipes] = await Promise.all([
    loadInternallySuppliedProducts(ctx, organizationId, locationId),
    productUnitsByProduct(ctx, organizationId, products),
    recipesByProduct(ctx, organizationId, products),
  ]);
  const categoryCache = new Map<
    Id<"categories">,
    Promise<Doc<"categories"> | null>
  >();
  const unitCache = new Map<
    Id<"units">,
    Promise<Doc<"units"> | null>
  >();
  const loadCategory = (categoryId: Id<"categories">) => {
    const cached = categoryCache.get(categoryId);
    if (cached) return cached;
    const pending = ctx.db.get("categories", categoryId);
    categoryCache.set(categoryId, pending);
    return pending;
  };
  const loadUnit = (unitId: Id<"units">) => {
    const cached = unitCache.get(unitId);
    if (cached) return cached;
    const pending = ctx.db.get("units", unitId);
    unitCache.set(unitId, pending);
    return pending;
  };

  return await Promise.all(
    products.map(async (product, productIndex) => {
      const stock = stockByProductId.get(product._id);
      const productUnits = unitRows[productIndex];
      const [category, defaultUnit, imageUrl] = await Promise.all([
        loadCategory(product.categoryId),
        loadUnit(product.defaultUnitId),
        product.imageStorageId
          ? ctx.storage.getUrl(product.imageStorageId)
          : null,
      ]);
      if (!defaultUnit || defaultUnit.organizationId !== organizationId) {
        throw new ConvexError("Produktets standardenhed blev ikke fundet");
      }
      if (productUnits.length > MAX_PRODUCT_UNITS) {
        throw new ConvexError("Produktet har for mange enheder");
      }
      const units = await Promise.all(
        productUnits.map((row) => loadUnit(row.unitId)),
      );
      const hasIngredients =
        recipes[productIndex] && !suppliedProducts.has(product._id);
      return {
        productId: product._id,
        productName: product.name,
        categoryName:
          category?.organizationId === organizationId ? category.name : null,
        imageUrl,
        quantity: stock?.quantity ?? 0,
        defaultUnitName: defaultUnit.name,
        units: productUnits.flatMap((row, index) => {
          const unit = units[index];
          return unit?.organizationId === organizationId
            ? [
                {
                  id: unit._id,
                  name: unit.name,
                  pluralName: unit.pluralName,
                  factorToDefault: row.factorToDefault,
                },
              ]
            : [];
        }),
        lastCountedAt: stock?.lastCountedAt ?? null,
        hasIngredients,
        isSellableRecipe: hasIngredients && product.salesPrice !== undefined,
        isUnused: !locationHasProduct(access, product._id),
        costPrice: product.costPrice ?? null,
      };
    }),
  );
}

const CONSUMPTION_MOVEMENT_KINDS = new Set<Doc<"stockMovements">["kind"]>([
  "sale",
  "waste",
  "staffFood",
  "recipe",
  "invoice",
]);

export const getLocationStockInsights = query({
  args: { locationId: v.id("locations"), now: v.number() },
  returns: stockInsightsValidator,
  handler: async (ctx, args) => {
    const auth = await requireStockViewer(ctx, "count.stock");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    requireNow(args.now);
    await requireLocation(ctx, organizationId, args.locationId);

    const usageFrom = args.now - USAGE_LOOKBACK_DAYS * DAY_MS;

    const [pendingTransfers, pendingOrders, recentMovements] =
      await Promise.all([
        ctx.db
          .query("transfers")
          .withIndex(
            "by_organizationId_toLocationId_receiptStatus_transferredAt",
            (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("toLocationId", args.locationId)
                .eq("receiptStatus", "pending"),
          )
          .take(MAX_PENDING_INCOMING_DOCS + 1),
        ctx.db
          .query("orders")
          .withIndex(
            "by_organizationId_locationId_receiptStatus_createdAt",
            (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", args.locationId)
                .eq("receiptStatus", "pending"),
          )
          .take(MAX_PENDING_INCOMING_DOCS + 1),
        ctx.db
          .query("stockMovements")
          .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("locationId", args.locationId)
              .gte("occurredAt", usageFrom)
              .lte("occurredAt", args.now),
          )
          .take(MAX_USAGE_MOVEMENTS + 1),
      ]);

    let truncated =
      pendingTransfers.length > MAX_PENDING_INCOMING_DOCS ||
      pendingOrders.length > MAX_PENDING_INCOMING_DOCS ||
      recentMovements.length > MAX_USAGE_MOVEMENTS;

    const visibleTransfers = pendingTransfers.slice(
      0,
      MAX_PENDING_INCOMING_DOCS,
    );
    // Internal orders are received via their fulfilling Transfer, so skip them here to avoid double-counting.
    const visibleOrders = pendingOrders
      .slice(0, MAX_PENDING_INCOMING_DOCS)
      .filter((order) => order.fulfillingLocationId === undefined);

    const [transferItemBatches, orderLineBatches] = await Promise.all([
      Promise.all(
        visibleTransfers.map((transfer) =>
          ctx.db
            .query("transferItems")
            .withIndex("by_organizationId_and_transferId", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("transferId", transfer._id),
            )
            .take(MAX_PENDING_INCOMING_LINES + 1),
        ),
      ),
      Promise.all(
        visibleOrders.map((order) =>
          ctx.db
            .query("orderLines")
            .withIndex("by_organizationId_and_orderId", (q) =>
              q.eq("organizationId", organizationId).eq("orderId", order._id),
            )
            .take(MAX_PENDING_INCOMING_LINES + 1),
        ),
      ),
    ]);

    const factorCache = new Map<string, Promise<number | null>>();
    const getUnitFactor = (
      productId: Id<"products">,
      unitId: Id<"units">,
    ) => {
      const key = `${productId}:${unitId}`;
      const cached = factorCache.get(key);
      if (cached) return cached;
      const pending = toDefaultUnit(ctx, organizationId, productId, unitId, 1);
      factorCache.set(key, pending);
      return pending;
    };

    const incomingByProduct = new Map<
      Id<"products">,
      { transferQuantity: number; orderQuantity: number }
    >();
    const addIncoming = (
      productId: Id<"products">,
      kind: "transfer" | "order",
      quantity: number,
    ) => {
      if (!Number.isFinite(quantity) || quantity <= 0) return;
      const entry = incomingByProduct.get(productId) ?? {
        transferQuantity: 0,
        orderQuantity: 0,
      };
      if (kind === "transfer") {
        entry.transferQuantity = normalizeStock(
          entry.transferQuantity + quantity,
        );
      } else {
        entry.orderQuantity = normalizeStock(entry.orderQuantity + quantity);
      }
      incomingByProduct.set(productId, entry);
    };

    for (const items of transferItemBatches) {
      if (items.length > MAX_PENDING_INCOMING_LINES) truncated = true;
      for (const item of items.slice(0, MAX_PENDING_INCOMING_LINES)) {
        if (item.quantity <= 0) continue;
        const factor =
          item.factorToDefault ??
          (await getUnitFactor(item.productId, item.unitId));
        if (factor === null) continue;
        addIncoming(
          item.productId,
          "transfer",
          normalizeStock(item.quantity * factor),
        );
      }
    }

    for (const lines of orderLineBatches) {
      if (lines.length > MAX_PENDING_INCOMING_LINES) truncated = true;
      for (const line of lines.slice(0, MAX_PENDING_INCOMING_LINES)) {
        if (!line.productId || !line.unitId || line.quantity <= 0) continue;
        const factor = await getUnitFactor(line.productId, line.unitId);
        if (factor === null) continue;
        addIncoming(
          line.productId,
          "order",
          normalizeStock(line.quantity * factor),
        );
      }
    }

    const usageTotals = new Map<Id<"products">, number>();
    let earliestConsumptionAt: number | null = null;
    for (const row of recentMovements.slice(0, MAX_USAGE_MOVEMENTS)) {
      if (!CONSUMPTION_MOVEMENT_KINDS.has(row.kind) || row.quantity >= 0) {
        continue;
      }
      if (
        earliestConsumptionAt === null ||
        row.occurredAt < earliestConsumptionAt
      ) {
        earliestConsumptionAt = row.occurredAt;
      }
      const consumed = -row.quantity;
      usageTotals.set(
        row.productId,
        normalizeStock((usageTotals.get(row.productId) ?? 0) + consumed),
      );
    }

    const observedDays =
      earliestConsumptionAt === null
        ? USAGE_LOOKBACK_DAYS
        : Math.max(
            1,
            Math.min(
              USAGE_LOOKBACK_DAYS,
              Math.ceil((args.now - earliestConsumptionAt) / DAY_MS),
            ),
          );

    const incoming = [...incomingByProduct.entries()].map(
      ([productId, entry]) => ({
        productId,
        transferQuantity: entry.transferQuantity,
        orderQuantity: entry.orderQuantity,
        totalQuantity: normalizeStock(
          entry.transferQuantity + entry.orderQuantity,
        ),
      }),
    );

    const dailyUsage = [...usageTotals.entries()]
      .filter(([, total]) => total > 0)
      .map(([productId, total]) => ({
        productId,
        averageDailyUsage: normalizeStock(total / observedDays),
      }));

    return {
      pendingTransferCount: visibleTransfers.length,
      pendingOrderCount: visibleOrders.length,
      incoming,
      dailyUsage,
      truncated,
    };
  },
});

export const listProductStockMovements = query({
  args: {
    locationId: v.id("locations"),
    productId: v.id("products"),
    limit: v.optional(v.number()),
  },
  returns: productStockMovementsValidator,
  handler: async (ctx, args) => {
    const auth = await requireStockViewer(ctx, "count.stock");
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, organizationId, args.locationId);

    const limit = Math.max(
      1,
      Math.min(MAX_PRODUCT_MOVEMENTS, Math.floor(args.limit ?? 50)),
    );

    const [product, stock, productUnits, movements] = await Promise.all([
      ctx.db.get("products", args.productId),
      ctx.db
        .query("locationStock")
        .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId)
            .eq("productId", args.productId),
        )
        .unique(),
      ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", args.productId),
        )
        .take(MAX_PRODUCT_UNITS + 1),
      ctx.db
        .query("stockMovements")
        .withIndex("by_org_location_product_occurredAt", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId)
            .eq("productId", args.productId),
        )
        .order("desc")
        .take(limit + 1),
    ]);

    if (!product || product.organizationId !== organizationId) {
      throw new ConvexError("Produktet blev ikke fundet");
    }

    const [category, defaultUnit] = await Promise.all([
      ctx.db.get("categories", product.categoryId),
      ctx.db.get("units", product.defaultUnitId),
    ]);
    if (!defaultUnit || defaultUnit.organizationId !== organizationId) {
      throw new ConvexError("Produktets standardenhed blev ikke fundet");
    }

    const unitCache = new Map<Id<"units">, Promise<Doc<"units"> | null>>();
    unitCache.set(defaultUnit._id, Promise.resolve(defaultUnit));
    const loadUnit = (unitId: Id<"units">) => {
      const cached = unitCache.get(unitId);
      if (cached) return cached;
      const pending = ctx.db.get("units", unitId);
      unitCache.set(unitId, pending);
      return pending;
    };

    const resolvedUnits = await Promise.all(
      productUnits
        .slice(0, MAX_PRODUCT_UNITS)
        .map(async (row) => {
          const unit = await loadUnit(row.unitId);
          return unit?.organizationId === organizationId
            ? {
                id: unit._id,
                name: unit.name,
                pluralName: unit.pluralName,
                factorToDefault: row.factorToDefault,
              }
            : null;
        }),
    );

    const hasMore = movements.length > limit;
    const visibleMovements = movements.slice(0, limit);
    const lastCountedAt = stock?.lastCountedAt ?? null;

    const hydratedMovements = await Promise.all(
      visibleMovements.map(async (row) => {
        if (row.unitId === product.defaultUnitId) {
          return {
            id: row._id,
            kind: row.kind,
            quantity: row.quantity,
            unitName: defaultUnit.name,
            inDefaultUnit: true,
            occurredAt: row.occurredAt,
            sourceId: row.sourceId ?? null,
            previousCountAt: row.previousCountAt ?? null,
            previousCountQuantity: row.previousCountQuantity ?? null,
            salesDeducted: row.salesDeducted ?? null,
            beforeLastCount:
              lastCountedAt !== null && row.occurredAt < lastCountedAt,
          };
        }
        const converted = await toDefaultUnit(
          ctx,
          organizationId,
          product._id,
          row.unitId,
          row.quantity,
        );
        if (converted !== null) {
          return {
            id: row._id,
            kind: row.kind,
            quantity: converted,
            unitName: defaultUnit.name,
            inDefaultUnit: true,
            occurredAt: row.occurredAt,
            sourceId: row.sourceId ?? null,
            previousCountAt: row.previousCountAt ?? null,
            previousCountQuantity: row.previousCountQuantity ?? null,
            salesDeducted: row.salesDeducted ?? null,
            beforeLastCount:
              lastCountedAt !== null && row.occurredAt < lastCountedAt,
          };
        }
        const rowUnit = await loadUnit(row.unitId);
        return {
          id: row._id,
          kind: row.kind,
          quantity: row.quantity,
          unitName:
            rowUnit?.organizationId === organizationId ? rowUnit.name : "",
          inDefaultUnit: false,
          occurredAt: row.occurredAt,
          sourceId: row.sourceId ?? null,
          previousCountAt: row.previousCountAt ?? null,
          previousCountQuantity: row.previousCountQuantity ?? null,
          salesDeducted: row.salesDeducted ?? null,
          beforeLastCount:
            lastCountedAt !== null && row.occurredAt < lastCountedAt,
        };
      }),
    );

    return {
      productId: product._id,
      productName: product.name,
      categoryName:
        category?.organizationId === organizationId ? category.name : null,
      defaultUnitName: defaultUnit.name,
      units: resolvedUnits.filter((unit) => unit !== null),
      quantity: stock?.quantity ?? 0,
      lastCountedAt,
      costPrice: product.costPrice ?? null,
      movements: hydratedMovements,
      hasMore,
    };
  },
});

export const listCrossLocationStock = query({
  args: {},
  returns: crossLocationStockValidator,
  handler: async (ctx) => {
    const auth = await requireStockViewer(ctx, "count.stock");
    const { organizationId } = auth;

    const [scopedLocations, allProducts] = await Promise.all([
      listScopedLocationOptions(ctx, organizationId, auth.locationScope),
      activeProducts(ctx, organizationId),
    ]);

    const truncatedLocations =
      scopedLocations.length > MAX_CROSS_LOCATION_COLUMNS;
    const locations = scopedLocations.slice(0, MAX_CROSS_LOCATION_COLUMNS);

    const stockByLocation = await Promise.all(
      locations.map(async (location) => {
        const rows = await ctx.db
          .query("locationStock")
          .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("locationId", location.id),
          )
          .take(MAX_LOCATION_STOCK_ROWS + 1);
        const map = new Map<
          Id<"products">,
          { quantity: number; lastCountedAt: number | null }
        >();
        for (const row of rows.slice(0, MAX_LOCATION_STOCK_ROWS)) {
          map.set(row.productId, {
            quantity: row.quantity,
            lastCountedAt: row.lastCountedAt ?? null,
          });
        }
        return map;
      }),
    );

    const categoryCache = new Map<
      Id<"categories">,
      Promise<Doc<"categories"> | null>
    >();
    const unitCache = new Map<Id<"units">, Promise<Doc<"units"> | null>>();
    const loadCategory = (categoryId: Id<"categories">) => {
      const cached = categoryCache.get(categoryId);
      if (cached) return cached;
      const pending = ctx.db.get("categories", categoryId);
      categoryCache.set(categoryId, pending);
      return pending;
    };
    const loadUnit = (unitId: Id<"units">) => {
      const cached = unitCache.get(unitId);
      if (cached) return cached;
      const pending = ctx.db.get("units", unitId);
      unitCache.set(unitId, pending);
      return pending;
    };

    const rows = await Promise.all(
      allProducts.map(async (product) => {
        const [category, defaultUnit, ingredient] = await Promise.all([
          loadCategory(product.categoryId),
          loadUnit(product.defaultUnitId),
          product.salesPrice !== undefined
            ? ctx.db
                .query("productIngredients")
                .withIndex("by_organizationId_and_productId", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("productId", product._id),
                )
                .first()
            : Promise.resolve(null),
        ]);
        if (!defaultUnit || defaultUnit.organizationId !== organizationId) {
          throw new ConvexError("Produktets standardenhed blev ikke fundet");
        }
        let totalQuantity = 0;
        const quantities = locations.map((location, index) => {
          const entry = stockByLocation[index].get(product._id);
          const quantity = entry?.quantity ?? 0;
          totalQuantity = normalizeStock(totalQuantity + quantity);
          return {
            locationId: location.id,
            quantity,
            lastCountedAt: entry?.lastCountedAt ?? null,
          };
        });
        return {
          productId: product._id,
          productName: product.name,
          categoryName:
            category?.organizationId === organizationId ? category.name : null,
          defaultUnitName: defaultUnit.name,
          costPrice: product.costPrice ?? null,
          isSellableRecipe:
            ingredient !== null && product.salesPrice !== undefined,
          quantities,
          totalQuantity,
        };
      }),
    );

    return {
      locations,
      rows,
      truncatedLocations,
    };
  },
});
