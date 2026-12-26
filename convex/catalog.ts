import { productSearchScore } from "../lib/product-search";
import {
  checkUnitName,
  normalizeUnitName,
  resolveUnitSystem,
  standardUnitFor,
  standardUnitsFor,
  suggestMigration,
  systemKeyFor,
  unitNameIssueMessage,
  DEFAULT_UNIT_SYSTEM,
  PRODUCT_TYPES,
  type ProductType,
  type UnitSystemSettings,
} from "../lib/unit-system";
import {
  deleteCatalogLinks,
  replaceCatalogLinkUnit,
} from "./integrations/supplierCatalog";
import type { Expiry } from "../lib/expiry";
import { expiryValidator, requireValidExpiry } from "./lib/expiry";
import { bumpCatalogRevision } from "./lib/catalogRevision";
import { allergenValidator, createAllergenResolver } from "./lib/allergens";
import { sortAllergens, type AllergenId } from "../lib/allergens";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./_generated/server";
import {
  requireCatalogManager,
  requireOrganization,
  type OrganizationAuth,
} from "./lib/auth";
import {
  buildCategoryHierarchy,
  categoryIdsInSubtree,
  MAX_CATEGORIES_PER_ORGANIZATION,
  validateCategoryParentAssignment,
} from "./lib/categoryHierarchy";
import { normalizeStock } from "./lib/stock";
import { getStaffFoodCategoryIds } from "./lib/staffFoodCategories";
import {
  deletePrepSteps,
  loadPrepSteps,
  prepStepInputValidator,
  prepStepValidator,
  replacePrepSteps,
} from "./lib/prepSteps";
import { invalidateSalesStockMappings } from "./lib/salesStock";
import { recordAudit } from "./lib/audit";
import { claimStorageForOrganization, preserveStorageOwnership } from "./lib/storageOwnership";
import { MAX_COUNT_AREAS } from "./lib/countAreas";
import { deleteIngredientModifierDefaults } from "./catalogModifiers";
import {
  activeProductCatalogValidator,
  catalogPaginationOptions,
  listActiveProductPage,
  listActiveProductSearchOptionsPage as loadActiveProductSearchOptionsPage,
  activeProductSearchOptionValidator,
  listActiveProductCatalog,
  listActiveProductSearchOptions as loadActiveProductSearchOptions,
} from "./lib/productCatalog";
import {
  getProductCategoryIds,
  MAX_PRODUCT_CATEGORIES,
  replaceProductCategories,
} from "./lib/productCategories";
import { requireUnitContainer } from "./containers";

const statusValidator = v.union(v.literal("active"), v.literal("archived"));

const productTypeValidator = v.union(
  v.literal("dry"),
  v.literal("wet"),
  v.literal("piece"),
);

const unitSystemValidator = v.object({
  mode: v.union(v.literal("metric"), v.literal("imperial"), v.literal("custom")),
  drySystem: v.union(v.literal("metric"), v.literal("imperial")),
  wetSystem: v.union(v.literal("metric"), v.literal("imperial")),
});

const categoryReferenceValidator = v.union(
  v.object({ kind: v.literal("existing"), id: v.id("categories") }),
  v.object({ kind: v.literal("new"), name: v.string() }),
);

const categoryPlacementValidator = v.union(
  v.object({ kind: v.literal("root") }),
  v.object({
    kind: v.literal("child"),
    parentCategoryId: v.id("categories"),
  }),
  v.object({
    kind: v.literal("parent"),
    childCategoryId: v.id("categories"),
  }),
);

const categoryOptionValidator = v.object({
  id: v.id("categories"),
  name: v.string(),
  parentCategoryId: v.union(v.id("categories"), v.null()),
  path: v.string(),
  depth: v.number(),
});

const managedCategoryValidator = categoryOptionValidator.extend({
  inUse: v.boolean(),
  hasChildren: v.boolean(),
});

const productCategoryValidator = v.object({
  id: v.id("categories"),
  name: v.string(),
});

const catalogProductValidator = v.object({
  id: v.id("products"),
  name: v.string(),
  status: statusValidator,
  productType: v.union(productTypeValidator, v.null()),
  category: v.union(
    productCategoryValidator,
    v.null(),
  ),
  categories: v.array(productCategoryValidator),
  defaultUnit: v.union(
    v.object({ id: v.id("units"), name: v.string() }),
    v.null(),
  ),
  unitCount: v.number(),
  ingredientCount: v.number(),
  imageUrl: v.union(v.string(), v.null()),
});

const productDetailValidator = v.object({
  id: v.id("products"),
  name: v.string(),
  status: statusValidator,
  productType: v.union(productTypeValidator, v.null()),
  maxTemperatureCelsius: v.union(v.number(), v.null()),
  prepLeadTimeHours: v.union(v.number(), v.null()),
  // Still read by clients from before prepSteps.
  prepMethod: v.union(v.string(), v.null()),
  prepSteps: v.array(prepStepValidator),
  prepCutoffPercent: v.union(v.number(), v.null()),
  expiry: v.union(expiryValidator, v.null()),
  salesPrice: v.union(v.number(), v.null()),
  costPrice: v.union(v.number(), v.null()),
  allergens: v.array(allergenValidator),
  // Allergens added by ingredients, excluding the product's own.
  inheritedAllergens: v.array(allergenValidator),
  category: v.union(
    productCategoryValidator,
    v.null(),
  ),
  categories: v.array(productCategoryValidator),
  imageUrl: v.union(v.string(), v.null()),
  units: v.array(
    v.object({
      id: v.id("units"),
      name: v.string(),
      factorToDefault: v.number(),
      containerId: v.union(v.id("containers"), v.null()),
      isDefault: v.boolean(),
    }),
  ),
  ingredients: v.array(
    v.object({
      productId: v.id("products"),
      productName: v.string(),
      productStatus: statusValidator,
      quantity: v.number(),
      unitId: v.id("units"),
      unitName: v.string(),
      removable: v.boolean(),
      packaging: v.boolean(),
      salesChannel: v.union(v.literal("all"), v.literal("online"), v.literal("store")),
    }),
  ),
  recipeYield: v.union(
    v.object({ quantity: v.number(), unitId: v.id("units") }),
    v.null(),
  ),
  addableIngredients: v.array(
    v.object({
      productId: v.id("products"),
      productName: v.string(),
      productStatus: statusValidator,
      quantity: v.union(v.number(), v.null()),
      unitId: v.union(v.id("units"), v.null()),
      unitName: v.union(v.string(), v.null()),
    }),
  ),
});

const productFormOptionsValidator = v.object({
  categories: v.array(
    v.object({
      id: v.id("categories"),
      name: v.string(),
      path: v.string(),
    }),
  ),
  units: v.array(v.object({ id: v.id("units"), name: v.string() })),
  unitSystem: unitSystemValidator,
  disabledProductTypes: v.array(productTypeValidator),
  standardUnits: v.array(
    v.object({
      productType: productTypeValidator,
      key: v.string(),
      name: v.string(),
      factorToStandard: v.number(),
      isStandard: v.boolean(),
      unitId: v.union(v.id("units"), v.null()),
    }),
  ),
});

const managedUnitValidator = v.object({
  id: v.id("units"),
  name: v.string(),
  pluralName: v.optional(v.string()),
  inUse: v.boolean(),
  isStandard: v.boolean(),
});

const unitReferenceValidator = v.union(
  v.object({ kind: v.literal("existing"), id: v.id("units") }),
  v.object({ kind: v.literal("new"), name: v.string() }),
);

const productUnitInputValidator = v.object({
  unit: unitReferenceValidator,
  factorToDefault: v.number(),
  // The container this unit is. Undefined keeps the stored one.
  containerId: v.optional(v.union(v.id("containers"), v.null())),
  isDefault: v.boolean(),
});

const ingredientInputValidator = v.object({
  productId: v.id("products"),
  quantity: v.number(),
  unitId: v.id("units"),
  removable: v.optional(v.boolean()),
  packaging: v.optional(v.boolean()),
  salesChannel: v.optional(v.union(v.literal("all"), v.literal("online"), v.literal("store"))),
});

const recipeYieldInputValidator = v.optional(
  v.union(
    v.object({ quantity: v.number(), unit: unitReferenceValidator }),
    v.null(),
  ),
);

const addableIngredientInputValidator = v.object({
  productId: v.id("products"),
  quantity: v.optional(v.number()),
  unitId: v.optional(v.id("units")),
});

const maxTemperatureInputValidator = v.optional(
  v.union(v.number(), v.null()),
);

const productExportValidator = v.object({
  sourceId: v.id("products"),
  name: v.string(),
  status: statusValidator,
  categories: v.array(v.string()),
  maxTemperatureCelsius: v.union(v.number(), v.null()),
  units: v.array(
    v.object({
      name: v.string(),
      factorToDefault: v.number(),
      isDefault: v.boolean(),
    }),
  ),
  ingredients: v.array(
    v.object({
      sourceProductId: v.id("products"),
      quantity: v.number(),
      unit: v.string(),
      removable: v.boolean(),
      packaging: v.boolean(),
    }),
  ),
  addableIngredients: v.array(
    v.object({
      sourceProductId: v.id("products"),
      quantity: v.optional(v.number()),
      unit: v.optional(v.string()),
    }),
  ),
  imageUrl: v.union(v.string(), v.null()),
});

const importedProductUnitValidator = v.object({
  name: v.string(),
  factorToDefault: v.number(),
  isDefault: v.boolean(),
});

const importedIngredientValidator = v.object({
  productId: v.id("products"),
  quantity: v.number(),
  unitName: v.string(),
  removable: v.optional(v.boolean()),
  packaging: v.optional(v.boolean()),
});

const importedAddableIngredientValidator = v.object({
  productId: v.id("products"),
  quantity: v.optional(v.number()),
  unitName: v.optional(v.string()),
});

const bulkProductCategoryArgs = v.object({
  productIds: v.array(v.id("products")),
  categoryId: v.id("categories"),
});

type CategoryReference =
  { kind: "existing"; id: Id<"categories"> } | { kind: "new"; name: string };

type UnitReference =
  { kind: "existing"; id: Id<"units"> } | { kind: "new"; name: string };

type ProductUnitInput = {
  unit: UnitReference;
  factorToDefault: number;
  containerId?: Id<"containers"> | null;
  isDefault: boolean;
};

type IngredientInput = {
  productId: Id<"products">;
  quantity: number;
  unitId: Id<"units">;
  removable?: boolean;
  packaging?: boolean;
  salesChannel?: "all" | "online" | "store";
};

type PrepStepInput = Infer<typeof prepStepInputValidator>;

type RecipeYieldInput = { quantity: number; unit: UnitReference } | null;

type AddableIngredientInput = {
  productId: Id<"products">;
  quantity?: number;
  unitId?: Id<"units">;
};

type CategoryPlacement =
  | { kind: "root" }
  | { kind: "child"; parentCategoryId: Id<"categories"> }
  | { kind: "parent"; childCategoryId: Id<"categories"> };

const MAX_NAME_LENGTH = 100;
const MAX_CHILD_ROWS = 200;
const MAX_BULK_PRODUCT_SELECTION = 200;
const MAX_GRAPH_PRODUCTS = 500;
const MAX_LOCATIONS_PER_ORGANIZATION = 200;
const MAX_PUBLIC_PAGE_SIZE = 100;
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

function requirePageSize(numItems: number, maximum: number) {
  if (
    !Number.isInteger(numItems) ||
    numItems <= 0 ||
    numItems > maximum
  ) {
    throw new ConvexError("Siden er for stor");
  }
}

function normalizeName(value: string, label: string) {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) throw new ConvexError(`${label} skal udfyldes`);
  if (name.length > MAX_NAME_LENGTH) {
    throw new ConvexError(`${label} må højst være ${MAX_NAME_LENGTH} tegn`);
  }
  return { name, normalizedName: name.toLocaleLowerCase("da") };
}

async function loadCategoryHierarchy(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
) {
  const categories = await ctx.db
    .query("categories")
    .withIndex("by_organizationId_and_normalizedName", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(MAX_CATEGORIES_PER_ORGANIZATION + 1);
  if (categories.length > MAX_CATEGORIES_PER_ORGANIZATION) {
    throw new ConvexError("Organisationen har for mange kategorier");
  }
  return {
    categories,
    hierarchy: buildCategoryHierarchy(categories, organizationId),
  };
}

function requirePositiveNumber(value: number, label: string) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new ConvexError(`${label} skal være større end nul`);
  }
}

function requireSalesPrice(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ConvexError("Salgsprisen skal være et beløb på nul eller mere");
  }
}

function requireCostPrice(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ConvexError("Kostprisen skal være et beløb på nul eller mere");
  }
}

function requireTemperature(value: number, label: string) {
  if (
    !Number.isFinite(value) ||
    value < -100 ||
    value > 100 ||
    !Number.isInteger(value * 10)
  ) {
    throw new ConvexError(
      `${label} skal være mellem -100 og 100 med højst én decimal`,
    );
  }
}

async function assertProductNameAvailable(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  normalizedName: string,
  excludingProductId?: Id<"products">,
) {
  const existing = await ctx.db
    .query("products")
    .withIndex("by_organizationId_and_normalizedName", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("normalizedName", normalizedName),
    )
    .unique();

  if (existing && existing._id !== excludingProductId) {
    throw new ConvexError("Der findes allerede et produkt med dette navn");
  }
}

async function resolveCategory(
  ctx: MutationCtx,
  organizationId: string,
  reference: CategoryReference,
) {
  if (reference.kind === "existing") {
    const category = await ctx.db.get("categories", reference.id);
    if (!category || category.organizationId !== organizationId) {
      throw new ConvexError("Kategorien blev ikke fundet");
    }
    return category._id;
  }

  const { name, normalizedName } = normalizeName(
    reference.name,
    "Kategorinavnet",
  );
  const existing = await ctx.db
    .query("categories")
    .withIndex("by_organizationId_and_normalizedName", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("normalizedName", normalizedName),
    )
    .unique();

  if (!existing) {
    const categories = await ctx.db
      .query("categories")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_CATEGORIES_PER_ORGANIZATION);
    if (categories.length >= MAX_CATEGORIES_PER_ORGANIZATION) {
      throw new ConvexError("Der kan højst oprettes 200 kategorier");
    }
  }

  return (
    existing?._id ??
    (await ctx.db.insert("categories", {
      organizationId,
      name,
      normalizedName,
    }))
  );
}

async function resolveCategories(
  ctx: MutationCtx,
  organizationId: string,
  references: CategoryReference[],
): Promise<[Id<"categories">, ...Id<"categories">[]]> {
  const [firstReference, ...additionalReferences] = references;
  if (!firstReference) {
    throw new ConvexError("Vælg mindst én kategori");
  }
  if (references.length > MAX_PRODUCT_CATEGORIES) {
    throw new ConvexError(
      `Et produkt kan højst have ${MAX_PRODUCT_CATEGORIES} kategorier`,
    );
  }

  const categoryIds: [Id<"categories">, ...Id<"categories">[]] = [
    await resolveCategory(ctx, organizationId, firstReference),
  ];
  for (const reference of additionalReferences) {
    categoryIds.push(await resolveCategory(ctx, organizationId, reference));
  }
  if (new Set(categoryIds).size !== categoryIds.length) {
    throw new ConvexError("Hver kategori kan kun tilføjes én gang");
  }
  return categoryIds;
}

async function getUnitSystemSettings(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
): Promise<UnitSystemSettings> {
  const settings = await getCatalogSettingsRow(ctx, organizationId);
  return settings?.unitSystem ?? DEFAULT_UNIT_SYSTEM;
}

async function requireEnabledProductType(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  productType: ProductType,
) {
  const settings = await getCatalogSettingsRow(ctx, organizationId);
  if (settings?.disabledProductTypes?.includes(productType)) {
    throw new ConvexError(
      `Produkttypen ${productTypeLabel(productType)} er slået fra`,
    );
  }
}

function productTypeLabel(productType: ProductType) {
  return PRODUCT_TYPES.find((type) => type.value === productType)!.label;
}

