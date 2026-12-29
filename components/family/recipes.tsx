"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ArrowRightIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useState } from "react";
import { CreatableCombobox } from "@/components/catalog/creatable-combobox";
import { FamilyPanel, FamilyTitle } from "@/components/family/brand";
import { ConfirmButton } from "@/components/family/confirm-button";
import { ContentEditor } from "@/components/family/content-editor";
import { LinkButton } from "@/components/family/link-button";
import { PageSpinner, Redirect, useFamily } from "@/components/family/family-shell";
import { useSave } from "@/components/family/use-save";
import { RecipeImage, RecipeList } from "@/components/recipes/recipe-list";
import { recipeCover, RecipePlayer } from "@/components/recipes/recipe-player";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { applyOrder } from "@/lib/family/recipes";

export function FamilyRecipes() {
  const family = useFamily();
  const recipes = useQuery(api.family.recipes.list);
  const products = useQuery(
    api.family.recipes.productOptions,
    family.permissions.content ? {} : "skip",
  );
  const [adding, setAdding] = useState(false);
  const canEdit = Boolean(products);
  if (!recipes) return <PageSpinner />;
  return (
    <>
      <FamilyTitle
        actions={
          canEdit ? (
            <Button type="button" size="lg" onClick={() => setAdding(true)}>
              <PlusIcon data-icon="inline-start" />
              Ny opskrift
            </Button>
          ) : null
        }
      >
        Opskrifter
      </FamilyTitle>
      {products === null ? (
        <p>
          Opskrifterne gælder alle lokationer. Kun brugere med adgang til dem alle kan ændre dem.
        </p>
      ) : null}
      <RecipeList recipes={recipes} baseHref="/recipes" canEdit={canEdit} />
      {adding && products ? (
        <NewRecipe products={products} onClose={() => setAdding(false)} />
      ) : null}
    </>
  );
}

function NewRecipe({
  products,
  onClose,
}: {
  products: NonNullable<FunctionReturnType<typeof api.family.recipes.productOptions>>;
  onClose: () => void;
}) {
  const router = useRouter();
  const create = useMutation(api.family.recipes.create);
  const { pending, run } = useSave();
  const [productId, setProductId] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!productId) return;
            void run(
              async () => {
                const id = await create({ productId: productId as Id<"products"> });
                router.push(`/recipes/${id}/edit`);
              },
              { failure: "Opskriften kunne ikke oprettes. Prøv igen." },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Ny opskrift</DialogTitle>
            <DialogDescription>
              Opskriften får produktets navn, billede og ingredienser. Et produkt kan have én opskrift.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel>Produkt</FieldLabel>
            <CreatableCombobox
              ariaLabel="Produkt"
              placeholder="Søg efter et produkt"
              productSearch
              options={products.map((product) => ({
                value: product.id,
                label: product.name,
                searchName: product.name,
                searchText: product.categoryName,
                searchOnly: !product.hasSalesPrice,
              }))}
              value={productId}
              onValueChange={setProductId}
            />
          </Field>
          <DialogFooter>
            <Button type="submit" size="lg" disabled={pending || !productId}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Opret opskrift
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FamilyRecipe({ recipeId }: { recipeId: string }) {
  const recipe = useQuery(api.family.recipes.get, { recipeId });
  if (recipe === undefined) return <PageSpinner />;
  if (recipe === null) notFound();
  return (
    <div className="flex h-dvh flex-col">
      <RecipePlayer recipe={recipe} backHref="/recipes" />
    </div>
  );
}

export function FamilyRecipeEditor({ recipeId }: { recipeId: string }) {
  const recipe = useQuery(api.family.recipes.get, { recipeId });
  if (recipe === undefined) return <PageSpinner />;
  if (recipe === null || !recipe.canEdit) return <Redirect to="/recipes" />;
  return <RecipeEditor key={recipe.id} recipe={recipe} />;
}

function RecipeEditor({
  recipe,
}: {
  recipe: NonNullable<FunctionReturnType<typeof api.family.recipes.get>>;
}) {
  const save = useMutation(api.family.recipes.save);
  const remove = useMutation(api.family.recipes.remove);
  const { run } = useSave();
  const productOrder = recipe.ingredients.map((item) => item.productId);
  // The order these edits build on, so a save only changes the product when they were moved here.
  const [order, setOrder] = useState(productOrder);
  return (
    <ContentEditor
      saved={recipe}
      name="opskriften"
      blockName="trin"
      back={{ href: "/recipes", label: "Opskrifter" }}
      context={recipe.archived ? "Produktet er arkiveret" : recipe.categoryName}
      groups={[{ title: "Hvert trin fylder én skærm", types: ["image", "video", "text"] }]}
      preview={recipeCover(recipe)}
      recipe
      onSave={async ({ status, blocks, expectedUpdatedAt }) => {
        const steps = blocks.filter(
          (block) =>
            block.type === "ingredient" ||
            block.type === "text" ||
            block.type === "image" ||
            block.type === "video",
        );
        const ids = steps.flatMap((step) => (step.type === "ingredient" ? [step.productId] : []));
        // With the ingredients the product got since.
        const base = applyOrder(productOrder, (id) => id, order);
        const moved = applyOrder(base, (id) => id, ids).some((id, index) => id !== base[index]);
        await save({
          recipeId: recipe.id,
          expectedUpdatedAt,
          status,
          blocks: steps,
          reorderIngredients: moved,
        });
        setOrder(applyOrder(productOrder, (id) => id, ids));
      }}
      actions={({ busy }) => (
        <ConfirmButton
          disabled={busy}
          title="Vil du slette opskriften?"
          description="Billeder, videoer og tekst forsvinder. Produktet og dets ingredienser bliver ikke slettet."
          confirm="Slet opskrift"
          onConfirm={() =>
            run(() => remove({ recipeId: recipe.id }), {
              success: "Opskriften er slettet",
              failure: "Opskriften kunne ikke slettes. Prøv igen.",
            })
          }
        >
          Slet opskrift
        </ConfirmButton>
      )}
    />
  );
}

const SHOWN_RECIPES = 4;

/** The recipes changed last, for the front page. */
export function RecipesPanel() {
  const recipes = useQuery(api.family.recipes.list)?.filter(
    (recipe) => recipe.status === "published" && !recipe.archived,
  );
  if (!recipes?.length) return null;
  const newest = [...recipes].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, SHOWN_RECIPES);
  return (
    <FamilyPanel title="Opskrifter">
      <ul className="grid grid-cols-2 gap-3">
        {newest.map((recipe) => (
          <li key={recipe.id} className="min-w-0">
            <Link
              href={`/recipes/${recipe.id}`}
              className="flex flex-col gap-2 rounded-lg outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
            >
              <span className="block overflow-hidden rounded-lg">
                <RecipeImage recipe={recipe} sizes="(max-width: 1023px) 50vw, 12rem" />
              </span>
              <span className="font-medium wrap-break-word hyphens-auto">{recipe.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <LinkButton href="/recipes" variant="outline">
        Se alle opskrifter
        <ArrowRightIcon data-icon="inline-end" />
      </LinkButton>
    </FamilyPanel>
  );
}
