import {
  MAX_PREP_DAY_CHOICES,
  PREP_DAY_CHOICES,
  DEFAULT_ORDER_DEADLINE_MINUTE,
  planWeekdays,
  validPrepDayChoices,
} from "../lib/prep-days";
import { orderUnitRule } from "../lib/internal-order-units";
import { MAX_CATEGORIES_PER_ORGANIZATION } from "./lib/categoryHierarchy";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { recordAudit } from "./lib/audit";
import { orderChangeReader } from "./lib/orderChanges";
import { listProductUnitOptions } from "./lib/productUnits";
import { invalidateSalesStockMappings } from "./lib/salesStock";
import {
  forecastSettings,
  forecastSettingsFields,
  requireForecastSettings,
} from "./lib/orderForecastSettings";
import {
  requireLocationAccess,
  requireOrganizationAdmin,
  requireTransferManager,
  resolveLocationFilter,
  type OrganizationAuth,
} from "./lib/auth";

const MAX_LOCATIONS = 200;
const MAX_SUPPLIER_PRODUCTS = 2000;
const MAX_UNIT_SETTINGS = 5000;
const unitOverrideValidator = v.object({
  productId: v.id("products"),
  unitId: v.id("units"),
  enabled: v.boolean(),
});
const MAX_OPEN_ORDERS = 100;
const MAX_ORDER_LINES = 200;

function sameIdSet<T extends string>(a: readonly T[], b: readonly T[]) {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

export function getInternalSupplier(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
) {
  return ctx.db
    .query("internalSuppliers")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .unique();
}

export function canOrderFrom(
  supplier: Doc<"internalSuppliers">,
  locationId: Id<"locations">,
) {
  return (
    supplier.active !== false &&
    supplier.locationId !== locationId &&
    (supplier.allLocations !== false ||
      supplier.orderingLocationIds.includes(locationId))
  );
}

async function listLocations(ctx: QueryCtx, organizationId: string) {
  return await ctx.db
    .query("locations")
    .withIndex("by_organizationId_and_normalizedName", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(MAX_LOCATIONS);
}

export const getSettings = query({
  args: {},
  returns: v.object({
    locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
    suppliers: v.array(
      v.object({
        locationId: v.id("locations"),
        active: v.boolean(),
        allLocations: v.boolean(),
        orderingLocationIds: v.array(v.id("locations")),
        productIds: v.array(v.id("products")),
        disabledUnitIds: v.array(v.id("units")),
        unitOverrides: v.array(unitOverrideValidator),
        orderWindowWeekdays: v.array(v.number()),
        orderDeadlineMinute: v.number(),
        prepWeekdays: v.array(v.number()),
        deliveryWeekdays: v.array(v.number()),
        allowExtraOrders: v.boolean(),
        planDayChoices: v.number(),
        bottomCategoryIds: v.array(v.id("categories")),
        ...forecastSettingsFields,
      }),
    ),
  }),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganizationAdmin(ctx);
    const [locations, suppliers] = await Promise.all([
      listLocations(ctx, organizationId),
      ctx.db
        .query("internalSuppliers")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_LOCATIONS),
    ]);
    const locationIds = new Set(locations.map((location) => location._id));
    return {
      locations: locations.map((location) => ({
        id: location._id,
        name: location.name,
      })),
      // Deleted locations drop out here and are removed on the next save.
      suppliers: suppliers.flatMap((supplier) =>
        locationIds.has(supplier.locationId)
          ? [
              {
                locationId: supplier.locationId,
                active: supplier.active !== false,
                allLocations: supplier.allLocations !== false,
                orderingLocationIds: supplier.orderingLocationIds.filter((id) =>
                  locationIds.has(id),
                ),
                productIds: supplier.productIds,
                disabledUnitIds: supplier.disabledUnitIds ?? [],
                unitOverrides: supplier.unitOverrides ?? [],
                orderWindowWeekdays: supplier.orderWindowWeekdays ?? [],
                orderDeadlineMinute:
                  supplier.orderDeadlineMinute ?? DEFAULT_ORDER_DEADLINE_MINUTE,
                ...planWeekdays(supplier),
                allowExtraOrders: supplier.allowExtraOrders !== false,
                planDayChoices: supplier.planDayChoices ?? PREP_DAY_CHOICES,
                bottomCategoryIds: supplier.bottomCategoryIds ?? [],
                ...forecastSettings(supplier),
              },
            ]
          : [],
      ),
    };
  },
});

