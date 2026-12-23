import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export const MAX_PRODUCT_UNITS = 200;
const MAX_ROWS = 2000;
const MIN_PRODUCTS = 40;

/**
 * Reads the rows belonging to each of many products. One read of all rows takes
 * a fraction of the time of a read per product. Short lists, and organizations
 * with very many rows, read per product.
 */
export async function rowsByProduct<Row extends { productId: Id<"products"> }>(
  products: { _id: Id<"products"> }[],
  readAll: (limit: number) => Promise<Row[]>,
  readOne: (productId: Id<"products">) => Promise<Row[]>,
): Promise<Row[][]> {
  if (products.length >= MIN_PRODUCTS) {
    const all = await readAll(MAX_ROWS + 1);
    if (all.length <= MAX_ROWS) {
      const byProduct = new Map<Id<"products">, Row[]>();
      for (const row of all) {
        const rows = byProduct.get(row.productId);
        if (rows) rows.push(row);
        else byProduct.set(row.productId, [row]);
      }
      return products.map((product) => byProduct.get(product._id) ?? []);
    }
  }
  return await Promise.all(products.map((product) => readOne(product._id)));
}

export function productUnitsByProduct(
  ctx: QueryCtx,
  organizationId: string,
  products: { _id: Id<"products"> }[],
) {
  return rowsByProduct(
    products,
    (limit) =>
      ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(limit),
    (productId) =>
      ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", productId),
        )
        .take(MAX_PRODUCT_UNITS + 1),
  );
}

/** Whether each product has a recipe. */
export async function recipesByProduct(
  ctx: QueryCtx,
  organizationId: string,
  products: { _id: Id<"products"> }[],
) {
  const rows = await rowsByProduct(
    products,
    (limit) =>
      ctx.db
        .query("productIngredients")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(limit),
    (productId) =>
      ctx.db
        .query("productIngredients")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", productId),
        )
        .take(1),
  );
  return rows.map((ingredients) => ingredients.length > 0);
}

export async function stockByProduct(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  products: { _id: Id<"products"> }[],
) {
  const rows = await rowsByProduct(
    products,
    (limit) =>
      ctx.db
        .query("locationStock")
        .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("locationId", locationId),
        )
        .take(limit),
    (productId) =>
      ctx.db
        .query("locationStock")
        .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", locationId)
            .eq("productId", productId),
        )
        .take(1),
  );
  return rows.map(([stock]) => stock ?? null);
}
