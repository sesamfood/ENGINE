import type { FunctionReturnType } from "convex/server";
import type { ComboboxOption } from "@/components/catalog/creatable-combobox";
import type { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { knownMeasure } from "@/lib/unit-system";

export type ProductOption = {
  id: Id<"products">;
  name: string;
  categoryPath?: string;
  archived?: boolean;
  defaultUnitName?: string;
  units: Array<{ id: Id<"units">; name: string; factorToDefault?: number }>;
};

export function productComboboxOption(option: ProductOption): ComboboxOption {
  return {
    value: option.id,
    searchName: option.name,
    searchText: option.categoryPath,
    label: [option.name, option.categoryPath, option.archived ? "arkiveret" : null]
      .filter(Boolean)
      .join(" · "),
  };
}

// Every active product except the one being edited.
export function activeProductOptions(
  catalog:
    | FunctionReturnType<typeof api.catalog.listActiveProductsPage>["page"]
    | undefined,
  productId: Id<"products"> | undefined,
): ProductOption[] {
  return (
    catalog
      ?.filter((option) => option.id !== productId)
      .map((option) => ({
        id: option.id,
        name: option.name,
        categoryPath: option.categories
          .map((category) => category.path)
          .join(" · "),
        defaultUnitName: option.units.find(
          (unit) => unit.id === option.defaultUnitId,
        )?.name,
        units: option.units.map((unit) => ({
          id: unit.id,
          name: unit.name,
          factorToDefault: unit.factorToDefault,
        })),
      })) ?? []
  );
}

// Keeps ingredients already in the recipe selectable, e.g. archived ones.
export function withRecipeIngredients(
  options: ProductOption[],
  ingredients:
    | NonNullable<
        FunctionReturnType<typeof api.catalog.getProduct>
      >["ingredients"]
    | undefined,
): ProductOption[] {
  const known = new Set(options.map((option) => option.id));
  return [
    ...options,
    ...(ingredients ?? [])
      .filter((ingredient) => !known.has(ingredient.productId))
      .map((ingredient) => ({
        id: ingredient.productId,
        name: ingredient.productName,
        archived: ingredient.productStatus === "archived",
        units: [{ id: ingredient.unitId, name: ingredient.unitName }],
      })),
  ];
}

// Ingredient amount in grams or ml, or null when its unit has no known size.
function ingredientMeasure(
  row: {
    productId: Id<"products"> | null;
    quantity: string;
    unitId: Id<"units"> | null;
  },
  products: ProductOption[],
) {
  const option = products.find((item) => item.id === row.productId);
  const unit = option?.units.find((item) => item.id === row.unitId);
  const quantity = Number(row.quantity);
  if (!option || !unit || !Number.isFinite(quantity)) return null;
  const direct = knownMeasure(unit.name);
  if (direct) return direct.type === "piece" ? null : quantity * direct.canonical;
  const base = option.defaultUnitName
    ? knownMeasure(option.defaultUnitName)
    : null;
  if (!base || base.type === "piece" || unit.factorToDefault === undefined) {
    return null;
  }
  return quantity * unit.factorToDefault * base.canonical;
}

// Summed ingredients in the batch unit. Null when that is not a weight or volume.
export function ingredientTotal(
  rows: Parameters<typeof ingredientMeasure>[0][],
  products: ProductOption[],
  batchUnitName: string | undefined,
) {
  const measure = batchUnitName ? knownMeasure(batchUnitName) : null;
  if (!measure || measure.type === "piece") return null;
  const total = rows.reduce(
    (sum, row) => sum + (ingredientMeasure(row, products) ?? 0),
    0,
  );
  return total > 0
    ? String(Number((total / measure.canonical).toFixed(3)))
    : null;
}

// The saved batch size. Recipes saved without one get the ingredient total, like new ones.
export function initialBatchQuantity(
  product: NonNullable<FunctionReturnType<typeof api.catalog.getProduct>>,
) {
  if (product.recipeYield) return product.recipeYield.quantity.toString();
  const unit = product.units.find((row) => row.isDefault);
  const measure =
    product.productType === "dry" || product.productType === "wet"
      ? knownMeasure(unit?.name ?? "")
      : null;
  const total = product.ingredients.reduce((sum, ingredient) => {
    const size = knownMeasure(ingredient.unitName);
    return ingredient.packaging || !size || size.type === "piece"
      ? sum
      : sum + ingredient.quantity * size.canonical;
  }, 0);
  return measure && measure.type !== "piece" && total > 0
    ? String(Number((total / measure.canonical).toFixed(3)))
    : "1";
}

// One default piece is the implicit batch size. Saving it would show
// "30 batches of 1 piece" in the Prepplan.
export function isImplicitBatch(
  quantity: number,
  unit: { name: string; isDefault: boolean },
) {
  return (
    quantity === 1 &&
    unit.isDefault &&
    knownMeasure(unit.name)?.type === "piece"
  );
}