export const saveSupplier = mutation({
  args: {
    locationId: v.id("locations"),
    active: v.boolean(),
    allLocations: v.boolean(),
    orderingLocationIds: v.array(v.id("locations")),
    productIds: v.array(v.id("products")),
    // Optional so older clients keep the stored windows.
    orderWindowWeekdays: v.optional(v.array(v.number())),
    orderDeadlineMinute: v.optional(v.number()),
    prepWeekdays: v.optional(v.array(v.number())),
    deliveryWeekdays: v.optional(v.array(v.number())),
    allowExtraOrders: v.optional(v.boolean()),
    planDayChoices: v.optional(v.number()),
    // Optional so older clients keep the stored categories.
    bottomCategoryIds: v.optional(v.array(v.id("categories"))),
    // Optional so older clients keep the stored units.
    disabledUnitIds: v.optional(v.array(v.id("units"))),
    unitOverrides: v.optional(v.array(unitOverrideValidator)),
    ...forecastSettingsFields,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireOrganizationAdmin(ctx);
    const { organizationId } = auth;
    const orderingLocationIds = [...new Set(args.orderingLocationIds)];
    const productIds = [...new Set(args.productIds)];
    if (orderingLocationIds.length > MAX_LOCATIONS) {
      throw new ConvexError("Der er valgt for mange lokationer");
    }
    if (productIds.length > MAX_SUPPLIER_PRODUCTS) {
      throw new ConvexError(
        `Vælg højst ${MAX_SUPPLIER_PRODUCTS} Produkter pr. lokation`,
      );
    }
    if (orderingLocationIds.includes(args.locationId)) {
      throw new ConvexError("En lokation kan ikke bestille hos sig selv");
    }
    for (const locationId of [args.locationId, ...orderingLocationIds]) {
      const location = await ctx.db.get("locations", locationId);
      if (location?.organizationId !== organizationId) {
        throw new ConvexError("Lokationen blev ikke fundet. Opdatér siden.");
      }
    }
    for (const productId of productIds) {
      const product = await ctx.db.get("products", productId);
      if (
        product?.organizationId !== organizationId ||
        product.status !== "active"
      ) {
        throw new ConvexError("Et produkt blev ikke fundet. Opdatér siden.");
      }
    }
    const bottomCategoryIds = args.bottomCategoryIds && [
      ...new Set(args.bottomCategoryIds),
    ];
    if ((bottomCategoryIds?.length ?? 0) > MAX_CATEGORIES_PER_ORGANIZATION) {
      throw new ConvexError("Der er valgt for mange kategorier");
    }
    for (const categoryId of bottomCategoryIds ?? []) {
      const category = await ctx.db.get("categories", categoryId);
      if (category?.organizationId !== organizationId) {
        throw new ConvexError("En kategori blev ikke fundet. Opdatér siden.");
      }
    }
    const disabledUnitIds = args.disabledUnitIds && [
      ...new Set(args.disabledUnitIds),
    ];
    // Only Produkter the supplier offers keep overrides.
    const offered = new Set(productIds);
    const unitOverrides = args.unitOverrides && [
      ...new Map(
        args.unitOverrides
          .filter((item) => offered.has(item.productId))
          .map((item) => [`${item.productId}:${item.unitId}`, item]),
      ).values(),
    ];
    if (
      (disabledUnitIds?.length ?? 0) + (unitOverrides?.length ?? 0) >
      MAX_UNIT_SETTINGS
    ) {
      throw new ConvexError("Der er tilpasset for mange enheder");
    }
    const checkedUnits = new Set<Id<"units">>();
    for (const unitId of [
      ...(disabledUnitIds ?? []),
      ...(unitOverrides ?? []).map((item) => item.unitId),
    ]) {
      if (checkedUnits.has(unitId)) continue;
      const unit = await ctx.db.get("units", unitId);
      if (unit?.organizationId !== organizationId) {
        throw new ConvexError("En enhed blev ikke fundet. Opdatér siden.");
      }
      checkedUnits.add(unitId);
    }
    if (
      args.orderWindowWeekdays?.some(
        (day) => !Number.isInteger(day) || day < 0 || day > 6,
      )
    ) {
      throw new ConvexError("Bestillingsvinduerne er ugyldige");
    }
    if (
      args.orderDeadlineMinute !== undefined &&
      (!Number.isInteger(args.orderDeadlineMinute) ||
        args.orderDeadlineMinute < 0 ||
        args.orderDeadlineMinute > 1_439)
    ) {
      throw new ConvexError("Bestillingsfristen er ugyldig");
    }
    for (const days of [args.prepWeekdays, args.deliveryWeekdays]) {
      if (!days) continue;
      if (days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
        throw new ConvexError("Prepdagene eller leveringsdagene er ugyldige");
      }
      if (!days.length) {
        throw new ConvexError("Vælg mindst én prepdag og én leveringsdag");
      }
    }
    if (
      args.planDayChoices !== undefined &&
      !validPrepDayChoices(args.planDayChoices)
    ) {
      throw new ConvexError(
        `Vælg fra 1 til ${MAX_PREP_DAY_CHOICES} bestillingsdage frem`,
      );
    }
    const current = await getInternalSupplier(
      ctx,
      organizationId,
      args.locationId,
    );
    const next = {
      ...(args.orderWindowWeekdays
        ? {
            orderWindowWeekdays: [...new Set(args.orderWindowWeekdays)].sort(),
          }
        : {}),
      ...(args.orderDeadlineMinute === undefined
        ? {}
        : { orderDeadlineMinute: args.orderDeadlineMinute }),
      ...(args.prepWeekdays
        ? { prepWeekdays: [...new Set(args.prepWeekdays)].sort() }
        : {}),
      ...(args.deliveryWeekdays
        ? { deliveryWeekdays: [...new Set(args.deliveryWeekdays)].sort() }
        : {}),
      ...(args.planDayChoices === undefined
        ? {}
        : { planDayChoices: args.planDayChoices }),
      ...(args.allowExtraOrders === undefined
        ? {}
        : { allowExtraOrders: args.allowExtraOrders }),
      ...(bottomCategoryIds ? { bottomCategoryIds } : {}),
      ...(disabledUnitIds ? { disabledUnitIds } : {}),
      ...(unitOverrides ? { unitOverrides } : {}),
      active: args.active,
      allLocations: args.allLocations,
      orderingLocationIds,
      productIds,
      ...requireForecastSettings(args),
      updatedAt: Date.now(),
    };
    const supplyChanged =
      !current ||
      (current.active !== false) !== args.active ||
      (current.allLocations !== false) !== args.allLocations ||
      !sameIdSet(current.orderingLocationIds, orderingLocationIds) ||
      !sameIdSet(current.productIds, productIds);
    const id = current
      ? (await ctx.db.patch("internalSuppliers", current._id, next),
        current._id)
      : await ctx.db.insert("internalSuppliers", {
          organizationId,
          locationId: args.locationId,
          ...next,
        });
    if (supplyChanged) {
      await invalidateSalesStockMappings(ctx, organizationId);
    }
    await recordAudit(ctx, auth, {
      action: "internalOrders.supplierSaved",
      entityTable: "internalSuppliers",
      entityId: id,
      locationId: args.locationId,
      summary: `Intern leverandør gemt med ${productIds.length} Produkter og ${args.allLocations ? "alle" : orderingLocationIds.length} lokationer`,
    });
    return null;
  },
});

