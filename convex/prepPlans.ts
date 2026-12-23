import {
  ConvexError,
  v,
  type Infer,
  type ObjectType,
} from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { dateKey, parseDateKey } from "../lib/date";
import { orderUnitRule } from "../lib/internal-order-units";
import {
  planWeekdays,
  stepWeekday,
  weekdayOnOrAfter,
} from "../lib/prep-days";
import { withPrepProgress } from "../lib/prep-progress";
import {
  requireCatalogManager,
  requireLocationAccess,
  requirePermission,
  requireTransferManager,
  type OrganizationAuth,
} from "./lib/auth";
import { loadPrepSteps, prepStepValidator } from "./lib/prepSteps";
import { normalizeStock } from "./lib/stock";
import { resolveTimeZone } from "./lib/timeZone";
import {
  getInternalSupplier,
  orderVersion,
  resolveOrderLine,
} from "./internalOrders";
import { receiptLineValidator, transferLines } from "./lib/receiptLines";
import { insertTransfer } from "./transfers";

const PAGE = "prepplan.view";
const MAX_SUPPLIERS = 200;
const MAX_ORDERS = 200;
const MAX_ORDER_LINES = 200;
const MAX_RECIPE_ROWS = 200;
const MAX_PRODUCT_UNITS = 50;
const MAX_RECIPE_DEPTH = 20;
const MAX_CHECKS = 2000;
const MAX_PREP_ORDER = 500;
const MIN_TEMPERATURE = -100;
const MAX_TEMPERATURE = 100;

function canAccess(auth: OrganizationAuth, locationId: Id<"locations">) {
  return (
    !(auth.isKioskAccount && auth.kioskLocationId !== locationId) &&
    (auth.locationScope.all || auth.locationScope.ids.has(locationId))
  );
}

// Internal suppliers with a Prepplan that the caller can open, by name.
async function loadSuppliers(ctx: QueryCtx, auth: OrganizationAuth) {
  const rows = await ctx.db
    .query("internalSuppliers")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", auth.organizationId),
    )
    .take(MAX_SUPPLIERS);
  return (
    await Promise.all(
      rows
        .filter(
          (row) =>
            row.active !== false &&
            row.orderWindowWeekdays?.length &&
            canAccess(auth, row.locationId),
        )
        .map(async (row) => {
          const location = await ctx.db.get("locations", row.locationId);
          return location?.organizationId === auth.organizationId
            ? {
                location,
                row,
                supplier: {
                  locationId: row.locationId,
                  locationName: location.name,
                  orderWindowWeekdays: row.orderWindowWeekdays ?? [],
                  ...planWeekdays(row),
                  deliveryLocationOrder: row.deliveryLocationOrder ?? [],
                },
              }
            : null;
        }),
    )
  )
    .filter((row) => row !== null)
    .sort((a, b) =>
      a.supplier.locationName.localeCompare(b.supplier.locationName, "da"),
    );
}

const ingredientValidator = v.object({
  productName: v.string(),
  // 0 for the product's own recipe, 1+ for ingredients of a sub-recipe.
  depth: v.number(),
  quantity: v.number(),
  unitName: v.string(),
});

const packedValidator = v.object({
  // What was loaded; differs from quantity after a deliberate change.
  quantity: v.number(),
  temperatureCelsius: v.union(v.number(), v.null()),
  packedByName: v.string(),
  packedAt: v.number(),
});

const itemValidator = v.object({
  productId: v.id("products"),
  productName: v.string(),
  unitId: v.id("units"),
  unitName: v.string(),
  // Units the total can be shown in, including the default; empty when the
  // total isn't in the default unit.
  units: v.array(
    v.object({
      unitId: v.id("units"),
      name: v.string(),
      pluralName: v.optional(v.string()),
      factorToDefault: v.number(),
    }),
  ),
  // Null shows the largest unit the total fills.
  displayUnitId: v.union(v.id("units"), v.null()),
  // Units locations can be allowed to order the Produkt in from this supplier;
  // empty when it has one unit or isn't offered.
  orderUnits: v.array(
    v.object({ unitId: v.id("units"), name: v.string(), enabled: v.boolean() }),
  ),
  total: v.number(),
  stores: v.array(
    v.object({
      locationId: v.id("locations"),
      locationName: v.string(),
      quantity: v.number(),
      // The unit it was ordered in; null when ordered in several.
      orderedUnitId: v.union(v.id("units"), v.null()),
      packed: v.union(packedValidator, v.null()),
    }),
  ),
  leadTimeHours: v.union(v.number(), v.null()),
  // Set for temperature tracked Produkter, which need a temperature to be packed.
  maxTemperatureCelsius: v.union(v.number(), v.null()),
  // How many batches the total takes. Null without a saved batch size (recipe
  // yield), or when the total can't be converted to it.
  batch: v.union(
    v.object({
      count: v.number(),
      quantity: v.number(),
      unit: v.object({ name: v.string(), pluralName: v.optional(v.string()) }),
    }),
    v.null(),
  ),
  steps: v.array(prepStepValidator.omit("videoStorageId")),
  // Null when the recipe can't be scaled to the ordered unit.
  ingredients: v.union(v.array(ingredientValidator), v.null()),
  checked: v.union(
    v.object({ checkedByName: v.string(), checkedAt: v.number() }),
    v.null(),
  ),
});

const planArgs = {
  // Whether `date` is a prep day or a delivery day. Older clients leave it out for a delivery day.
  view: v.optional(v.union(v.literal("prep"), v.literal("delivery"))),
  locationId: v.optional(v.id("locations")),
  date: v.optional(v.string()),
  // Sent by the client so the default day rolls over on an open page.
  now: v.optional(v.number()),
};

// The supplier and day a plan is opened for. Null without a supplier.
async function selectPlan(
  ctx: QueryCtx,
  organizationId: string,
  supplierEntries: Awaited<ReturnType<typeof loadSuppliers>>,
  args: ObjectType<typeof planArgs>,
) {
  const entry =
    supplierEntries.find(
      (entry) => entry.supplier.locationId === args.locationId,
    ) ?? supplierEntries[0];
  if (!entry) return null;
  const timeZone = await resolveTimeZone(ctx, organizationId, entry.location);
  const today = dateKey(args.now ?? Date.now(), timeZone);
  let from = args.date ?? today;
  try {
    parseDateKey(from);
  } catch {
    from = today;
  }
  const { prepWeekdays, deliveryWeekdays } = entry.supplier;
  const date = weekdayOnOrAfter(
    from,
    args.view === "prep" ? prepWeekdays : deliveryWeekdays,
  );
  return {
    entry,
    today,
    date,
    deliveryDate: weekdayOnOrAfter(date, deliveryWeekdays),
  };
}

const progressValidator = v.object({
  checks: v.array(
    v.object({
      productId: v.id("products"),
      unitId: v.id("units"),
      total: v.number(),
      checkedByName: v.string(),
      checkedAt: v.number(),
    }),
  ),
  packings: v.array(
    v.object({
      deliveryLocationId: v.id("locations"),
      productId: v.id("products"),
      unitId: v.id("units"),
      orderedQuantity: v.number(),
      packed: packedValidator,
    }),
  ),
});

