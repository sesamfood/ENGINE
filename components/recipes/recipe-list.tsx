"use client";

import { ChefHatIcon, PencilIcon, SearchIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ProductCardMedia } from "@/components/catalog/product-card-media";
import { LinkButton } from "@/components/family/link-button";
import { Badge } from "@/components/ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { searchProducts } from "@/lib/product-search";

export type RecipeSummary = FunctionReturnType<typeof api.recipes.list>[number];

/** The recipes, in both ENGINE and SESAM FAMILY. */
export function RecipeList({
  recipes,
  baseHref,
  canEdit = false,
}: {
  recipes: RecipeSummary[];
  baseHref: string;
  canEdit?: boolean;
}) {
  const [search, setSearch] = useState("");

  if (!recipes.length) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Ingen opskrifter endnu</EmptyTitle>
          <EmptyDescription>
            {canEdit
              ? "Vælg Ny opskrift, og find det produkt, den hører til."
              : "Opskrifterne vises her, når de er udgivet i SESAM FAMILY."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const matches = search.trim()
    ? searchProducts(recipes, search, (recipe) => ({
        name: recipe.name,
        categoryPath: recipe.categoryName,
      }))
    : recipes;
  const categories = [...new Set(matches.map((recipe) => recipe.categoryName))];
  // Search results keep the category with the best match first.
  if (!search.trim()) categories.sort((a, b) => a.localeCompare(b, "da"));
  return (
    <div className="@container flex flex-col gap-6">
      <InputGroup className="max-w-md">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label="Søg efter et produkt"
          placeholder="Søg efter et produkt"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </InputGroup>
      {matches.length ? null : (
        <p role="status" className="text-muted-foreground">
          Ingen produkter passer til søgningen.
        </p>
      )}
      {categories.map((category) => (
        <section key={category} aria-label={category || "Uden kategori"} className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{category || "Uden kategori"}</h2>
          <ul className="grid grid-cols-2 gap-3 @2xl:grid-cols-3 @4xl:grid-cols-4 @4xl:gap-5 @6xl:grid-cols-5 @page:grid-cols-6 @dashboard:grid-cols-8">
            {matches.filter((recipe) => recipe.categoryName === category).map((recipe) => (
              <li
                key={recipe.id}
                className="flex min-w-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 transition-colors has-[>a:hover]:bg-muted"
              >
                <Link
                  href={`${baseHref}/${recipe.id}`}
                  className="flex flex-1 flex-col rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <RecipeImage recipe={recipe} />
                  <span className="flex flex-col gap-1 p-3">
                    <span className="font-medium wrap-break-word hyphens-auto">
                      {recipe.name}
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                      {recipe.steps} trin
                      {recipe.archived ? (
                        <Badge variant="paused">Arkiveret produkt</Badge>
                      ) : recipe.status === "draft" ? (
                        <Badge variant="paused">Kladde</Badge>
                      ) : null}
                    </span>
                  </span>
                </Link>
                {canEdit ? (
                  <div className="p-3 pt-0">
                    <LinkButton
                      href={`${baseHref}/${recipe.id}/edit`}
                      variant="outline"
                      className="w-full"
                      aria-label={`Redigér ${recipe.name}`}
                    >
                      <PencilIcon data-icon="inline-start" />
                      Redigér
                    </LinkButton>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function RecipeImage({ recipe, sizes }: { recipe: RecipeSummary; sizes?: string }) {
  return (
    <ProductCardMedia
      imageUrl={recipe.imageUrl}
      alt=""
      sizes={sizes}
      fallback={<ChefHatIcon className="size-7" aria-hidden="true" />}
    />
  );
}
