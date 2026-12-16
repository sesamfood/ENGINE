"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { PlusIcon } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  IngredientEditorRow,
  SortableIngredientList,
  validateIngredientRows,
  type IngredientDraft,
} from "@/components/catalog/ingredient-editor-row";
import {
  PrepStepsEditor,
  prepStepDrafts,
  prepStepInputs,
  validatePrepSteps,
} from "@/components/catalog/prep-steps-editor";
import {
  activeProductOptions,
  ingredientTotal,
  initialBatchQuantity,
  isImplicitBatch,
  productComboboxOption,
  withRecipeIngredients,
} from "@/components/catalog/recipe-products";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty } from "@/components/ui/empty";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useCompleteCatalog } from "@/hooks/use-complete-catalog";
import { getUserErrorMessage } from "@/lib/user-errors";

type Product = NonNullable<FunctionReturnType<typeof api.catalog.getProduct>>;

type PrepChanges = Omit<
  FunctionArgs<typeof api.catalog.updateProductPrep>,
  "productId"
>;
export type PrepSection = "ingredients" | "steps";

type FormProps = {
  product: Product;
  saving: boolean;
  onSave: (changes: PrepChanges) => Promise<void>;
  onClose: () => void;
};

// Edits the recipe or steps of the shared product. Requires catalog.manage outside kiosk mode.
export function EditPrepDialog({
  productId,
  productName,
  section,
  onClose,
}: {
  productId: Id<"products">;
  productName: string;
  section: PrepSection;
  onClose: () => void;
}) {
  const product = useQuery(api.catalog.getProduct, { productId });
  const updateProductPrep = useMutation(api.catalog.updateProductPrep);
  const [saving, setSaving] = useState(false);
  const Form = section === "ingredients" ? IngredientsForm : StepsForm;

  async function save(changes: PrepChanges) {
    setSaving(true);
    try {
      await updateProductPrep({ productId, ...changes });
      toast.success(`${productName} er opdateret`);
      onClose();
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Produktet kunne ikke gemmes"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      // A stray tap outside must not throw away the edits.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {section === "ingredients"
              ? `Ingredienser i ${productName}`
              : `Fremgangsmåde for ${productName}`}
          </DialogTitle>
          <DialogDescription>
            Ændringerne gælder produktet alle steder, ikke kun denne dag.
          </DialogDescription>
        </DialogHeader>
        {product ? (
          <Form
            product={product}
            saving={saving}
            onSave={save}
            onClose={onClose}
          />
        ) : product === null ? (
          <p className="text-muted-foreground">Produktet blev ikke fundet.</p>
        ) : (
          <Skeleton className="h-64 w-full" />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PrepForm({
  saving,
  uploading = false,
  onSubmit,
  onClose,
  children,
}: {
  saving: boolean;
  uploading?: boolean;
  // Returns false when a field is invalid.
  onSubmit: () => boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (onSubmit()) return;
    requestAnimationFrame(() =>
      form
        .querySelector('[data-invalid="true"]')
        ?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  }
  return (
    <form
      onSubmit={submit}
      inert={saving}
      aria-busy={saving}
      noValidate
      className="flex min-w-0 flex-col gap-6"
    >
      {children}
      <DialogFooter>
        <Button type="button" variant="outline" size="lg" onClick={onClose}>
          Annullér
        </Button>
        <Button type="submit" size="lg" disabled={saving || uploading}>
          {saving ? <Spinner data-icon="inline-start" /> : null}
          Gem
        </Button>
      </DialogFooter>
    </form>
  );
}

function StepsForm({ product, saving, onSave, onClose }: FormProps) {
  const [steps, setSteps] = useState(() => prepStepDrafts(product.prepSteps));
  const [errors, setErrors] = useState<Record<string, string>>({});

  function submit() {
    const nextErrors: Record<string, string> = {};
    validatePrepSteps(steps, nextErrors);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return false;
    void onSave({ prepSteps: prepStepInputs(steps) });
    return true;
  }

  return (
    <PrepForm
      saving={saving}
      uploading={steps.some((step) => step.uploading)}
      onSubmit={submit}
      onClose={onClose}
    >
      <PrepStepsEditor rows={steps} onChange={setSteps} errors={errors} />
    </PrepForm>
  );
}

function IngredientsForm({ product, saving, onSave, onClose }: FormProps) {
  const catalog = useCompleteCatalog(api.catalog.listActiveProductsPage, {});
  const formOptions = useQuery(api.catalog.listFormOptions);
  const [ingredients, setIngredients] = useState<IngredientDraft[]>(() =>
    product.ingredients
      .filter((ingredient) => !ingredient.packaging)
      .map((ingredient) => ({
        key: `ingredient-${ingredient.productId}`,
        productId: ingredient.productId,
        quantity: ingredient.quantity.toString(),
        unitId: ingredient.unitId,
        onlinePosProductId: null,
      })),
  );
  const [batchQuantity, setBatchQuantity] = useState(() =>
    initialBatchQuantity(product),
  );
  const [batchUnitId, setBatchUnitId] = useState(
    product.recipeYield?.unitId ??
      product.units.find((unit) => unit.isDefault)?.id ??
      null,
  );
  const batchUnit = product.units.find((unit) => unit.id === batchUnitId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const products = useMemo(
    () =>
      withRecipeIngredients(
        activeProductOptions(catalog, product.id),
        product.ingredients,
      ),
    [catalog, product],
  );
  const productOptions = useMemo(
    () => products.map(productComboboxOption),
    [products],
  );
  const unitOptions =
    formOptions?.units.map((unit) => ({
      value: `existing:${unit.id}`,
      label: unit.name,
    })) ?? [];

  // Keeps the batch size at the ingredient total until the user types their own.
  function changeIngredients(rows: IngredientDraft[]) {
    setIngredients(rows);
    const untouched =
      (batchQuantity === "1" && batchUnit?.isDefault) ||
      batchQuantity === ingredientTotal(ingredients, products, batchUnit?.name);
    const total = ingredientTotal(rows, products, batchUnit?.name);
    if (untouched && total) setBatchQuantity(total);
  }

  function submit() {
    const nextErrors: Record<string, string> = {};
    validateIngredientRows(ingredients, nextErrors);
    const quantity = Number(batchQuantity.trim().replace(",", "."));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      nextErrors.batch = "Indtast en batchstørrelse større end nul";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return false;
    void onSave({
      ingredients: [
        ...ingredients.flatMap((row) =>
          row.productId && row.unitId
            ? [
                {
                  productId: row.productId,
                  quantity: Number(row.quantity),
                  unitId: row.unitId,
                },
              ]
            : [],
        ),
        // Packaging isn't shown in the Prepplan, so it is saved unchanged.
        ...product.ingredients
          .filter((ingredient) => ingredient.packaging)
          .map(({ productId, quantity, unitId }) => ({
            productId,
            quantity,
            unitId,
          })),
      ],
      recipeYield:
        !batchUnit || isImplicitBatch(quantity, batchUnit)
          ? null
          : { quantity, unitId: batchUnit.id },
    });
    return true;
  }

  return (
    <PrepForm saving={saving} onSubmit={submit} onClose={onClose}>
      <FieldGroup>
        <Field data-invalid={Boolean(errors.batch)}>
          <div className="flex items-center gap-1">
            <FieldLabel htmlFor="prep-batch">Batchstørrelse</FieldLabel>
            <HelpTooltip
              label="Batchstørrelse"
              content="Hvor meget af produktet mængderne herunder giver."
            />
          </div>
          <div className="flex gap-2">
            <Input
              id="prep-batch"
              type="text"
              inputMode="decimal"
              value={batchQuantity}
              onChange={(event) => setBatchQuantity(event.target.value)}
              aria-invalid={Boolean(errors.batch)}
              className="h-11 min-w-0 flex-1"
            />
            <Select
              items={product.units.map((unit) => ({
                value: unit.id,
                label: unit.name,
              }))}
              value={batchUnitId}
              onValueChange={(value) => {
                if (value) setBatchUnitId(value);
              }}
            >
              <SelectTrigger
                aria-label="Enhed for batchstørrelse"
                className="h-11! w-40"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {product.units.map((unit) => (
                    <SelectItem key={unit.id} value={unit.id}>
                      {unit.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <FieldError>{errors.batch}</FieldError>
        </Field>
        {ingredients.length ? (
          <SortableIngredientList
            rows={ingredients}
            onReorder={setIngredients}
            rowLabel={(row) =>
              products.find((option) => option.id === row.productId)?.name ??
              "Ingrediensen"
            }
            listLabel="Rækkefølge af ingredienser"
          >
            {(row) => (
              <IngredientEditorRow
                row={row}
                products={products}
                options={productOptions}
                unitOptions={unitOptions}
                disabled={catalog === undefined}
                errors={errors}
                onChange={(patch) =>
                  changeIngredients(
                    ingredients.map((item) =>
                      item.key === row.key ? { ...item, ...patch } : item,
                    ),
                  )
                }
                onRemove={() =>
                  changeIngredients(
                    ingredients.filter((item) => item.key !== row.key),
                  )
                }
                productLabel="Ingrediensprodukt"
                removeLabel="Fjern ingrediens"
              />
            )}
          </SortableIngredientList>
        ) : (
          <Empty
            appearance="notice"
            className="block w-auto min-w-auto flex-initial text-start"
          >
            Produktet har endnu ingen ingredienser.
          </Empty>
        )}
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() =>
            setIngredients((current) => [
              ...current,
              {
                key: crypto.randomUUID(),
                productId: null,
                quantity: "",
                unitId: null,
                onlinePosProductId: null,
              },
            ])
          }
        >
          <PlusIcon data-icon="inline-start" />
          Tilføj ingrediens
        </Button>
      </FieldGroup>
    </PrepForm>
  );
}