async function loadProgress(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  deliveryDate: string,
): Promise<Infer<typeof progressValidator>> {
  const [checks, packings] = await Promise.all([
    ctx.db
      .query("prepPlanChecks")
      .withIndex("by_organizationId_and_locationId_and_planDate", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("planDate", deliveryDate),
      )
      .take(MAX_CHECKS),
    ctx.db
      .query("prepPlanPackings")
      .withIndex("by_organizationId_and_locationId_and_planDate", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("planDate", deliveryDate),
      )
      .take(MAX_CHECKS),
  ]);
  return {
    checks: checks.map((row) => ({
      productId: row.productId,
      unitId: row.unitId,
      total: row.total,
      checkedByName: row.checkedByName,
      checkedAt: row.checkedAt,
    })),
    packings: packings.map((row) => ({
      deliveryLocationId: row.deliveryLocationId,
      productId: row.productId,
      unitId: row.unitId,
      orderedQuantity: row.quantity,
      packed: {
        quantity: row.packedQuantity ?? row.quantity,
        temperatureCelsius: row.temperatureCelsius ?? null,
        packedByName: row.packedByName,
        packedAt: row.packedAt,
      },
    })),
  };
}

const planValidator = v.union(
  v.null(),
  v.object({
    suppliers: v.array(
      v.object({
        locationId: v.id("locations"),
        locationName: v.string(),
        // Still read by clients from before prepWeekdays and deliveryWeekdays.
        orderWindowWeekdays: v.array(v.number()),
        prepWeekdays: v.array(v.number()),
        deliveryWeekdays: v.array(v.number()),
        deliveryLocationOrder: v.array(v.id("locations")),
      }),
    ),
    plan: v.union(
      v.null(),
      v.object({
        locationId: v.id("locations"),
        date: v.string(),
        // The delivery the plan is for; checks and packings belong to it.
        deliveryDate: v.string(),
        today: v.string(),
        orders: v.array(
          v.object({
            id: v.id("orders"),
            locationId: v.id("locations"),
            locationName: v.string(),
            createdByName: v.string(),
            createdAt: v.number(),
            comment: v.optional(v.string()),
            transferred: v.boolean(),
          }),
        ),
        items: v.array(itemValidator),
        // Whether the items follow a saved order instead of the automatic one.
        customOrder: v.boolean(),
        unavailableLineCount: v.number(),
      }),
    ),
  }),
);

async function readPlan(
  ctx: QueryCtx,
  args: ObjectType<typeof planArgs>,
  withProgress: boolean,
): Promise<Infer<typeof planValidator>> {
  const auth = await requirePermission(ctx, "prepplan.use", PAGE);
  const { organizationId } = auth;
  const supplierEntries = await loadSuppliers(ctx, auth);
  const suppliers = supplierEntries.map((entry) => entry.supplier);
  const locationsById = new Map<Id<"locations">, Doc<"locations">>(
    supplierEntries.map((entry) => [entry.location._id, entry.location]),
  );
  const selected = await selectPlan(
    ctx,
    organizationId,
    supplierEntries,
    args,
  );
  if (!selected) return { suppliers, plan: null };
  const { supplier, row: supplierRow } = selected.entry;
  const { today, date, deliveryDate } = selected;
  const [{ orders, items, unavailableLineCount }, progress] =
    await Promise.all([
      loadPlan(
        ctx,
        organizationId,
        supplier.locationId,
        deliveryDate,
        supplierRow,
      ),
      withProgress
        ? loadProgress(
            ctx,
            organizationId,
            supplier.locationId,
            deliveryDate,
          )
        : { checks: [], packings: [] },
    ]);
  const missingOrderLocationIds = [
    ...new Set(
      orders
        .map((order) => order.locationId)
        .filter((locationId) => !locationsById.has(locationId)),
    ),
  ];
  if (missingOrderLocationIds.length) {
    const fetchedLocations = await Promise.all(
      missingOrderLocationIds.map((locationId) =>
        ctx.db.get("locations", locationId),
      ),
    );
    for (const location of fetchedLocations) {
      if (location) locationsById.set(location._id, location);
    }
  }
  return {
    suppliers,
    plan: {
      locationId: supplier.locationId,
      date,
      deliveryDate,
      today,
      orders: orders.map((order) => ({
        id: order._id,
        locationId: order.locationId,
        locationName:
          locationsById.get(order.locationId)?.name ?? order.locationName,
        createdByName: order.createdByName,
        createdAt: order.createdAt,
        transferred: order.fulfillmentStatus === "transferred",
        ...(order.comment ? { comment: order.comment } : {}),
      })),
      items: withPrepProgress(items, progress),
      customOrder: Boolean(supplierRow.prepProductOrder?.length),
      unavailableLineCount,
    },
  };
}

export const get = query({
  args: planArgs,
  returns: planValidator,
  handler: (ctx, args) => readPlan(ctx, args, true),
});

// The plan with everything unchecked and unpacked. The page adds getProgress to
// it, so a tick doesn't rebuild the plan.
export const getPlan = query({
  args: planArgs,
  returns: planValidator,
  handler: (ctx, args) => readPlan(ctx, args, false),
});

// What is checked and packed. Takes the same arguments as getPlan.
export const getProgress = query({
  args: planArgs,
  returns: progressValidator,
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "prepplan.use", PAGE);
    const { organizationId } = auth;
    const selected = await selectPlan(
      ctx,
      organizationId,
      await loadSuppliers(ctx, auth),
      args,
    );
    if (!selected) return { checks: [], packings: [] };
    return await loadProgress(
      ctx,
      organizationId,
      selected.entry.supplier.locationId,
      selected.deliveryDate,
    );
  },
});

// Orders delivered on `date`: those for a day after the previous delivery day.
async function loadPlanOrders(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  date: string,
) {
  const { deliveryWeekdays } = planWeekdays(
    await getInternalSupplier(ctx, organizationId, locationId),
  );
  return (
    await ctx.db
      .query("orders")
      .withIndex("by_org_fulfillingLocation_planDate", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("fulfillingLocationId", locationId)
          .gt("planDate", stepWeekday(date, deliveryWeekdays, -1))
          .lte("planDate", date),
      )
      .take(MAX_ORDERS * 2)
  )
    .filter((order) => order.fulfillmentStatus !== "cancelled")
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, MAX_ORDERS);
}

async function fetchOrderLines(
  ctx: QueryCtx,
  organizationId: string,
  orders: Doc<"orders">[],
) {
  return Promise.all(
    orders.map((order) =>
      ctx.db
        .query("orderLines")
        .withIndex("by_organizationId_and_orderId", (q) =>
          q.eq("organizationId", organizationId).eq("orderId", order._id),
        )
        .take(MAX_ORDER_LINES),
    ),
  );
}

