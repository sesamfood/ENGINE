import { allowsFractions, orderUnitRule } from "../lib/internal-order-units";
import { getOnlinePosOrganizationSettings } from "./integrations/onlinepos/lib/connections";
import {
  catalogProviders,
  getCatalogLink,
  getCatalogProvider,
  getProductUnitFactor,
  sendsAbCateringOrders,
} from "./integrations/supplierCatalog";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import {
  addDays,
  dateKey,
  DEFAULT_TIME_ZONE,
  inclusiveDateRangeDays,
  parseDateKey,
  zonedStart,
} from "../lib/date";
import {
  MAX_ORDER_QUANTITY,
  ORDER_HISTORY_DAYS,
  orderDate,
  orderHistoryRange,
  shiftOrderDate,
  validForecastSettings,
} from "../lib/ordering-forecast";
import {
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  requireKioskDestination,
  requireLocationAccess,
  requirePermission,
  resolveLocationFilter,
} from "./lib/auth";
import { recordAudit } from "./lib/audit";
import {
  orderChangeReader,
  orderDelivery,
  orderDeliveryValidator,
} from "./lib/orderChanges";
import {
  categoryIdsInSubtree,
  MAX_CATEGORIES_PER_ORGANIZATION,
} from "./lib/categoryHierarchy";
import { requireOtherFeaturesUnlocked } from "./lib/countLock";
import { resolveLocationCurrency } from "./lib/masterData";
import { addStock, normalizeStock } from "./lib/stock";
import { claimStorageForOrganization } from "./lib/storageOwnership";
import schema from "./schema";
import {
  getLocationProductAccess,
  locationHasProduct,
} from "./lib/locationProducts";
import { catalogPaginationOptions, HISTORY_PAGE } from "./lib/productCatalog";
import { resolveTimeZone } from "./lib/timeZone";
import { getForecastOpeningHours } from "./lib/forecastOpeningHours";
import { canOrderFrom, getInternalSupplier } from "./internalOrders";
import {
  DEFAULT_ORDER_DEADLINE_MINUTE,
  MAX_PREP_DAY_CHOICES,
  PREP_DAY_CHOICES,
  openOrderDays,
  planWeekdays,
  weekdayOnOrAfter,
} from "../lib/prep-days";
import {
  forecastSettings,
  forecastSettingsFields,
} from "./lib/orderForecastSettings";
import { createForecastConsumptionResolver } from "./lib/forecastConsumption";
import {
  forecastConditionValidator,
  forecastOpeningDayValidator,
  FORECAST_WEATHER_PROVIDER,
  usesGoogleForecastLocation,
} from "./lib/forecastValidators";
import {
  productUnitsByProduct,
  recipesByProduct,
  stockByProduct,
} from "./lib/rowsByProduct";

async function requireOrdering(ctx: QueryCtx | MutationCtx) {
  return await requirePermission(ctx, "ordering.plan", "ordering.new");
}

// The kiosk page for new orders does not open the history, so the role permission still applies.
async function requireOrderHistory(ctx: QueryCtx) {
  const auth = await requirePermission(ctx, "ordering.plan");
  await requireKioskDestination(ctx, auth, ["ordering.new", "ordering.history"]);
  return auth;
}

/** Lets supplier catalog actions, which have no database access, check the ordering page. */
export const checkOrderingAccess = internalQuery({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await requireOrdering(ctx);
    return null;
  },
});

// Checks a second permission alongside other read-only work, so both auth lookups
// run at once. The permission error wins when both fail.
async function withPermission<T>(
  ctx: QueryCtx | MutationCtx,
  permission: Parameters<typeof requirePermission>[1],
  work: Promise<T>,
  page?: Parameters<typeof requirePermission>[2],
) {
  const [auth, result] = await Promise.allSettled([
    requirePermission(ctx, permission, page),
    work,
  ]);
  if (auth.status === "rejected") throw auth.reason;
  if (result.status === "rejected") throw result.reason;
  return [auth.value, result.value] as const;
}

async function requirePlanner(
  ctx: QueryCtx | MutationCtx,
  locationId: Id<"locations">,
  orderingAuth?: Awaited<ReturnType<typeof requireOrdering>>,
) {
  const auth = orderingAuth ?? (await requireOrdering(ctx));
  requireLocationAccess(auth, locationId);
  const location = await ctx.db.get("locations", locationId);
  if (!location || location.organizationId !== auth.organizationId) {
    throw new ConvexError("Lokationen blev ikke fundet");
  }
  return { ...auth, location };
}

const productValidator = v.object({
  id: v.id("products"),
  name: v.string(),
  imageUrl: v.union(v.string(), v.null()),
  category: v.string(),
  categoryId: v.id("categories"),
  unitId: v.id("units"),
  unitName: v.string(),
  // All units the Produkt can be ordered in, default first. Used by internal orders.
  units: v.array(
    v.object({
      id: v.id("units"),
      name: v.string(),
      factor: v.number(),
      fractions: v.boolean(),
    }),
  ),
  hasIngredients: v.boolean(),
  prepCutoffPercent: v.union(v.number(), v.null()),
  stock: v.union(v.number(), v.null()),
  lastCountedAt: v.union(v.number(), v.null()),
});

export const listProducts = query({
  args: {
    locationId: v.id("locations"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(productValidator),
  handler: async (ctx, args) => {
    const { organizationId, disabledFeatures } = await requirePlanner(
      ctx,
      args.locationId,
    );
    const showStock = !disabledFeatures.has("count");
    const [access, result] = await Promise.all([
      getLocationProductAccess(ctx, organizationId, args.locationId),
      ctx.db
        .query("products")
        .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId).eq("status", "active"),
        )
        .paginate(catalogPaginationOptions(args.paginationOpts)),
    ]);
    const products = result.page.filter((product) =>
      locationHasProduct(access, product._id),
    );
    // Products on a page share a few units and categories.
    const units = new Map<Id<"units">, Promise<Doc<"units"> | null>>();
    const getUnit = (id: Id<"units">) => {
      if (!units.has(id)) units.set(id, ctx.db.get("units", id));
      return units.get(id)!;
    };
    const categories = new Map<Id<"categories">, Promise<Doc<"categories"> | null>>();
    const getCategory = (id: Id<"categories">) => {
      if (!categories.has(id)) categories.set(id, ctx.db.get("categories", id));
      return categories.get(id)!;
    };
    const [recipes, stocks, unitRows] = await Promise.all([
      recipesByProduct(ctx, organizationId, products),
      showStock
        ? stockByProduct(ctx, organizationId, args.locationId, products)
        : [],
      productUnitsByProduct(ctx, organizationId, products),
    ]);
    return {
      ...result,
      page: await Promise.all(
        products.map(async (product, index) => {
          const stock = stocks[index];
          const [unit, category, imageUrl, units] = await Promise.all([
            getUnit(product.defaultUnitId),
            getCategory(product.categoryId),
            product.imageStorageId
              ? ctx.storage.getUrl(product.imageStorageId)
              : null,
            Promise.all(
              unitRows[index]
                .filter((row) => row.unitId !== product.defaultUnitId)
                .map(async (row) => {
                  const item = await getUnit(row.unitId);
                  return item && { ...item, factor: row.factorToDefault };
                }),
            ),
          ]);
          if (!unit || unit.organizationId !== organizationId)
            throw new ConvexError("Produktets enhed blev ikke fundet");
          return {
            id: product._id,
            name: product.name,
            imageUrl,
            category:
              category?.organizationId === organizationId
                ? category.name
                : "Uden kategori",
            categoryId: product.categoryId,
            unitId: unit._id,
            unitName: unit.name,
            units: [{ ...unit, factor: 1 }, ...units].flatMap((item) =>
              item?.organizationId === organizationId
                ? [
                    {
                      id: item._id,
                      name: item.name,
                      factor: item.factor,
                      fractions: allowsFractions(item),
                    },
                  ]
                : [],
            ),
            hasIngredients: recipes[index],
            prepCutoffPercent: product.prepCutoffPercent ?? null,
            stock: stock?.quantity ?? null,
            lastCountedAt: stock?.lastCountedAt ?? null,
          };
        }),
      ),
    };
  },
});