// Allows or blocks ordering one Produkt in one unit. Used from the Prepplan;
// saveSupplier replaces all of them at once.
export const setProductUnitEnabled = mutation({
  args: {
    locationId: v.id("locations"),
    productId: v.id("products"),
    unitId: v.id("units"),
    enabled: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { locationId, productId, unitId, enabled }) => {
    const auth = await requireOrganizationAdmin(ctx);
    const { organizationId } = auth;
    const [supplier, product] = await Promise.all([
      getInternalSupplier(ctx, organizationId, locationId),
      ctx.db.get("products", productId),
    ]);
    if (
      !supplier?.productIds.includes(productId) ||
      product?.organizationId !== organizationId
    ) {
      throw new ConvexError("Produktet kan ikke bestilles her. Opdatér siden.");
    }
    const unitIds = new Set([
      product.defaultUnitId,
      ...(await listProductUnitOptions(ctx, product)).map((unit) => unit.id),
    ]);
    if (!unitIds.has(unitId)) {
      throw new ConvexError("Enheden findes ikke på produktet");
    }
    const unitOverrides = (supplier.unitOverrides ?? []).filter(
      (item) => item.productId !== productId || item.unitId !== unitId,
    );
    // Only differences from the supplier-wide setting are stored.
    if (enabled === Boolean(supplier.disabledUnitIds?.includes(unitId))) {
      unitOverrides.push({ productId, unitId, enabled });
    }
    const unitEnabled = orderUnitRule({ ...supplier, unitOverrides });
    if (![...unitIds].some((id) => unitEnabled(productId, id))) {
      throw new ConvexError("Produktet skal kunne bestilles i mindst én enhed");
    }
    if (
      (supplier.disabledUnitIds?.length ?? 0) + unitOverrides.length >
      MAX_UNIT_SETTINGS
    ) {
      throw new ConvexError("Der er tilpasset for mange enheder");
    }
    await ctx.db.patch("internalSuppliers", supplier._id, {
      unitOverrides,
      updatedAt: Date.now(),
    });
    await recordAudit(ctx, auth, {
      action: "internalOrders.supplierSaved",
      entityTable: "internalSuppliers",
      entityId: supplier._id,
      locationId,
      summary: `Bestillingsenheder for ${product.name} blev ændret`,
    });
    return null;
  },
});

