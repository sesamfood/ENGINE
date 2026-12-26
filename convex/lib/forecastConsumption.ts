import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { loadInternallySuppliedProducts } from "./productStock";
import { normalizeStock, toDefaultUnit } from "./stock";

type Consumption = {
  productId: Id<"products">;
  unitId: Id<"units">;
  quantity: number;
};

export function createForecastConsumptionResolver(
  ctx: QueryCtx,
  organizationId: string,
  {
    expandRecipes = true,
    locationId,
  }: { expandRecipes?: boolean; locationId?: Id<"locations"> } = {},
) {
  // Store in-flight promises so concurrent Promise.all warmup deduplicates
  // shared products, ingredients, unit conversions, and yields.
  const products = new Map<Id<"products">, Promise<Doc<"products"> | null>>();
  const conversions = new Map<string, Promise<number | null>>();
  const recipes = new Map<Id<"products">, Promise<Doc<"productIngredients">[]>>();
  const yields = new Map<Id<"products">, Promise<number | null>>();
  let suppliedProducts: Promise<Set<Id<"products">>> | undefined;
  let recipeRows = 0;

  function loadProduct(productId: Id<"products">) {
    let promise = products.get(productId);
    if (!promise) {
      promise = ctx.db.get("products", productId);
      products.set(productId, promise);
    }
    return promise;
  }

  function loadConversion(productId: Id<"products">, unitId: Id<"units">) {
    const key = `${productId}:${unitId}`;
    let promise = conversions.get(key);
    if (!promise) {
      promise = ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", productId)
            .eq("unitId", unitId),
        )
        .unique()
        .then((unit) => unit?.factorToDefault ?? null);
      conversions.set(key, promise);
    }
    return promise;
  }

  function loadRecipe(productId: Id<"products">) {
    let promise = recipes.get(productId);
    if (!promise) {
      promise = ctx.db
        .query("productIngredients")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", productId),
        )
        .take(201)
        .then((ingredients) => {
          recipeRows += ingredients.length;
          if (ingredients.length > 200 || recipeRows > 10_000)
            throw new ConvexError(
              "Opskrifterne har for mange ingredienser til prognosen",
            );
          return ingredients;
        });
      recipes.set(productId, promise);
    }
    return promise;
  }

  function loadYield(product: Doc<"products">) {
    let promise = yields.get(product._id);
    if (!promise) {
      promise = product.recipeYield
        ? toDefaultUnit(
            ctx,
            organizationId,
            product._id,
            product.recipeYield.unitId,
            product.recipeYield.quantity,
          )
        : Promise.resolve(1);
      yields.set(product._id, promise);
    }
    return promise;
  }

  async function expand(
    productId: Id<"products">,
    unitId: Id<"units">,
    quantity: number,
    path: Set<Id<"products">> = new Set(),
  ): Promise<Consumption[] | null> {
    if (path.has(productId) || path.size >= 20)
      throw new ConvexError(
        "En opskrift er cirkulær eller for dyb til prognosen",
      );
    const product = await loadProduct(productId);
    if (!product || product.organizationId !== organizationId) return null;
    const factor =
      unitId === product.defaultUnitId
        ? 1
        : await loadConversion(productId, unitId);
    if (factor == null) return null;
    const amount = normalizeStock(quantity * factor);
    if (!expandRecipes)
      return [{ productId, unitId: product.defaultUnitId, quantity: amount }];
    if (locationId) {
      const supplied = await (suppliedProducts ??=
        loadInternallySuppliedProducts(ctx, organizationId, locationId));
      if (supplied.has(productId))
        return [{ productId, unitId: product.defaultUnitId, quantity: amount }];
    }
    const ingredients = await loadRecipe(productId);
    if (!ingredients.length)
      return [{ productId, unitId: product.defaultUnitId, quantity: amount }];
    const recipeYield = await loadYield(product);
    if (!recipeYield) return null;
    const batches = amount / recipeYield;
    const result: Consumption[] = [];
    const nextPath = new Set(path).add(productId);
    for (const ingredient of ingredients) {
      const children = await expand(
        ingredient.ingredientProductId,
        ingredient.unitId,
        ingredient.quantity * batches,
        nextPath,
      );
      if (!children) return null;
      result.push(...children);
      if (result.length > 1000)
        throw new ConvexError("Opskriften giver for mange forbrugslinjer");
    }
    return result;
  }
  return expand;
}