export const getContext = query({
  args: { locationId: v.id("locations"), asOf: v.number() },
  returns: v.object({
    today: v.string(),
    historyFrom: v.string(),
    timeZone: v.string(),
    currency: v.string(),
    historyStartAt: v.number(),
    historyEndAt: v.number(),
    historyRevision: v.string(),
    warning: v.union(v.string(), v.null()),
    openingDays: v.array(forecastOpeningDayValidator),
    environment: v.object({
      conditions: v.array(forecastConditionValidator),
      message: v.string(),
      updatedAt: v.union(v.number(), v.null()),
    }),
  }),
  handler: async (ctx, args) => {
    const { organizationId, location } = await requirePlanner(
      ctx,
      args.locationId,
    );
    if (!Number.isFinite(args.asOf) || Math.abs(args.asOf) > 8e12)
      throw new ConvexError("Datoen er ugyldig");
    const [timeZone, currency, status, integration, connection, forecast] = await Promise.all([
      resolveTimeZone(ctx, organizationId, location),
      resolveLocationCurrency(ctx, organizationId, location),
      ctx.db
        .query("onlinePosStockSyncStatus")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId),
        )
        .unique(),
      getOnlinePosOrganizationSettings(ctx, organizationId),
      ctx.db
        .query("onlinePosLocationIntegrations")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId),
        )
        .unique(),
      ctx.db
        .query("locationForecasts")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId),
        )
        .unique(),
    ]);
    const today = orderDate(args.asOf, timeZone);
    const historyFrom = shiftOrderDate(today, -ORDER_HISTORY_DAYS);
    const usable =
      forecast?.timeZone === timeZone &&
      location.googlePlaceId &&
      usesGoogleForecastLocation(forecast.profile) &&
      forecast.weatherProvider === FORECAST_WEATHER_PROVIDER &&
      forecast.weatherUpdatedAt &&
      args.asOf - forecast.weatherUpdatedAt < 26 * 3_600_000;
    const conditions = usable
      ? forecast.conditions.filter((day) => day.date >= historyFrom)
      : [];
    const openingHours = await getForecastOpeningHours(
      ctx,
      location,
      today,
      historyFrom,
      shiftOrderDate(today, 27),
    );
    const message = !forecast
      ? "Vejr og helligdage er ikke sat op. Aktivér dem under lokationens oplysninger i Administration."
      : !usable
        ? "Vejr og helligdage afventer opdatering. Forslag bruger produkternes ugedagsmønster og åbningstider."
        : "Vejr og helligdage tilpasser hvert produkts forbrug, når der er nok historik. Dage uden vejrudsigt bruger produktets ugedagsmønster og åbningstider.";
    const history = orderHistoryRange(today, timeZone);
    return {
      today,
      historyFrom,
      timeZone,
      currency,
      openingDays: openingHours.days,
      environment: {
        conditions,
        message: [message, forecast?.warning].filter(Boolean).join(" "),
        updatedAt: forecast?.weatherUpdatedAt ?? null,
      },
      historyStartAt: history.from,
      historyEndAt: history.to,
      historyRevision: `${status?.mappingRevision ?? 0}:${status?.recalculation?.completedAt ?? 0}:${status?.unmappedQuantity ?? 0}`,
      warning:
        !integration?.enabled ||
        !integration.stockSyncEnabled ||
        !connection ||
        !status?.syncedThroughAt ||
        status.activationAt !== integration.stockSyncStartedAt
          ? "Forslag kræver synkroniseret salgsforbrug. Du kan stadig planlægge mængder manuelt."
          : status.state !== "idle" ||
              orderDate(status.syncedThroughAt, timeZone) < today
            ? "Forslag er sat på pause, indtil salgsforbruget er synkroniseret. Du kan stadig planlægge mængder manuelt."
            : null,
    };
  },
});

// The forecast only needs each day's total per product.
function dailyTotals<Entry extends { productId: string; unitId: string; date: string; quantity: number }>(
  entries: Entry[],
) {
  const totals = new Map<string, Entry>();
  for (const entry of entries) {
    const key = `${entry.date}:${entry.productId}:${entry.unitId}`;
    const total = totals.get(key);
    if (total) total.quantity += entry.quantity;
    else totals.set(key, { ...entry });
  }
  return [...totals.values()];
}

// Joins the rows of a day into one.
function joinDays<
  Row extends { date: string; entries: Parameters<typeof dailyTotals>[0] },
>(rows: Row[], add: (day: Row, row: Row) => void) {
  const days = new Map<string, Row>();
  for (const row of rows) {
    const day = days.get(row.date);
    if (!day) {
      days.set(row.date, { ...row, entries: [...row.entries] });
      continue;
    }
    day.entries.push(...row.entries);
    add(day, row);
  }
  return [...days.values()].map((day) => ({
    ...day,
    entries: dailyTotals(day.entries) as Row["entries"],
  }));
}

const consumptionValidator = v.object({
  date: v.string(),
  unmappedQuantity: v.number(),
  entries: v.array(
    v.object({
      productId: v.id("products"),
      unitId: v.id("units"),
      quantity: v.number(),
      date: v.string(),
    }),
  ),
});

export const listConsumption = query({
  args: {
    locationId: v.id("locations"),
    from: v.number(),
    to: v.number(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(consumptionValidator),
  handler: async (ctx, args) => {
    const { organizationId, location } = await requirePlanner(ctx, args.locationId);
    if (
      !Number.isFinite(args.from) ||
      !Number.isFinite(args.to) ||
      args.to <= args.from ||
      args.to - args.from > (ORDER_HISTORY_DAYS + 3) * 86_400_000
    ) {
      throw new ConvexError("Vælg højst 90 dages forbrugshistorik");
    }
    const [timeZone, result] = await Promise.all([
      resolveTimeZone(ctx, organizationId, location),
      ctx.db
        .query("salesStockApplications")
        .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId)
            .gte("dayStart", args.from)
            .lt("dayStart", args.to),
        )
        .paginate(
          catalogPaginationOptions(
            args.paginationOpts,
            HISTORY_PAGE.size,
            HISTORY_PAGE.bytes,
          ),
        ),
    ]);
    // Sales entries already contain the recipe used when the sale was synced.
    const resolve = createForecastConsumptionResolver(ctx, organizationId, {
      expandRecipes: false,
    });
    // Warm the resolver's caches once per product and unit, in parallel.
    const pairs = new Map(
      result.page.flatMap((row) =>
        row.entries.map((entry) => [
          `${entry.productId}:${entry.unitId}`,
          entry,
        ] as const),
      ),
    );
    await Promise.all(
      [...pairs.values()].map((entry) =>
        resolve(entry.productId, entry.unitId, 0),
      ),
    );
    const page = [];
    for (const row of result.page) {
      if (row.fingerprint === "") continue;
      let unmappedQuantity = row.unmappedQuantity;
      const entries = [];
      for (const entry of row.entries) {
        const converted = await resolve(
          entry.productId,
          entry.unitId,
          entry.quantity,
        );
        if (converted === null) {
          unmappedQuantity += Math.abs(entry.quantity);
          continue;
        }
        entries.push(
          ...converted.map((value) => ({
            ...value,
            date: orderDate(entry.occurredAt, timeZone),
          })),
        );
      }
      page.push({
        date: orderDate(row.dayStart, timeZone),
        unmappedQuantity,
        entries,
      });
    }
    return {
      ...result,
      page: joinDays(page, (day, row) => {
        day.unmappedQuantity += row.unmappedQuantity;
      }),
    };
  },
});