function requireSensibleUnitName(
  name: string,
  type: ProductType | null,
  settings: UnitSystemSettings,
) {
  const issue = checkUnitName(name, type, settings);
  if (!issue) return;
  // The exact name of a standard unit resolves to that unit's row; only
  // aliases ("gram") and numeric prefixes ("5g") are rejected.
  if (issue.kind === "duplicate-standard") {
    const types: ProductType[] = type ? [type] : ["dry", "wet", "piece"];
    const isExactStandardName = types.some((productType) =>
      standardUnitsFor(productType, settings).some(
        (def) => normalizeUnitName(def.name) === normalizeUnitName(name),
      ),
    );
    if (isExactStandardName) return;
  }
  throw new ConvexError(unitNameIssueMessage(issue));
}

// Finds or creates the org's unit rows for a type's standard units.
async function ensureStandardUnitRows(
  ctx: MutationCtx,
  organizationId: string,
  type: ProductType,
  settings: UnitSystemSettings,
) {
  const rows: Array<{
    unitId: Id<"units">;
    factorToStandard: number;
    isStandard: boolean;
  }> = [];
  for (const def of standardUnitsFor(type, settings)) {
    const normalizedName = normalizeUnitName(def.name);
    const existing = await ctx.db
      .query("units")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("normalizedName", normalizedName),
      )
      .unique();
    const systemKey = systemKeyFor(type, def.key);
    let unitId: Id<"units">;
    if (existing) {
      unitId = existing._id;
      if (existing.systemKey !== systemKey) {
        await ctx.db.patch("units", unitId, { systemKey });
      }
    } else {
      unitId = await ctx.db.insert("units", {
        organizationId,
        name: def.name,
        normalizedName,
        systemKey,
      });
    }
    rows.push({
      unitId,
      factorToStandard: def.factorToStandard,
      isStandard: def.isStandard,
    });
  }
  return rows;
}

type ResolvedProductUnit = {
  unitId: Id<"units">;
  factorToDefault: number;
  containerId?: Id<"containers"> | null;
  isDefault: boolean;
};

// Adds missing standard units and pins their factors/default for typed products.
async function applyStandardUnits(
  ctx: MutationCtx,
  organizationId: string,
  type: ProductType,
  settings: UnitSystemSettings,
  units: ResolvedProductUnit[],
): Promise<ResolvedProductUnit[]> {
  const standardRows = await ensureStandardUnitRows(
    ctx,
    organizationId,
    type,
    settings,
  );
  const byUnitId = new Map(standardRows.map((row) => [row.unitId, row]));
  const merged = units.map((unit) => {
    const standard = byUnitId.get(unit.unitId);
    if (!standard) {
      if (unit.isDefault) {
        throw new ConvexError(
          "Standardenheden for produkttypen skal være produktets standardenhed",
        );
      }
      return unit;
    }
    return {
      ...unit,
      factorToDefault: standard.factorToStandard,
      isDefault: standard.isStandard,
    };
  });
  for (const row of standardRows) {
    if (!merged.some((unit) => unit.unitId === row.unitId)) {
      merged.push({
        unitId: row.unitId,
        factorToDefault: row.factorToStandard,
        isDefault: row.isStandard,
      });
    }
  }
  return merged;
}

// Picks the type and "1 file default = scale standard units" from a known
// measure in the file (kg, L, stk), preferring the product's current type.
function planImportedUnits(
  type: ProductType,
  settings: UnitSystemSettings,
  units: Array<{ name: string; factorToDefault: number }>,
) {
  const measures = units.flatMap((unit) => {
    const measure = suggestMigration(unit.name, settings);
    return measure
      ? [
          {
            type: measure.productType,
            scale: measure.factorToStandard / unit.factorToDefault,
          },
        ]
      : [];
  });
  return measures.find((measure) => measure.type === type) ?? measures[0];
}

// Import factors are relative to the file's default unit, but typed products
// count in their standard unit. Rescale via the plan's scale or the product's
// current factor for the file's default unit.
async function rebaseImportedUnits(
  ctx: MutationCtx,
  organizationId: string,
  productId: Id<"products">,
  planScale: number | undefined,
  names: string[],
  units: ResolvedProductUnit[],
): Promise<ResolvedProductUnit[]> {
  let scale = planScale;
  if (scale === undefined) {
    const fileDefault = units.find((unit) => unit.isDefault)!;
    const current = await ctx.db
      .query("productUnits")
      .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("productId", productId)
          .eq("unitId", fileDefault.unitId),
      )
      .first();
    if (!current) {
      throw new ConvexError(
        `Enheden ${names[units.indexOf(fileDefault)]} i filen kan ikke omregnes til produktets standardenhed. Tilføj produktets standardenhed i filen.`,
      );
    }
    scale = current.factorToDefault;
  }
  return units.map((unit) => ({
    ...unit,
    factorToDefault: unit.factorToDefault * scale,
    isDefault: false,
  }));
}

async function resolveUnit(
  ctx: MutationCtx,
  organizationId: string,
  reference: UnitReference,
  nameCheck?: { type: ProductType | null; settings: UnitSystemSettings },
) {
  if (reference.kind === "existing") {
    const unit = await ctx.db.get("units", reference.id);
    if (!unit || unit.organizationId !== organizationId) {
      throw new ConvexError("Enheden blev ikke fundet");
    }
    return unit._id;
  }
  const { name, normalizedName } = normalizeName(reference.name, "Enhedsnavnet");
  const existing = await ctx.db
    .query("units")
    .withIndex("by_organizationId_and_normalizedName", (q) =>
      q.eq("organizationId", organizationId).eq("normalizedName", normalizedName),
    )
    .unique();
  if (existing) return existing._id;
  if (nameCheck) {
    requireSensibleUnitName(name, nameCheck.type, nameCheck.settings);
  }
  return await ctx.db.insert("units", { organizationId, name, normalizedName });
}

async function resolveUnits(
  ctx: MutationCtx,
  organizationId: string,
  inputs: ProductUnitInput[],
  nameCheck?: { type: ProductType | null; settings: UnitSystemSettings },
) {
  if (inputs.length === 0) {
    throw new ConvexError("Tilføj mindst én enhed");
  }
  if (inputs.length > MAX_CHILD_ROWS) {
    throw new ConvexError("Produktet har for mange enheder");
  }

  const defaultRows = inputs.filter((input) => input.isDefault);
  if (defaultRows.length !== 1) {
    throw new ConvexError("Vælg præcis én standardenhed");
  }

  const resolved: ResolvedProductUnit[] = [];

  for (const input of inputs) {
    requirePositiveNumber(input.factorToDefault, "Omregningsfaktoren");
    if (input.isDefault && input.factorToDefault !== 1) {
      throw new ConvexError("Omregningen for standardenheden skal være 1");
    }

    resolved.push({
      unitId: await resolveUnit(ctx, organizationId, input.unit, nameCheck),
      factorToDefault: input.factorToDefault,
      containerId: input.containerId,
      isDefault: input.isDefault,
    });
  }

  if (new Set(resolved.map((row) => row.unitId)).size !== resolved.length) {
    throw new ConvexError("Hver enhed kan kun tilføjes én gang");
  }

  return resolved;
}

async function resolveRecipeYield(
  ctx: MutationCtx,
  organizationId: string,
  input: RecipeYieldInput,
  units: Array<{ unitId: Id<"units"> }>,
) {
  if (!input) return undefined;
  requirePositiveNumber(input.quantity, "Opskriftens udbytte");
  const unitId = await resolveUnit(ctx, organizationId, input.unit);
  if (!units.some((unit) => unit.unitId === unitId)) {
    throw new ConvexError("Vælg en af produktets enheder for udbyttet");
  }
  return { quantity: input.quantity, unitId };
}

async function validateIngredients(
  ctx: MutationCtx,
  organizationId: string,
  ingredients: IngredientInput[],
  productId?: Id<"products">,
  allowedArchivedProductIds = new Set<Id<"products">>(),
) {
  if (ingredients.length > MAX_CHILD_ROWS) {
    throw new ConvexError("Produktet har for mange ingredienser");
  }
  if (
    new Set(ingredients.map((row) => row.productId)).size !== ingredients.length
  ) {
    throw new ConvexError("Hver ingrediens kan kun tilføjes én gang");
  }

  for (const ingredient of ingredients) {
    requirePositiveNumber(ingredient.quantity, "Ingrediensmængden");
    if (productId && ingredient.productId === productId) {
      throw new ConvexError("Et produkt kan ikke indeholde sig selv");
    }

    const ingredientProduct = await ctx.db.get(
      "products",
      ingredient.productId,
    );
    if (
      !ingredientProduct ||
      ingredientProduct.organizationId !== organizationId ||
      (ingredientProduct.status === "archived" &&
        !allowedArchivedProductIds.has(ingredientProduct._id))
    ) {
      throw new ConvexError("Ingrediensproduktet blev ikke fundet");
    }

    const productUnit = await ctx.db
      .query("productUnits")
      .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("productId", ingredient.productId)
          .eq("unitId", ingredient.unitId),
      )
      .unique();
    if (!productUnit) {
      throw new ConvexError(
        "Vælg en enhed, der er konfigureret for ingrediensen",
      );
    }
  }
}

async function validateAddableIngredients(
  ctx: MutationCtx,
  organizationId: string,
  addableIngredients: AddableIngredientInput[],
  productId?: Id<"products">,
  allowedArchivedProductIds = new Set<Id<"products">>(),
) {
  if (addableIngredients.length > MAX_CHILD_ROWS) {
    throw new ConvexError(
      "Produktet har for mange ingredienser, der kan tilføjes",
    );
  }
  if (
    new Set(addableIngredients.map((row) => row.productId)).size !==
    addableIngredients.length
  ) {
    throw new ConvexError("Hver ingrediens kan kun tilføjes én gang");
  }

  for (const ingredient of addableIngredients) {
    if (
      (ingredient.quantity === undefined) !==
      (ingredient.unitId === undefined)
    ) {
      throw new ConvexError("Vælg både mængde og enhed for ingrediensen");
    }
    if (ingredient.quantity !== undefined) {
      requirePositiveNumber(ingredient.quantity, "Ingrediensmængden");
    }
    if (productId && ingredient.productId === productId) {
      throw new ConvexError("Et produkt kan ikke tilføjes til sig selv");
    }
    const ingredientProduct = await ctx.db.get(
      "products",
      ingredient.productId,
    );
    if (
      !ingredientProduct ||
      ingredientProduct.organizationId !== organizationId ||
      (ingredientProduct.status === "archived" &&
        !allowedArchivedProductIds.has(ingredientProduct._id))
    ) {
      throw new ConvexError("Ingrediensproduktet blev ikke fundet");
    }
    const unitId = ingredient.unitId;
    if (unitId !== undefined) {
      const productUnit = await ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", ingredient.productId)
            .eq("unitId", unitId),
        )
        .unique();
      if (!productUnit) {
        throw new ConvexError(
          "Vælg en enhed, der er konfigureret for ingrediensen",
        );
      }
    }
  }
}

async function assertNoRecipeCycle(
  ctx: MutationCtx,
  organizationId: string,
  productId: Id<"products">,
  ingredients: IngredientInput[],
) {
  const queue = ingredients.map((ingredient) => ingredient.productId);
  const visited = new Set<Id<"products">>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === productId) {
      throw new ConvexError(
        "Opskriften ville oprette en cirkulær ingrediensreference",
      );
    }
    if (visited.has(current)) continue;
    visited.add(current);
    if (visited.size > MAX_GRAPH_PRODUCTS) {
      throw new ConvexError("Opskriftsstrukturen er for stor til at validere");
    }

    const rows = await ctx.db
      .query("productIngredients")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("productId", current),
      )
      .take(MAX_CHILD_ROWS);
    queue.push(...rows.map((row) => row.ingredientProductId));
  }
}

async function replaceProductIngredients(
  ctx: MutationCtx,
  organizationId: string,
  productId: Id<"products">,
  ingredients: IngredientInput[],
) {
  const existingIngredients = await ctx.db
    .query("productIngredients")
    .withIndex("by_organizationId_and_productId", (q) =>
      q.eq("organizationId", organizationId).eq("productId", productId),
    )
    .take(MAX_CHILD_ROWS);
  const existingIngredientsByProductId = new Map(
    existingIngredients.map((row) => [row.ingredientProductId, row]),
  );
  const changed =
    existingIngredients.length !== ingredients.length ||
    ingredients.some((row) => {
      const current = existingIngredientsByProductId.get(row.productId);
      return (
        !current ||
        current.quantity !== row.quantity ||
        current.unitId !== row.unitId ||
        (current.removable ?? false) !==
          (row.removable ?? current.removable ?? false) ||
        (current.packaging ?? false) !==
          (row.packaging ?? current.packaging ?? false) ||
        (current.salesChannel ?? "all") !==
          (row.salesChannel ?? current.salesChannel ?? "all")
      );
    });

  for (const row of existingIngredients) {
    await ctx.db.delete("productIngredients", row._id);
  }
  for (const row of ingredients) {
    const current = existingIngredientsByProductId.get(row.productId);
    const removable = row.removable ?? current?.removable ?? false;
    const salesChannel = row.salesChannel ?? current?.salesChannel ?? "all";
    const keepOnlinePosRemovalMapping =
      removable &&
      current?.removable === true &&
      current.onlinePosRemovalProductId !== undefined &&
      current.onlinePosRemovalIntegrationId !== undefined &&
      current.onlinePosRemovalCompanyId !== undefined;
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId,
      ingredientProductId: row.productId,
      quantity: row.quantity,
      unitId: row.unitId,
      removable,
      packaging: row.packaging ?? current?.packaging ?? false,
      ...(salesChannel === "all" ? {} : { salesChannel }),
      onlinePosRemovalMappings:
        removable && current?.removable
          ? current.onlinePosRemovalMappings
          : undefined,
      ...(keepOnlinePosRemovalMapping
        ? {
            onlinePosRemovalProductId: current.onlinePosRemovalProductId,
            onlinePosRemovalIntegrationId:
              current.onlinePosRemovalIntegrationId,
            onlinePosRemovalCompanyId: current.onlinePosRemovalCompanyId,
          }
        : {}),
    });
  }
  if (changed) await invalidateSalesStockMappings(ctx, organizationId);
}

async function replaceProductIngredientAdditions(
  ctx: MutationCtx,
  organizationId: string,
  productId: Id<"products">,
  addableIngredients: AddableIngredientInput[],
) {
  const existingAdditions = await ctx.db
    .query("productIngredientAdditions")
    .withIndex("by_organizationId_and_productId", (q) =>
      q.eq("organizationId", organizationId).eq("productId", productId),
    )
    .take(MAX_CHILD_ROWS);
  const existingAdditionsByProductId = new Map(
    existingAdditions.map((row) => [row.ingredientProductId, row]),
  );
  const changed =
    existingAdditions.length !== addableIngredients.length ||
    addableIngredients.some((row) => {
      const current = existingAdditionsByProductId.get(row.productId);
      return (
        !current ||
        current.quantity !== row.quantity ||
        current.unitId !== row.unitId
      );
    });

  for (const row of existingAdditions) {
    await ctx.db.delete("productIngredientAdditions", row._id);
  }
  for (const row of addableIngredients) {
    const current = existingAdditionsByProductId.get(row.productId);
    const keepOnlinePosAdditionMapping =
      current?.onlinePosAdditionProductId !== undefined &&
      current.onlinePosAdditionIntegrationId !== undefined &&
      current.onlinePosAdditionCompanyId !== undefined;
    await ctx.db.insert("productIngredientAdditions", {
      organizationId,
      productId,
      ingredientProductId: row.productId,
      quantity: row.quantity,
      unitId: row.unitId,
      onlinePosAdditionMappings: current?.onlinePosAdditionMappings,
      ...(keepOnlinePosAdditionMapping
        ? {
            onlinePosAdditionProductId: current.onlinePosAdditionProductId,
            onlinePosAdditionIntegrationId:
              current.onlinePosAdditionIntegrationId,
            onlinePosAdditionCompanyId: current.onlinePosAdditionCompanyId,
          }
        : {}),
    });
  }
  if (changed) await invalidateSalesStockMappings(ctx, organizationId);
}

