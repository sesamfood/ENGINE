import { ConvexError, v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { recordAudit } from "../lib/audit";
import {
  deleteRecipe,
  loadIngredients,
  loadRecipe,
  loadRecipes,
  MAX_RECIPES,
  recipeSummaryValidator,
  recipeValidator,
  reorderIngredients,
  withKnownIngredients,
} from "../lib/recipes";
import { requireFamily, requireText, type FamilyAuth } from "./access";
import { cleanBlock, fileIds, MAX_BLOCKS, requireEditor } from "./content";
import { syncImages } from "./images";
import { moduleStatusValidator, recipeBlockValidator } from "./schema";

const MAX_PRODUCTS = 2_000;
const MAX_INGREDIENT_FILES = 4;

type RecipeBlock = Infer<typeof recipeBlockValidator>;

function requireClip(clip: Extract<RecipeBlock, { type: "video" }>["clip"]) {
  if (clip && !(clip.start >= 0 && clip.end > clip.start && Number.isFinite(clip.end))) {
    throw new ConvexError("Videoklippets slutning skal ligge efter starten");
  }
  return clip;
}

/** Recipes apply to all locations, so editing them and seeing drafts takes access to all. */
const canEditRecipes = (auth: FamilyAuth) =>
  auth.permissions.has("family.content") && auth.locationScope.all;

export const list = query({
  args: {},
  returns: v.array(recipeSummaryValidator),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx);
    return await loadRecipes(ctx, auth.organizationId, canEditRecipes(auth));
  },
});

export const get = query({
  args: { recipeId: v.string() },
  returns: v.union(recipeValidator.extend({ canEdit: v.boolean() }), v.null()),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx);
    const canEdit = canEditRecipes(auth);
    const recipe = await loadRecipe(ctx, auth.organizationId, args.recipeId, canEdit);
    return recipe && { ...recipe, canEdit };
  },
});

/** Active products that do not have a recipe yet. Null when the user may not add one. */
export const productOptions = query({
  args: {},
  returns: v.union(
    v.array(
      v.object({
        id: v.id("products"),
        name: v.string(),
        categoryName: v.string(),
        hasSalesPrice: v.boolean(),
      }),
    ),
    v.null(),
  ),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx, "family.content");
    if (!auth.locationScope.all) return null;
    const { organizationId } = auth;
    const [products, recipes, categories] = await Promise.all([
      ctx.db
        .query("products")
        .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId).eq("status", "active"),
        )
        .take(MAX_PRODUCTS),
      ctx.db
        .query("familyRecipes")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_RECIPES),
      ctx.db
        .query("categories")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_PRODUCTS),
    ]);
    const taken = new Set(recipes.map((recipe) => recipe.productId));
    const categoryNames = new Map(categories.map((row) => [row._id, row.name]));
    return products
      .filter((product) => !taken.has(product._id))
      .map((product) => ({
        id: product._id,
        name: product.name,
        categoryName: categoryNames.get(product.categoryId) ?? "",
        hasSalesPrice: product.salesPrice !== undefined,
      }));
  },
});

