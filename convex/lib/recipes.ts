import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { syncImages } from "../family/images";
import { moduleStatusValidator, recipeBlockValidator } from "../family/schema";
import { applyOrder } from "../../lib/family/recipes";

type Ctx = QueryCtx | MutationCtx;

export const MAX_RECIPES = 500;
const MAX_INGREDIENTS = 200;

export const recipeSummaryValidator = v.object({
  id: v.id("familyRecipes"),
  name: v.string(),
  categoryName: v.string(),
  imageUrl: v.union(v.string(), v.null()),
  steps: v.number(),
  status: moduleStatusValidator,
  // Staff do not see recipes for archived products.
  archived: v.boolean(),
  updatedAt: v.number(),
});

const amountValidator = v.object({ quantity: v.number(), unitName: v.string() });

export const recipeValidator = recipeSummaryValidator.extend({
  // In the product's order, also those without a step.
  ingredients: v.array(
    amountValidator.extend({
      productId: v.id("products"),
      name: v.string(),
      imageUrl: v.union(v.string(), v.null()),
      salesChannel: v.union(v.literal("online"), v.literal("store"), v.null()),
    }),
  ),
  // What the amounts add up to.
  recipeYield: v.union(amountValidator, v.null()),
  blocks: v.array(recipeBlockValidator),
  images: v.array(v.object({ storageId: v.id("_storage"), url: v.string() })),
});

/** The product's ingredient rows in order, with packaging. */
async function loadIngredientRows(ctx: Ctx, recipe: Doc<"familyRecipes">) {
  return await ctx.db
    .query("productIngredients")
    .withIndex("by_organizationId_and_productId", (q) =>
      q.eq("organizationId", recipe.organizationId).eq("productId", recipe.productId),
    )
    .take(MAX_INGREDIENTS);
}

/** The product's ingredients in order, without packaging. */
export async function loadIngredients(ctx: Ctx, recipe: Doc<"familyRecipes">) {
  return (await loadIngredientRows(ctx, recipe)).filter((row) => !row.packaging);
}

const blockProduct = (block: Doc<"familyRecipes">["blocks"][number]) =>
  block.type === "ingredient" ? block.productId : null;

/**
 * Leaves out ingredients that are no longer on the product. A step shared by more ingredients
 * goes on under one of the others.
 */
export function withKnownIngredients(
  blocks: Doc<"familyRecipes">["blocks"],
  known: Set<Id<"products">>,
) {
  const taken = new Set(blocks.map(blockProduct));
  return blocks.flatMap((block) => {
    if (block.type !== "ingredient" || known.has(block.productId)) return [block];
    const others = (block.ingredientIds ?? []).filter((id) => known.has(id));
    const productId = others.find((id) => !taken.has(id));
    if (!productId) return [];
    taken.add(productId);
    return [{ ...block, productId, ingredientIds: others.filter((id) => id !== productId) }];
  });
}

/** The steps as the product is now: removed ingredients are gone, and the order is the product's. */
async function currentBlocks(
  ctx: Ctx,
  recipe: Doc<"familyRecipes">,
  loaded?: Doc<"productIngredients">[],
) {
  if (!recipe.blocks.some((block) => block.type === "ingredient")) return recipe.blocks;
  const order = (loaded ?? (await loadIngredients(ctx, recipe))).map(
    (row) => row.ingredientProductId,
  );
  return applyOrder(withKnownIngredients(recipe.blocks, new Set(order)), blockProduct, order);
}

/** Saves the order on the product. Rows are read in creation order, so they are written again. */
export async function reorderIngredients(
  ctx: MutationCtx,
  recipe: Doc<"familyRecipes">,
  order: Id<"products">[],
) {
  const rows = await loadIngredientRows(ctx, recipe);
  const next = applyOrder(rows, (row) => row.ingredientProductId, order);
  if (next.every((row, index) => row === rows[index])) return false;
  for (const row of rows) await ctx.db.delete("productIngredients", row._id);
  for (const { _id, _creationTime, ...row } of next) {
    void _id;
    void _creationTime;
    await ctx.db.insert("productIngredients", row);
  }
  return true;
}