async function replaceProductChildren(
  ctx: MutationCtx,
  organizationId: string,
  productId: Id<"products">,
  units: Awaited<ReturnType<typeof resolveUnits>>,
  ingredients: IngredientInput[],
  // Without a kept unit, recipe quantities keep their numbers in the new default.
  keepUnconverted = false,
) {
  const existingUnits = await ctx.db
    .query("productUnits")
    .withIndex("by_organizationId_and_productId", (q) =>
      q.eq("organizationId", organizationId).eq("productId", productId),
    )
    .take(MAX_CHILD_ROWS);

  const nextUnitIds = new Set(units.map((row) => row.unitId));
  const unitsChanged =
    existingUnits.length !== units.length ||
    units.some((unit) =>
      !existingUnits.some((current) =>
        current.unitId === unit.unitId &&
        current.factorToDefault === unit.factorToDefault,
      ),
    );
  // Recipes and addable ingredients that use a removed unit move to the new
  // default unit. Any unit kept from before bridges the old and new defaults.
  const oldUnits = new Map(
    existingUnits.map((unit) => [unit.unitId, unit.factorToDefault]),
  );
  const defaultUnitId = units.find((unit) => unit.isDefault)!.unitId;
  const bridge =
    units.find((unit) => unit.isDefault && oldUnits.has(unit.unitId)) ??
    units.find((unit) => oldUnits.has(unit.unitId));
  const conversion = bridge
    ? bridge.factorToDefault / oldUnits.get(bridge.unitId)!
    : null;
  for (const row of existingUnits) {
    if (nextUnitIds.has(row.unitId)) continue;
    const [recipeReferences, additionReferences] = await Promise.all([
      ctx.db
        .query("productIngredients")
        .withIndex("by_organizationId_and_ingredientProductId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("ingredientProductId", productId)
            .eq("unitId", row.unitId),
        )
        .take(MAX_CHILD_ROWS),
      ctx.db
        .query("productIngredientAdditions")
        .withIndex("by_organizationId_and_ingredientProductId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("ingredientProductId", productId)
            .eq("unitId", row.unitId),
        )
        .take(MAX_CHILD_ROWS),
    ]);
    if (recipeReferences.length === 0 && additionReferences.length === 0) {
      continue;
    }
    if (!conversion && !keepUnconverted) {
      throw new ConvexError(
        "Behold mindst én af de tidligere enheder for at omregne opskrifter, der bruger produktet",
      );
    }
    const factor = conversion ? row.factorToDefault * conversion : 1;
    for (const reference of recipeReferences) {
      const quantity = reference.quantity * factor;
      requirePositiveNumber(quantity, "Den omregnede ingrediensmængde");
      await ctx.db.patch("productIngredients", reference._id, {
        quantity,
        unitId: defaultUnitId,
      });
    }
    for (const reference of additionReferences) {
      const quantity =
        reference.quantity === undefined
          ? undefined
          : reference.quantity * factor;
      if (quantity !== undefined) {
        requirePositiveNumber(quantity, "Den omregnede ingrediensmængde");
      }
      await ctx.db.patch("productIngredientAdditions", reference._id, {
        quantity,
        unitId: defaultUnitId,
      });
    }
  }

  for (const row of existingUnits) await ctx.db.delete("productUnits", row._id);

  for (const row of units) {
    const storedContainerId = existingUnits.find(
      (current) => current.unitId === row.unitId,
    )?.containerId;
    const containerId =
      row.containerId === undefined
        ? storedContainerId
        : (row.containerId ?? undefined);
    if (containerId && containerId !== storedContainerId) {
      await requireUnitContainer(ctx, organizationId, containerId);
    }
    await ctx.db.insert("productUnits", {
      organizationId,
      productId,
      unitId: row.unitId,
      factorToDefault: row.factorToDefault,
      ...(containerId ? { containerId } : {}),
    });
  }
  await replaceProductIngredients(ctx, organizationId, productId, ingredients);
  if (unitsChanged) await invalidateSalesStockMappings(ctx, organizationId);
}

async function scrubProductFromCountOrder(
  ctx: MutationCtx,
  organizationId: string,
  productId: Id<"products">,
) {
  const maxCountAreaRows =
    MAX_LOCATIONS_PER_ORGANIZATION * MAX_COUNT_AREAS;
  const [
    locations,
    locationProducts,
    unusedLocationProducts,
    countAreaProducts,
    countExclusions,
  ] = await Promise.all([
      ctx.db
        .query("locations")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_LOCATIONS_PER_ORGANIZATION + 1),
      ctx.db
        .query("locationProducts")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", productId),
        )
        .take(MAX_LOCATIONS_PER_ORGANIZATION + 1),
      ctx.db
        .query("locationUnusedProducts")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", productId),
        )
        .take(MAX_LOCATIONS_PER_ORGANIZATION + 1),
      ctx.db
        .query("countAreaProducts")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", productId),
        )
        .take(maxCountAreaRows + 1),
      ctx.db
        .query("countExcludedProducts")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", productId),
        )
        .take(MAX_LOCATIONS_PER_ORGANIZATION + 2),
    ]);
  if (locations.length > MAX_LOCATIONS_PER_ORGANIZATION) {
    throw new ConvexError("Organisationen har for mange lokationer");
  }
  if (
    locationProducts.length > MAX_LOCATIONS_PER_ORGANIZATION ||
    unusedLocationProducts.length > MAX_LOCATIONS_PER_ORGANIZATION
  ) {
    throw new ConvexError("Produktet bruges på for mange lokationer");
  }
  if (countAreaProducts.length > maxCountAreaRows) {
    throw new ConvexError("Produktet bruges i for mange Områder");
  }
  if (countExclusions.length > MAX_LOCATIONS_PER_ORGANIZATION + 1) {
    throw new ConvexError("Produktet er udeladt fra Count for mange steder");
  }
  for (const location of locations) {
    if (!location.countProductOrder?.includes(productId)) continue;
    await ctx.db.patch("locations", location._id, {
      countProductOrder: location.countProductOrder.filter(
        (orderedProductId) => orderedProductId !== productId,
      ),
    });
  }
  for (const row of locationProducts) {
    await ctx.db.delete("locationProducts", row._id);
  }
  for (const row of unusedLocationProducts) {
    await ctx.db.delete("locationUnusedProducts", row._id);
  }
  for (const row of countAreaProducts) {
    await ctx.db.delete("countAreaProducts", row._id);
  }
  for (const row of countExclusions) {
    await ctx.db.delete("countExcludedProducts", row._id);
  }
}

async function permanentlyDeleteProduct(
  ctx: MutationCtx,
  product: Doc<"products">,
) {
  const countItem = await ctx.db
    .query("countItems")
    .withIndex("by_organizationId_and_productId", (q) =>
      q
        .eq("organizationId", product.organizationId)
        .eq("productId", product._id),
    )
    .first();
  if (countItem) {
    throw new ConvexError(
      "Produktet kan ikke slettes, fordi det indgår i Count-historik",
    );
  }
  const [
    units,
    ingredients,
    recipeReferences,
    ingredientAdditions,
    ingredientAdditionReferences,
    stockRows,
    staffFoodRules,
    categoryMemberships,
  ] = await Promise.all([
    ctx.db
      .query("productUnits")
      .withIndex("by_organizationId_and_productId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS + 1),
    ctx.db
      .query("productIngredients")
      .withIndex("by_organizationId_and_productId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS + 1),
    ctx.db
      .query("productIngredients")
      .withIndex("by_organizationId_and_ingredientProductId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("ingredientProductId", product._id),
      )
      .take(MAX_GRAPH_PRODUCTS + 1),
    ctx.db
      .query("productIngredientAdditions")
      .withIndex("by_organizationId_and_productId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS + 1),
    ctx.db
      .query("productIngredientAdditions")
      .withIndex("by_organizationId_and_ingredientProductId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("ingredientProductId", product._id),
      )
      .take(MAX_GRAPH_PRODUCTS + 1),
    ctx.db
      .query("locationStock")
      .withIndex("by_organizationId_and_productId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS + 1),
    ctx.db
      .query("staffFoodRuleProducts")
      .withIndex("by_organizationId_and_productId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS + 1),
    ctx.db
      .query("productCategories")
      .withIndex("by_organizationId_and_productId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("productId", product._id),
      )
      .take(MAX_PRODUCT_CATEGORIES + 1),
  ]);

  if (
    units.length > MAX_CHILD_ROWS ||
    ingredients.length > MAX_CHILD_ROWS ||
    recipeReferences.length > MAX_GRAPH_PRODUCTS ||
    ingredientAdditions.length > MAX_CHILD_ROWS ||
    ingredientAdditionReferences.length > MAX_GRAPH_PRODUCTS ||
    stockRows.length > MAX_CHILD_ROWS ||
    staffFoodRules.length > MAX_CHILD_ROWS ||
    categoryMemberships.length > MAX_PRODUCT_CATEGORIES
  ) {
    throw new ConvexError(
      "Produktet har for mange relationer til at blive slettet",
    );
  }

  for (const row of units) await ctx.db.delete("productUnits", row._id);
  for (const row of ingredients) {
    await ctx.db.delete("productIngredients", row._id);
  }
  for (const row of recipeReferences) {
    await ctx.db.delete("productIngredients", row._id);
  }
  for (const row of ingredientAdditions) {
    await ctx.db.delete("productIngredientAdditions", row._id);
  }
  for (const row of ingredientAdditionReferences) {
    await ctx.db.delete("productIngredientAdditions", row._id);
  }
  await deleteIngredientModifierDefaults(
    ctx,
    product.organizationId,
    product._id,
  );
  for (const row of stockRows) await ctx.db.delete("locationStock", row._id);
  for (const row of staffFoodRules) {
    await ctx.db.delete("staffFoodRuleProducts", row._id);
  }
  for (const membership of categoryMemberships) {
    await ctx.db.delete("productCategories", membership._id);
  }
  await deleteCatalogLinks(ctx, product.organizationId, product._id);
  await scrubProductFromCountOrder(ctx, product.organizationId, product._id);
  await ctx.scheduler.runAfter(0, internal.waste.cleanupProductData, {
    organizationId: product.organizationId,
    productId: product._id,
  });
  await ctx.scheduler.runAfter(
    0,
    internal.onlinePosMenus.removeProductReferences,
    {
      organizationId: product.organizationId,
      productId: product._id,
    },
  );
  await deletePrepSteps(ctx, product);
  await preserveStorageOwnership(ctx, product.organizationId, product.imageStorageId);
  await ctx.db.delete("products", product._id);
  await invalidateSalesStockMappings(ctx, product.organizationId);
}

// Reads each document once per request; products on a page share units and categories.
function cachedGet<T extends "units" | "categories" | "products">(
  ctx: QueryCtx,
  table: T,
) {
  const cache = new Map<Id<T>, Promise<Doc<T> | null>>();
  return (id: Id<T>) => {
    let doc = cache.get(id);
    if (!doc) {
      doc = ctx.db.get(table, id);
      cache.set(id, doc);
    }
    return doc;
  };
}

async function hydrateCatalogProduct(
  ctx: QueryCtx,
  product: Doc<"products">,
  lookups: {
    categoriesById: ReadonlyMap<
      Id<"categories">,
      { id: Id<"categories">; name: string }
    >;
    defaultUnitsById: ReadonlyMap<Id<"units">, Doc<"units">>;
  },
  categoryIds: Id<"categories">[],
) {
  const [units, ingredients, imageUrl] = await Promise.all([
    ctx.db
      .query("productUnits")
      .withIndex("by_organizationId_and_productId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS),
    ctx.db
      .query("productIngredients")
      .withIndex("by_organizationId_and_productId", (q) =>
        q
          .eq("organizationId", product.organizationId)
          .eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS),
    product.imageStorageId
      ? ctx.storage.getUrl(product.imageStorageId)
      : Promise.resolve(null),
  ]);
  const category = lookups.categoriesById.get(product.categoryId);
  const categories = categoryIds.flatMap((categoryId) => {
    const item = lookups.categoriesById.get(categoryId);
    return item ? [item] : [];
  });
  const defaultUnit = lookups.defaultUnitsById.get(product.defaultUnitId);

  return {
    id: product._id,
    name: product.name,
    status: product.status,
    productType: product.productType ?? null,
    category: category ? { id: category.id, name: category.name } : null,
    categories,
    defaultUnit: defaultUnit
      ? { id: defaultUnit._id, name: defaultUnit.name }
      : null,
    unitCount: units.length,
    ingredientCount: ingredients.length,
    imageUrl,
  };
}

export const listProducts = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: statusValidator,
    categoryId: v.optional(v.id("categories")),
    search: v.string(),
    sort: v.optional(
      v.union(
        v.literal("name"),
        v.literal("nameDesc"),
        v.literal("created"),
        v.literal("updated"),
      ),
    ),
  },
  returns: paginationResultValidator(catalogProductValidator),
  handler: async (ctx, args) => {
    const { organizationId } = await requireOrganization(ctx);
    requirePageSize(args.paginationOpts.numItems, MAX_PUBLIC_PAGE_SIZE);
    const search = args.search.trim();
    if (search.length > 100) throw new ConvexError("Søgningen er for lang");
    const sort = args.sort ?? "name";
    const products = ctx.db.query("products");
    const ordered =
      sort === "created"
        ? products
            .withIndex("by_organizationId_and_status", (q) =>
              q.eq("organizationId", organizationId).eq("status", args.status),
            )
            .order("desc")
        : sort === "updated"
          ? products
              .withIndex("by_organizationId_and_status_and_updatedAt", (q) =>
                q.eq("organizationId", organizationId).eq("status", args.status),
              )
              .order("desc")
          : products
              .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
                q.eq("organizationId", organizationId).eq("status", args.status),
              )
              .order(sort === "nameDesc" ? "desc" : "asc");
    // A search filters after reading, so it scans larger pages to need fewer
    // sequential round trips through the catalog.
    const [{ hierarchy: categoryHierarchy }, candidates] = await Promise.all([
      loadCategoryHierarchy(ctx, organizationId),
      ordered.paginate(
        catalogPaginationOptions(args.paginationOpts, search ? 100 : 25),
      ),
    ]);
    const categoryPaths = new Map(
      categoryHierarchy.map((category) => [category.id, category.path]),
    );
    const categoriesById = new Map(
      categoryHierarchy.map((category) => [
        category.id,
        { id: category.id, name: category.name },
      ]),
    );
    const categoryIds = args.categoryId
      ? categoryIdsInSubtree(categoryHierarchy, args.categoryId)
      : null;
    if (args.categoryId && !categoriesById.has(args.categoryId)) {
      throw new ConvexError("Kategorien blev ikke fundet");
    }

    const categorizedProducts = await Promise.all(
      candidates.page.map(async (product) => ({
        product,
        memberships: await getProductCategoryIds(ctx, product),
      })),
    );
    const matches = categorizedProducts.filter(({ product, memberships }) => {
      if (categoryIds && !memberships.some((id) => categoryIds.has(id))) {
        return false;
      }
      return (
        productSearchScore(
          product.name,
          memberships.map((id) => categoryPaths.get(id) ?? "").join(" · "),
          search,
          product.productType,
        ) !== null
      );
    });
    const defaultUnitIds = [
      ...new Set(matches.map(({ product }) => product.defaultUnitId)),
    ];
    const defaultUnits = await Promise.all(
      defaultUnitIds.map((unitId) => ctx.db.get("units", unitId)),
    );
    const defaultUnitsById = new Map(
      defaultUnits.flatMap((unit) =>
        unit?.organizationId === organizationId
          ? [[unit._id, unit] as const]
          : [],
      ),
    );
    const lookups = { categoriesById, defaultUnitsById };

    return {
      ...candidates,
      page: await Promise.all(
        matches.map(({ product, memberships }) =>
          hydrateCatalogProduct(ctx, product, lookups, memberships),
        ),
      ),
    };
  },
});

export const listActiveProductsPage = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(activeProductCatalogValidator),
  handler: async (ctx, args) => {
    const { organizationId } = await requireOrganization(ctx);
    return await listActiveProductPage(ctx, organizationId, args.paginationOpts);
  },
});

