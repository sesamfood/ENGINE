"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { PencilIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useAccess, useKiosk, usePermission } from "@/components/app-shell";
import { LinkButton } from "@/components/family/link-button";
import { CardGridSkeleton } from "@/components/page-skeletons";
import { RecipeList } from "@/components/recipes/recipe-list";
import { RecipePlayer } from "@/components/recipes/recipe-player";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { siteUrls } from "@/lib/sites";

function NoAccess() {
  return (
    <Alert variant="destructive" className="max-w-xl">
      <AlertTitle>Ingen adgang</AlertTitle>
      <AlertDescription>Du har ikke adgang til at se opskrifter.</AlertDescription>
    </Alert>
  );
}

export function Recipes() {
  const access = useAccess();
  const kiosk = useKiosk();
  const canView = usePermission("recipes.view", "recipes.view");
  const canUseFamily = usePermission("family.use");
  const canEditContent = usePermission("family.content");
  const canEdit =
    canUseFamily &&
    canEditContent &&
    access?.locationScope.all &&
    !kiosk?.kioskModeEnabled &&
    !kiosk?.isKioskAccount &&
    !access.disabledFeatures.includes("family");
  const recipes = useQuery(api.recipes.list, canView ? {} : "skip");
  return (
    <>
      <AppPageHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageTitle>Opskrifter</PageTitle>
          {canEdit ? (
            <LinkButton href={`${siteUrls.family}/recipes`} variant="outline" size="lg">
              <PencilIcon data-icon="inline-start" />
              Redigér i SESAM FAMILY
            </LinkButton>
          ) : null}
        </div>
      </AppPageHeader>
      {access && !canView ? (
        <NoAccess />
      ) : recipes ? (
        <RecipeList recipes={recipes} baseHref="/recipes" />
      ) : (
        <CardGridSkeleton />
      )}
    </>
  );
}

export function Recipe({ recipeId }: { recipeId: string }) {
  const access = useAccess();
  const canView = usePermission("recipes.view", "recipes.view");
  const recipe = useQuery(api.recipes.get, canView ? { recipeId } : "skip");
  if (access && !canView) return <NoAccess />;
  if (recipe === null) notFound();
  return (
    <div className="fixed inset-0 z-50 flex h-dvh flex-col bg-background">
      {recipe ? (
        <RecipePlayer recipe={recipe} backHref="/recipes" />
      ) : (
        <div className="grid flex-1 place-items-center" role="status" aria-label="Indlæser">
          <Spinner className="size-5" />
        </div>
      )}
    </div>
  );
}