export const listOperationalConsumption = query({
  args: {
    locationId: v.id("locations"),
    from: v.number(),
    to: v.number(),
    source: v.union(v.literal("staffFood"), v.literal("waste")),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    v.object({
      date: v.string(),
      unresolvedCount: v.number(),
      entries: v.array(
        v.object({
          productId: v.id("products"),
          unitId: v.id("units"),
          quantity: v.number(),
          date: v.string(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const { organizationId, location } = await requirePlanner(ctx, args.locationId);
    if (
      !Number.isFinite(args.from) ||
      !Number.isFinite(args.to) ||
      args.to <= args.from ||
      args.to - args.from > (ORDER_HISTORY_DAYS + 3) * 86_400_000
    )
      throw new ConvexError("Vælg højst 90 dages forbrugshistorik");
    const pagination = catalogPaginationOptions(
      args.paginationOpts,
      HISTORY_PAGE.size,
      HISTORY_PAGE.bytes,
    );
    const [timeZone, result] = await Promise.all([
      resolveTimeZone(ctx, organizationId, location),
      args.source === "staffFood"
        ? ctx.db
            .query("staffFoodRegistrations")
            .withIndex(
              "by_organizationId_and_locationId_and_registeredAt",
              (q) =>
                q
                  .eq("organizationId", organizationId)
                  .eq("locationId", args.locationId)
                  .gte("registeredAt", args.from)
                  .lt("registeredAt", args.to),
            )
            .paginate(pagination)
        : ctx.db
            .query("wasteRegistrations")
            .withIndex("by_org_location_status_time", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", args.locationId)
                .eq("status", "active")
                .gte("registeredAt", args.from)
                .lt("registeredAt", args.to),
            )
            .paginate(pagination),
    ]);
    const resolve = createForecastConsumptionResolver(ctx, organizationId, {
      locationId: args.locationId,
    });
    // Warm the resolver's caches once per product and unit, in parallel.
    const pairs = new Map(
      result.page.map((row) => [`${row.productId}:${row.defaultUnitId}`, row]),
    );
    await Promise.all(
      [...pairs.values()].map((row) =>
        resolve(row.productId, row.defaultUnitId, 0),
      ),
    );
    const page = [];
    for (const row of result.page) {
      if (row.status !== "active") continue;
      const date =
        "workDate" in row
          ? row.workDate
          : orderDate(row.registeredAt, timeZone);
      const entries = await resolve(
        row.productId,
        row.defaultUnitId,
        row.defaultQuantity,
      );
      page.push({
        date,
        unresolvedCount: entries === null ? 1 : 0,
        entries: (entries ?? []).map((entry) => ({ ...entry, date })),
      });
    }
    return {
      ...result,
      page: joinDays(page, (day, row) => {
        day.unresolvedCount += row.unresolvedCount;
      }),
    };
  },
});

const MAX_COMMENT_LENGTH = 500;
const MAX_STORE_NAME_LENGTH = 120;
const MAX_SUPERMARKET_LINES = 200;
const MAX_PRICE_MINOR = 1_000_000_000;
const MAX_RECEIPT_PHOTO_SIZE = 10 * 1024 * 1024;
const RECEIPT_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);
const MAX_WINDOW_ORDERS = 500;

export const orderInputValidator = v.object({
  locationId: v.id("locations"),
  supplierId: v.optional(v.id("suppliers")),
  // Internal orders name the location that fulfils them with a Transfer.
  fulfillingLocationId: v.optional(v.id("locations")),
  // Catalog items without a linked product, ordered in whole packs.
  catalogLines: v.optional(
    v.array(
      v.object({
        productNumber: v.string(),
        productName: v.string(),
        quantity: v.number(),
      }),
    ),
  ),
  lines: v.array(
    v.object({
      productId: v.id("products"),
      unitId: v.id("units"),
      quantity: v.number(),
    }),
  ),
});

const orderRowValidator = schema
  .doc("orderLines")
  .pick(
    "productId",
    "productName",
    "unitId",
    "unitName",
    "quantity",
    "supplierProductNumber",
    "linePriceMinor",
  );
const historySummaryValidator = schema
  .doc("orders")
  .pick(
    "_id",
    "locationName",
    "createdAt",
    "createdByName",
    "fromDate",
    "toDate",
    "bufferPercent",
    "itemCount",
    "supplierName",
    "email",
    "supplierOrder",
    "fulfillingLocationId",
    "fulfillmentStatus",
    "planDate",
    "comment",
    "orderType",
    "storeName",
    "purchasedAt",
    "totalPriceMinor",
    "currency",
    "addedToStock",
  );
const historyDetailValidator = historySummaryValidator.extend({
  locationId: v.id("locations"),
  receiptUrl: v.union(v.string(), v.null()),
  rows: v.array(orderRowValidator),
  // What was sent and received. Null until a Transfer or receipt exists.
  delivery: orderDeliveryValidator,
});

async function requireInternalSupplier(
  ctx: QueryCtx | MutationCtx,
  auth: Awaited<ReturnType<typeof requirePlanner>>,
  fulfillingLocationId: Id<"locations">,
) {
  const [supplier, location] = await Promise.all([
    getInternalSupplier(ctx, auth.organizationId, fulfillingLocationId),
    ctx.db.get("locations", fulfillingLocationId),
  ]);
  if (
    !supplier ||
    !canOrderFrom(supplier, auth.location._id) ||
    location?.organizationId !== auth.organizationId
  ) {
    throw new ConvexError(
      "Lokationen kan ikke længere bestille internt herfra. Opdatér siden.",
    );
  }
  return {
    location,
    productIds: new Set(supplier.productIds),
    unitEnabled: orderUnitRule(supplier),
    orderWindows: supplier.orderWindowWeekdays ?? [],
    deadlineMinute:
      supplier.orderDeadlineMinute ?? DEFAULT_ORDER_DEADLINE_MINUTE,
    allowExtraOrders: supplier.allowExtraOrders !== false,
    planDayChoices: supplier.planDayChoices ?? PREP_DAY_CHOICES,
  };
}

// Suppliers with order windows can require every order to be for a Prepplan day.
function requireExtraOrderAllowed(supplier: {
  orderWindows: number[];
  allowExtraOrders: boolean;
}) {
  if (supplier.orderWindows.length && !supplier.allowExtraOrders) {
    throw new ConvexError("Vælg en intern levering for bestillingen");
  }
}

// An internal order's Prepplan day must be one of the next order days
// before its deadline. A saved day can be kept.
async function requirePlanDate(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  orderWindows: number[],
  deadlineMinute: number,
  planDayChoices: number,
  planDate: string,
  saved?: string,
) {
  if (planDate === saved) return planDate;
  const timeZone = await resolveTimeZone(ctx, organizationId, locationId);
  const now = Date.now();
  const openDays = openOrderDays({
    now,
    today: dateKey(now, timeZone),
    timeZone,
    orderWindows,
    deadlineMinute,
    count: planDayChoices,
  });
  if (!openDays.includes(planDate)) {
    throw new ConvexError(
      "Bestillingsfristen er overskredet, eller dagen kan ikke vælges. Vælg en anden intern levering.",
    );
  }
  return planDate;
}

async function findInternalWindowOrder(
  ctx: QueryCtx,
  args: {
    organizationId: string;
    locationId: Id<"locations">;
    fulfillingLocationId: Id<"locations">;
    planDate: string;
    excludeOrderId?: Id<"orders">;
  },
) {
  const orders = await ctx.db
    .query("orders")
    .withIndex("by_org_fulfillingLocation_planDate", (q) =>
      q
        .eq("organizationId", args.organizationId)
        .eq("fulfillingLocationId", args.fulfillingLocationId)
        .eq("planDate", args.planDate),
    )
    .take(MAX_WINDOW_ORDERS);
  return (
    orders.find(
      (order) =>
        order.locationId === args.locationId &&
        order.fulfillmentStatus !== "cancelled" &&
        order._id !== args.excludeOrderId,
    ) ?? null
  );
}

async function requireNoInternalWindowOrder(
  ctx: MutationCtx,
  args: {
    organizationId: string;
    locationId: Id<"locations">;
    fulfillingLocationId: Id<"locations">;
    planDate: string;
    excludeOrderId?: Id<"orders">;
  },
) {
  const existing = await findInternalWindowOrder(ctx, args);
  if (!existing) return;
  throw new ConvexError(
    existing.fulfillmentStatus === "open"
      ? "Der findes allerede en bestilling for dette bestillingsvindue. Redigér den eksisterende bestilling i stedet."
      : "Der findes allerede en bestilling for dette bestillingsvindue.",
  );
}

export const listInternalWindowOrders = query({
  args: {
    locationId: v.id("locations"),
    fulfillingLocationId: v.id("locations"),
    planDates: v.array(v.string()),
  },
  returns: v.array(
    v.object({
      id: v.id("orders"),
      planDate: v.string(),
      fulfillmentStatus: v.union(v.literal("open"), v.literal("transferred")),
      createdAt: v.number(),
      createdByName: v.string(),
      itemCount: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const auth = await requirePlanner(ctx, args.locationId);
    const dates = [...new Set(args.planDates)].slice(
      0,
      MAX_PREP_DAY_CHOICES + 2,
    );
    const matches = await Promise.all(
      dates.map((planDate) =>
        findInternalWindowOrder(ctx, {
          organizationId: auth.organizationId,
          locationId: args.locationId,
          fulfillingLocationId: args.fulfillingLocationId,
          planDate,
        }),
      ),
    );
    return matches.flatMap((order) =>
      order?.planDate &&
      (order.fulfillmentStatus === "open" ||
        order.fulfillmentStatus === "transferred")
        ? [
            {
              id: order._id,
              planDate: order.planDate,
              fulfillmentStatus: order.fulfillmentStatus,
              createdAt: order.createdAt,
              createdByName: order.createdByName,
              itemCount: order.itemCount,
            },
          ]
        : [],
    );
  },
});

const MAX_INTERNAL_ORDERS = 200;
const MAX_INTERNAL_ORDER_DAYS = 31;

// Internal orders for a period, across suppliers and the ordering locations the caller can access.
export const listInternalOrders = query({
  args: {
    // Match the order day itself, or the supplier's delivery day for it.
    dateField: v.union(v.literal("planDate"), v.literal("deliveryDate")),
    fromDate: v.string(),
    toDate: v.string(),
    locationId: v.optional(v.id("locations")),
    fulfillingLocationId: v.optional(v.id("locations")),
  },
  returns: v.object({
    orders: v.array(
      v.object({
        id: v.id("orders"),
        locationId: v.id("locations"),
        locationName: v.string(),
        fulfillingLocationId: v.id("locations"),
        fulfillingLocationName: v.string(),
        planDate: v.string(),
        deliveryDate: v.string(),
        fulfillmentStatus: v.union(
          v.literal("open"),
          v.literal("transferred"),
          v.literal("cancelled"),
        ),
        createdAt: v.number(),
        createdByName: v.string(),
        itemCount: v.number(),
        comment: v.union(v.string(), v.null()),
      }),
    ),
    // False when orders from other locations may exist outside the caller's access.
    coversAllLocations: v.boolean(),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireOrderHistory(ctx);
    const { organizationId } = auth;
    const filter = resolveLocationFilter(auth, args.locationId);
    const days = inclusiveDateRangeDays(args.fromDate, args.toDate);
    if (!(days >= 1 && days <= MAX_INTERNAL_ORDER_DAYS)) {
      throw new ConvexError(
        `Vælg en periode på højst ${MAX_INTERNAL_ORDER_DAYS} dage`,
      );
    }
    const suppliers = await ctx.db
      .query("internalSuppliers")
      .withIndex("by_organizationId_and_locationId", (q) => {
        const byOrganization = q.eq("organizationId", organizationId);
        return args.fulfillingLocationId
          ? byOrganization.eq("locationId", args.fulfillingLocationId)
          : byOrganization;
      })
      .take(200);
    // Delivery is at most six days after the order day.
    const fromPlanDate =
      args.dateField === "deliveryDate"
        ? addDays(args.fromDate, -6)
        : args.fromDate;
    const pages = await Promise.all(
      suppliers.map(async (supplier) => {
        const [rows, location] = await Promise.all([
          ctx.db
            .query("orders")
            .withIndex("by_org_fulfillingLocation_planDate", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("fulfillingLocationId", supplier.locationId)
                .gte("planDate", fromPlanDate)
                .lte("planDate", args.toDate),
            )
            .take(MAX_WINDOW_ORDERS + 1),
          ctx.db.get("locations", supplier.locationId),
        ]);
        const { deliveryWeekdays } = planWeekdays(supplier);
        return {
          truncated: rows.length > MAX_WINDOW_ORDERS,
          orders: rows.slice(0, MAX_WINDOW_ORDERS).flatMap((order) => {
            const visible =
              filter === "all" ||
              ("locationId" in filter
                ? filter.locationId === order.locationId
                : filter.locationIds.includes(order.locationId));
            if (!visible || !order.planDate || !order.fulfillmentStatus)
              return [];
            const deliveryDate = weekdayOnOrAfter(
              order.planDate,
              deliveryWeekdays,
            );
            const date =
              args.dateField === "deliveryDate" ? deliveryDate : order.planDate;
            if (date < args.fromDate || date > args.toDate) return [];
            return [
              {
                id: order._id,
                locationId: order.locationId,
                locationName: order.locationName,
                fulfillingLocationId: supplier.locationId,
                fulfillingLocationName:
                  location?.name ?? order.supplierName ?? "Ukendt lokation",
                planDate: order.planDate,
                deliveryDate,
                fulfillmentStatus: order.fulfillmentStatus,
                createdAt: order.createdAt,
                createdByName: order.createdByName,
                itemCount: order.itemCount,
                comment: order.comment ?? null,
              },
            ];
          }),
        };
      }),
    );
    const orders = pages
      .flatMap((page) => page.orders)
      .sort(
        (a, b) =>
          a.planDate.localeCompare(b.planDate) || a.createdAt - b.createdAt,
      );
    return {
      orders: orders.slice(0, MAX_INTERNAL_ORDERS),
      coversAllLocations: resolveLocationFilter(auth) === "all",
      truncated:
        orders.length > MAX_INTERNAL_ORDERS ||
        pages.some((page) => page.truncated),
    };
  },
});

export const listInternalSuppliers = query({
  args: { locationId: v.id("locations") },
  returns: v.array(
    v.object({
      locationId: v.id("locations"),
      name: v.string(),
      productIds: v.array(v.id("products")),
      disabledUnitIds: v.array(v.id("units")),
      unitOverrides: v.array(
        v.object({
          productId: v.id("products"),
          unitId: v.id("units"),
          enabled: v.boolean(),
        }),
      ),
      orderWindowWeekdays: v.array(v.number()),
      orderDeadlineMinute: v.number(),
      deliveryWeekdays: v.array(v.number()),
      allowExtraOrders: v.boolean(),
      planDayChoices: v.number(),
      // Listed last on the order form.
      bottomCategories: v.array(
        v.object({
          id: v.id("categories"),
          name: v.string(),
          // The category and its subcategories.
          categoryIds: v.array(v.id("categories")),
        }),
      ),
      ...forecastSettingsFields,
    }),
  ),
  handler: async (ctx, args) => {
    const auth = await requirePlanner(ctx, args.locationId);
    const suppliers = await ctx.db
      .query("internalSuppliers")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", auth.organizationId),
      )
      .take(200);
    const allowed = suppliers.filter((supplier) =>
      canOrderFrom(supplier, args.locationId),
    );
    const [locations, categories] = await Promise.all([
      Promise.all(
        allowed.map((supplier) => ctx.db.get("locations", supplier.locationId)),
      ),
      allowed.some((supplier) => supplier.bottomCategoryIds?.length)
        ? ctx.db
            .query("categories")
            .withIndex("by_organizationId_and_normalizedName", (q) =>
              q.eq("organizationId", auth.organizationId),
            )
            .take(MAX_CATEGORIES_PER_ORGANIZATION)
        : [],
    ]);
    const hierarchy = categories.map((category) => ({
      id: category._id,
      parentCategoryId: category.parentCategoryId ?? null,
    }));
    return allowed.flatMap((supplier, index) => {
      const location = locations[index];
      return location?.organizationId === auth.organizationId
        ? [
            {
              locationId: supplier.locationId,
              name: location.name,
              productIds: supplier.productIds,
              disabledUnitIds: supplier.disabledUnitIds ?? [],
              unitOverrides: supplier.unitOverrides ?? [],
              orderWindowWeekdays: supplier.orderWindowWeekdays ?? [],
              orderDeadlineMinute:
                supplier.orderDeadlineMinute ?? DEFAULT_ORDER_DEADLINE_MINUTE,
              deliveryWeekdays: planWeekdays(supplier).deliveryWeekdays,
              allowExtraOrders: supplier.allowExtraOrders !== false,
              planDayChoices: supplier.planDayChoices ?? PREP_DAY_CHOICES,
              // Deleted categories drop out.
              bottomCategories: (supplier.bottomCategoryIds ?? []).flatMap(
                (id) => {
                  const category = categories.find((item) => item._id === id);
                  return category
                    ? [
                        {
                          id,
                          name: category.name,
                          categoryIds: [...categoryIdsInSubtree(hierarchy, id)],
                        },
                      ]
                    : [];
                },
              ),
              ...forecastSettings(supplier),
            },
          ]
        : [];
    });
  },
});

// The unit each Produkt was last ordered in on the location's recent internal orders.
export const listRecentInternalUnits = query({
  args: { locationId: v.id("locations") },
  returns: v.array(
    v.object({ productId: v.id("products"), unitId: v.id("units") }),
  ),
  handler: async (ctx, args) => {
    const { organizationId } = await requirePlanner(ctx, args.locationId);
    const orders = (
      await ctx.db
        .query("orders")
        .withIndex("by_organizationId_and_locationId_and_createdAt", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId),
        )
        .order("desc")
        .take(50)
    )
      .filter((order) => order.fulfillingLocationId)
      .slice(0, 10);
    const lines = await Promise.all(
      orders.map((order) =>
        ctx.db
          .query("orderLines")
          .withIndex("by_organizationId_and_orderId", (q) =>
            q.eq("organizationId", organizationId).eq("orderId", order._id),
          )
          .take(200),
      ),
    );
    const units = new Map<Id<"products">, Id<"units">>();
    for (const line of lines.flat()) {
      if (line.productId && line.unitId && !units.has(line.productId)) {
        units.set(line.productId, line.unitId);
      }
    }
    return [...units].map(([productId, unitId]) => ({ productId, unitId }));
  },
});

async function prepareOrder(
  ctx: QueryCtx | MutationCtx,
  args: Infer<typeof orderInputValidator>,
  orderingAuth?: Awaited<ReturnType<typeof requireOrdering>>,
) {
  const auth = await requirePlanner(ctx, args.locationId, orderingAuth);
  const { organizationId } = auth;
  const catalogLines = args.catalogLines ?? [];
  const lineCount = args.lines.length + catalogLines.length;
  const internalSupplier = args.fulfillingLocationId
    ? await requireInternalSupplier(ctx, auth, args.fulfillingLocationId)
    : null;
  if (internalSupplier && (args.supplierId || catalogLines.length)) {
    throw new ConvexError("Vælg enten en leverandør eller en lokation");
  }
  // Internal orders become one Transfer, which has a lower line limit.
  if (internalSupplier && lineCount > 200) {
    throw new ConvexError(
      "Vælg højst 200 produktlinjer i en intern bestilling",
    );
  }
  // Internal orders may list a Produkt once per unit.
  if (
    lineCount === 0 ||
    lineCount > 500 ||
    new Set(args.lines.map((line) => `${line.productId}:${line.unitId}`))
      .size !== args.lines.length
  ) {
    throw new ConvexError("Vælg mellem 1 og 500 forskellige produkter");
  }
  const access = await getLocationProductAccess(
    ctx,
    organizationId,
    args.locationId,
  );
  const supplier = args.supplierId
    ? await ctx.db.get("suppliers", args.supplierId)
    : null;
  if (args.supplierId && supplier?.organizationId !== organizationId) {
    throw new ConvexError("Leverandøren blev ikke fundet. Opdatér siden.");
  }
  const catalogProvider = supplier
    ? await getCatalogProvider(ctx, organizationId, supplier._id)
    : null;
  const catalogSupplier = catalogProvider !== null;
  const rows: Infer<typeof orderRowValidator>[] = await Promise.all(
    args.lines.map(async (line) => {
      if (
        !Number.isFinite(line.quantity) ||
        line.quantity <= 0 ||
        line.quantity > MAX_ORDER_QUANTITY ||
        Number(line.quantity.toFixed(6)) !== line.quantity
      ) {
        throw new ConvexError("Bestillingsmængden er ugyldig");
      }
      const product = await ctx.db.get("products", line.productId);
      if (
        !product ||
        product.organizationId !== organizationId ||
        product.status !== "active" ||
        !locationHasProduct(access, product._id)
      ) {
        throw new ConvexError(
          "Et produkt er ikke længere tilgængeligt på lokationen. Opdatér planen.",
        );
      }
      if (internalSupplier && !internalSupplier.productIds.has(product._id)) {
        throw new ConvexError(
          `${product.name} kan ikke længere bestilles hos ${internalSupplier.location.name}. Opdatér planen.`,
        );
      }
      if (
        internalSupplier &&
        (!internalSupplier.unitEnabled(product._id, line.unitId) ||
          (await getProductUnitFactor(ctx, product, line.unitId)) === null)
      ) {
        throw new ConvexError(
          `${product.name} kan ikke bestilles i den valgte enhed. Opdatér planen.`,
        );
      }
      // Catalog suppliers use the linked unit, internal orders any unit, others the default unit.
      const link = catalogProvider
        ? await getCatalogLink(ctx, catalogProvider, organizationId, product._id)
        : null;
      const unitId = internalSupplier
        ? line.unitId
        : (link?.unitId ?? product.defaultUnitId);
      if (
        (catalogSupplier && !link) ||
        line.unitId !== unitId ||
        (link && (await getProductUnitFactor(ctx, product, unitId)) === null)
      ) {
        throw new ConvexError(
          "Et produkt er ikke længere koblet til leverandøren. Opdatér planen.",
        );
      }
      if (link && !Number.isInteger(line.quantity)) {
        throw new ConvexError("Bestil hele pakker hos leverandøren");
      }
      const unit = await ctx.db.get("units", unitId);
      if (!unit || unit.organizationId !== organizationId)
        throw new ConvexError("Produktets enhed blev ikke fundet");
      if (
        internalSupplier &&
        !Number.isInteger(line.quantity) &&
        !allowsFractions(unit)
      ) {
        throw new ConvexError(
          `Brug hele tal for ${product.name} i ${unit.name}`,
        );
      }
      return {
        productId: product._id,
        productName: product.name,
        unitId: unit._id,
        unitName: unit.name,
        quantity: line.quantity,
        ...(link ? { supplierProductNumber: link.productNumber } : {}),
      };
    }),
  );
  if (catalogLines.length && !catalogProvider) {
    throw new ConvexError("Leverandøren har intet katalog. Opdatér planen.");
  }
  for (const line of catalogLines) {
    const productNumber = line.productNumber.trim();
    const productName = line.productName.trim().slice(0, 300);
    if (
      !catalogProvider ||
      !catalogProviders[catalogProvider].productNumber.test(productNumber) ||
      !productName ||
      !Number.isInteger(line.quantity) ||
      line.quantity <= 0 ||
      line.quantity > MAX_ORDER_QUANTITY
    ) {
      throw new ConvexError("En katalogvare er ugyldig. Opdatér planen.");
    }
    rows.push({
      productName,
      unitName: "Pakke",
      quantity: line.quantity,
      supplierProductNumber: productNumber,
    });
  }
  const numbers = rows.flatMap((row) =>
    row.supplierProductNumber ? [row.supplierProductNumber] : [],
  );
  if (new Set(numbers).size !== numbers.length) {
    throw new ConvexError("En vare er med flere gange. Opdatér planen.");
  }
  return {
    auth,
    supplier,
    supplierName: supplier?.name ?? internalSupplier?.location.name,
    fulfillingLocationId: internalSupplier?.location._id,
    orderWindows: internalSupplier?.orderWindows ?? [],
    deadlineMinute:
      internalSupplier?.deadlineMinute ?? DEFAULT_ORDER_DEADLINE_MINUTE,
    allowExtraOrders: internalSupplier?.allowExtraOrders ?? true,
    planDayChoices: internalSupplier?.planDayChoices ?? PREP_DAY_CHOICES,
    catalogProvider,
    rows,
  };
}

export const prepareExport = query({
  args: orderInputValidator.fields,
  returns: v.object({
    locationName: v.string(),
    supplierName: v.optional(v.string()),
    rows: v.array(orderRowValidator),
  }),
  handler: async (ctx, args) => {
    const [, { auth, supplierName, rows }] = await withPermission(
      ctx,
      "ordering.export",
      prepareOrder(ctx, args),
    );
    return {
      locationName: auth.location.name,
      ...(supplierName ? { supplierName } : {}),
      rows,
    };
  },
});

/** The lines of an AB Catering order, for checking it with AB before it is placed. */
export const prepareAbCateringOrder = internalQuery({
  args: orderInputValidator.fields,
  returns: v.object({
    organizationId: v.string(),
    lines: v.array(orderRowValidator.pick("supplierProductNumber", "quantity")),
  }),
  handler: async (ctx, args) => {
    const [, { auth, catalogProvider, rows }] = await withPermission(
      ctx,
      "ordering.place",
      prepareOrder(ctx, args),
      "ordering.new",
    );
    if (
      catalogProvider !== "abcatering" ||
      !(await sendsAbCateringOrders(ctx, auth.organizationId))
    ) {
      throw new ConvexError("Bestillingen sendes ikke til AB Catering");
    }
    return {
      organizationId: auth.organizationId,
      lines: rows.map(({ supplierProductNumber, quantity }) => ({
        supplierProductNumber,
        quantity,
      })),
    };
  },
});

function historySummary(order: Doc<"orders">) {
  return {
    _id: order._id,
    locationName: order.locationName,
    createdAt: order.createdAt,
    createdByName: order.createdByName,
    fromDate: order.fromDate,
    toDate: order.toDate,
    bufferPercent: order.bufferPercent,
    itemCount: order.itemCount,
    supplierName: order.supplierName,
    email: order.email,
    supplierOrder: order.supplierOrder,
    fulfillingLocationId: order.fulfillingLocationId,
    fulfillmentStatus: order.fulfillmentStatus,
    planDate: order.planDate,
    comment: order.comment,
    orderType: order.orderType,
    storeName: order.storeName,
    purchasedAt: order.purchasedAt,
    totalPriceMinor: order.totalPriceMinor,
    currency: order.currency,
    addedToStock: order.addedToStock,
  };
}

export function requireDeliveryDate(value: string | undefined) {
  const today = dateKey(Date.now(), DEFAULT_TIME_ZONE);
  try {
    if (value && parseDateKey(value) && value >= today) {
      return value;
    }
  } catch {
    // Falls through to the error below.
  }
  throw new ConvexError("Vælg en leveringsdato fra i dag og frem");
}

function orderComment(comment: string | undefined) {
  const trimmed = comment?.trim();
  if (trimmed && trimmed.length > MAX_COMMENT_LENGTH) {
    throw new ConvexError(
      `Kommentaren må højst være ${MAX_COMMENT_LENGTH} tegn`,
    );
  }
  return trimmed || undefined;
}

export const placeOrder = mutation({
  args: orderInputValidator.extend({
    fromDate: v.string(),
    coverageDays: v.number(),
    bufferPercent: v.number(),
    sendEmail: v.optional(v.boolean()),
    comment: v.optional(v.string()),
    // Internal orders only. Missing means an extra order outside the Prepplan.
    planDate: v.optional(v.string()),
    // AB Catering orders only.
    deliveryDate: v.optional(v.string()),
    acceptedWarnings: v.optional(v.array(v.string())),
  }).fields,
  returns: v.id("orders"),
  handler: async (ctx, args) => {
    const [
      ,
      {
        auth,
        supplier,
        supplierName,
        fulfillingLocationId,
        orderWindows,
        deadlineMinute,
        allowExtraOrders,
        planDayChoices,
        catalogProvider,
        rows,
      },
    ] = await withPermission(
      ctx,
      "ordering.place",
      prepareOrder(ctx, args),
      "ordering.new",
    );
    if (fulfillingLocationId && args.planDate === undefined) {
      requireExtraOrderAllowed({ orderWindows, allowExtraOrders });
    }
    const planDate =
      fulfillingLocationId && args.planDate !== undefined
        ? await requirePlanDate(
            ctx,
            auth.organizationId,
            args.locationId,
            orderWindows,
            deadlineMinute,
            planDayChoices,
            args.planDate,
          )
        : undefined;
    if (fulfillingLocationId && planDate) {
      await requireNoInternalWindowOrder(ctx, {
        organizationId: auth.organizationId,
        locationId: args.locationId,
        fulfillingLocationId,
        planDate,
      });
    }
    // AB Catering orders go to its API instead of by e-mail, unless turned off.
    const sendsToApi =
      catalogProvider === "abcatering" &&
      (await sendsAbCateringOrders(ctx, auth.organizationId));
    if (args.sendEmail && !sendsToApi && !supplier?.email) {
      throw new ConvexError("Leverandøren har ingen e-mailadresse");
    }
    if (!validForecastSettings(args.coverageDays, args.bufferPercent)) {
      throw new ConvexError("Dækning eller buffer er ugyldig");
    }
    try {
      parseDateKey(args.fromDate);
    } catch {
      throw new ConvexError("Datoen er ugyldig");
    }
    // The dialog checked the order with AB; sending turned off since then.
    if (args.deliveryDate !== undefined && !sendsToApi) {
      throw new ConvexError(
        "Bestillingen sendes ikke længere til AB Catering. Opdatér siden og prøv igen",
      );
    }
    const deliveryDate = sendsToApi
      ? requireDeliveryDate(args.deliveryDate)
      : undefined;
    const email =
      !sendsToApi && args.sendEmail && supplier?.email
        ? { to: supplier.email, status: "pending" as const }
        : undefined;
    const order = {
      organizationId: auth.organizationId,
      locationId: args.locationId,
      locationName: auth.location.name,
      createdAt: Date.now(),
      createdBy: auth.userIdentifier,
      createdByName: auth.userName,
      fromDate: args.fromDate,
      toDate: shiftOrderDate(args.fromDate, args.coverageDays - 1),
      bufferPercent: args.bufferPercent,
      itemCount: rows.length,
      ...(supplier ? { supplierId: supplier._id } : {}),
      ...(supplierName ? { supplierName } : {}),
      ...(fulfillingLocationId
        ? {
            fulfillingLocationId,
            fulfillmentStatus: "open" as const,
            comment: orderComment(args.comment),
            ...(planDate ? { planDate } : {}),
          }
        : {}),
      ...(sendsToApi
        ? {
            supplierOrder: {
              provider: "abcatering" as const,
              status: "pending" as const,
              deliveryDate,
              acceptedWarnings: [
                ...new Set(
                  (args.acceptedWarnings ?? [])
                    .map((key) => key.trim())
                    .filter((key) => key && key.length <= 64),
                ),
              ].slice(0, 20),
            },
          }
        : {}),
      ...(email ? { email } : {}),
      // Only product lines can be received into stock. Internal orders are
      // received through their Transfer instead.
      ...(!fulfillingLocationId && rows.some((row) => row.productId)
        ? { receiptStatus: "pending" as const }
        : {}),
    };
    const orderId = await ctx.db.insert("orders", order);
    for (const row of rows) {
      await ctx.db.insert("orderLines", {
        organizationId: auth.organizationId,
        orderId,
        ...row,
      });
    }
    await recordAudit(ctx, auth, {
      action: "ordering.place",
      entityTable: "orders",
      entityId: orderId,
      locationId: args.locationId,
      summary: `Bestilling afgivet med ${rows.length} produkter${supplierName ? ` hos ${supplierName}` : ""}`,
    });
    if (email) {
      await ctx.scheduler.runAfter(0, internal.orderEmails.send, { orderId });
    }
    if (sendsToApi) {
      await ctx.scheduler.runAfter(
        0,
        internal.integrations.abcatering.orders.submit,
        { orderId },
      );
    }
    return orderId;
  },
});

export const listHistory = query({
  args: {
    locationId: v.id("locations"),
    range: v.optional(v.object({ fromDate: v.string(), toDate: v.string() })),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    historySummaryValidator.extend({ quantityChanged: v.boolean() }),
  ),
  handler: async (ctx, args) => {
    const { organizationId } = await requirePlanner(
      ctx,
      args.locationId,
      await requireOrderHistory(ctx),
    );
    let range: { from: number; to: number } | undefined;
    if (args.range) {
      const { fromDate, toDate } = args.range;
      try {
        range = {
          from: zonedStart(fromDate, DEFAULT_TIME_ZONE),
          to: zonedStart(addDays(toDate, 1), DEFAULT_TIME_ZONE),
        };
      } catch {
        throw new ConvexError("Datoerne er ugyldige");
      }
      if (fromDate > toDate) {
        throw new ConvexError(
          "Startdatoen skal være før eller samme dag som slutdatoen",
        );
      }
    }
    const result = await ctx.db
      .query("orders")
      .withIndex("by_organizationId_and_locationId_and_createdAt", (q) => {
        const byLocation = q
          .eq("organizationId", organizationId)
          .eq("locationId", args.locationId);
        return range
          ? byLocation.gte("createdAt", range.from).lt("createdAt", range.to)
          : byLocation;
      })
      .order("desc")
      .paginate(args.paginationOpts);
    const quantityChanged = orderChangeReader(ctx);
    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (order) => ({
          ...historySummary(order),
          quantityChanged: await quantityChanged(order),
        })),
      ),
    };
  },
});

async function readHistory(ctx: QueryCtx, orderId: Id<"orders">) {
  const auth = await requireOrderHistory(ctx);
  const order = await ctx.db.get("orders", orderId);
  if (!order || order.organizationId !== auth.organizationId) return null;
  requireLocationAccess(auth, order.locationId);
  const [lines, receiptUrl] = await Promise.all([
    ctx.db
      .query("orderLines")
      .withIndex("by_organizationId_and_orderId", (q) =>
        q.eq("organizationId", auth.organizationId).eq("orderId", orderId),
      )
      .take(500),
    order.receiptStorageId ? ctx.storage.getUrl(order.receiptStorageId) : null,
  ]);
  return {
    ...historySummary(order),
    locationId: order.locationId,
    receiptUrl,
    delivery: await orderDelivery(ctx, order),
    rows: lines.map(
      ({
        productId,
        productName,
        unitName,
        quantity,
        supplierProductNumber,
        linePriceMinor,
      }) => ({
        productId,
        productName,
        unitName,
        quantity,
        supplierProductNumber,
        linePriceMinor,
      }),
    ),
  };
}

export const getHistory = query({
  args: { orderId: v.id("orders") },
  returns: v.union(historyDetailValidator, v.null()),
  handler: async (ctx, args) => await readHistory(ctx, args.orderId),
});

// An open internal order, loaded into the planner for editing.
export const getEditableOrder = query({
  args: { orderId: v.id("orders") },
  returns: v.union(
    v.object({
      id: v.id("orders"),
      locationId: v.id("locations"),
      fulfillingLocationId: v.id("locations"),
      comment: v.optional(v.string()),
      planDate: v.optional(v.string()),
      lines: v.array(
        v.object({
          productId: v.id("products"),
          unitId: v.id("units"),
          quantity: v.number(),
        }),
      ),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const auth = await requireOrdering(ctx);
    const order = await ctx.db.get("orders", args.orderId);
    if (
      !order ||
      order.organizationId !== auth.organizationId ||
      !order.fulfillingLocationId ||
      order.fulfillmentStatus !== "open"
    ) {
      return null;
    }
    requireLocationAccess(auth, order.locationId);
    const lines = await ctx.db
      .query("orderLines")
      .withIndex("by_organizationId_and_orderId", (q) =>
        q.eq("organizationId", auth.organizationId).eq("orderId", order._id),
      )
      .take(500);
    return {
      id: order._id,
      locationId: order.locationId,
      fulfillingLocationId: order.fulfillingLocationId,
      comment: order.comment,
      planDate: order.planDate,
      lines: lines.flatMap(({ productId, unitId, quantity }) =>
        productId && unitId ? [{ productId, unitId, quantity }] : [],
      ),
    };
  },
});

export const updateInternalOrder = mutation({
  args: {
    orderId: v.id("orders"),
    lines: orderInputValidator.fields.lines,
    comment: v.optional(v.string()),
    // Missing keeps the saved Prepplan day; null makes it an extra order.
    planDate: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const [auth, [orderingAuth, order]] = await withPermission(
      ctx,
      "ordering.place",
      Promise.all([requireOrdering(ctx), ctx.db.get("orders", args.orderId)]),
      "ordering.new",
    );
    if (
      !order ||
      order.organizationId !== auth.organizationId ||
      !order.fulfillingLocationId
    ) {
      throw new ConvexError("Bestillingen blev ikke fundet");
    }
    if (order.fulfillmentStatus === "cancelled") {
      throw new ConvexError("Bestillingen er annulleret");
    }
    if (order.fulfillmentStatus !== "open") {
      throw new ConvexError(
        "Der er allerede oprettet en transfer for bestillingen, så den kan ikke ændres",
      );
    }
    // Checks location access and that the supplier still offers each Produkt.
    const { rows, orderWindows, deadlineMinute, allowExtraOrders, planDayChoices } =
      await prepareOrder(ctx, {
        locationId: order.locationId,
        fulfillingLocationId: order.fulfillingLocationId,
        lines: args.lines,
      }, orderingAuth);
    const planDate =
      typeof args.planDate === "string"
        ? await requirePlanDate(
            ctx,
            auth.organizationId,
            order.locationId,
            orderWindows,
            deadlineMinute,
            planDayChoices,
            args.planDate,
            order.planDate,
          )
        : args.planDate;
    if (planDate === null) {
      requireExtraOrderAllowed({ orderWindows, allowExtraOrders });
    }
    if (typeof planDate === "string" && planDate !== order.planDate) {
      await requireNoInternalWindowOrder(ctx, {
        organizationId: auth.organizationId,
        locationId: order.locationId,
        fulfillingLocationId: order.fulfillingLocationId,
        planDate,
        excludeOrderId: order._id,
      });
    }
    const existing = await ctx.db
      .query("orderLines")
      .withIndex("by_organizationId_and_orderId", (q) =>
        q.eq("organizationId", auth.organizationId).eq("orderId", order._id),
      )
      .take(500);
    for (const line of existing) await ctx.db.delete("orderLines", line._id);
    for (const row of rows) {
      await ctx.db.insert("orderLines", {
        organizationId: auth.organizationId,
        orderId: order._id,
        ...row,
      });
    }
    await ctx.db.patch("orders", order._id, {
      itemCount: rows.length,
      editedAt: Date.now(),
      // Omitted by clients loaded before comments existed.
      ...(args.comment === undefined
        ? {}
        : { comment: orderComment(args.comment) }),
      ...(planDate === undefined ? {} : { planDate: planDate ?? undefined }),
    });
    await recordAudit(ctx, auth, {
      action: "ordering.update",
      entityTable: "orders",
      entityId: order._id,
      locationId: order.locationId,
      summary: `Intern bestilling ændret til ${rows.length} produkter${order.supplierName ? ` hos ${order.supplierName}` : ""}`,
    });
    return null;
  },
});

export const cancelInternalOrder = mutation({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "ordering.place");
    const order = await ctx.db.get("orders", args.orderId);
    if (
      !order ||
      order.organizationId !== auth.organizationId ||
      !order.fulfillingLocationId
    ) {
      throw new ConvexError("Bestillingen blev ikke fundet");
    }
    requireLocationAccess(auth, order.locationId);
    if (order.fulfillmentStatus === "cancelled") return null;
    if (order.fulfillmentStatus !== "open") {
      throw new ConvexError(
        "Der er allerede oprettet en transfer for bestillingen, så den kan ikke annulleres",
      );
    }
    await ctx.db.patch("orders", order._id, { fulfillmentStatus: "cancelled" });
    await recordAudit(ctx, auth, {
      action: "ordering.cancel",
      entityTable: "orders",
      entityId: order._id,
      locationId: order.locationId,
      summary: `Intern bestilling annulleret${order.supplierName ? ` hos ${order.supplierName}` : ""}`,
    });
    return null;
  },
});

export const reopenInternalOrder = mutation({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "ordering.place");
    const order = await ctx.db.get("orders", args.orderId);
    if (
      !order ||
      order.organizationId !== auth.organizationId ||
      !order.fulfillingLocationId
    ) {
      throw new ConvexError("Bestillingen blev ikke fundet");
    }
    requireLocationAccess(auth, order.locationId);
    if (order.fulfillmentStatus !== "cancelled") return null;
    if (order.planDate) {
      await requireNoInternalWindowOrder(ctx, {
        organizationId: auth.organizationId,
        locationId: order.locationId,
        fulfillingLocationId: order.fulfillingLocationId,
        planDate: order.planDate,
        excludeOrderId: order._id,
      });
    }
    await ctx.db.patch("orders", order._id, { fulfillmentStatus: "open" });
    await recordAudit(ctx, auth, {
      action: "ordering.reopen",
      entityTable: "orders",
      entityId: order._id,
      locationId: order.locationId,
      summary: `Intern bestilling genåbnet${order.supplierName ? ` hos ${order.supplierName}` : ""}`,
    });
    return null;
  },
});

export const exportHistory = query({
  args: { orderId: v.id("orders") },
  returns: historyDetailValidator,
  handler: async (ctx, args) => {
    const [, order] = await withPermission(
      ctx,
      "ordering.export",
      readHistory(ctx, args.orderId),
    );
    if (!order) throw new ConvexError("Bestillingen blev ikke fundet");
    return order;
  },
});

export const generateReceiptUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await requirePermission(ctx, "ordering.place", "ordering.new");
    return await ctx.storage.generateUploadUrl();
  },
});

