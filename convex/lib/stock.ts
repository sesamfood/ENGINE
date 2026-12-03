import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type ReadContext = QueryCtx | MutationCtx;

export function normalizeStock(quantity: number) {
  if (!Number.isFinite(quantity)) {
    throw new ConvexError("Lagermængden er ugyldig");
  }
  const normalized = Math.round(quantity * 1e6) / 1e6;
  if (!Number.isFinite(normalized)) {
    throw new ConvexError("Lagermængden er for stor");
  }
  return normalized;
}

export async function toDefaultUnit(
  ctx: ReadContext,
  organizationId: string,
  productId: Id<"products">,
  unitId: Id<"units">,
  quantity: number,
) {
  const productUnit = await ctx.db
    .query("productUnits")
    .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("productId", productId)
        .eq("unitId", unitId),
    )
    .unique();

  return productUnit
    ? normalizeStock(quantity * productUnit.factorToDefault)
    : null;
}

export type StockMovementKind = Exclude<
  Doc<"stockMovements">["kind"],
  "count" | "sale"
>;

function findStock(
  ctx: ReadContext,
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
) {
  return ctx.db
    .query("locationStock")
    .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("locationId", locationId)
        .eq("productId", productId),
    )
    .unique();
}

// Logs a stock change at its business time. A change dated before the product's
// last Count is only logged: the Count already reflects it, but the earlier
// period's svind changes.
export async function addStock(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
  delta: number,
  movement: {
    kind: StockMovementKind;
    occurredAt: number;
    sourceId?: string;
    // The default unit delta was recorded in, when it may have changed since.
    unitId?: Id<"units">;
  },
) {
  const product = await ctx.db.get("products", productId);
  if (product?.organizationId !== organizationId) return;
  const unitId = movement.unitId ?? product.defaultUnitId;
  const logged = normalizeStock(delta);
  if (logged === 0) return;
  delta =
    unitId === product.defaultUnitId
      ? logged
      : await toDefaultUnit(ctx, organizationId, productId, unitId, logged) ??
        logged;
  await ctx.db.insert("stockMovements", {
    organizationId,
    locationId,
    productId,
    unitId,
    kind: movement.kind,
    quantity: logged,
    occurredAt: movement.occurredAt,
    sourceId: movement.sourceId,
  });
  const current = await findStock(ctx, organizationId, locationId, productId);
  if (
    current?.lastCountedAt !== undefined &&
    movement.occurredAt < current.lastCountedAt
  )
    return;
  const updatedAt = Date.now();

  if (current) {
    await ctx.db.patch("locationStock", current._id, {
      quantity: normalizeStock(current.quantity + delta),
      updatedAt,
    });
    return;
  }

  await ctx.db.insert("locationStock", {
    organizationId,
    locationId,
    productId,
    quantity: delta,
    updatedAt,
  });
}

// Latest logged Count of a product at or before a time.
export function findCountMovement(
  ctx: ReadContext,
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
  from: number,
  to: number,
) {
  return ctx.db
    .query("stockMovements")
    .withIndex(
      "by_org_location_product_kind_occurredAt",
      (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("productId", productId)
          .eq("kind", "count")
          .gte("occurredAt", from)
          .lte("occurredAt", to),
    )
    .order("desc")
    .first();
}

// Overwrites stock with a counted quantity and logs it as a balance.
export async function setStock(
  ctx: MutationCtx,
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
  quantity: number,
  countedAt: number,
  count: { countId: Id<"counts">; unitId: Id<"units">; salesDeducted: boolean },
) {
  const current = await findStock(ctx, organizationId, locationId, productId);
  const previous =
    current?.lastCountedAt === undefined
      ? null
      : await findCountMovement(
          ctx,
          organizationId,
          locationId,
          productId,
          current.lastCountedAt,
          current.lastCountedAt,
        );
  const previousQuantity = !previous
    ? null
    : previous.unitId === count.unitId
      ? previous.quantity
      : await toDefaultUnit(
          ctx,
          organizationId,
          productId,
          previous.unitId,
          previous.quantity,
        );
  await ctx.db.insert("stockMovements", {
    organizationId,
    locationId,
    productId,
    unitId: count.unitId,
    kind: "count",
    quantity: normalizeStock(quantity),
    occurredAt: countedAt,
    sourceId: count.countId,
    ...(previous && previousQuantity !== null
      ? {
          previousCountAt: previous.occurredAt,
          previousCountQuantity: previousQuantity,
        }
      : {}),
    salesDeducted: count.salesDeducted,
  });
  const next = {
    quantity: normalizeStock(quantity),
    updatedAt: countedAt,
    lastCountedAt: countedAt,
    onlinePosSalesQuantity: undefined,
  };

  if (current) {
    await ctx.db.patch("locationStock", current._id, next);
    return current;
  }

  await ctx.db.insert("locationStock", {
    organizationId,
    locationId,
    productId,
    ...next,
  });
  return null;
}