// Lightweight target-only loader for setChecked and setPacked: validates one
// (productId, unitId) without touching unrelated products, displayUnits, or recipes.
async function loadPlanTargetItem(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  date: string,
  product: Doc<"products"> | null,
  targetUnitId: Id<"units">,
  deliveryLocationId?: Id<"locations">,
) {
  if (!product || product.organizationId !== organizationId) {
    return { total: null, storeQuantity: null, storeOpen: false };
  }
  const orders = await loadPlanOrders(ctx, organizationId, locationId, date);
  if (!orders.length) {
    return { total: null, storeQuantity: null, storeOpen: false };
  }
  const linesByOrder = await Promise.all(
    orders.map((order) =>
      ctx.db
        .query("orderLines")
        .withIndex("by_organizationId_and_orderId_and_productId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("orderId", order._id)
            .eq("productId", product._id),
        )
        .take(MAX_ORDER_LINES),
    ),
  );
  const nonDefaultUnitIds = new Set<Id<"units">>();
  for (const lines of linesByOrder) {
    for (const line of lines) {
      if (
        line.unitId &&
        line.unitId !== product.defaultUnitId
      ) {
        nonDefaultUnitIds.add(line.unitId);
      }
    }
  }
  const factors = new Map<Id<"units">, number | null>();
  if (nonDefaultUnitIds.size) {
    const unitIds = [...nonDefaultUnitIds];
    const rows = await Promise.all(
      unitIds.map((unitId) =>
        ctx.db
          .query("productUnits")
          .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", product._id)
              .eq("unitId", unitId),
          )
          .unique(),
      ),
    );
    unitIds.forEach((unitId, index) => {
      factors.set(unitId, rows[index]?.factorToDefault ?? null);
    });
  }
  let matched = false;
  let total = 0;
  let storeMatched = false;
  let storeTotal = 0;
  for (let i = 0; i < orders.length; i += 1) {
    const order = orders[i];
    for (const line of linesByOrder[i]) {
      if (!line.unitId) continue;
      const factor =
        line.unitId === product.defaultUnitId
          ? 1
          : (factors.get(line.unitId) ?? null);
      const unitId = factor === null ? line.unitId : product.defaultUnitId;
      if (unitId !== targetUnitId) continue;
      const quantity = factor === null ? line.quantity : line.quantity * factor;
      matched = true;
      total += quantity;
      if (deliveryLocationId && order.locationId === deliveryLocationId) {
        storeMatched = true;
        storeTotal += quantity;
      }
    }
  }
  return {
    total: matched ? normalizeStock(total) : null,
    storeQuantity: storeMatched ? normalizeStock(storeTotal) : null,
    // Whether the ordering location still waits for a Transfer.
    storeOpen: orders.some(
      (order) =>
        order.locationId === deliveryLocationId &&
        order.fulfillmentStatus === "open",
    ),
  };
}

// How an order line counts in the plan: its Produkt and the unit it is totalled in.
type PlanLine = {
  key: string;
  unitId: Id<"units">;
  quantity: number;
  // Null when the line can't be converted, so it is totalled in its own unit.
  factor: number | null;
};

// Lightweight plan loader for createTransfers: computes per-store totals without
// loading displayUnits, recipes, or scaledIngredients, and preserves fetched orderLines.
async function loadPlanTotals(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  date: string,
) {
  const orders = await loadPlanOrders(ctx, organizationId, locationId, date);
  const linesByOrder = await fetchOrderLines(ctx, organizationId, orders);
  const orderLinesByOrderId = new Map<Id<"orders">, Doc<"orderLines">[]>();
  const productIds = new Set<Id<"products">>();
  for (let i = 0; i < orders.length; i += 1) {
    orderLinesByOrderId.set(orders[i]._id, linesByOrder[i]);
    for (const line of linesByOrder[i]) {
      if (line.productId) productIds.add(line.productId);
    }
  }
  const products = new Map<Id<"products">, Doc<"products"> | null>();
  if (productIds.size) {
    const ids = [...productIds];
    const fetched = await Promise.all(
      ids.map((id) => ctx.db.get("products", id)),
    );
    ids.forEach((id, index) => {
      const product = fetched[index];
      products.set(
        id,
        product?.organizationId === organizationId ? product : null,
      );
    });
  }
  const factorPairs = new Map<
    string,
    { productId: Id<"products">; unitId: Id<"units"> }
  >();
  for (const lines of linesByOrder) {
    for (const line of lines) {
      if (!line.productId || !line.unitId) continue;
      const product = products.get(line.productId);
      if (!product || line.unitId === product.defaultUnitId) continue;
      const key = `${product._id}:${line.unitId}`;
      if (!factorPairs.has(key)) {
        factorPairs.set(key, { productId: product._id, unitId: line.unitId });
      }
    }
  }
  const factors = new Map<string, number | null>();
  if (factorPairs.size) {
    const entries = [...factorPairs.entries()];
    const rows = await Promise.all(
      entries.map(([, { productId, unitId }]) =>
        ctx.db
          .query("productUnits")
          .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", productId)
              .eq("unitId", unitId),
          )
          .unique(),
      ),
    );
    entries.forEach(([key], index) => {
      factors.set(key, rows[index]?.factorToDefault ?? null);
    });
  }
  const items = new Map<
    string,
    {
      productId: Id<"products">;
      unitId: Id<"units">;
      stores: Map<Id<"locations">, number>;
    }
  >();
  const planLines = new Map<Id<"orderLines">, PlanLine>();
  for (let i = 0; i < orders.length; i += 1) {
    const order = orders[i];
    for (const line of linesByOrder[i]) {
      const product = line.productId
        ? (products.get(line.productId) ?? null)
        : null;
      if (!product || !line.unitId) continue;
      const factor =
        line.unitId === product.defaultUnitId
          ? 1
          : (factors.get(`${product._id}:${line.unitId}`) ?? null);
      const unitId = factor === null ? line.unitId : product.defaultUnitId;
      const quantity = factor === null ? line.quantity : line.quantity * factor;
      const key = `${product._id}:${unitId}`;
      planLines.set(line._id, { key, unitId, quantity, factor });
      let item = items.get(key);
      if (!item) {
        item = { productId: product._id, unitId, stores: new Map() };
        items.set(key, item);
      }
      item.stores.set(
        order.locationId,
        (item.stores.get(order.locationId) ?? 0) + quantity,
      );
    }
  }
  return {
    orders,
    orderLinesByOrderId,
    planLines,
    items: [...items.values()].map((item) => ({
      productId: item.productId,
      unitId: item.unitId,
      stores: [...item.stores].map(([storeLocationId, quantity]) => ({
        locationId: storeLocationId,
        quantity: normalizeStock(quantity),
      })),
    })),
  };
}

async function loadPlan(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  date: string,
  supplier: Doc<"internalSuppliers">,
) {
  const orders = await loadPlanOrders(ctx, organizationId, locationId, date);
  return {
    orders,
    ...(await buildItems(ctx, organizationId, orders, supplier)),
  };
}