export const create = mutation({
  args: { productId: v.id("products") },
  returns: v.id("familyRecipes"),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const { organizationId } = auth;
    const product = await ctx.db.get("products", args.productId);
    if (product?.organizationId !== organizationId || product.status !== "active") {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    const recipes = await ctx.db
      .query("familyRecipes")
      .withIndex("by_organizationId_and_productId", (q) => q.eq("organizationId", organizationId))
      .take(MAX_RECIPES);
    if (recipes.some((recipe) => recipe.productId === product._id)) {
      throw new ConvexError("Produktet har allerede en opskrift");
    }
    if (recipes.length >= MAX_RECIPES) {
      throw new ConvexError(`Der kan højst være ${MAX_RECIPES} opskrifter`);
    }
    const recipeId = await ctx.db.insert("familyRecipes", {
      organizationId,
      productId: product._id,
      status: "draft",
      blocks: [],
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
    // Starts with a step for each ingredient on the product.
    const ingredients = await loadIngredients(ctx, await getOwnRecipe(ctx, organizationId, recipeId));
    await ctx.db.patch("familyRecipes", recipeId, {
      blocks: ingredients.slice(0, MAX_BLOCKS).map((row) => ({
        id: row.ingredientProductId,
        type: "ingredient" as const,
        productId: row.ingredientProductId,
        caption: "",
        media: [],
      })),
    });
    return recipeId;
  },
});

async function getOwnRecipe(
  ctx: MutationCtx,
  organizationId: string,
  recipeId: Id<"familyRecipes">,
) {
  const row = await ctx.db.get("familyRecipes", recipeId);
  if (!row || row.organizationId !== organizationId) {
    throw new ConvexError("Opskriften blev ikke fundet");
  }
  return row;
}

export const save = mutation({
  args: {
    recipeId: v.id("familyRecipes"),
    expectedUpdatedAt: v.number(),
    status: moduleStatusValidator,
    blocks: v.array(recipeBlockValidator),
    // Set when the ingredients were moved, so the product gets the same order.
    reorderIngredients: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnRecipe(ctx, auth.organizationId, args.recipeId);
    if (row.updatedAt !== args.expectedUpdatedAt) {
      throw new ConvexError(
        `${row.updatedByName} har rettet opskriften imens. Genindlæs siden for at se ændringerne`,
      );
    }
    if (args.blocks.length > MAX_BLOCKS) {
      throw new ConvexError(`En opskrift kan højst have ${MAX_BLOCKS} trin`);
    }
    // Ingredients removed from the product meanwhile are left out.
    const known = new Set((await loadIngredients(ctx, row)).map((item) => item.ingredientProductId));
    const kept = withKnownIngredients(args.blocks, known);
    if (args.status === "published" && !kept.length) {
      throw new ConvexError("Tilføj indhold, før du udgiver opskriften");
    }
    const product = await ctx.db.get("products", row.productId);
    const blocks = kept.map((block): RecipeBlock => {
      const main = block.type === "ingredient" ? block.productId : null;
      const ingredientIds = [...new Set(block.ingredientIds)].filter(
        (id) => id !== main && known.has(id),
      );
      if (block.type === "ingredient") {
        if (block.media.length > MAX_INGREDIENT_FILES) {
          throw new ConvexError(
            `En ingrediens kan højst have ${MAX_INGREDIENT_FILES} billeder og videoer`,
          );
        }
        return {
          ...block,
          id: requireText(block.id, "Id", 60),
          caption: requireText(block.caption, "Tekst", 300, false),
          media: block.media.map((file) => ({
            ...file,
            clip: file.kind === "video" ? requireClip(file.clip) : undefined,
          })),
          ingredientIds,
        };
      }
      const cleaned = cleanBlock(
        block.type === "image"
          ? // The text beside the picture also describes it to those who cannot see it.
            { ...block, alt: (block.caption.trim() || product?.name || "Trin").slice(0, 200) }
          : block,
      ) as Exclude<RecipeBlock, { type: "ingredient" }>;
      return cleaned.type === "video" && block.type === "video"
        ? { ...cleaned, ingredientIds, clip: requireClip(block.clip) }
        : { ...cleaned, ingredientIds };
    });
    if (new Set(blocks.map((block) => block.id)).size !== blocks.length) {
      throw new ConvexError("To trin har samme id. Genindlæs siden, og prøv igen");
    }
    const order = blocks.flatMap((block) => (block.type === "ingredient" ? [block.productId] : []));
    if (new Set(order).size !== order.length) {
      throw new ConvexError("Hver ingrediens kan kun være med én gang");
    }
    if (args.reorderIngredients && product && (await reorderIngredients(ctx, row, order))) {
      await ctx.db.patch("products", product._id, {
        updatedAt: Math.max(Date.now(), product.updatedAt + 1),
      });
      await recordAudit(ctx, auth, {
        action: "catalog.productUpdated",
        entityTable: "products",
        entityId: product._id,
        summary: `Rækkefølgen af ingredienser for ${product.name} blev ændret`,
      });
    }
    const files = (kind: "image" | "video") =>
      blocks.flatMap((block) =>
        block.type === "ingredient"
          ? block.media.filter((file) => file.kind === kind).map((file) => file.storageId)
          : fileIds([block], kind),
      );
    await ctx.db.patch("familyRecipes", row._id, {
      status: args.status,
      blocks,
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
    await syncImages(
      ctx,
      auth.organizationId,
      row._id,
      files("image"),
      files("video"),
    );
    return null;
  },
});

export const remove = mutation({
  args: { recipeId: v.id("familyRecipes") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    await deleteRecipe(ctx, await getOwnRecipe(ctx, auth.organizationId, args.recipeId));
    return null;
  },
});
