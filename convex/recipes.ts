import { v } from "convex/values";
import { query } from "./_generated/server";
import { requirePermission } from "./lib/auth";
import {
  loadRecipe,
  loadRecipes,
  recipeSummaryValidator,
  recipeValidator,
} from "./lib/recipes";

// Recipes are written in SESAM FAMILY. See family/recipes.ts.
export const list = query({
  args: {},
  returns: v.array(recipeSummaryValidator),
  handler: async (ctx) => {
    const auth = await requirePermission(ctx, "recipes.view", "recipes.view");
    return await loadRecipes(ctx, auth.organizationId, false);
  },
});

export const get = query({
  args: { recipeId: v.string() },
  returns: v.union(recipeValidator, v.null()),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "recipes.view", "recipes.view");
    return await loadRecipe(ctx, auth.organizationId, args.recipeId, false);
  },
});
