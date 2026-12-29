import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { syncImages } from "../mind/images";
import { moduleStatusValidator, recipeBlockValidator } from "../mind/schema";

type Ctx = QueryCtx | MutationCtx;

export const MAX_RECIPES = 500;

export const recipeSummaryValidator = v.object({
  id: v.id("mindRecipes"),
  name: v.string(),
  categoryName: v.string(),
  imageUrl: v.union(v.string(), v.null()),
  steps: v.number(),
  status: moduleStatusValidator,
  // Staff do not see recipes for archived products.
  archived: v.boolean(),
  updatedAt: v.number(),
});

export const recipeValidator = recipeSummaryValidator.extend({
  blocks: v.array(recipeBlockValidator),
  images: v.array(v.object({ storageId: v.id("_storage"), url: v.string() })),
});

async function summarize(ctx: Ctx, recipe: Doc<"mindRecipes">) {
  const product = await ctx.db.get("products", recipe.productId);
  if (product?.organizationId !== recipe.organizationId) return null;
  const image =
    product.imageStorageId ??
    recipe.blocks.find((block) => block.type === "image")?.storageId;
  const [category, imageUrl] = await Promise.all([
    ctx.db.get("categories", product.categoryId),
    image ? ctx.storage.getUrl(image) : null,
  ]);
  return {
    id: recipe._id,
    name: product.name,
    categoryName: category?.name ?? "",
    imageUrl,
    steps: recipe.blocks.length,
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
    .query("mindRecipes")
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
  const id = ctx.db.normalizeId("mindRecipes", recipeId);
  const row = id && (await ctx.db.get("mindRecipes", id));
  if (!row || row.organizationId !== organizationId) return null;
  const summary = await summarize(ctx, row);
  if (!summary || (!includeHidden && !isVisible(summary))) return null;
  const storageIds = new Set(
    row.blocks.flatMap((block) => ("storageId" in block ? [block.storageId] : [])),
  );
  const images = await Promise.all(
    [...storageIds].map(async (storageId) => {
      const url = await ctx.storage.getUrl(storageId);
      return url ? [{ storageId, url }] : [];
    }),
  );
  return { ...summary, blocks: row.blocks, images: images.flat() };
}

export async function deleteRecipe(ctx: MutationCtx, recipe: Doc<"mindRecipes">) {
  await syncImages(ctx, recipe.organizationId, recipe._id, []);
  await ctx.db.delete("mindRecipes", recipe._id);
}

export async function deleteProductRecipe(ctx: MutationCtx, product: Doc<"products">) {
  const recipe = await ctx.db
    .query("mindRecipes")
    .withIndex("by_organizationId_and_productId", (q) =>
      q.eq("organizationId", product.organizationId).eq("productId", product._id),
    )
    .unique();
  if (recipe) await deleteRecipe(ctx, recipe);
}