async function buildItems(
  ctx: QueryCtx,
  organizationId: string,
  orders: Doc<"orders">[],
  supplier: Doc<"internalSuppliers">,
) {
  const products = new Map<Id<"products">, Doc<"products"> | null>();
  const getProduct = async (id: Id<"products">) => {
    if (!products.has(id)) {
      const product = await ctx.db.get("products", id);
      products.set(
        id,
        product?.organizationId === organizationId ? product : null,
      );
    }
    return products.get(id) ?? null;
  };
  const prefetchProducts = async (ids: Iterable<Id<"products">>) => {
    const missing = [...new Set(ids)].filter((id) => !products.has(id));
    if (!missing.length) return;
    const fetched = await Promise.all(
      missing.map((id) => ctx.db.get("products", id)),
    );
    missing.forEach((id, index) => {
      const product = fetched[index];
      products.set(
        id,
        product?.organizationId === organizationId ? product : null,
      );
    });
  };

  const factors = new Map<string, number | null>();
  const factorToDefault = async (
    product: Doc<"products">,
    unitId: Id<"units">,
  ) => {
    if (unitId === product.defaultUnitId) return 1;
    const key = `${product._id}:${unitId}`;
    if (!factors.has(key)) {
      const row = await ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", product._id)
            .eq("unitId", unitId),
        )
        .unique();
      factors.set(key, row?.factorToDefault ?? null);
    }
    return factors.get(key) ?? null;
  };
  const prefetchFactors = async (
    pairs: Iterable<{ productId: Id<"products">; unitId: Id<"units"> }>,
  ) => {
    const missing = new Map<
      string,
      { productId: Id<"products">; unitId: Id<"units"> }
    >();
    for (const pair of pairs) {
      const key = `${pair.productId}:${pair.unitId}`;
      if (!factors.has(key) && !missing.has(key)) {
        missing.set(key, pair);
      }
    }
    if (!missing.size) return;
    const entries = [...missing.entries()];
    const rows = await Promise.all(
      entries.map(([, { productId, unitId }]) =>
        ctx.db
          .query("productUnits")
          .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", productId)
              .eq("unitId", unitId),
          )
          .unique(),
      ),
    );
    entries.forEach(([key], index) => {
      factors.set(key, rows[index]?.factorToDefault ?? null);
    });
  };

  const unitDocs = new Map<Id<"units">, Doc<"units"> | null>();
  const getUnit = async (id: Id<"units">) => {
    if (!unitDocs.has(id)) {
      const unit = await ctx.db.get("units", id);
      unitDocs.set(id, unit?.organizationId === organizationId ? unit : null);
    }
    return unitDocs.get(id) ?? null;
  };
  const prefetchUnits = async (ids: Iterable<Id<"units">>) => {
    const missing = [...new Set(ids)].filter((id) => !unitDocs.has(id));
    if (!missing.length) return;
    const fetched = await Promise.all(
      missing.map((id) => ctx.db.get("units", id)),
    );
    missing.forEach((id, index) => {
      const unit = fetched[index];
      unitDocs.set(id, unit?.organizationId === organizationId ? unit : null);
    });
  };
  const unitName = async (id: Id<"units">, fallback: string) =>
    (await getUnit(id))?.name ?? fallback;

  const productUnitsByProduct = new Map<Id<"products">, Doc<"productUnits">[]>();
  // The Produkt's units, default first.
  const listUnits = async (product: Doc<"products">) => {
    let rows = productUnitsByProduct.get(product._id);
    if (!rows) {
      rows = await ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", product._id),
        )
        .take(MAX_PRODUCT_UNITS);
      productUnitsByProduct.set(product._id, rows);
    }
    const units = [];
    for (const row of [
      { unitId: product.defaultUnitId, factorToDefault: 1 },
      ...rows.filter((row) => row.unitId !== product.defaultUnitId),
    ]) {
      const unit = await getUnit(row.unitId);
      if (!unit || !(row.factorToDefault > 0)) continue;
      units.push({
        unitId: row.unitId,
        name: unit.name,
        pluralName: unit.pluralName,
        factorToDefault: row.factorToDefault,
      });
    }
    return units;
  };
  const offered = new Set(supplier.productIds);
  const unitEnabled = orderUnitRule(supplier);

  type Item = {
    product: Doc<"products">;
    unitId: Id<"units">;
    unitName: string;
    total: number;
    stores: Map<
      Id<"locations">,
      {
        locationName: string;
        quantity: number;
        orderedUnitId: Id<"units"> | null;
      }
    >;
  };

  // 1. Batch all orderLines across orders.
  const linesByOrder = await fetchOrderLines(ctx, organizationId, orders);
  // 2. Batch all unique products referenced by orderLines.
  await prefetchProducts(
    linesByOrder.flatMap((lines) =>
      lines.flatMap((line) => (line.productId ? [line.productId] : [])),
    ),
  );
  // 3. Batch non-default productUnits factors and item unit docs in parallel.
  const lineFactorPairs: Array<{
    productId: Id<"products">;
    unitId: Id<"units">;
  }> = [];
  const lineUnitIds = new Set<Id<"units">>();
  for (const lines of linesByOrder) {
    for (const line of lines) {
      if (!line.productId || !line.unitId) continue;
      const product = products.get(line.productId);
      if (!product) continue;
      lineUnitIds.add(product.defaultUnitId);
      if (line.unitId !== product.defaultUnitId) {
        lineFactorPairs.push({ productId: product._id, unitId: line.unitId });
        lineUnitIds.add(line.unitId);
      }
    }
  }
  await Promise.all([
    prefetchFactors(lineFactorPairs),
    prefetchUnits(lineUnitIds),
  ]);

  const items = new Map<string, Item>();
  let unavailableLineCount = 0;
  for (let i = 0; i < orders.length; i += 1) {
    const order = orders[i];
    for (const line of linesByOrder[i]) {
      const product = line.productId
        ? (products.get(line.productId) ?? null)
        : null;
      // Archived Produkter stay in the plan; deleted ones can't be made.
      if (!product || !line.unitId) {
        unavailableLineCount += 1;
        continue;
      }
      // Sum in the default unit; keep a unit that can't be converted apart.
      const factor = await factorToDefault(product, line.unitId);
      const unitId = factor === null ? line.unitId : product.defaultUnitId;
      const quantity = factor === null ? line.quantity : line.quantity * factor;
      const key = `${product._id}:${unitId}`;
      let item = items.get(key);
      if (!item) {
        item = {
          product,
          unitId,
          unitName: await unitName(unitId, line.unitName),
          total: 0,
          stores: new Map(),
        };
        items.set(key, item);
      }
      item.total += quantity;
      const store = item.stores.get(order.locationId) ?? {
        locationName: order.locationName,
        quantity: 0,
        orderedUnitId: line.unitId,
      };
      store.quantity += quantity;
      if (store.orderedUnitId !== line.unitId) store.orderedUnitId = null;
      item.stores.set(order.locationId, store);
    }
  }

  // 4. Multi-source recipe BFS batched per depth level across all planned products.
  const recipes = new Map<Id<"products">, Doc<"productIngredients">[]>();
  const getRecipe = async (productId: Id<"products">) => {
    let rows = recipes.get(productId);
    if (!rows) {
      rows = (
        await ctx.db
          .query("productIngredients")
          .withIndex("by_organizationId_and_productId", (q) =>
            q.eq("organizationId", organizationId).eq("productId", productId),
          )
          .take(MAX_RECIPE_ROWS)
      ).filter((row) => !row.packaging);
      recipes.set(productId, rows);
    }
    return rows;
  };

  let globalFrontier = [
    ...new Set([...items.values()].map((item) => item.product._id)),
  ];
  for (
    let depth = 0;
    depth < MAX_RECIPE_DEPTH && globalFrontier.length;
    depth += 1
  ) {
    await Promise.all(globalFrontier.map(getRecipe));
    const nextFrontier = new Set<Id<"products">>();
    for (const productId of globalFrontier) {
      for (const row of recipes.get(productId) ?? []) {
        if (!recipes.has(row.ingredientProductId)) {
          nextFrontier.add(row.ingredientProductId);
        }
      }
    }
    globalFrontier = [...nextFrontier];
  }

  // Every product used, directly or through a component, in each planned product.
  const components = new Map<Id<"products">, Set<Id<"products">>>();
  for (const item of items.values()) {
    if (components.has(item.product._id)) continue;
    const seen = new Set<Id<"products">>();
    let frontier = [item.product._id];
    for (let depth = 0; depth < MAX_RECIPE_DEPTH && frontier.length; depth += 1) {
      const next: Id<"products">[] = [];
      for (const productId of frontier) {
        for (const row of recipes.get(productId) ?? []) {
          if (seen.has(row.ingredientProductId)) continue;
          seen.add(row.ingredientProductId);
          next.push(row.ingredientProductId);
        }
      }
      frontier = next;
    }
    components.set(item.product._id, seen);
  }

  const usedBy = (item: Item, other: Item) =>
    Boolean(components.get(other.product._id)?.has(item.product._id));
  const ordered = applyPrepOrder(
    prepOrder([...items.values()], usedBy),
    supplier.prepProductOrder ?? [],
    usedBy,
  );

  // 5. Prefetch product units, recipe ingredient products, and recipe units in parallel.
  const itemProductIds = [...new Set(ordered.map((item) => item.product._id))];
  const recipeIngredientProductIds = new Set<Id<"products">>();
  const recipeUnitIds = new Set<Id<"units">>();
  for (const rows of recipes.values()) {
    for (const row of rows) {
      recipeIngredientProductIds.add(row.ingredientProductId);
      recipeUnitIds.add(row.unitId);
    }
  }
  await Promise.all([
    Promise.all(
      itemProductIds.map(async (productId) => {
        const rows = await ctx.db
          .query("productUnits")
          .withIndex("by_organizationId_and_productId", (q) =>
            q.eq("organizationId", organizationId).eq("productId", productId),
          )
          .take(MAX_PRODUCT_UNITS);
        productUnitsByProduct.set(productId, rows);
        for (const row of rows) {
          factors.set(`${productId}:${row.unitId}`, row.factorToDefault);
        }
      }),
    ),
    prefetchProducts(recipeIngredientProductIds),
    prefetchUnits(recipeUnitIds),
  ]);

  // 6. Prefetch product unit docs and recipe yield / ingredient conversion factors.
  const extraUnitIds = new Set<Id<"units">>();
  for (const rows of productUnitsByProduct.values()) {
    for (const row of rows) {
      extraUnitIds.add(row.unitId);
    }
  }
  const extraFactorPairs: Array<{
    productId: Id<"products">;
    unitId: Id<"units">;
  }> = [];
  for (const product of products.values()) {
    if (
      product?.recipeYield &&
      product.recipeYield.unitId !== product.defaultUnitId
    ) {
      extraFactorPairs.push({
        productId: product._id,
        unitId: product.recipeYield.unitId,
      });
    }
  }
  for (const rows of recipes.values()) {
    for (const row of rows) {
      const ingredient = products.get(row.ingredientProductId);
      if (ingredient && row.unitId !== ingredient.defaultUnitId) {
        extraFactorPairs.push({
          productId: ingredient._id,
          unitId: row.unitId,
        });
      }
    }
  }
  await Promise.all([
    prefetchUnits(extraUnitIds),
    prefetchFactors(extraFactorPairs),
  ]);

  const result = await Promise.all(
    ordered.map(async (item) => {
      const { product } = item;
      const [productUnits, ingredients, steps] = await Promise.all([
        listUnits(product),
        scaledIngredients(item),
        loadPrepSteps(ctx, product),
      ]);
      const choosable = productUnits.length > 1 ? productUnits : [];
      // The total can only be converted when it is summed in the default unit.
      const units = item.unitId === product.defaultUnitId ? choosable : [];
      return {
        productId: product._id,
        productName: product.name,
        unitId: item.unitId,
        unitName: item.unitName,
        units,
        displayUnitId:
          units.find((unit) => unit.unitId === product.prepDisplayUnitId)
            ?.unitId ?? null,
        orderUnits: offered.has(product._id)
          ? choosable.map(({ unitId, name }) => ({
              unitId,
              name,
              enabled: unitEnabled(product._id, unitId),
            }))
          : [],
        total: normalizeStock(item.total),
        stores: [...item.stores]
          .map(([locationId, store]) => ({
            locationId,
            locationName: store.locationName,
            quantity: normalizeStock(store.quantity),
            orderedUnitId: store.orderedUnitId,
          }))
          .sort((a, b) => a.locationName.localeCompare(b.locationName, "da")),
        leadTimeHours: product.prepLeadTimeHours ?? null,
        maxTemperatureCelsius: product.maxTemperatureCelsius ?? null,
        batch: await batches(item),
        steps: steps.map(({ description, minutes, videoUrl }) => ({
          description,
          minutes,
          videoUrl,
        })),
        ingredients,
      };
    }),
  );
  return { items: result, unavailableLineCount };

  async function batches({ product, unitId, total }: Item) {
    const { recipeYield } = product;
    if (!recipeYield || unitId !== product.defaultUnitId) return null;
    const [unit, factor] = await Promise.all([
      getUnit(recipeYield.unitId),
      factorToDefault(product, recipeYield.unitId),
    ]);
    if (!unit || factor === null) return null;
    return {
      count: normalizeStock(total / (recipeYield.quantity * factor)),
      quantity: recipeYield.quantity,
      unit: { name: unit.name, pluralName: unit.pluralName },
    };
  }

  async function scaledIngredients(item: Item) {
    const { product } = item;
    if (!(await getRecipe(product._id)).length) return [];
    if (item.unitId !== product.defaultUnitId) return null;
    return await recipeRows(product, item.total, 0, new Set([product._id]));
  }

  // Rows for `total` default units of `product`, with sub-recipes expanded
  // below their ingredient. Null when the yield can't be converted.
  async function recipeRows(
    product: Doc<"products">,
    total: number,
    depth: number,
    path: Set<Id<"products">>,
  ) {
    const yieldFactor = product.recipeYield
      ? await factorToDefault(product, product.recipeYield.unitId)
      : 1;
    if (yieldFactor === null) return null;
    const batches =
      total / ((product.recipeYield?.quantity ?? 1) * yieldFactor);
    const result: Array<{
      productName: string;
      depth: number;
      quantity: number;
      unitName: string;
    }> = [];
    for (const row of await getRecipe(product._id)) {
      const ingredient = await getProduct(row.ingredientProductId);
      const quantity = row.quantity * batches;
      result.push({
        productName: ingredient?.name ?? "Ukendt produkt",
        depth,
        quantity: normalizeStock(quantity),
        unitName: await unitName(row.unitId, ""),
      });
      if (!ingredient || path.has(ingredient._id) || depth >= 4) continue;
      const factor = await factorToDefault(ingredient, row.unitId);
      if (factor === null) continue;
      const children = await recipeRows(
        ingredient,
        quantity * factor,
        depth + 1,
        new Set([...path, ingredient._id]),
      );
      if (children) result.push(...children);
    }
    return result;
  }
}