export const placeSupermarketOrder = mutation({
  args: {
    locationId: v.id("locations"),
    storeName: v.optional(v.string()),
    purchasedAt: v.string(),
    totalPriceMinor: v.number(),
    receiptStorageId: v.optional(v.id("_storage")),
    comment: v.optional(v.string()),
    addToStock: v.boolean(),
    lines: v.array(
      v.object({
        productId: v.id("products"),
        unitId: v.id("units"),
        quantity: v.number(),
        linePriceMinor: v.optional(v.number()),
      }),
    ),
  },
  returns: v.id("orders"),
  handler: async (ctx, args) => {
    const [, auth] = await withPermission(
      ctx,
      "ordering.place",
      requirePlanner(ctx, args.locationId),
      "ordering.new",
    );
    const { organizationId, location } = auth;

    const storeName = args.storeName?.trim() || undefined;
    if (
      storeName &&
      (storeName.length > MAX_STORE_NAME_LENGTH || /[\r\n]/.test(storeName))
    ) {
      throw new ConvexError(
        `Butiksnavnet må højst være ${MAX_STORE_NAME_LENGTH} tegn på én linje`,
      );
    }

    try {
      parseDateKey(args.purchasedAt);
    } catch {
      throw new ConvexError("Indkøbsdatoen er ugyldig");
    }

    if (
      !Number.isSafeInteger(args.totalPriceMinor) ||
      args.totalPriceMinor <= 0 ||
      args.totalPriceMinor > MAX_PRICE_MINOR
    ) {
      throw new ConvexError("Angiv en gyldig samlet pris større end 0");
    }

    const comment = orderComment(args.comment);

    if (
      args.lines.length === 0 ||
      args.lines.length > MAX_SUPERMARKET_LINES ||
      new Set(args.lines.map((line) => `${line.productId}:${line.unitId}`))
        .size !== args.lines.length
    ) {
      throw new ConvexError(
        `Vælg mellem 1 og ${MAX_SUPERMARKET_LINES} forskellige produktlinjer`,
      );
    }

    if (args.receiptStorageId) {
      const file = await ctx.db.system.get("_storage", args.receiptStorageId);
      if (
        !file ||
        !file.contentType ||
        !RECEIPT_IMAGE_TYPES.has(file.contentType) ||
        file.size <= 0 ||
        file.size > MAX_RECEIPT_PHOTO_SIZE
      ) {
        throw new ConvexError(
          "Kvitteringen skal være et JPEG-, PNG-, WebP- eller AVIF-billede på højst 10 MB",
        );
      }
      const existingOrder = await ctx.db
        .query("orders")
        .withIndex("by_receiptStorageId", (q) =>
          q.eq("receiptStorageId", args.receiptStorageId),
        )
        .first();
      if (existingOrder) {
        throw new ConvexError("Kvitteringsbilledet er allerede brugt");
      }
      await claimStorageForOrganization(
        ctx,
        organizationId,
        args.receiptStorageId,
      );
    }

    const shouldAddToStock =
      args.addToStock && !auth.disabledFeatures.has("count");
    if (shouldAddToStock) {
      await requireOtherFeaturesUnlocked(ctx, organizationId, location._id);
    }

    const [access, currency] = await Promise.all([
      getLocationProductAccess(ctx, organizationId, location._id),
      resolveLocationCurrency(ctx, organizationId, location),
    ]);

    const resolvedLines = await Promise.all(
      args.lines.map(async (line) => {
        if (
          !Number.isFinite(line.quantity) ||
          line.quantity <= 0 ||
          line.quantity > MAX_ORDER_QUANTITY ||
          Number(line.quantity.toFixed(6)) !== line.quantity
        ) {
          throw new ConvexError("Mængden er ugyldig");
        }
        if (
          line.linePriceMinor !== undefined &&
          (!Number.isSafeInteger(line.linePriceMinor) ||
            line.linePriceMinor < 0 ||
            line.linePriceMinor > MAX_PRICE_MINOR)
        ) {
          throw new ConvexError("En produktlinjes pris er ugyldig");
        }
        const product = await ctx.db.get("products", line.productId);
        if (
          !product ||
          product.organizationId !== organizationId ||
          product.status !== "active" ||
          !locationHasProduct(access, product._id)
        ) {
          throw new ConvexError(
            "Et produkt er ikke længere tilgængeligt på lokationen. Opdatér siden.",
          );
        }
        const factor = await getProductUnitFactor(ctx, product, line.unitId);
        if (factor === null) {
          throw new ConvexError(
            `${product.name} kan ikke registreres i den valgte enhed. Opdatér siden.`,
          );
        }
        const unit = await ctx.db.get("units", line.unitId);
        if (!unit || unit.organizationId !== organizationId) {
          throw new ConvexError("Produktets enhed blev ikke fundet");
        }
        return {
          productId: product._id,
          productName: product.name,
          unitId: unit._id,
          unitName: unit.name,
          quantity: line.quantity,
          defaultQuantity: normalizeStock(line.quantity * factor),
          ...(line.linePriceMinor !== undefined
            ? { linePriceMinor: line.linePriceMinor }
            : {}),
        };
      }),
    );

    const supplierName = storeName ? `Supermarked (${storeName})` : "Supermarked";
    const orderId = await ctx.db.insert("orders", {
      organizationId,
      locationId: location._id,
      locationName: location.name,
      createdAt: Date.now(),
      createdBy: auth.userIdentifier,
      createdByName: auth.userName,
      fromDate: args.purchasedAt,
      toDate: args.purchasedAt,
      bufferPercent: 0,
      itemCount: resolvedLines.length,
      supplierName,
      orderType: "supermarket",
      ...(storeName ? { storeName } : {}),
      purchasedAt: args.purchasedAt,
      totalPriceMinor: args.totalPriceMinor,
      currency,
      ...(args.receiptStorageId
        ? { receiptStorageId: args.receiptStorageId }
        : {}),
      ...(comment ? { comment } : {}),
      addedToStock: shouldAddToStock,
    });

    // A purchase is dated by day: today means now, an earlier day means its end.
    const purchasedAt = Math.min(
      Date.now(),
      zonedStart(
        addDays(args.purchasedAt, 1),
        await resolveTimeZone(ctx, organizationId, location),
      ) - 1,
    );
    for (const line of resolvedLines) {
      await ctx.db.insert("orderLines", {
        organizationId,
        orderId,
        productId: line.productId,
        productName: line.productName,
        unitId: line.unitId,
        unitName: line.unitName,
        quantity: line.quantity,
        ...(line.linePriceMinor !== undefined
          ? { linePriceMinor: line.linePriceMinor }
          : {}),
      });
      if (shouldAddToStock) {
        await addStock(
          ctx,
          organizationId,
          location._id,
          line.productId,
          line.defaultQuantity,
          { kind: "purchase", occurredAt: purchasedAt, sourceId: orderId },
        );
      }
    }

    await recordAudit(ctx, auth, {
      action: "ordering.supermarket",
      entityTable: "orders",
      entityId: orderId,
      locationId: location._id,
      summary: `Supermarkedsindkøb registreret med ${resolvedLines.length} ${resolvedLines.length === 1 ? "produkt" : "produkter"}${storeName ? ` hos ${storeName}` : ""}`,
    });

    return orderId;
  },
});