export const listActiveProductSearchOptionsPage = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(activeProductSearchOptionValidator),
  handler: async (ctx, args) => {
    const { organizationId } = await requireOrganization(ctx);
    return await loadActiveProductSearchOptionsPage(ctx, organizationId, args.paginationOpts);
  },
});

export const listActiveProducts = query({
  args: {},
  returns: v.array(activeProductCatalogValidator),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    return await listActiveProductCatalog(ctx, organizationId);
  },
});

export const listActiveProductSearchOptions = query({
  args: {},
  returns: v.array(activeProductSearchOptionValidator),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    return await loadActiveProductSearchOptions(ctx, organizationId);
  },
});

export const exportProducts = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(productExportValidator),
  handler: async (ctx, args) => {
    const { organizationId } = await requireCatalogManager(ctx);
    requirePageSize(args.paginationOpts.numItems, 25);

    const results = await ctx.db
      .query("products")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .paginate(args.paginationOpts);
    const getUnit = cachedGet(ctx, "units");
    const getCategory = cachedGet(ctx, "categories");
    const getProductDoc = cachedGet(ctx, "products");

    return {
      ...results,
      page: await Promise.all(
        results.page.map(async (product) => {
          const [
            categoryIds,
            unitRows,
            ingredientRows,
            addableIngredientRows,
            imageUrl,
          ] = await Promise.all([
              getProductCategoryIds(ctx, product),
              ctx.db
                .query("productUnits")
                .withIndex("by_organizationId_and_productId", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("productId", product._id),
                )
                .take(MAX_CHILD_ROWS),
              ctx.db
                .query("productIngredients")
                .withIndex("by_organizationId_and_productId", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("productId", product._id),
                )
                .take(MAX_CHILD_ROWS),
              ctx.db
                .query("productIngredientAdditions")
                .withIndex("by_organizationId_and_productId", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("productId", product._id),
                )
                .take(MAX_CHILD_ROWS),
              product.imageStorageId
                ? ctx.storage.getUrl(product.imageStorageId)
                : Promise.resolve(null),
            ]);
          const [categories, units, ingredients, addableIngredients] = await Promise.all([
            Promise.all(categoryIds.map(getCategory)),
            Promise.all(
            unitRows.map(async (row) => {
              const unit = await getUnit(row.unitId);
              if (!unit || unit.organizationId !== organizationId) {
                throw new ConvexError(
                  `En enhed til ${product.name} blev ikke fundet`,
                );
              }
              return {
                name: unit.name,
                factorToDefault: row.factorToDefault,
                isDefault: row.unitId === product.defaultUnitId,
              };
            }),
            ),
            Promise.all(
            ingredientRows.map(async (row) => {
              const [ingredientProduct, unit] = await Promise.all([
                getProductDoc(row.ingredientProductId),
                getUnit(row.unitId),
              ]);
              if (
                !ingredientProduct ||
                ingredientProduct.organizationId !== organizationId ||
                !unit ||
                unit.organizationId !== organizationId
              ) {
                throw new ConvexError(
                  `En ingrediens til ${product.name} blev ikke fundet`,
                );
              }
              return {
                sourceProductId: ingredientProduct._id,
                quantity: row.quantity,
                unit: unit.name,
                removable: row.removable ?? false,
                packaging: row.packaging ?? false,
              };
            }),
            ),
            Promise.all(
            addableIngredientRows.map(async (row) => {
              const [ingredientProduct, unit] = await Promise.all([
                getProductDoc(row.ingredientProductId),
                row.unitId ? getUnit(row.unitId) : null,
              ]);
              if (
                !ingredientProduct ||
                ingredientProduct.organizationId !== organizationId
              ) {
                throw new ConvexError(
                  `En ingrediens, der kan tilføjes til ${product.name}, blev ikke fundet`,
                );
              }
              if (row.unitId && unit?.organizationId !== organizationId) {
                throw new ConvexError(
                  "Enheden for ingrediensen blev ikke fundet",
                );
              }
              return {
                sourceProductId: ingredientProduct._id,
                quantity: row.quantity,
                unit: unit?.name,
              };
            }),
            ),
          ]);
          const validCategories = categories.filter(
            (category): category is Doc<"categories"> =>
              Boolean(category && category.organizationId === organizationId),
          );
          if (validCategories.length !== categories.length) {
            throw new ConvexError(
              `En kategori til ${product.name} blev ikke fundet`,
            );
          }

          return {
            sourceId: product._id,
            name: product.name,
            status: product.status,
            categories: validCategories.map((category) => category.name),
            maxTemperatureCelsius: product.maxTemperatureCelsius ?? null,
            units,
            ingredients,
            addableIngredients,
            imageUrl,
          };
        }),
      ),
    };
  },
});

export const getProduct = query({
  args: { productId: v.id("products") },
  returns: v.union(productDetailValidator, v.null()),
  handler: async (ctx, args) => {
    const { organizationId } = await requireOrganization(ctx);
    const product = await ctx.db.get("products", args.productId);
    if (!product || product.organizationId !== organizationId) return null;

    const [
      categoryIds,
      unitRows,
      ingredientRows,
      addableIngredientRows,
      imageUrl,
      prepSteps,
    ] = await Promise.all([
      getProductCategoryIds(ctx, product),
      ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", product._id),
        )
        .take(MAX_CHILD_ROWS),
      ctx.db
        .query("productIngredients")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", product._id),
        )
        .take(MAX_CHILD_ROWS),
      ctx.db
        .query("productIngredientAdditions")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", product._id),
        )
        .take(MAX_CHILD_ROWS),
      product.imageStorageId
        ? ctx.storage.getUrl(product.imageStorageId)
        : Promise.resolve(null),
      loadPrepSteps(ctx, product),
    ]);
    const getUnit = cachedGet(ctx, "units");
    const getProductDoc = cachedGet(ctx, "products");
    const [categoryRows, resolvedAllergens, units, ingredients, addableIngredients] = await Promise.all([
      Promise.all(
        categoryIds.map((categoryId) => ctx.db.get("categories", categoryId)),
      ),
      createAllergenResolver(ctx, organizationId)(product._id),
      Promise.all(
      unitRows.map(async (row) => {
        const unit = await getUnit(row.unitId);
        return unit
          ? {
              id: row.unitId,
              name: unit.name,
              factorToDefault: row.factorToDefault,
              containerId: row.containerId ?? null,
              isDefault: row.unitId === product.defaultUnitId,
            }
          : null;
      }),
      ),
      Promise.all(
      ingredientRows.map(async (row) => {
        const [ingredientProduct, unit] = await Promise.all([
          getProductDoc(row.ingredientProductId),
          getUnit(row.unitId),
        ]);
        return ingredientProduct && unit
          ? {
              productId: ingredientProduct._id,
              productName: ingredientProduct.name,
              productStatus: ingredientProduct.status,
              quantity: row.quantity,
              unitId: unit._id,
              unitName: unit.name,
              removable: row.removable ?? false,
              packaging: row.packaging ?? false,
              salesChannel: row.salesChannel ?? ("all" as const),
            }
          : null;
      }),
      ),
      Promise.all(
      addableIngredientRows.map(async (row) => {
        const [ingredientProduct, unit] = await Promise.all([
          getProductDoc(row.ingredientProductId),
          row.unitId ? getUnit(row.unitId) : null,
        ]);
        return ingredientProduct?.organizationId === organizationId
          ? {
              productId: ingredientProduct._id,
              productName: ingredientProduct.name,
              productStatus: ingredientProduct.status,
              quantity: row.quantity ?? null,
              unitId: row.unitId ?? null,
              unitName:
                unit?.organizationId === organizationId ? unit.name : null,
            }
          : null;
      }),
      ),
    ]);
    const categories = categoryRows.flatMap((category) =>
      category?.organizationId === organizationId
        ? [{ id: category._id, name: category.name }]
        : [],
    );
    const category = categories.find((item) => item.id === product.categoryId);
    const ownAllergens = new Set(product.allergens ?? []);
    const inheritedAllergens = resolvedAllergens.filter(
      (allergen) => !ownAllergens.has(allergen),
    );

    return {
      id: product._id,
      name: product.name,
      status: product.status,
      productType: product.productType ?? null,
      maxTemperatureCelsius: product.maxTemperatureCelsius ?? null,
      prepLeadTimeHours: product.prepLeadTimeHours ?? null,
      prepMethod: product.prepMethod ?? null,
      prepSteps,
      prepCutoffPercent: product.prepCutoffPercent ?? null,
      expiry: product.expiry ?? null,
      salesPrice: product.salesPrice ?? null,
      costPrice: product.costPrice ?? null,
      allergens: product.allergens ?? [],
      inheritedAllergens,
      category: category ?? null,
      categories,
      imageUrl,
      units: units.filter((row) => row !== null),
      ingredients: ingredients.filter((row) => row !== null),
      recipeYield: product.recipeYield ?? null,
      addableIngredients: addableIngredients.filter((row) => row !== null),
    };
  },
});

// Products whose recipe uses this product, with the amount per recipe yield.
export const listProductUsages = query({
  args: { productId: v.id("products") },
  returns: v.array(
    v.object({
      productId: v.id("products"),
      productName: v.string(),
      productStatus: statusValidator,
      quantity: v.number(),
      unitName: v.string(),
      packaging: v.boolean(),
      yieldQuantity: v.number(),
      yieldUnitName: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const { organizationId } = await requireOrganization(ctx);
    const rows = await ctx.db
      .query("productIngredients")
      .withIndex("by_organizationId_and_ingredientProductId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("ingredientProductId", args.productId),
      )
      .take(MAX_GRAPH_PRODUCTS);
    const usages = await Promise.all(
      rows.map(async (row) => {
        const [product, unit] = await Promise.all([
          ctx.db.get("products", row.productId),
          ctx.db.get("units", row.unitId),
        ]);
        if (product?.organizationId !== organizationId || !unit) return null;
        const yieldUnit = await ctx.db.get(
          "units",
          product.recipeYield?.unitId ?? product.defaultUnitId,
        );
        return {
          productId: product._id,
          productName: product.name,
          productStatus: product.status,
          quantity: row.quantity,
          unitName: unit.name,
          packaging: row.packaging ?? false,
          yieldQuantity: product.recipeYield?.quantity ?? 1,
          yieldUnitName: yieldUnit?.name ?? "",
        };
      }),
    );
    return usages
      .filter((usage) => usage !== null)
      .sort((a, b) => a.productName.localeCompare(b.productName, "da"));
  },
});

async function getCatalogSettingsRow(
  ctx: QueryCtx,
  organizationId: string,
) {
  return await ctx.db
    .query("catalogSettings")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .unique();
}

export const getSettings = query({
  args: {},
  returns: v.object({
    packagingEnabled: v.boolean(),
    unitSystem: unitSystemValidator,
    disabledProductTypes: v.array(productTypeValidator),
  }),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    const settings = await getCatalogSettingsRow(ctx, organizationId);
    return {
      packagingEnabled: settings?.packagingEnabled ?? false,
      unitSystem: settings?.unitSystem ?? DEFAULT_UNIT_SYSTEM,
      disabledProductTypes: settings?.disabledProductTypes ?? [],
    };
  },
});

export const setSettings = mutation({
  args: {
    packagingEnabled: v.optional(v.boolean()),
    unitSystem: v.optional(unitSystemValidator),
    disabledProductTypes: v.optional(v.array(productTypeValidator)),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId } = await requireCatalogManager(ctx);
    const current = await getCatalogSettingsRow(ctx, organizationId);
    const disabledProductTypes = args.disabledProductTypes
      ? [...new Set(args.disabledProductTypes)]
      : current?.disabledProductTypes;
    if (
      disabledProductTypes &&
      disabledProductTypes.length >= PRODUCT_TYPES.length
    ) {
      throw new ConvexError("Mindst én produkttype skal være slået til");
    }
    for (const productType of disabledProductTypes ?? []) {
      if (current?.disabledProductTypes?.includes(productType)) continue;
      const inUse = await ctx.db
        .query("products")
        .withIndex("by_organizationId_and_productType", (q) =>
          q.eq("organizationId", organizationId).eq("productType", productType),
        )
        .take(6);
      if (inUse.length > 0) {
        const names = inUse
          .slice(0, 5)
          .map((product) => product.name)
          .join(", ");
        const more = inUse.length > 5 ? " og flere" : "";
        throw new ConvexError(
          `${productTypeLabel(productType)} kan ikke slås fra, fordi disse produkter bruger typen: ${names}${more}. Skift typen på produkterne først.`,
        );
      }
    }
    if (args.unitSystem) {
      const before = resolveUnitSystem(current?.unitSystem);
      const after = resolveUnitSystem(args.unitSystem);
      for (const productType of ["dry", "wet"] as const) {
        if (before[productType] === after[productType]) continue;
        const inUse = await ctx.db
          .query("products")
          .withIndex("by_organizationId_and_productType", (q) =>
            q.eq("organizationId", organizationId).eq("productType", productType),
          )
          .take(6);
        if (inUse.length > 0) {
          const names = inUse
            .slice(0, 5)
            .map((product) => product.name)
            .join(", ");
          const more = inUse.length > 5 ? " og flere" : "";
          throw new ConvexError(
            `Enhedssystemet for ${productTypeLabel(productType)} kan ikke ændres, fordi disse produkter bruger det: ${names}${more}. Skift typen på produkterne først.`,
          );
        }
      }
    }
    const next = {
      ...(disabledProductTypes ? { disabledProductTypes } : {}),
      packagingEnabled: args.packagingEnabled ?? current?.packagingEnabled ?? false,
      ...(args.unitSystem ?? current?.unitSystem
        ? { unitSystem: args.unitSystem ?? current?.unitSystem }
        : {}),
      updatedAt: Date.now(),
    };
    if (current) {
      await ctx.db.patch("catalogSettings", current._id, next);
    } else {
      await ctx.db.insert("catalogSettings", { organizationId, ...next });
    }
    return null;
  },
});

export const listFormOptions = query({
  args: {},
  returns: productFormOptionsValidator,
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    const [{ hierarchy: categories }, units, settings] = await Promise.all([
      loadCategoryHierarchy(ctx, organizationId),
      ctx.db
        .query("units")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_CHILD_ROWS),
      getCatalogSettingsRow(ctx, organizationId),
    ]);

    const unitSystem = settings?.unitSystem ?? DEFAULT_UNIT_SYSTEM;
    const unitsByNormalizedName = new Map(
      units.map((unit) => [unit.normalizedName, unit._id]),
    );
    const productTypes: ProductType[] = ["dry", "wet", "piece"];
    return {
      categories: categories.map((category) => ({
        id: category.id,
        name: category.name,
        path: category.path,
      })),
      units: units.map((unit) => ({ id: unit._id, name: unit.name })),
      unitSystem,
      disabledProductTypes: settings?.disabledProductTypes ?? [],
      standardUnits: productTypes.flatMap((productType) =>
        standardUnitsFor(productType, unitSystem).map((def) => ({
          productType,
          key: def.key,
          name: def.name,
          factorToStandard: def.factorToStandard,
          isStandard: def.isStandard,
          unitId: unitsByNormalizedName.get(normalizeUnitName(def.name)) ?? null,
        })),
      ),
    };
  },
});

export const listCategoryOptions = query({
  args: {},
  returns: v.array(categoryOptionValidator),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    const { hierarchy } = await loadCategoryHierarchy(ctx, organizationId);
    return hierarchy.map(({ id, name, parentCategoryId, path, depth }) => ({
      id,
      name,
      parentCategoryId,
      path,
      depth,
    }));
  },
});