// Components before the products that use them, then the longest lead time first.
function prepOrder<T extends { product: Doc<"products"> }>(
  items: T[],
  usedBy: (item: T, other: T) => boolean,
) {
  // A component is as urgent as the slowest planned product that uses it.
  const leadTime = new Map(
    items.map((item) => [
      item,
      Math.max(
        ...items
          .filter((other) => other === item || usedBy(item, other))
          .map((other) => other.product.prepLeadTimeHours ?? 0),
      ),
    ]),
  );
  const rank = (a: T, b: T) =>
    leadTime.get(b)! - leadTime.get(a)! ||
    a.product.name.localeCompare(b.product.name, "da");
  const remaining = [...items];
  const result: T[] = [];
  while (remaining.length) {
    const ready = remaining.filter(
      (item) => !remaining.some((other) => other !== item && usedBy(other, item)),
    );
    // A circular recipe falls back to plain ranking.
    const next = (ready.length ? ready : remaining).sort(rank)[0];
    result.push(next);
    remaining.splice(remaining.indexOf(next), 1);
  }
  return result;
}

// The standing order first. A product it doesn't know keeps its automatic place,
// but still comes after its components and before the products that use it.
function applyPrepOrder<T extends { product: Doc<"products"> }>(
  automatic: T[],
  order: Id<"products">[],
  usedBy: (item: T, other: T) => boolean,
) {
  const rank = new Map(order.map((id, index) => [id, index]));
  const result = automatic
    .filter((item) => rank.has(item.product._id))
    .sort((a, b) => rank.get(a.product._id)! - rank.get(b.product._id)!);
  automatic.forEach((item, index) => {
    if (rank.has(item.product._id)) return;
    const previous = index ? result.indexOf(automatic[index - 1]) + 1 : 0;
    const first = result.findLastIndex((other) => usedBy(other, item)) + 1;
    const user = result.findIndex((other) => usedBy(item, other));
    const last = user < 0 ? result.length : user;
    result.splice(Math.max(first, Math.min(previous, last)), 0, item);
  });
  return result;
}