async function summarize(
  ctx: Ctx,
  recipe: Doc<"familyRecipes">,
  loaded?: Doc<"productIngredients">[],
) {
  const product = await ctx.db.get("products", recipe.productId);
  if (product?.organizationId !== recipe.organizationId) return null;
  const blocks = await currentBlocks(ctx, recipe, loaded);
  const image =
    product.imageStorageId ??
    blocks.flatMap((block) =>
      block.type === "image"
        ? [block.storageId]
        : block.type === "ingredient"
          ? block.media.filter(({ kind }) => kind === "image").map((file) => file.storageId)
          : [],
    )[0];
  const [category, imageUrl] = await Promise.all([
    ctx.db.get("categories", product.categoryId),
    image ? ctx.storage.getUrl(image) : null,
  ]);
  return {
    id: recipe._id,
    name: product.name,
    categoryName: category?.name ?? "",
    imageUrl,
    steps: blocks.length,
    status: recipe.status,
    archived: product.status === "archived",
    updatedAt: recipe.updatedAt,
  };
}

const isVisible = (recipe: { status: string; archived: boolean }) =>
  recipe.status === "published" && !recipe.archived;

/** The organization's recipes by name. Drafts are only for editors. */
export async function loadRecipes(ctx: Ctx, organizationId: string, includeHidden: boolean) {
  const rows = await ctx.db
    .query("familyRecipes")
    .withIndex("by_organizationId_and_productId", (q) => q.eq("organizationId", organizationId))
    .take(MAX_RECIPES);
  const recipes = await Promise.all(
    rows
      .filter((row) => includeHidden || row.status === "published")
      .map((row) => summarize(ctx, row)),
  );
  return recipes
    .filter((recipe) => recipe !== null)
    .filter((recipe) => includeHidden || isVisible(recipe))
    .sort((a, b) => a.name.localeCompare(b.name, "da"));
}

export async function loadRecipe(
  ctx: Ctx,
  organizationId: string,
  recipeId: string,
  includeHidden: boolean,
) {
  const id = ctx.db.normalizeId("familyRecipes", recipeId);
  const row = id && (await ctx.db.get("familyRecipes", id));
  if (!row || row.organizationId !== organizationId) return null;
  const ingredientRows = await loadIngredients(ctx, row);
  const summary = await summarize(ctx, row, ingredientRows);
  if (!summary || (!includeHidden && !isVisible(summary))) return null;
  const [blocks, product] = await Promise.all([
    currentBlocks(ctx, row, ingredientRows),
    ctx.db.get("products", row.productId),
  ]);
  const storageIds = new Set(
    blocks.flatMap((block) =>
      block.type === "ingredient"
        ? block.media.map((file) => file.storageId)
        : "storageId" in block
          ? [block.storageId]
          : [],
    ),
  );
  const [images, ingredients, yieldUnit] = await Promise.all([
    Promise.all(
      [...storageIds].map(async (storageId) => {
        const url = await ctx.storage.getUrl(storageId);
        return url ? [{ storageId, url }] : [];
      }),
    ),
    Promise.all(
      ingredientRows.map(async (ingredient) => {
        const [item, unit] = await Promise.all([
          ctx.db.get("products", ingredient.ingredientProductId),
          ctx.db.get("units", ingredient.unitId),
        ]);
        if (item?.organizationId !== organizationId) return [];
        return [
          {
            productId: item._id,
            name: item.name,
            quantity: ingredient.quantity,
            unitName: unit?.name ?? "",
            imageUrl: item.imageStorageId ? await ctx.storage.getUrl(item.imageStorageId) : null,
            salesChannel: ingredient.salesChannel ?? null,
          },
        ];
      }),
    ),
    product && ctx.db.get("units", product.recipeYield?.unitId ?? product.defaultUnitId),
  ]);
  return {
    ...summary,
    blocks,
    images: images.flat(),
    ingredients: ingredients.flat(),
    recipeYield: yieldUnit && {
      quantity: product?.recipeYield?.quantity ?? 1,
      unitName: yieldUnit.name,
    },
  };
}

export async function deleteRecipe(ctx: MutationCtx, recipe: Doc<"familyRecipes">) {
  await syncImages(ctx, recipe.organizationId, recipe._id, []);
  await ctx.db.delete("familyRecipes", recipe._id);
}

export async function deleteProductRecipe(ctx: MutationCtx, product: Doc<"products">) {
  const recipe = await ctx.db
    .query("familyRecipes")
    .withIndex("by_organizationId_and_productId", (q) =>
      q.eq("organizationId", product.organizationId).eq("productId", product._id),
    )
    .unique();
  if (recipe) await deleteRecipe(ctx, recipe);
}