export const listCategories = query({
  args: {},
  returns: v.array(managedCategoryValidator),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    const [{ hierarchy: categories }, staffFoodCategoryIds] = await Promise.all([
      loadCategoryHierarchy(ctx, organizationId),
      getStaffFoodCategoryIds(ctx, organizationId),
    ]);

    return await Promise.all(
      categories.map(async (category) => {
        const [primaryProduct, productMembership] =
          await Promise.all([
            ctx.db
              .query("products")
              .withIndex("by_organizationId_and_categoryId", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .eq("categoryId", category.id),
              )
              .first(),
            ctx.db
              .query("productCategories")
              .withIndex("by_organizationId_and_categoryId", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .eq("categoryId", category.id),
              )
              .first(),
          ]);
        return {
          id: category.id,
          name: category.name,
          parentCategoryId: category.parentCategoryId,
          path: category.path,
          depth: category.depth,
          inUse: Boolean(
            primaryProduct ||
              productMembership ||
              staffFoodCategoryIds.has(category.id),
          ),
          hasChildren: category.hasChildren,
        };
      }),
    );
  },
});

export const listUnits = query({
  args: {},
  returns: v.array(managedUnitValidator),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    const units = await ctx.db
      .query("units")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_CHILD_ROWS);

    return await Promise.all(
      units.map(async (unit) => ({
        id: unit._id,
        name: unit.name,
        pluralName: unit.pluralName,
        isStandard: unit.systemKey !== undefined,
        inUse: Boolean(
          await ctx.db
            .query("productUnits")
            .withIndex("by_organizationId_and_unitId", (q) =>
              q.eq("organizationId", organizationId).eq("unitId", unit._id),
            )
            .first(),
        ),
      })),
    );
  },
});

const MAX_PREP_LEAD_TIME_HOURS = 24 * 14;
const MAX_PREP_METHOD_LENGTH = 5000;

// Undefined leaves a field unchanged; null clears it.
function prepFields(args: {
  prepLeadTimeHours?: number | null;
  prepMethod?: string | null;
  prepCutoffPercent?: number | null;
}) {
  const hours = args.prepLeadTimeHours;
  const cutoff = args.prepCutoffPercent;
  if (
    typeof cutoff === "number" &&
    !(Number.isFinite(cutoff) && cutoff >= 0 && cutoff < 100)
  ) {
    throw new ConvexError("Svindet skal være fra 0 til under 100 %");
  }
  if (
    typeof hours === "number" &&
    !(Number.isFinite(hours) && hours > 0 && hours <= MAX_PREP_LEAD_TIME_HOURS)
  ) {
    throw new ConvexError(
      `Forberedelsestiden skal være mellem 0 og ${MAX_PREP_LEAD_TIME_HOURS} timer`,
    );
  }
  const method =
    args.prepMethod === undefined ? undefined : args.prepMethod?.trim() || null;
  if (method && method.length > MAX_PREP_METHOD_LENGTH) {
    throw new ConvexError(
      `Fremgangsmåden må højst være ${MAX_PREP_METHOD_LENGTH} tegn`,
    );
  }
  return {
    ...(hours !== undefined ? { prepLeadTimeHours: hours ?? undefined } : {}),
    ...(method !== undefined ? { prepMethod: method ?? undefined } : {}),
    ...(cutoff !== undefined
      ? { prepCutoffPercent: cutoff || undefined }
      : {}),
  };
}

export async function createProductWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  args: {
    name: string;
    categories: CategoryReference[];
    units: ProductUnitInput[];
    ingredients: IngredientInput[];
    recipeYield?: RecipeYieldInput;
    addableIngredients: AddableIngredientInput[];
    maxTemperatureCelsius?: number | null;
    prepLeadTimeHours?: number | null;
    prepMethod?: string | null;
    prepSteps?: PrepStepInput[];
    prepCutoffPercent?: number | null;
    expiry?: Expiry | null;
    salesPrice?: number | null;
    costPrice?: number | null;
    allergens?: AllergenId[];
    productType?: ProductType;
  },
): Promise<Id<"products">> {
  const { organizationId, userIdentifier } = auth;
  if (args.expiry) requireValidExpiry(args.expiry);
  if (typeof args.salesPrice === "number") requireSalesPrice(args.salesPrice);
  if (typeof args.costPrice === "number") requireCostPrice(args.costPrice);
  const { name, normalizedName } = normalizeName(args.name, "Produktnavnet");
  await assertProductNameAvailable(ctx, organizationId, normalizedName);
  const categoryIds = await resolveCategories(
    ctx,
    organizationId,
    args.categories,
  );
  const categoryId = categoryIds[0];
  if (args.productType) {
    await requireEnabledProductType(ctx, organizationId, args.productType);
  }
  const unitSystem = await getUnitSystemSettings(ctx, organizationId);
  const resolvedUnits = await resolveUnits(ctx, organizationId, args.units, {
    type: args.productType ?? null,
    settings: unitSystem,
  });
  const units = args.productType
    ? await applyStandardUnits(
        ctx,
        organizationId,
        args.productType,
        unitSystem,
        resolvedUnits,
      )
    : resolvedUnits;
  const recipeYield = await resolveRecipeYield(
    ctx,
    organizationId,
    args.recipeYield ?? null,
    units,
  );
  await validateIngredients(ctx, organizationId, args.ingredients);
  await validateAddableIngredients(
    ctx,
    organizationId,
    args.addableIngredients,
  );
  if (typeof args.maxTemperatureCelsius === "number") {
    requireTemperature(args.maxTemperatureCelsius, "Maksimumtemperaturen");
  }
  const prep = prepFields(args);

  const defaultUnitId = units.find((unit) => unit.isDefault)!.unitId;
  const productId = await ctx.db.insert("products", {
    organizationId,
    name,
    normalizedName,
    categoryId,
    ...(args.productType ? { productType: args.productType } : {}),
    defaultUnitId,
    ...(recipeYield ? { recipeYield } : {}),
    ...(typeof args.maxTemperatureCelsius === "number"
      ? { maxTemperatureCelsius: args.maxTemperatureCelsius }
      : {}),
    ...(prep.prepLeadTimeHours !== undefined
      ? { prepLeadTimeHours: prep.prepLeadTimeHours }
      : {}),
    ...(prep.prepMethod !== undefined ? { prepMethod: prep.prepMethod } : {}),
    ...(prep.prepCutoffPercent !== undefined
      ? { prepCutoffPercent: prep.prepCutoffPercent }
      : {}),
    status: "active",
    createdBy: userIdentifier,
    ...(args.expiry ? { expiry: args.expiry } : {}),
    ...(typeof args.salesPrice === "number"
      ? { salesPrice: args.salesPrice }
      : {}),
    ...(typeof args.costPrice === "number"
      ? { costPrice: args.costPrice }
      : {}),
    ...(args.allergens?.length
      ? { allergens: sortAllergens(args.allergens) }
      : {}),
    updatedAt: Date.now(),
  });
  await replaceProductChildren(
    ctx,
    organizationId,
    productId,
    units,
    args.ingredients,
  );
  await replaceProductIngredientAdditions(
    ctx,
    organizationId,
    productId,
    args.addableIngredients,
  );
  await replaceProductCategories(
    ctx,
    { _id: productId, organizationId, categoryId },
    categoryIds,
  );
  if (args.prepSteps) {
    await replacePrepSteps(
      ctx,
      { _id: productId, organizationId },
      args.prepSteps,
    );
  }
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.productCreated",
    entityTable: "products",
    entityId: productId,
    summary: `Produktet ${name} blev oprettet`,
  });
  return productId;
}

export async function updateProductWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  args: {
    productId: Id<"products">;
    name: string;
    categories: CategoryReference[];
    units: ProductUnitInput[];
    ingredients: IngredientInput[];
    // Undefined keeps the stored yield.
    recipeYield?: RecipeYieldInput;
    addableIngredients?: AddableIngredientInput[];
    maxTemperatureCelsius?: number | null;
    prepLeadTimeHours?: number | null;
    prepMethod?: string | null;
    prepSteps?: PrepStepInput[];
    prepCutoffPercent?: number | null;
    expiry?: Expiry | null;
    salesPrice?: number | null;
    costPrice?: number | null;
    allergens?: AllergenId[];
    productType?: ProductType;
    // How to handle stock when the old default unit was removed. Either value
    // keeps recipe quantities that use a removed unit.
    unconvertedStock?: "keep" | "reset";
  },
): Promise<Id<"products">> {
  const { organizationId } = auth;
  if (args.expiry) requireValidExpiry(args.expiry);
  if (typeof args.salesPrice === "number") requireSalesPrice(args.salesPrice);
  if (typeof args.costPrice === "number") requireCostPrice(args.costPrice);
  const product = await ctx.db.get("products", args.productId);
  if (!product || product.organizationId !== organizationId) {
    throw new ConvexError("Produktet blev ikke fundet");
  }
  if (typeof args.maxTemperatureCelsius === "number") {
    requireTemperature(args.maxTemperatureCelsius, "Maksimumtemperaturen");
  }
  const prep = prepFields(args);

  const { name, normalizedName } = normalizeName(args.name, "Produktnavnet");
  await assertProductNameAvailable(
    ctx,
    organizationId,
    normalizedName,
    product._id,
  );
  const categoryIds = await resolveCategories(
    ctx,
    organizationId,
    args.categories,
  );
  const categoryId = categoryIds[0];
  const unitSystem = await getUnitSystemSettings(ctx, organizationId);
  const effectiveProductType = args.productType ?? product.productType;
  if (args.productType && args.productType !== product.productType) {
    await requireEnabledProductType(ctx, organizationId, args.productType);
  }
  const resolvedUnits = await resolveUnits(ctx, organizationId, args.units, {
    type: effectiveProductType ?? null,
    settings: unitSystem,
  });
  const units = effectiveProductType
    ? await applyStandardUnits(
        ctx,
        organizationId,
        effectiveProductType,
        unitSystem,
        resolvedUnits,
      )
    : resolvedUnits;
  const recipeYield = await resolveRecipeYield(
    ctx,
    organizationId,
    args.recipeYield === undefined
      ? product.recipeYield
        ? {
            quantity: product.recipeYield.quantity,
            unit: { kind: "existing", id: product.recipeYield.unitId },
          }
        : null
      : args.recipeYield,
    units,
  );
  const [existingIngredients, existingAddableIngredients] = await Promise.all([
    ctx.db
      .query("productIngredients")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS),
    ctx.db
      .query("productIngredientAdditions")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS),
  ]);
  const allowedArchivedProductIds = new Set(
    existingIngredients.map((row) => row.ingredientProductId),
  );
  const addableIngredients =
    args.addableIngredients ??
    existingAddableIngredients.map((row) => ({
      productId: row.ingredientProductId,
      quantity: row.quantity,
      unitId: row.unitId,
    }));
  await validateIngredients(
    ctx,
    organizationId,
    args.ingredients,
    product._id,
    allowedArchivedProductIds,
  );
  await assertNoRecipeCycle(ctx, organizationId, product._id, args.ingredients);
  await validateAddableIngredients(
    ctx,
    organizationId,
    addableIngredients,
    product._id,
    new Set(
      existingAddableIngredients.map((row) => row.ingredientProductId),
    ),
  );

  const defaultUnitId = units.find((unit) => unit.isDefault)!.unitId;
  if (defaultUnitId !== product.defaultUnitId) {
    await invalidateSalesStockMappings(ctx, organizationId);
    const stockRows = await ctx.db
      .query("locationStock")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS + 1);
    if (stockRows.length > MAX_CHILD_ROWS) {
      throw new ConvexError("Produktet har for mange lagerrelationer");
    }
    // Factor from the old default unit to the new one. If the old default was
    // removed, derive it from the new default's previous factor.
    let stockFactor = units.find(
      (unit) => unit.unitId === product.defaultUnitId,
    )?.factorToDefault;
    if (stockFactor === undefined) {
      const previousNewDefault = await ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", product._id)
            .eq("unitId", defaultUnitId),
        )
        .unique();
      if (previousNewDefault) {
        stockFactor = 1 / previousNewDefault.factorToDefault;
      }
    }
    if (
      stockFactor === undefined &&
      !args.unconvertedStock &&
      stockRows.some(
        (stock) => stock.quantity !== 0 || !!stock.onlinePosSalesQuantity,
      )
    ) {
      throw new ConvexError(
        "Den tidligere standardenhed skal beholdes for at omregne lageret",
      );
    }
    const factor =
      stockFactor ?? (args.unconvertedStock === "reset" ? 0 : 1);
    const updatedAt = Date.now();
    for (const stock of stockRows) {
      await ctx.db.patch("locationStock", stock._id, {
        quantity: normalizeStock(stock.quantity * factor),
        onlinePosSalesQuantity: stock.onlinePosSalesQuantity === undefined ? undefined : normalizeStock(stock.onlinePosSalesQuantity * factor),
        updatedAt,
      });
    }
  }
  await replaceProductChildren(
    ctx,
    organizationId,
    product._id,
    units,
    args.ingredients,
    args.unconvertedStock !== undefined,
  );
  await replaceProductIngredientAdditions(
    ctx,
    organizationId,
    product._id,
    addableIngredients,
  );
  if (
    recipeYield?.quantity !== product.recipeYield?.quantity ||
    recipeYield?.unitId !== product.recipeYield?.unitId
  ) {
    await invalidateSalesStockMappings(ctx, organizationId);
  }
  const updatedAt = Math.max(Date.now(), product.updatedAt + 1);
  await ctx.db.patch("products", product._id, {
    ...(args.expiry !== undefined ? { expiry: args.expiry ?? undefined } : {}),
    ...(args.salesPrice !== undefined
      ? { salesPrice: args.salesPrice ?? undefined }
      : {}),
    ...(args.costPrice !== undefined
      ? { costPrice: args.costPrice ?? undefined }
      : {}),
    ...(args.allergens !== undefined
      ? {
          allergens: args.allergens.length
            ? sortAllergens(args.allergens)
            : undefined,
        }
      : {}),
    name,
    normalizedName,
    categoryId,
    ...(args.productType ? { productType: args.productType } : {}),
    defaultUnitId,
    recipeYield,
    ...(args.maxTemperatureCelsius !== undefined
      ? {
          maxTemperatureCelsius:
            args.maxTemperatureCelsius === null
              ? undefined
              : args.maxTemperatureCelsius,
        }
      : {}),
    ...prep,
    updatedAt,
  });
  await replaceProductCategories(
    ctx,
    { ...product, categoryId },
    categoryIds,
  );
  if (args.prepSteps) await replacePrepSteps(ctx, product, args.prepSteps);
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.productUpdated",
    entityTable: "products",
    entityId: product._id,
    summary: `Produktet ${name} blev ændret`,
  });
  return product._id;
}

export async function archiveProductWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  productId: Id<"products">,
): Promise<null> {
  const { organizationId } = auth;
  const product = await ctx.db.get("products", productId);
  if (!product || product.organizationId !== organizationId) {
    throw new ConvexError("Produktet blev ikke fundet");
  }
  const updatedAt = Math.max(Date.now(), product.updatedAt + 1);
  await ctx.db.patch("products", product._id, {
    status: "archived",
    updatedAt,
  });
  await scrubProductFromCountOrder(ctx, organizationId, product._id);
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.productArchived",
    entityTable: "products",
    entityId: product._id,
    summary: `Produktet ${product.name} blev arkiveret`,
  });
  return null;
}

export async function restoreProductWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  productId: Id<"products">,
): Promise<null> {
  const { organizationId } = auth;
  const product = await ctx.db.get("products", productId);
  if (!product || product.organizationId !== organizationId) {
    throw new ConvexError("Produktet blev ikke fundet");
  }
  const updatedAt = Math.max(Date.now(), product.updatedAt + 1);
  await ctx.db.patch("products", product._id, {
    status: "active",
    archivedAt: undefined,
    updatedAt,
  });
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.productRestored",
    entityTable: "products",
    entityId: product._id,
    summary: `Produktet ${product.name} blev gendannet`,
  });
  return null;
}

export async function deleteProductWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  productId: Id<"products">,
): Promise<null> {
  const { organizationId } = auth;
  const product = await ctx.db.get("products", productId);
  if (!product || product.organizationId !== organizationId) {
    throw new ConvexError("Produktet blev ikke fundet");
  }
  if (product.status !== "archived") {
    throw new ConvexError("Produktet skal arkiveres, før det kan slettes");
  }
  await permanentlyDeleteProduct(ctx, product);
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.productDeleted",
    entityTable: "products",
    entityId: product._id,
    summary: `Produktet ${product.name} blev slettet`,
  });
  return null;
}