// Clients from before the Levering page send the order day instead of the delivery day.
function deliveryDay(supplier: Doc<"internalSuppliers"> | null, date: string) {
  return weekdayOnOrAfter(date, planWeekdays(supplier).deliveryWeekdays);
}

export const setChecked = mutation({
  args: {
    locationId: v.id("locations"),
    // A day on or before the delivery day. See deliveryDay.
    date: v.string(),
    productId: v.id("products"),
    unitId: v.id("units"),
    total: v.number(),
    checked: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "prepplan.use", PAGE);
    requireLocationAccess(auth, args.locationId);
    try {
      parseDateKey(args.date);
    } catch {
      throw new ConvexError("Datoen er ugyldig");
    }
    const { organizationId } = auth;
    const [location, product, supplier] = await Promise.all([
      ctx.db.get("locations", args.locationId),
      ctx.db.get("products", args.productId),
      getInternalSupplier(ctx, organizationId, args.locationId),
    ]);
    if (
      location?.organizationId !== organizationId ||
      product?.organizationId !== organizationId
    ) {
      throw new ConvexError("Prepplanen blev ikke fundet. Opdatér siden.");
    }
    // Reject a toggle made from a stale screen, so it can't replace a newer check.
    if (supplier?.active === false) {
      throw new ConvexError("Prepplanen er ikke længere tilgængelig");
    }
    const deliveryDate = deliveryDay(supplier, args.date);
    const [target, existing] = await Promise.all([
      loadPlanTargetItem(
        ctx,
        organizationId,
        args.locationId,
        deliveryDate,
        product,
        args.unitId,
      ),
      ctx.db
        .query("prepPlanChecks")
        .withIndex("by_org_location_planDate_product_unit", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId)
            .eq("planDate", deliveryDate)
            .eq("productId", args.productId)
            .eq("unitId", args.unitId),
        )
        .take(MAX_CHECKS),
    ]);
    if (target.total !== args.total) {
      throw new ConvexError("Prepplanen er ændret. Tjek mængden igen.");
    }
    await Promise.all(
      existing.map((row) => ctx.db.delete("prepPlanChecks", row._id)),
    );
    if (!args.checked) return null;
    await ctx.db.insert("prepPlanChecks", {
      organizationId,
      locationId: args.locationId,
      planDate: deliveryDate,
      productId: args.productId,
      unitId: args.unitId,
      total: args.total,
      checkedAt: Date.now(),
      checkedBy: auth.userIdentifier,
      checkedByName: auth.userName,
    });
    return null;
  },
});

// Remembers which unit the Prepplan shows a product's total in, for the whole organization.
export const setDisplayUnit = mutation({
  args: {
    productId: v.id("products"),
    unitId: v.union(v.id("units"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId } = await requireCatalogManager(ctx);
    const product = await ctx.db.get("products", args.productId);
    if (product?.organizationId !== organizationId) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    if (args.unitId && args.unitId !== product.defaultUnitId) {
      const unitId = args.unitId;
      const row = await ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", product._id)
            .eq("unitId", unitId),
        )
        .unique();
      if (!row) throw new ConvexError("Enheden findes ikke på produktet");
    }
    await ctx.db.patch("products", product._id, {
      prepDisplayUnitId: args.unitId ?? undefined,
    });
    return null;
  },
});

// Saves the standing order the supplier's products are prepped in. An empty list
// returns to the automatic order.
export const setPrepOrder = mutation({
  args: {
    locationId: v.id("locations"),
    // The products on the open day. Saved products that aren't on it keep their place.
    productIds: v.array(v.id("products")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "prepplan.use", PAGE);
    requireLocationAccess(auth, args.locationId);
    const { organizationId } = auth;
    const supplier = await getInternalSupplier(
      ctx,
      organizationId,
      args.locationId,
    );
    if (!supplier || supplier.active === false) {
      throw new ConvexError("Prepplanen er ikke længere tilgængelig");
    }
    const ids = [...new Set(args.productIds)];
    if (!ids.length) {
      await ctx.db.patch("internalSuppliers", supplier._id, {
        prepProductOrder: undefined,
      });
      return null;
    }
    const all = new Set([...(supplier.prepProductOrder ?? []), ...ids]);
    if (all.size > MAX_PREP_ORDER) {
      throw new ConvexError("Der er for mange produkter i rækkefølgen");
    }
    const products = await Promise.all(
      [...all].map((id) => ctx.db.get("products", id)),
    );
    const existing = new Set(
      products.flatMap((product) =>
        product?.organizationId === organizationId ? [product._id] : [],
      ),
    );
    if (ids.some((id) => !existing.has(id))) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    const visible = new Set(ids);
    let index = 0;
    await ctx.db.patch("internalSuppliers", supplier._id, {
      prepProductOrder: [...all]
        .filter((id) => existing.has(id))
        .map((id) => (visible.has(id) ? ids[index++] : id)),
    });
    return null;
  },
});

// Remembers the order the supplier's deliveries are packed in, for future deliveries.
export const setDeliveryOrder = mutation({
  args: {
    locationId: v.id("locations"),
    locationIds: v.array(v.id("locations")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "prepplan.use", PAGE);
    requireLocationAccess(auth, args.locationId);
    const { organizationId } = auth;
    const supplier = await getInternalSupplier(
      ctx,
      organizationId,
      args.locationId,
    );
    if (!supplier || supplier.active === false) {
      throw new ConvexError("Prepplanen er ikke længere tilgængelig");
    }
    const ids = [...new Set(args.locationIds)];
    if (ids.length > MAX_SUPPLIERS) {
      throw new ConvexError("Der er for mange lokationer");
    }
    const locations = await Promise.all(
      ids.map((id) => ctx.db.get("locations", id)),
    );
    for (const location of locations) {
      if (location?.organizationId !== organizationId) {
        throw new ConvexError("Lokationen blev ikke fundet");
      }
    }
    await ctx.db.patch("internalSuppliers", supplier._id, {
      deliveryLocationOrder: ids,
    });
    return null;
  },
});

