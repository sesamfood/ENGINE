"use client";

import type { FunctionReturnType } from "convex/server";
import { XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LinkButton } from "@/components/family/link-button";
import { formatAmount, stepIngredients } from "@/components/family/module-blocks";
import { ModulePlayer, type PlayerModule } from "@/components/family/module-player";
import type { api } from "@/convex/_generated/api";
import { newPlayerState } from "@/lib/family/player";

type Recipe = NonNullable<FunctionReturnType<typeof api.recipes.get>>;

export function recipeCover(recipe: Recipe): Omit<PlayerModule, "blocks" | "images"> {
  return {
    title: recipe.name,
    summary:
      recipe.recipeYield && recipe.blocks.some(
        (block) => block.type === "ingredient" || stepIngredients(block, recipe.ingredients).length,
      )
        ? `Mængderne er til ${formatAmount(recipe.recipeYield)}`
        : "",
    minutes: 0,
    stageLabel: recipe.categoryName || null,
    coverUrl: recipe.imageUrl,
    ingredients: recipe.ingredients,
  };
}

/** The recipe one step at a time. Nothing is answered or saved along the way. */
export function RecipePlayer({ recipe, backHref }: { recipe: Recipe; backHref: string }) {
  const router = useRouter();
  const [state, setState] = useState(newPlayerState);
  return (
    <ModulePlayer
      module={{ ...recipeCover(recipe), blocks: recipe.blocks, images: recipe.images }}
      state={state}
      onChange={setState}
      onFinish={() => router.push(backHref)}
      finishLabel="Færdig"
      recipe
      exit={
        <LinkButton href={backHref} variant="ghost" size="icon" aria-label="Luk opskriften">
          <XIcon />
        </LinkButton>
      }
    >
      {null}
    </ModulePlayer>
  );
}