export const createProduct = mutation({
  args: {
    name: v.string(),
    categories: v.array(categoryReferenceValidator),
    units: v.array(productUnitInputValidator),
    ingredients: v.array(ingredientInputValidator),
    recipeYield: recipeYieldInputValidator,
    addableIngredients: v.optional(v.array(addableIngredientInputValidator)),
    maxTemperatureCelsius: maxTemperatureInputValidator,
    prepLeadTimeHours: v.optional(v.union(v.number(), v.null())),
    // Sent by clients from before prepSteps.
    prepMethod: v.optional(v.union(v.string(), v.null())),
    prepSteps: v.optional(v.array(prepStepInputValidator)),
    prepCutoffPercent: v.optional(v.union(v.number(), v.null())),
    expiry: v.optional(v.union(expiryValidator, v.null())),
    salesPrice: v.optional(v.union(v.number(), v.null())),
    costPrice: v.optional(v.union(v.number(), v.null())),
    allergens: v.optional(v.array(allergenValidator)),
    productType: v.optional(productTypeValidator),
  },
  returns: v.id("products"),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await createProductWithAuth(ctx, auth, {
      ...args,
      addableIngredients: args.addableIngredients ?? [],
    });
  },
});

export const importProduct = mutation({
  args: {
    name: v.string(),
    categories: v.array(v.string()),
    units: v.array(importedProductUnitValidator),
    overwrite: v.boolean(),
    maxTemperatureCelsius: maxTemperatureInputValidator,
    // 1 current standard unit = this many standard units of the file's type.
    typeConversion: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      productId: v.id("products"),
      status: v.union(
        v.literal("created"),
        v.literal("skipped"),
        v.literal("overwritten"),
      ),
    }),
    v.object({
      productId: v.id("products"),
      status: v.literal("needsConversion"),
      fromUnit: v.string(),
      toUnit: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    const { organizationId, userIdentifier } = auth;
    const { name, normalizedName } = normalizeName(args.name, "Produktnavnet");
    if (typeof args.maxTemperatureCelsius === "number") {
      requireTemperature(
        args.maxTemperatureCelsius,
        "Maksimumtemperaturen",
      );
    }
    const existing = await ctx.db
      .query("products")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("normalizedName", normalizedName),
      )
      .unique();
    if (existing && !args.overwrite) {
      return { productId: existing._id, status: "skipped" as const };
    }

    const unitSystem = await getUnitSystemSettings(ctx, organizationId);
    const plan = existing?.productType
      ? planImportedUnits(existing.productType, unitSystem, args.units)
      : undefined;
    // The file measures the product as another type, e.g. g for a Styk product.
    const retype =
      existing?.productType && plan && plan.type !== existing.productType
        ? { from: existing.productType, to: plan.type }
        : undefined;
    if (retype && args.typeConversion === undefined) {
      return {
        productId: existing!._id,
        status: "needsConversion" as const,
        fromUnit: standardUnitFor(retype.from, unitSystem).name,
        toUnit: standardUnitFor(retype.to, unitSystem).name,
      };
    }
    if (retype) {
      requirePositiveNumber(args.typeConversion!, "Omregningen");
    }

    const categoryIds = await resolveCategories(
      ctx,
      organizationId,
      args.categories.map((name) => ({ kind: "new", name })),
    );
    const categoryId = categoryIds[0];
    const productType = retype?.to ?? existing?.productType;
    const resolvedUnits = await resolveUnits(
      ctx,
      organizationId,
      args.units.map((unit) => ({
        unit: { kind: "new" as const, name: unit.name },
        factorToDefault: unit.factorToDefault,
        isDefault: unit.isDefault,
      })),
      productType ? { type: productType, settings: unitSystem } : undefined,
    );
    // Overwriting a typed product keeps its standard units and default.
    const units =
      existing && productType
        ? await applyStandardUnits(
            ctx,
            organizationId,
            productType,
            unitSystem,
            await rebaseImportedUnits(
              ctx,
              organizationId,
              existing._id,
              plan?.scale,
              args.units.map((unit) => unit.name),
              resolvedUnits,
            ),
          )
        : resolvedUnits;
    const defaultUnitId = units.find((unit) => unit.isDefault)!.unitId;

    if (existing) {
      const [
        existingUnits,
        stockRows,
        recipeReferences,
        countItems,
        wasteConfigs,
        additionReferences,
      ] = await Promise.all([
        ctx.db
          .query("productUnits")
          .withIndex("by_organizationId_and_productId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", existing._id),
          )
          .take(MAX_CHILD_ROWS + 1),
        ctx.db
          .query("locationStock")
          .withIndex("by_organizationId_and_productId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", existing._id),
          )
          .take(MAX_CHILD_ROWS + 1),
        ctx.db
          .query("productIngredients")
          .withIndex("by_organizationId_and_ingredientProductId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("ingredientProductId", existing._id),
          )
          .take(MAX_CHILD_ROWS + 1),
        ctx.db
          .query("countItems")
          .withIndex("by_organizationId_and_productId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", existing._id),
          )
          .take(MAX_CHILD_ROWS + 1),
        ctx.db
          .query("wasteProductConfigs")
          .withIndex("by_org_product", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", existing._id),
          )
          .take(MAX_CHILD_ROWS + 1),
        ctx.db
          .query("productIngredientAdditions")
          .withIndex("by_organizationId_and_ingredientProductId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("ingredientProductId", existing._id),
          )
          .take(MAX_CHILD_ROWS + 1),
      ]);
      if (
        existingUnits.length > MAX_CHILD_ROWS ||
        stockRows.length > MAX_CHILD_ROWS ||
        recipeReferences.length > MAX_CHILD_ROWS ||
        countItems.length > MAX_CHILD_ROWS ||
        wasteConfigs.length > MAX_CHILD_ROWS ||
        additionReferences.length > MAX_CHILD_ROWS
      ) {
        throw new ConvexError(
          `Produktet ${name} har for mange relationer til at blive overskrevet`,
        );
      }

      const oldUnits = new Map(
        existingUnits.map((unit) => [unit.unitId, unit.factorToDefault]),
      );
      const nextUnitIds = new Set(units.map((unit) => unit.unitId));
      const bridge =
        units.find(
          (unit) => unit.unitId === defaultUnitId && oldUnits.has(unit.unitId),
        ) ??
        units.find(
          (unit) =>
            unit.unitId === existing.defaultUnitId && oldUnits.has(unit.unitId),
        ) ??
        units.find((unit) => oldUnits.has(unit.unitId));
      const conversion = retype
        ? args.typeConversion!
        : bridge
          ? bridge.factorToDefault / oldUnits.get(bridge.unitId)!
          : null;
      const removedUnitReferences = recipeReferences.filter(
        (row) => !nextUnitIds.has(row.unitId),
      );
      const removedAdditionUnits = additionReferences.filter(
        (row) => row.unitId !== undefined && !nextUnitIds.has(row.unitId),
      );
      const openCountItems = (
        await Promise.all(
          countItems.map(async (item) => ({
            item,
            count: await ctx.db.get("counts", item.countId),
          })),
        )
      ).filter(
        ({ item, count }) =>
          !nextUnitIds.has(item.unitId) &&
          count?.organizationId === organizationId &&
          count.status === "open",
      );
      const configsWithRemovedUnits = wasteConfigs.filter((config) =>
        config.shortcutOverrides?.some(
          (shortcut) => !nextUnitIds.has(shortcut.unitId),
        ),
      );

      if (
        (stockRows.length > 0 ||
          removedUnitReferences.length > 0 ||
          removedAdditionUnits.length > 0 ||
          openCountItems.length > 0 ||
          configsWithRemovedUnits.length > 0) &&
        !conversion
      ) {
        throw new ConvexError(
          `Produktet ${name} skal beholde mindst én enhed for at omregne eksisterende mængder`,
        );
      }
      if (conversion) {
        requirePositiveNumber(conversion, "Enhedsomregningen");
      }

      const updatedAt = Date.now();
      for (const stock of stockRows) {
        await ctx.db.patch("locationStock", stock._id, {
          quantity: normalizeStock(stock.quantity * conversion!),
          onlinePosSalesQuantity: stock.onlinePosSalesQuantity === undefined ? undefined : normalizeStock(stock.onlinePosSalesQuantity * conversion!),
          updatedAt,
        });
      }
      for (const reference of removedUnitReferences) {
        const oldFactor = oldUnits.get(reference.unitId);
        if (!oldFactor) {
          throw new ConvexError(
            `En opskrift for ${name} bruger en ugyldig enhed`,
          );
        }
        const quantity = reference.quantity * oldFactor * conversion!;
        requirePositiveNumber(quantity, "Den omregnede ingrediensmængde");
        await ctx.db.patch("productIngredients", reference._id, {
          quantity,
          unitId: defaultUnitId,
        });
      }
      for (const reference of removedAdditionUnits) {
        const oldFactor = reference.unitId && oldUnits.get(reference.unitId);
        if (!oldFactor || reference.quantity === undefined || !conversion) {
          throw new ConvexError(
            `En ingrediens, der kan tilføjes, bruger en ugyldig enhed for ${name}`,
          );
        }
        const quantity = reference.quantity * oldFactor * conversion;
        requirePositiveNumber(quantity, "Den omregnede ingrediensmængde");
        await ctx.db.patch("productIngredientAdditions", reference._id, {
          quantity,
          unitId: defaultUnitId,
        });
      }
      for (const { item } of openCountItems) {
        const oldFactor = oldUnits.get(item.unitId)!;
        const quantity = item.quantity * oldFactor * conversion!;
        requirePositiveNumber(quantity, "Den omregnede Count-mængde");
        await ctx.db.patch("countItems", item._id, {
          quantity,
          unitId: defaultUnitId,
        });
      }
      for (const config of configsWithRemovedUnits) {
        await ctx.db.patch("wasteProductConfigs", config._id, {
          shortcutOverrides: config.shortcutOverrides!.map((shortcut) => {
            if (nextUnitIds.has(shortcut.unitId)) return shortcut;
            const quantity =
              shortcut.quantity * oldUnits.get(shortcut.unitId)! * conversion!;
            requirePositiveNumber(quantity, "Den omregnede genvejsmængde");
            return { unitId: defaultUnitId, quantity };
          }),
        });
      }

      if (defaultUnitId !== existing.defaultUnitId) {
        await invalidateSalesStockMappings(ctx, organizationId);
      }
      await replaceProductChildren(
        ctx,
        organizationId,
        existing._id,
        units,
        [],
      );
      await ctx.db.patch("products", existing._id, {
        name,
        normalizedName,
        categoryId,
        defaultUnitId,
        productType,
        recipeYield: undefined,
        ...(args.maxTemperatureCelsius !== undefined
          ? {
              maxTemperatureCelsius:
                args.maxTemperatureCelsius === null
                  ? undefined
                  : args.maxTemperatureCelsius,
            }
          : {}),
        status: "active",
        archivedAt: undefined,
        updatedAt,
      });
      await replaceProductCategories(
        ctx,
        { ...existing, categoryId },
        categoryIds,
      );
      await bumpCatalogRevision(ctx, organizationId);
      await recordAudit(ctx, auth, {
        action: "catalog.productImported",
        entityTable: "products",
        entityId: existing._id,
        summary: `Produktet ${name} blev overskrevet fra import`,
      });
      return { productId: existing._id, status: "overwritten" as const };
    }

    const productId = await ctx.db.insert("products", {
      organizationId,
      name,
      normalizedName,
      categoryId,
      defaultUnitId,
      ...(typeof args.maxTemperatureCelsius === "number"
        ? { maxTemperatureCelsius: args.maxTemperatureCelsius }
        : {}),
      status: "active",
      createdBy: userIdentifier,
      updatedAt: Date.now(),
    });
    await replaceProductChildren(ctx, organizationId, productId, units, []);
    await replaceProductCategories(
      ctx,
      { _id: productId, organizationId, categoryId },
      categoryIds,
    );
    await bumpCatalogRevision(ctx, organizationId);
    await recordAudit(ctx, auth, {
      action: "catalog.productImported",
      entityTable: "products",
      entityId: productId,
      summary: `Produktet ${name} blev importeret`,
    });
    return { productId, status: "created" as const };
  },
});

export const importProductIngredients = mutation({
  args: {
    productId: v.id("products"),
    ingredients: v.array(importedIngredientValidator),
    addableIngredients: v.optional(
      v.array(importedAddableIngredientValidator),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    const { organizationId } = auth;
    const product = await ctx.db.get("products", args.productId);
    if (!product || product.organizationId !== organizationId) {
      throw new ConvexError("Produktet blev ikke fundet");
    }

    const ingredients: IngredientInput[] = [];
    for (const input of args.ingredients) {
      const { normalizedName } = normalizeName(input.unitName, "Enhedsnavnet");
      const unit = await ctx.db
        .query("units")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("normalizedName", normalizedName),
        )
        .unique();
      if (!unit) throw new ConvexError("Ingrediensenheden blev ikke fundet");
      ingredients.push({
        productId: input.productId,
        quantity: input.quantity,
        unitId: unit._id,
        ...(input.removable === undefined
          ? {}
          : { removable: input.removable }),
        ...(input.packaging === undefined
          ? {}
          : { packaging: input.packaging }),
      });
    }

    await validateIngredients(ctx, organizationId, ingredients, product._id);
    await assertNoRecipeCycle(ctx, organizationId, product._id, ingredients);
    await replaceProductIngredients(
      ctx,
      organizationId,
      product._id,
      ingredients,
    );
    if (args.addableIngredients !== undefined) {
      const additions: AddableIngredientInput[] = [];
      for (const input of args.addableIngredients) {
        if ((input.quantity === undefined) !== (input.unitName === undefined)) {
          throw new ConvexError("Vælg både mængde og enhed for ingrediensen");
        }
        const normalizedName =
          input.unitName === undefined
            ? null
            : normalizeName(input.unitName, "Enhedsnavnet").normalizedName;
        const unit =
          normalizedName === null
            ? null
            : await ctx.db
                .query("units")
                .withIndex("by_organizationId_and_normalizedName", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("normalizedName", normalizedName),
                )
                .unique();
        if (input.unitName !== undefined && !unit) {
          throw new ConvexError("Enheden for ingrediensen blev ikke fundet");
        }
        additions.push({
          productId: input.productId,
          quantity: input.quantity,
          unitId: unit?._id,
        });
      }
      await validateAddableIngredients(
        ctx,
        organizationId,
        additions,
        product._id,
      );
      await replaceProductIngredientAdditions(
        ctx,
        organizationId,
        product._id,
        additions,
      );
    }
    await bumpCatalogRevision(ctx, organizationId);
    await recordAudit(ctx, auth, {
      action: "catalog.productIngredientsChanged",
      entityTable: "products",
      entityId: product._id,
      summary: `Ingredienser for ${product.name} blev ændret`,
    });
    return null;
  },
});

export const updateProduct = mutation({
  args: {
    productId: v.id("products"),
    name: v.string(),
    categories: v.array(categoryReferenceValidator),
    units: v.array(productUnitInputValidator),
    ingredients: v.array(ingredientInputValidator),
    recipeYield: recipeYieldInputValidator,
    addableIngredients: v.optional(v.array(addableIngredientInputValidator)),
    maxTemperatureCelsius: maxTemperatureInputValidator,
    prepLeadTimeHours: v.optional(v.union(v.number(), v.null())),
    // Sent by clients from before prepSteps.
    prepMethod: v.optional(v.union(v.string(), v.null())),
    prepSteps: v.optional(v.array(prepStepInputValidator)),
    prepCutoffPercent: v.optional(v.union(v.number(), v.null())),
    expiry: v.optional(v.union(expiryValidator, v.null())),
    salesPrice: v.optional(v.union(v.number(), v.null())),
    costPrice: v.optional(v.union(v.number(), v.null())),
    allergens: v.optional(v.array(allergenValidator)),
    productType: v.optional(productTypeValidator),
    unconvertedStock: v.optional(v.union(v.literal("keep"), v.literal("reset"))),
  },
  returns: v.id("products"),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await updateProductWithAuth(ctx, auth, args);
  },
});