// Marks one ordering location's product as packed, optionally with its temperature.
export const setPacked = mutation({
  args: {
    locationId: v.id("locations"),
    // A day on or before the delivery day. See deliveryDay.
    date: v.string(),
    deliveryLocationId: v.id("locations"),
    productId: v.id("products"),
    unitId: v.id("units"),
    // The ordered quantity on the screen, so a change made from a stale one is rejected.
    quantity: v.number(),
    // What is loaded instead, in the same unit. Zero when nothing is sent.
    packedQuantity: v.optional(v.number()),
    packed: v.boolean(),
    temperatureCelsius: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "prepplan.use", PAGE);
    requireLocationAccess(auth, args.locationId);
    try {
      parseDateKey(args.date);
    } catch {
      throw new ConvexError("Datoen er ugyldig");
    }
    const temperature = args.temperatureCelsius;
    if (
      temperature !== undefined &&
      !(temperature >= MIN_TEMPERATURE && temperature <= MAX_TEMPERATURE)
    ) {
      throw new ConvexError(
        `Temperaturen skal være mellem ${MIN_TEMPERATURE} og ${MAX_TEMPERATURE} °C`,
      );
    }
    if (
      args.packedQuantity !== undefined &&
      !(Number.isFinite(args.packedQuantity) && args.packedQuantity >= 0)
    ) {
      throw new ConvexError("Mængden skal være 0 eller mere");
    }
    const packedQuantity = normalizeStock(args.packedQuantity ?? args.quantity);
    const { organizationId } = auth;
    const [supplier, product] = await Promise.all([
      getInternalSupplier(ctx, organizationId, args.locationId),
      ctx.db.get("products", args.productId),
    ]);
    if (!supplier || supplier.active === false) {
      throw new ConvexError("Prepplanen er ikke længere tilgængelig");
    }
    const deliveryDate = deliveryDay(supplier, args.date);
    // Reject a change made from a stale screen.
    const [target, existing] = await Promise.all([
      loadPlanTargetItem(
        ctx,
        organizationId,
        args.locationId,
        deliveryDate,
        product,
        args.unitId,
        args.deliveryLocationId,
      ),
      ctx.db
        .query("prepPlanPackings")
        .withIndex("by_org_location_planDate_product_unit_store", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId)
            .eq("planDate", deliveryDate)
            .eq("productId", args.productId)
            .eq("unitId", args.unitId)
            .eq("deliveryLocationId", args.deliveryLocationId),
        )
        .take(MAX_CHECKS),
    ]);
    if (target.storeQuantity !== args.quantity) {
      throw new ConvexError("Prepplanen er ændret. Tjek mængden igen.");
    }
    if (
      args.packed &&
      packedQuantity !== args.quantity &&
      !target.storeOpen
    ) {
      throw new ConvexError(
        "Transferen er allerede oprettet. Ret mængden i Transferhistorik.",
      );
    }
    if (
      args.packed &&
      packedQuantity > 0 &&
      temperature === undefined &&
      product?.maxTemperatureCelsius !== undefined
    ) {
      throw new ConvexError(`Indtast temperaturen for ${product.name}`);
    }
    await Promise.all(
      existing.map((row) => ctx.db.delete("prepPlanPackings", row._id)),
    );
    if (!args.packed) return null;
    await ctx.db.insert("prepPlanPackings", {
      organizationId,
      locationId: args.locationId,
      planDate: deliveryDate,
      deliveryLocationId: args.deliveryLocationId,
      productId: args.productId,
      unitId: args.unitId,
      quantity: args.quantity,
      ...(packedQuantity !== args.quantity ? { packedQuantity } : {}),
      ...(temperature !== undefined ? { temperatureCelsius: temperature } : {}),
      packedAt: Date.now(),
      packedBy: auth.userIdentifier,
      packedByName: auth.userName,
    });
    return null;
  },
});

// Splits the changed quantities, packed per ordering location, over its orders.
// The last open order takes the difference. Keyed by order and PlanLine key.
function loadedQuantities(
  orders: Doc<"orders">[],
  orderLinesByOrderId: ReadonlyMap<Id<"orders">, Doc<"orderLines">[]>,
  planLines: ReadonlyMap<Id<"orderLines">, PlanLine>,
  packings: Doc<"prepPlanPackings">[],
) {
  const loaded = new Map<string, number>();
  for (const row of packings) {
    if (row.packedQuantity === undefined) continue;
    const key = `${row.productId}:${row.unitId}`;
    const amounts = orders.flatMap((order) => {
      if (order.locationId !== row.deliveryLocationId) return [];
      const ordered = (orderLinesByOrderId.get(order._id) ?? []).flatMap(
        (line) => {
          const plan = planLines.get(line._id);
          return plan?.key === key ? [plan.quantity] : [];
        },
      );
      return ordered.length
        ? [{ order, quantity: ordered.reduce((sum, value) => sum + value, 0) }]
        : [];
    });
    let rest = row.packedQuantity;
    for (const { order, quantity } of amounts) {
      if (order.fulfillmentStatus !== "open") rest -= quantity;
    }
    const open = amounts.filter(
      ({ order }) => order.fulfillmentStatus === "open",
    );
    for (const [index, { order, quantity }] of open.entries()) {
      const amount = normalizeStock(
        Math.max(
          0,
          index === open.length - 1 ? rest : Math.min(quantity, rest),
        ),
      );
      loaded.set(`${order._id}:${key}`, amount);
      rest -= amount;
    }
  }
  return loaded;
}