export const removeSupplier = mutation({
  args: { locationId: v.id("locations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireOrganizationAdmin(ctx);
    const current = await getInternalSupplier(
      ctx,
      auth.organizationId,
      args.locationId,
    );
    if (!current) return null;
    // Open orders stay visible under Transfer, so they can still be fulfilled.
    await ctx.db.delete("internalSuppliers", current._id);
    await invalidateSalesStockMappings(ctx, auth.organizationId);
    await recordAudit(ctx, auth, {
      action: "internalOrders.supplierRemoved",
      entityTable: "internalSuppliers",
      entityId: current._id,
      locationId: args.locationId,
      summary: "Intern leverandør fjernet",
    });
    return null;
  },
});

async function locationName(ctx: QueryCtx, locationId: Id<"locations">) {
  return (await ctx.db.get("locations", locationId))?.name ?? "Ukendt lokation";
}

async function openOrderSummary(ctx: QueryCtx, order: Doc<"orders">) {
  const fulfillingLocationId = order.fulfillingLocationId;
  if (!fulfillingLocationId)
    throw new ConvexError("Bestillingen er ikke intern");
  return {
    id: order._id,
    locationId: order.locationId,
    locationName: await locationName(ctx, order.locationId),
    fulfillingLocationId,
    fulfillingLocationName: await locationName(ctx, fulfillingLocationId),
    createdAt: order.createdAt,
    createdByName: order.createdByName,
    itemCount: order.itemCount,
    comment: order.comment,
  };
}

const openOrderValidator = v.object({
  id: v.id("orders"),
  locationId: v.id("locations"),
  locationName: v.string(),
  fulfillingLocationId: v.id("locations"),
  fulfillingLocationName: v.string(),
  createdAt: v.number(),
  createdByName: v.string(),
  itemCount: v.number(),
  comment: v.optional(v.string()),
});

// Null when internal orders are not in use, so the Transfer page can hide the tab.
export const listOpenOrders = query({
  args: {},
  returns: v.union(
    v.array(
      openOrderValidator.extend({
        // Someone changed a quantity while loading the order.
        quantityChanged: v.boolean(),
      }),
    ),
    v.null(),
  ),
  handler: async (ctx) => {
    const auth = await requireTransferManager(ctx, "transfers.new");
    if (auth.disabledFeatures.has("ordering")) return null;
    const filter = resolveLocationFilter(auth);
    const open = (locationId?: Id<"locations">) =>
      ctx.db
        .query("orders")
        .withIndex(
          "by_org_fulfillmentStatus_fulfillingLocation_createdAt",
          (q) => {
            const byStatus = q
              .eq("organizationId", auth.organizationId)
              .eq("fulfillmentStatus", "open");
            return locationId
              ? byStatus.eq("fulfillingLocationId", locationId)
              : byStatus;
          },
        )
        .take(MAX_OPEN_ORDERS);
    const orders =
      filter === "all"
        ? await open()
        : (
            await Promise.all(
              ("locationId" in filter
                ? [filter.locationId]
                : filter.locationIds
              ).map((locationId) => open(locationId)),
            )
          ).flat();
    if (
      !orders.length &&
      !(await ctx.db
        .query("internalSuppliers")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .first())
    ) {
      return null;
    }
    orders.sort((left, right) => left.createdAt - right.createdAt);
    const quantityChanged = orderChangeReader(ctx);
    return await Promise.all(
      orders.slice(0, MAX_OPEN_ORDERS).map(async (order) => ({
        ...(await openOrderSummary(ctx, order)),
        quantityChanged: await quantityChanged(order),
      })),
    );
  },
});

async function getInternalOrder(
  ctx: QueryCtx,
  auth: OrganizationAuth,
  orderId: Id<"orders">,
) {
  const order = await ctx.db.get("orders", orderId);
  if (
    !order ||
    order.organizationId !== auth.organizationId ||
    !order.fulfillingLocationId
  ) {
    throw new ConvexError("Bestillingen blev ikke fundet");
  }
  requireLocationAccess(auth, order.fulfillingLocationId);
  return { ...order, fulfillingLocationId: order.fulfillingLocationId };
}

export function orderVersion(order: Doc<"orders">) {
  return order.editedAt ?? order.createdAt;
}

export async function requireOpenOrder(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  orderId: Id<"orders">,
  version: number | undefined,
) {
  const order = await getInternalOrder(ctx, auth, orderId);
  if (order.fulfillmentStatus === "cancelled") {
    throw new ConvexError("Bestillingen er annulleret");
  }
  if (order.fulfillmentStatus !== "open") {
    throw new ConvexError(
      "Der er allerede oprettet en transfer for bestillingen",
    );
  }
  if (version !== orderVersion(order)) {
    throw new ConvexError(
      "Bestillingen er blevet ændret. Åbn den igen under Bestillinger.",
    );
  }
  return order;
}

export async function resolveOrderLine(
  ctx: QueryCtx,
  auth: OrganizationAuth,
  line: {
    productId: Id<"products">;
    productName: string;
    unitId: Id<"units">;
    unitName: string;
    quantity: number;
  },
) {
  const { productName, unitName, quantity } = line;
  const product = await ctx.db.get("products", line.productId);
  if (
    product?.organizationId !== auth.organizationId ||
    product.status !== "active"
  ) {
    return { unavailable: { productName, unitName, quantity } };
  }
  const units = await listProductUnitOptions(ctx, product);
  // A deleted or merged unit is replaced when the Produkt has one with the same name.
  const normalizedName = unitName.toLocaleLowerCase("da");
  const unit =
    units.find(({ id }) => id === line.unitId) ??
    units.find(({ name }) => name.toLocaleLowerCase("da") === normalizedName);
  return {
    item: {
      productId: product._id,
      productName,
      unitId: unit?.id ?? line.unitId,
      unitName: unit?.name ?? unitName,
      quantity,
      maxTemperatureCelsius: product.maxTemperatureCelsius ?? null,
      units,
    },
  };
}

export const getOpenOrder = query({
  args: { orderId: v.id("orders") },
  returns: v.union(
    openOrderValidator.extend({
      version: v.number(),
      items: v.array(
        v.object({
          productId: v.id("products"),
          productName: v.string(),
          unitId: v.id("units"),
          unitName: v.string(),
          quantity: v.number(),
          maxTemperatureCelsius: v.union(v.number(), v.null()),
          units: v.array(v.object({ id: v.id("units"), name: v.string() })),
        }),
      ),
      unavailableItems: v.array(
        v.object({
          productName: v.string(),
          unitName: v.string(),
          quantity: v.number(),
        }),
      ),
    }),
    v.literal("cancelled"),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const auth = await requireTransferManager(ctx, "transfers.new");
    const order = await getInternalOrder(ctx, auth, args.orderId);
    if (order.fulfillmentStatus === "cancelled") return "cancelled";
    if (order.fulfillmentStatus !== "open") return null;
    const lines = await ctx.db
      .query("orderLines")
      .withIndex("by_organizationId_and_orderId", (q) =>
        q.eq("organizationId", auth.organizationId).eq("orderId", order._id),
      )
      .take(MAX_ORDER_LINES);
    const resolved = await Promise.all(
      lines.flatMap(({ productId, unitId, ...line }) =>
        productId && unitId
          ? [resolveOrderLine(ctx, auth, { ...line, productId, unitId })]
          : [],
      ),
    );
    return {
      ...(await openOrderSummary(ctx, order)),
      version: orderVersion(order),
      items: resolved.flatMap((line) => (line.item ? [line.item] : [])),
      unavailableItems: resolved.flatMap((line) =>
        line.unavailable ? [line.unavailable] : [],
      ),
    };
  },
});