// Saves the recipe or steps edited from the Prepplan. They belong to the shared product.
// Left-out arguments stay unchanged.
export const updateProductPrep = mutation({
  args: {
    productId: v.id("products"),
    ingredients: v.optional(v.array(ingredientInputValidator)),
    // Null means one default unit.
    recipeYield: v.optional(
      v.union(
        v.object({ quantity: v.number(), unitId: v.id("units") }),
        v.null(),
      ),
    ),
    prepSteps: v.optional(v.array(prepStepInputValidator)),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    const { organizationId } = auth;
    const product = await ctx.db.get("products", args.productId);
    if (!product || product.organizationId !== organizationId) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    if (args.ingredients) {
      const existingIngredients = await ctx.db
        .query("productIngredients")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", product._id),
        )
        .take(MAX_CHILD_ROWS);
      await validateIngredients(
        ctx,
        organizationId,
        args.ingredients,
        product._id,
        new Set(existingIngredients.map((row) => row.ingredientProductId)),
      );
      await assertNoRecipeCycle(
        ctx,
        organizationId,
        product._id,
        args.ingredients,
      );
      await replaceProductIngredients(
        ctx,
        organizationId,
        product._id,
        args.ingredients,
      );
    }
    let recipeYield = product.recipeYield;
    if (args.recipeYield !== undefined) {
      const units = await ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", product._id),
        )
        .take(MAX_CHILD_ROWS);
      recipeYield = await resolveRecipeYield(
        ctx,
        organizationId,
        args.recipeYield && {
          quantity: args.recipeYield.quantity,
          unit: { kind: "existing", id: args.recipeYield.unitId },
        },
        units,
      );
      if (
        recipeYield?.quantity !== product.recipeYield?.quantity ||
        recipeYield?.unitId !== product.recipeYield?.unitId
      ) {
        await invalidateSalesStockMappings(ctx, organizationId);
      }
    }
    if (args.prepSteps) await replacePrepSteps(ctx, product, args.prepSteps);
    await ctx.db.patch("products", product._id, {
      recipeYield,
      updatedAt: Math.max(Date.now(), product.updatedAt + 1),
    });
    await bumpCatalogRevision(ctx, organizationId);
    await recordAudit(ctx, auth, {
      action: "catalog.productUpdated",
      entityTable: "products",
      entityId: product._id,
      summary: `Opskriften for ${product.name} blev ændret`,
    });
    return null;
  },
});

export const bulkUpdateProductCategory = mutation({
  args: bulkProductCategoryArgs.fields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    const { organizationId } = auth;
    if (args.productIds.length === 0) {
      throw new ConvexError("Vælg mindst ét produkt");
    }
    if (args.productIds.length > MAX_BULK_PRODUCT_SELECTION) {
      throw new ConvexError(
        `Der kan højst ændres kategori for ${MAX_BULK_PRODUCT_SELECTION} produkter ad gangen`,
      );
    }
    if (new Set(args.productIds).size !== args.productIds.length) {
      throw new ConvexError("Et produkt må kun vælges én gang");
    }

    const category = await ctx.db.get("categories", args.categoryId);
    if (!category || category.organizationId !== organizationId) {
      throw new ConvexError("Kategorien blev ikke fundet");
    }

    const products: Doc<"products">[] = [];
    for (const productId of args.productIds) {
      const product = await ctx.db.get("products", productId);
      if (!product || product.organizationId !== organizationId) {
        throw new ConvexError("Et eller flere produkter blev ikke fundet");
      }
      products.push(product);
    }

    const updatedAt = Date.now();
    for (const product of products) {
      await ctx.db.patch("products", product._id, {
        categoryId: category._id,
        updatedAt,
      });
      await replaceProductCategories(
        ctx,
        { ...product, categoryId: category._id },
        [category._id],
      );
    }
    await bumpCatalogRevision(ctx, organizationId);
    await recordAudit(ctx, auth, {
      action: "catalog.productsCategoryChanged",
      entityTable: "products",
      entityId: category._id,
      summary: `${products.length} produkter fik ændret kategori til ${category.name}`,
    });
    return null;
  },
});

export const archiveProduct = mutation({
  args: { productId: v.id("products") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await archiveProductWithAuth(ctx, auth, args.productId);
  },
});

export const restoreProduct = mutation({
  args: { productId: v.id("products") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await restoreProductWithAuth(ctx, auth, args.productId);
  },
});

export const deleteProduct = mutation({
  args: { productId: v.id("products") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await deleteProductWithAuth(ctx, auth, args.productId);
  },
});

// Archived products are only deleted manually. Kept as a no-op for jobs queued
// before automatic deletion was removed.
export const deleteExpiredProduct = internalMutation({
  args: { productId: v.id("products"), archivedAt: v.number() },
  returns: v.null(),
  handler: async () => null,
});

export async function createCategoryWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  args: { name: string; placement: CategoryPlacement },
): Promise<Id<"categories">> {
  const { organizationId } = auth;
  const { name, normalizedName } = normalizeName(args.name, "Kategorinavnet");
  const [{ categories }, existing] = await Promise.all([
    loadCategoryHierarchy(ctx, organizationId),
    ctx.db
      .query("categories")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("normalizedName", normalizedName),
      )
      .unique(),
  ]);
  if (existing) throw new ConvexError("Kategorien findes allerede");
  if (categories.length >= MAX_CATEGORIES_PER_ORGANIZATION) {
    throw new ConvexError("Der kan højst oprettes 200 kategorier");
  }

  let parentCategoryId: Id<"categories"> | undefined;
  let childCategory: Doc<"categories"> | null = null;
  if (args.placement.kind === "child") {
    const parent = await ctx.db.get(
      "categories",
      args.placement.parentCategoryId,
    );
    if (!parent || parent.organizationId !== organizationId) {
      throw new ConvexError("Overkategorien blev ikke fundet");
    }
    parentCategoryId = parent._id;
  } else if (args.placement.kind === "parent") {
    childCategory = await ctx.db.get(
      "categories",
      args.placement.childCategoryId,
    );
    if (!childCategory || childCategory.organizationId !== organizationId) {
      throw new ConvexError("Kategorien blev ikke fundet");
    }
    parentCategoryId = childCategory.parentCategoryId;
  }

  const categoryId = await ctx.db.insert("categories", {
    organizationId,
    name,
    normalizedName,
    parentCategoryId,
  });
  if (childCategory) {
    await ctx.db.patch("categories", childCategory._id, {
      parentCategoryId: categoryId,
    });
  }
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.categoryCreated",
    entityTable: "categories",
    entityId: categoryId,
    summary: `Kategorien ${name} blev oprettet`,
  });
  return categoryId;
}

export async function updateCategoryWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  args: {
    categoryId: Id<"categories">;
    name: string;
    parentCategoryId: Id<"categories"> | null;
  },
): Promise<null> {
  const { organizationId } = auth;
  const category = await ctx.db.get("categories", args.categoryId);
  if (!category || category.organizationId !== organizationId) {
    throw new ConvexError("Kategorien blev ikke fundet");
  }
  const { name, normalizedName } = normalizeName(args.name, "Kategorinavnet");
  const existing = await ctx.db
    .query("categories")
    .withIndex("by_organizationId_and_normalizedName", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("normalizedName", normalizedName),
    )
    .unique();
  if (existing && existing._id !== category._id) {
    throw new ConvexError("Kategorien findes allerede");
  }
  const { categories } = await loadCategoryHierarchy(ctx, organizationId);
  validateCategoryParentAssignment(
    categories,
    organizationId,
    category._id,
    args.parentCategoryId,
  );
  if (args.parentCategoryId) {
    const parent = await ctx.db.get("categories", args.parentCategoryId);
    if (!parent || parent.organizationId !== organizationId) {
      throw new ConvexError("Overkategorien blev ikke fundet");
    }
  }
  await ctx.db.patch("categories", category._id, {
    name,
    normalizedName,
    parentCategoryId: args.parentCategoryId ?? undefined,
  });
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.categoryUpdated",
    entityTable: "categories",
    entityId: category._id,
    summary: `Kategorien ${name} blev ændret`,
  });
  return null;
}

export async function deleteCategoryWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  categoryId: Id<"categories">,
): Promise<null> {
  const { organizationId } = auth;
  const category = await ctx.db.get("categories", categoryId);
  if (!category || category.organizationId !== organizationId) {
    throw new ConvexError("Kategorien blev ikke fundet");
  }
  const [child, productMembership, primaryProduct, staffFoodCategoryIds] =
    await Promise.all([
      ctx.db
        .query("categories")
        .withIndex("by_organizationId_and_parentCategoryId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("parentCategoryId", category._id),
        )
        .first(),
      ctx.db
        .query("productCategories")
        .withIndex("by_organizationId_and_categoryId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("categoryId", category._id),
        )
        .first(),
      ctx.db
        .query("products")
        .withIndex("by_organizationId_and_categoryId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("categoryId", category._id),
        )
        .first(),
      getStaffFoodCategoryIds(ctx, organizationId),
    ]);
  if (child) throw new ConvexError("Kategorien har underkategorier");
  if (primaryProduct || productMembership) {
    throw new ConvexError("Kategorien er stadig i brug");
  }
  if (staffFoodCategoryIds.has(category._id)) {
    throw new ConvexError("Kategorien bruges stadig i Staff food");
  }
  await ctx.db.delete("categories", category._id);
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.categoryDeleted",
    entityTable: "categories",
    entityId: category._id,
    summary: `Kategorien ${category.name} blev slettet`,
  });
  return null;
}

export async function createUnitWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  nameInput: string,
  pluralNameInput?: string,
): Promise<Id<"units">> {
  const { organizationId } = auth;
  const { name, normalizedName } = normalizeName(nameInput, "Enhedsnavnet");
  const existing = await ctx.db
    .query("units")
    .withIndex("by_organizationId_and_normalizedName", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("normalizedName", normalizedName),
    )
    .unique();
  if (existing) throw new ConvexError("Enheden findes allerede");
  requireSensibleUnitName(
    name,
    null,
    await getUnitSystemSettings(ctx, organizationId),
  );
  const unitId = await ctx.db.insert("units", {
    organizationId,
    name,
    normalizedName,
    pluralName: pluralUnitName(pluralNameInput),
  });
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.unitCreated",
    entityTable: "units",
    entityId: unitId,
    summary: `Enheden ${name} blev oprettet`,
  });
  return unitId;
}

// Blank input clears the plural name.
function pluralUnitName(input: string | undefined) {
  return input?.trim() ? normalizeName(input, "Flertalsnavnet").name : undefined;
}

export async function renameUnitWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  args: { unitId: Id<"units">; name: string; pluralName?: string },
): Promise<null> {
  const { organizationId } = auth;
  const unit = await ctx.db.get("units", args.unitId);
  if (!unit || unit.organizationId !== organizationId) {
    throw new ConvexError("Enheden blev ikke fundet");
  }
  if (unit.systemKey !== undefined) {
    throw new ConvexError("Standardenheder kan ikke omdøbes");
  }
  const { name, normalizedName } = normalizeName(args.name, "Enhedsnavnet");
  const existing = await ctx.db
    .query("units")
    .withIndex("by_organizationId_and_normalizedName", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("normalizedName", normalizedName),
    )
    .unique();
  if (existing && existing._id !== unit._id) {
    throw new ConvexError("Enheden findes allerede");
  }
  if (normalizedName !== unit.normalizedName) {
    requireSensibleUnitName(
      name,
      null,
      await getUnitSystemSettings(ctx, organizationId),
    );
  }
  await ctx.db.patch("units", unit._id, {
    name,
    normalizedName,
    ...(args.pluralName !== undefined && {
      pluralName: pluralUnitName(args.pluralName),
    }),
  });
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.unitRenamed",
    entityTable: "units",
    entityId: unit._id,
    summary: `Enheden blev omdøbt til ${name}`,
  });
  return null;
}

export async function mergeUnitsWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  args: { sourceUnitId: Id<"units">; targetUnitId: Id<"units"> },
): Promise<null> {
  const { organizationId } = auth;
  if (args.sourceUnitId === args.targetUnitId) {
    throw new ConvexError("Vælg to forskellige enheder");
  }

  const [sourceUnit, targetUnit] = await Promise.all([
    ctx.db.get("units", args.sourceUnitId),
    ctx.db.get("units", args.targetUnitId),
  ]);
  if (
    !sourceUnit ||
    sourceUnit.organizationId !== organizationId ||
    !targetUnit ||
    targetUnit.organizationId !== organizationId
  ) {
    throw new ConvexError("Enheden blev ikke fundet");
  }
  if (sourceUnit.systemKey !== undefined) {
    throw new ConvexError("Standardenheder kan ikke flettes væk");
  }

  const sourceProductUnits = await ctx.db
    .query("productUnits")
    .withIndex("by_organizationId_and_unitId", (q) =>
      q.eq("organizationId", organizationId).eq("unitId", sourceUnit._id),
    )
    .take(MAX_CHILD_ROWS + 1);
  if (sourceProductUnits.length > MAX_CHILD_ROWS) {
    throw new ConvexError(
      "Enheden bruges af for mange produkter til at blive sammenlagt",
    );
  }

  for (const sourceProductUnit of sourceProductUnits) {
    const [
      product,
      targetProductUnit,
      recipeReferences,
      countItems,
      configs,
      additionReferences,
    ] = await Promise.all([
      ctx.db.get("products", sourceProductUnit.productId),
      ctx.db
        .query("productUnits")
        .withIndex("by_organizationId_and_productId_and_unitId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", sourceProductUnit.productId)
            .eq("unitId", targetUnit._id),
        )
        .unique(),
      ctx.db
        .query("productIngredients")
        .withIndex(
          "by_organizationId_and_ingredientProductId_and_unitId",
          (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("ingredientProductId", sourceProductUnit.productId)
              .eq("unitId", sourceUnit._id),
        )
        .take(MAX_CHILD_ROWS + 1),
      ctx.db
        .query("countItems")
        .withIndex("by_organizationId_and_productId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", sourceProductUnit.productId),
        )
        .take(MAX_CHILD_ROWS + 1),
      ctx.db
        .query("wasteProductConfigs")
        .withIndex("by_org_product", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("productId", sourceProductUnit.productId),
        )
        .take(MAX_CHILD_ROWS + 1),
      ctx.db
        .query("productIngredientAdditions")
        .withIndex(
          "by_organizationId_and_ingredientProductId_and_unitId",
          (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("ingredientProductId", sourceProductUnit.productId)
              .eq("unitId", sourceUnit._id),
        )
        .take(MAX_CHILD_ROWS + 1),
    ]);

    if (!product || product.organizationId !== organizationId) {
      throw new ConvexError("Et produkt til enheden blev ikke fundet");
    }
    if (
      recipeReferences.length > MAX_CHILD_ROWS ||
      additionReferences.length > MAX_CHILD_ROWS ||
      countItems.length > MAX_CHILD_ROWS ||
      configs.length > MAX_CHILD_ROWS
    ) {
      throw new ConvexError(
        `Produktet ${product.name} har for mange relationer til at flytte enheden`,
      );
    }
    if (
      targetProductUnit &&
      targetProductUnit.factorToDefault !== sourceProductUnit.factorToDefault
    ) {
      throw new ConvexError(
        `${sourceUnit.name} og ${targetUnit.name} har forskellige omregninger på ${product.name}`,
      );
    }

    for (const reference of recipeReferences) {
      await ctx.db.patch("productIngredients", reference._id, {
        unitId: targetUnit._id,
      });
    }
    for (const reference of additionReferences) {
      await ctx.db.patch("productIngredientAdditions", reference._id, {
        unitId: targetUnit._id,
      });
    }

    for (const item of countItems) {
      if (item.unitId !== sourceUnit._id) continue;
      const count = await ctx.db.get("counts", item.countId);
      if (count?.organizationId !== organizationId || count.status !== "open") {
        continue;
      }
      const targetItems = await ctx.db
        .query("countItems")
        .withIndex(
          "by_organizationId_and_countId_and_productId_and_unitId",
          (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("countId", item.countId)
              .eq("productId", item.productId)
              .eq("unitId", targetUnit._id),
        )
        .take(MAX_COUNT_AREAS + 2);
      if (targetItems.length > MAX_COUNT_AREAS + 1) {
        throw new ConvexError(
          "Count har for mange Område-linjer for Produktet",
        );
      }
      const matchingTargetItems = targetItems.filter(
        (candidate) => candidate.countAreaId === item.countAreaId,
      );
      if (matchingTargetItems.length > 1) {
        throw new ConvexError(
          "Produktet findes flere gange i det samme Område",
        );
      }
      const targetItem = matchingTargetItems[0] ?? null;
      if (targetItem) {
        const quantity = targetItem.quantity + item.quantity;
        requirePositiveNumber(quantity, "Den sammenlagte Count-mængde");
        await ctx.db.patch("countItems", targetItem._id, { quantity });
        await ctx.db.delete("countItems", item._id);
      } else {
        await ctx.db.patch("countItems", item._id, {
          unitId: targetUnit._id,
        });
      }
    }

    for (const config of configs) {
      if (
        !config.shortcutOverrides?.some((row) => row.unitId === sourceUnit._id)
      ) {
        continue;
      }
      const shortcutOverrides = config.shortcutOverrides.map((row) =>
        row.unitId === sourceUnit._id
          ? { ...row, unitId: targetUnit._id }
          : row,
      );
      const duplicates =
        shortcutOverrides[0]?.unitId === shortcutOverrides[1]?.unitId &&
        shortcutOverrides[0]?.quantity === shortcutOverrides[1]?.quantity;
      await ctx.db.patch("wasteProductConfigs", config._id, {
        shortcutOverrides: duplicates ? undefined : shortcutOverrides,
      });
    }

    if (targetProductUnit) {
      await ctx.db.delete("productUnits", sourceProductUnit._id);
    } else {
      await ctx.db.patch("productUnits", sourceProductUnit._id, {
        unitId: targetUnit._id,
      });
    }
    await ctx.db.patch("products", product._id, {
      defaultUnitId:
        product.defaultUnitId === sourceUnit._id
          ? targetUnit._id
          : product.defaultUnitId,
      ...(product.recipeYield?.unitId === sourceUnit._id
        ? {
            recipeYield: { ...product.recipeYield, unitId: targetUnit._id },
          }
        : {}),
      updatedAt: Math.max(Date.now(), product.updatedAt + 1),
    });
  }

  await replaceCatalogLinkUnit(
    ctx,
    organizationId,
    sourceUnit._id,
    targetUnit._id,
    MAX_CHILD_ROWS,
  );
  await ctx.db.delete("units", sourceUnit._id);
  if (sourceProductUnits.length > 0) {
    await invalidateSalesStockMappings(ctx, organizationId);
  }
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.unitMerged",
    entityTable: "units",
    entityId: sourceUnit._id,
    summary: `Enheden ${sourceUnit.name} blev lagt sammen med ${targetUnit.name}`,
  });
  return null;
}