// Creates a Transfer for every open order on a fully packed delivery day.
export const createTransfers = mutation({
  args: {
    locationId: v.id("locations"),
    // A day on or before the delivery day. See deliveryDay.
    date: v.string(),
    responsibleUserId: v.string(),
    // Required for each ordering location with a temperature above a Produkt's maximum.
    deviationComments: v.array(
      v.object({ deliveryLocationId: v.id("locations"), comment: v.string() }),
    ),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const auth = await requireTransferManager(ctx, "transfers.new");
    requireLocationAccess(auth, args.locationId);
    try {
      parseDateKey(args.date);
    } catch {
      throw new ConvexError("Datoen er ugyldig");
    }
    const { organizationId } = auth;
    const supplier = await getInternalSupplier(
      ctx,
      organizationId,
      args.locationId,
    );
    if (!supplier || supplier.active === false) {
      throw new ConvexError("Prepplanen er ikke længere tilgængelig");
    }
    const deliveryDate = deliveryDay(supplier, args.date);
    const [{ orders, items, orderLinesByOrderId, planLines }, packings] = await Promise.all([
      loadPlanTotals(ctx, organizationId, args.locationId, deliveryDate),
      ctx.db
        .query("prepPlanPackings")
        .withIndex("by_organizationId_and_locationId_and_planDate", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId)
            .eq("planDate", deliveryDate),
        )
        .take(MAX_CHECKS),
    ]);
    const packed = new Map(
      packings.map((row) => [
        `${row.deliveryLocationId}:${row.productId}:${row.unitId}`,
        row,
      ]),
    );
    for (const item of items) {
      for (const store of item.stores) {
        const row = packed.get(
          `${store.locationId}:${item.productId}:${item.unitId}`,
        );
        if (row?.quantity !== store.quantity) {
          throw new ConvexError(
            "Alle produkter skal være pakket, før transfers kan oprettes",
          );
        }
      }
    }
    const loaded = loadedQuantities(
      orders,
      orderLinesByOrderId,
      planLines,
      packings,
    );
    const temperatures = new Map<string, number>();
    for (const row of packings) {
      if (row.temperatureCelsius === undefined) continue;
      temperatures.set(
        `${row.deliveryLocationId}:${row.productId}`,
        row.temperatureCelsius,
      );
    }
    const comments = new Map(
      args.deviationComments.map((row) => [
        row.deliveryLocationId,
        row.comment,
      ]),
    );
    const transferredAt = Date.now();
    let created = 0;
    for (const order of orders) {
      if (order.fulfillmentStatus !== "open") continue;
      const lines = orderLinesByOrderId.get(order._id) ?? [];
      const resolved = await Promise.all(
        lines.flatMap(({ productId, unitId, ...line }) =>
          productId && unitId
            ? [
                resolveOrderLine(ctx, auth, {
                  ...line,
                  productId,
                  unitId,
                }).then(({ item }) => ({ item, plan: planLines.get(line._id) })),
              ]
            : [],
        ),
      );
      const changedKeys = new Set<string>();
      const lineItems = resolved.flatMap(({ item, plan }) => {
        // Archived Produkter can't be sent, as on the order's Transfer page.
        if (!item) return [];
        const amount = plan && loaded.get(`${order._id}:${plan.key}`);
        if (!plan || amount === undefined) return [item];
        if (changedKeys.has(plan.key)) return [];
        changedKeys.add(plan.key);
        const lineCount = resolved.filter(
          (line) => line.plan?.key === plan.key,
        ).length;
        // Keep the ordered unit while the loaded amount fills whole ones.
        const inOrderedUnit = normalizeStock(amount / (plan.factor ?? 1));
        return lineCount === 1 &&
          (Number.isInteger(inOrderedUnit) || !Number.isInteger(item.quantity))
          ? [{ ...item, quantity: inOrderedUnit }]
          : [
              {
                ...item,
                unitId: plan.factor === null ? item.unitId : plan.unitId,
                quantity: amount,
              },
            ];
      });
      if (!lineItems.length) continue;
      const products = new Map(
        lineItems.map((line) => [line.productId, line.maxTemperatureCelsius]),
      );
      const productTemperatures = [];
      const confirmedTemperatureDeviations = [];
      for (const [productId, maximum] of products) {
        if (
          lineItems.every(
            (line) => line.productId !== productId || line.quantity === 0,
          )
        ) {
          continue;
        }
        const temperatureCelsius = temperatures.get(
          `${order.locationId}:${productId}`,
        );
        if (temperatureCelsius === undefined) continue;
        productTemperatures.push({ productId, temperatureCelsius });
        // The comment asked for in the Prepplan confirms the deviation.
        if (maximum !== null && temperatureCelsius > maximum) {
          confirmedTemperatureDeviations.push({
            productId,
            maxTemperatureCelsius: maximum,
          });
        }
      }
      const comment = comments.get(order.locationId);
      await insertTransfer(ctx, auth, {
        fromLocationId: args.locationId,
        toLocationId: order.locationId,
        responsibleUserId: args.responsibleUserId,
        ...(comment !== undefined ? { comment } : {}),
        transferredAt,
        items: lineItems.map(({ productId, unitId, quantity }) => ({
          productId,
          unitId,
          quantity,
        })),
        productTemperatures,
        confirmedTemperatureDeviations,
        orderId: order._id,
        orderVersion: orderVersion(order),
      });
      created += 1;
    }
    if (!created) {
      throw new ConvexError(
        "Der er ingen åbne bestillinger at oprette transfers for",
      );
    }
    return created;
  },
});

const REPORT_DAYS = 14;
const MAX_REPORT_TRANSFERS = 200;

// Delivered internal orders from the last two weeks, by delivery day, with
// the lines that differ from the order, so missing Produkter can be followed up.
export const reports = query({
  args: {
    locationId: v.optional(v.id("locations")),
    // Sent by the client so the window rolls over on an open page.
    now: v.optional(v.number()),
  },
  returns: v.union(
    v.null(),
    v.object({
      suppliers: v.array(
        v.object({ locationId: v.id("locations"), locationName: v.string() }),
      ),
      locationId: v.id("locations"),
      days: v.array(
        v.object({
          date: v.string(),
          deliveries: v.array(
            v.object({
              transferId: v.id("transfers"),
              locationName: v.string(),
              transferredAt: v.number(),
              received: v.boolean(),
              receiptComment: v.union(v.string(), v.null()),
              // Only the lines that differ from the order.
              lines: v.array(receiptLineValidator),
            }),
          ),
        }),
      ),
      truncated: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "prepplan.use", PAGE);
    const entries = await loadSuppliers(ctx, auth);
    const selected =
      entries.find((entry) => entry.supplier.locationId === args.locationId) ??
      entries[0];
    if (!selected) return null;
    const { supplier, location } = selected;
    const timeZone = await resolveTimeZone(ctx, auth.organizationId, location);
    const since = (args.now ?? Date.now()) - REPORT_DAYS * 24 * 60 * 60 * 1000;
    const rows = await ctx.db
      .query("transfers")
      .withIndex(
        "by_organizationId_and_fromLocationId_and_transferredAt",
        (q) =>
          q
            .eq("organizationId", auth.organizationId)
            .eq("fromLocationId", supplier.locationId)
            .gte("transferredAt", since),
      )
      .order("desc")
      .take(MAX_REPORT_TRANSFERS + 1);
    const deliveries = await Promise.all(
      rows.slice(0, MAX_REPORT_TRANSFERS).map(async (transfer) => {
        if (!transfer.orderId) return null;
        const changed =
          transfer.sentQuantityChanged === true ||
          transfer.receivedQuantityChanged === true;
        const [order, to, lines] = await Promise.all([
          ctx.db.get("orders", transfer.orderId),
          ctx.db.get("locations", transfer.toLocationId),
          changed ? transferLines(ctx, transfer) : [],
        ]);
        return {
          date: order?.planDate
            ? weekdayOnOrAfter(order.planDate, supplier.deliveryWeekdays)
            : dateKey(transfer.transferredAt, timeZone),
          delivery: {
            transferId: transfer._id,
            locationName: to?.name ?? order?.locationName ?? "Ukendt lokation",
            transferredAt: transfer.transferredAt,
            received: transfer.receiptStatus === "registered",
            receiptComment: transfer.receiptComment ?? null,
            lines: lines.filter((line) => line.quantityChanged),
          },
        };
      }),
    );
    const byDate = new Map<
      string,
      NonNullable<(typeof deliveries)[number]>["delivery"][]
    >();
    for (const row of deliveries) {
      if (!row) continue;
      byDate.set(row.date, [...(byDate.get(row.date) ?? []), row.delivery]);
    }
    return {
      suppliers: entries.map(({ supplier }) => ({
        locationId: supplier.locationId,
        locationName: supplier.locationName,
      })),
      locationId: supplier.locationId,
      days: [...byDate]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([date, rows]) => ({
          date,
          deliveries: rows.sort((a, b) =>
            a.locationName.localeCompare(b.locationName, "da"),
          ),
        })),
      truncated: rows.length > MAX_REPORT_TRANSFERS,
    };
  },
});