export async function deleteUnitWithAuth(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  unitId: Id<"units">,
): Promise<null> {
  const { organizationId } = auth;
  const unit = await ctx.db.get("units", unitId);
  if (!unit || unit.organizationId !== organizationId) {
    throw new ConvexError("Enheden blev ikke fundet");
  }
  if (unit.systemKey !== undefined) {
    throw new ConvexError("Standardenheder kan ikke slettes");
  }
  const productUnit = await ctx.db
    .query("productUnits")
    .withIndex("by_organizationId_and_unitId", (q) =>
      q.eq("organizationId", organizationId).eq("unitId", unit._id),
    )
    .first();
  if (productUnit) throw new ConvexError("Enheden er stadig i brug");
  // Links to units a product no longer has are already unusable.
  await replaceCatalogLinkUnit(
    ctx,
    organizationId,
    unit._id,
    null,
    MAX_CHILD_ROWS,
  );
  await ctx.db.delete("units", unit._id);
  await bumpCatalogRevision(ctx, organizationId);
  await recordAudit(ctx, auth, {
    action: "catalog.unitDeleted",
    entityTable: "units",
    entityId: unit._id,
    summary: `Enheden ${unit.name} blev slettet`,
  });
  return null;
}

export const createCategory = mutation({
  args: { name: v.string(), placement: categoryPlacementValidator },
  returns: v.id("categories"),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await createCategoryWithAuth(ctx, auth, args);
  },
});

export const updateCategory = mutation({
  args: {
    categoryId: v.id("categories"),
    name: v.string(),
    parentCategoryId: v.union(v.id("categories"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await updateCategoryWithAuth(ctx, auth, args);
  },
});

export const deleteCategory = mutation({
  args: { categoryId: v.id("categories") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await deleteCategoryWithAuth(ctx, auth, args.categoryId);
  },
});

export const createUnit = mutation({
  args: { name: v.string(), pluralName: v.optional(v.string()) },
  returns: v.id("units"),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await createUnitWithAuth(ctx, auth, args.name, args.pluralName);
  },
});

/** Adds one unit to a product without replacing its other units. */
export const addProductUnit = mutation({
  args: {
    productId: v.id("products"),
    unit: unitReferenceValidator,
    factorToDefault: v.number(),
  },
  returns: v.id("units"),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    const { organizationId } = auth;
    const product = await ctx.db.get("products", args.productId);
    if (!product || product.organizationId !== organizationId) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    requirePositiveNumber(args.factorToDefault, "Omregningsfaktoren");
    let unitId: Id<"units">;
    if (args.unit.kind === "existing") {
      const unit = await ctx.db.get("units", args.unit.id);
      if (!unit || unit.organizationId !== organizationId) {
        throw new ConvexError("Enheden blev ikke fundet");
      }
      unitId = unit._id;
    } else {
      const { normalizedName } = normalizeName(args.unit.name, "Enhedsnavnet");
      const existing = await ctx.db
        .query("units")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("normalizedName", normalizedName),
        )
        .unique();
      if (!existing) {
        requireSensibleUnitName(
          args.unit.name,
          product.productType ?? null,
          await getUnitSystemSettings(ctx, organizationId),
        );
      }
      unitId =
        existing?._id ?? (await createUnitWithAuth(ctx, auth, args.unit.name));
    }
    const productUnits = await ctx.db
      .query("productUnits")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS);
    if (
      unitId === product.defaultUnitId ||
      productUnits.some((row) => row.unitId === unitId)
    ) {
      throw new ConvexError("Produktet har allerede enheden");
    }
    if (productUnits.length >= MAX_CHILD_ROWS) {
      throw new ConvexError("Produktet har for mange enheder");
    }
    await ctx.db.insert("productUnits", {
      organizationId,
      productId: product._id,
      unitId,
      factorToDefault: args.factorToDefault,
    });
    await ctx.db.patch("products", product._id, {
      updatedAt: Math.max(Date.now(), product.updatedAt + 1),
    });
    await invalidateSalesStockMappings(ctx, organizationId);
    await bumpCatalogRevision(ctx, organizationId);
    await recordAudit(ctx, auth, {
      action: "catalog.productUnitAdded",
      entityTable: "products",
      entityId: product._id,
      summary: `${product.name} fik en ny enhed`,
    });
    return unitId;
  },
});

export const renameUnit = mutation({
  args: {
    unitId: v.id("units"),
    name: v.string(),
    pluralName: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await renameUnitWithAuth(ctx, auth, args);
  },
});

export const mergeUnits = mutation({
  args: {
    sourceUnitId: v.id("units"),
    targetUnitId: v.id("units"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await mergeUnitsWithAuth(ctx, auth, args);
  },
});

export const deleteUnit = mutation({
  args: { unitId: v.id("units") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    return await deleteUnitWithAuth(ctx, auth, args.unitId);
  },
});

const unitMigrationProductValidator = v.object({
  productId: v.id("products"),
  name: v.string(),
  status: statusValidator,
  defaultUnitName: v.union(v.string(), v.null()),
  units: v.array(
    v.object({
      name: v.string(),
      factorToDefault: v.number(),
      isDefault: v.boolean(),
    }),
  ),
  suggestedProductType: v.union(productTypeValidator, v.null()),
  suggestedFactorToStandard: v.union(v.number(), v.null()),
});

export const listUnitMigration = query({
  args: {},
  returns: v.object({
    unitSystem: unitSystemValidator,
    disabledProductTypes: v.array(productTypeValidator),
    products: v.array(unitMigrationProductValidator),
  }),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    const settings = await getCatalogSettingsRow(ctx, organizationId);
    const unitSystem = settings?.unitSystem ?? DEFAULT_UNIT_SYSTEM;
    const disabledProductTypes = settings?.disabledProductTypes ?? [];
    // Migrated products leave the list, so the next batch shows up reactively.
    const unmigrated = await ctx.db
      .query("products")
      .withIndex("by_organizationId_and_productType", (q) =>
        q.eq("organizationId", organizationId).eq("productType", undefined),
      )
      .take(200);
    const rows = await Promise.all(
      unmigrated.map(async (product) => {
        const productUnits = await ctx.db
          .query("productUnits")
          .withIndex("by_organizationId_and_productId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("productId", product._id),
          )
          .take(MAX_CHILD_ROWS);
        const units = await Promise.all(
          productUnits.map(async (row) => {
            const unit = await ctx.db.get("units", row.unitId);
            return unit?.organizationId === organizationId
              ? {
                  name: unit.name,
                  factorToDefault: row.factorToDefault,
                  isDefault: row.unitId === product.defaultUnitId,
                }
              : null;
          }),
        );
        const defaultUnitName =
          units.find((unit) => unit?.isDefault)?.name ?? null;
        const measured = defaultUnitName
          ? suggestMigration(defaultUnitName, unitSystem)
          : null;
        const suggestion =
          measured && !disabledProductTypes.includes(measured.productType)
            ? measured
            : null;
        return {
          productId: product._id,
          name: product.name,
          status: product.status,
          defaultUnitName,
          units: units.filter((unit) => unit !== null),
          suggestedProductType: suggestion?.productType ?? null,
          suggestedFactorToStandard: suggestion?.factorToStandard ?? null,
        };
      }),
    );
    return { unitSystem, disabledProductTypes, products: rows };
  },
});

// Re-bases one product on the standard unit for its type.
// factorToStandard says how many standard units one old default unit contains.
export const migrateProductUnit = mutation({
  args: {
    productId: v.id("products"),
    productType: productTypeValidator,
    factorToStandard: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    const { organizationId } = auth;
    const product = await ctx.db.get("products", args.productId);
    if (!product || product.organizationId !== organizationId) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    if (product.productType !== undefined) {
      throw new ConvexError("Produktet bruger allerede standardenheder");
    }
    requirePositiveNumber(args.factorToStandard, "Omregningsfaktoren");
    await requireEnabledProductType(ctx, organizationId, args.productType);

    const unitSystem = await getUnitSystemSettings(ctx, organizationId);
    const standardRows = await ensureStandardUnitRows(
      ctx,
      organizationId,
      args.productType,
      unitSystem,
    );
    const standardUnitId = standardRows.find((row) => row.isStandard)!.unitId;
    const standardByUnitId = new Map(
      standardRows.map((row) => [row.unitId, row.factorToStandard]),
    );

    const productUnits = await ctx.db
      .query("productUnits")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("productId", product._id),
      )
      .take(MAX_CHILD_ROWS + 1);
    if (productUnits.length > MAX_CHILD_ROWS) {
      throw new ConvexError("Produktet har for mange enheder");
    }
    for (const row of productUnits) {
      const pinned = standardByUnitId.get(row.unitId);
      const factorToDefault =
        pinned ??
        normalizeStock(row.factorToDefault * args.factorToStandard);
      if (factorToDefault !== row.factorToDefault) {
        await ctx.db.patch("productUnits", row._id, { factorToDefault });
      }
    }
    for (const row of standardRows) {
      if (!productUnits.some((unit) => unit.unitId === row.unitId)) {
        await ctx.db.insert("productUnits", {
          organizationId,
          productId: product._id,
          unitId: row.unitId,
          factorToDefault: row.factorToStandard,
        });
      }
    }

    if (args.factorToStandard !== 1) {
      const stockRows = await ctx.db
        .query("locationStock")
        .withIndex("by_organizationId_and_productId", (q) =>
          q.eq("organizationId", organizationId).eq("productId", product._id),
        )
        .take(MAX_CHILD_ROWS + 1);
      if (stockRows.length > MAX_CHILD_ROWS) {
        throw new ConvexError("Produktet har for mange lagerrelationer");
      }
      for (const row of stockRows) {
        await ctx.db.patch("locationStock", row._id, {
          quantity: normalizeStock(row.quantity * args.factorToStandard),
          onlinePosSalesQuantity:
            row.onlinePosSalesQuantity === undefined
              ? undefined
              : normalizeStock(
                  row.onlinePosSalesQuantity * args.factorToStandard,
                ),
          updatedAt: Date.now(),
        });
      }
    }

    if (standardUnitId !== product.defaultUnitId) {
      await invalidateSalesStockMappings(ctx, organizationId);
    }
    await ctx.db.patch("products", product._id, {
      productType: args.productType,
      defaultUnitId: standardUnitId,
      // An absent yield means one default unit; keep it one old default unit.
      ...(!product.recipeYield && standardUnitId !== product.defaultUnitId
        ? { recipeYield: { quantity: 1, unitId: product.defaultUnitId } }
        : {}),
      updatedAt: Math.max(Date.now(), product.updatedAt + 1),
    });
    await bumpCatalogRevision(ctx, organizationId);
    await recordAudit(ctx, auth, {
      action: "catalog.productUnitMigrated",
      entityTable: "products",
      entityId: product._id,
      summary: `${product.name} blev flyttet til standardenheder`,
    });
    return null;
  },
});

export const generateProductImageUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await requireCatalogManager(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const setProductImage = mutation({
  args: {
    productId: v.id("products"),
    storageId: v.id("_storage"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    const { organizationId } = auth;
    const product = await ctx.db.get("products", args.productId);
    if (!product || product.organizationId !== organizationId) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    const metadata = await ctx.db.system.get("_storage", args.storageId);
    if (!metadata) throw new ConvexError("Billeduploaden blev ikke fundet");
    await claimStorageForOrganization(ctx, organizationId, args.storageId);
    await preserveStorageOwnership(ctx, organizationId, product.imageStorageId);
    const attachedProduct = await ctx.db
      .query("products")
      .withIndex("by_imageStorageId", (q) =>
        q.eq("imageStorageId", args.storageId),
      )
      .first();
    if (attachedProduct && attachedProduct._id !== product._id) {
      throw new ConvexError("Billeduploaden blev ikke fundet");
    }
    if (
      !metadata.contentType ||
      !ALLOWED_IMAGE_TYPES.has(metadata.contentType) ||
      metadata.size > MAX_IMAGE_SIZE
    ) {
      throw new ConvexError(
        "Brug et billede i JPEG-, PNG-, WebP- eller AVIF-format på højst 10 MB",
      );
    }

    await ctx.db.patch("products", product._id, {
      imageStorageId: args.storageId,
      updatedAt: Date.now(),
    });
    await bumpCatalogRevision(ctx, organizationId);
    await recordAudit(ctx, auth, {
      action: "catalog.productImageChanged",
      entityTable: "products",
      entityId: product._id,
      summary: `Billedet for ${product.name} blev ændret`,
    });
    return null;
  },
});

export const removeProductImage = mutation({
  args: { productId: v.id("products") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireCatalogManager(ctx);
    const { organizationId } = auth;
    const product = await ctx.db.get("products", args.productId);
    if (!product || product.organizationId !== organizationId) {
      throw new ConvexError("Produktet blev ikke fundet");
    }
    if (product.imageStorageId) {
      await preserveStorageOwnership(ctx, organizationId, product.imageStorageId);
      await ctx.db.patch("products", product._id, {
        imageStorageId: undefined,
        updatedAt: Date.now(),
      });
      await bumpCatalogRevision(ctx, organizationId);
      await recordAudit(ctx, auth, {
        action: "catalog.productImageRemoved",
        entityTable: "products",
        entityId: product._id,
        summary: `Billedet for ${product.name} blev fjernet`,
      });
    }
    return null;
  },
});
