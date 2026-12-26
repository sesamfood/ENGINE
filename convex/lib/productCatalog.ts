import type { PaginationOptions } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  buildCategoryHierarchy,
  MAX_CATEGORIES_PER_ORGANIZATION,
} from "./categoryHierarchy";
import { getLocationProductAccess } from "./locationProducts";
import {
  getProductCategoryIds,
  getProductsCategoryIds,
} from "./productCategories";
import { MAX_PRODUCT_UNITS, productUnitsByProduct } from "./rowsByProduct";

const MAX_PRODUCTS = 500;
const MAX_COMPLETE_UNITS = 200;
// Forms wait for the whole catalog, so most catalogs should fit on one page.
const MAX_CATALOG_PAGE_SIZE = 250;
const MAX_FALLBACK_PAGE_SIZE = 50;
const MAX_CATALOG_PAGE_BYTES = 512 * 1024;
// Order suggestions read three months of history, one page after the other.
export const HISTORY_PAGE = { size: 1000, bytes: 2 * 1024 * 1024 };

export const activeProductSearchOptionValidator = v.object({
  id: v.id("products"),
  name: v.string(),
  categoryIds: v.array(v.id("categories")),
  categoryPath: v.string(),
});

const activeProductCategoryValidator = v.object({
  id: v.id("categories"),
  name: v.string(),
  path: v.string(),
  parentCategoryId: v.union(v.id("categories"), v.null()),
});

export const activeProductCatalogValidator = v.object({
  id: v.id("products"),
  name: v.string(),
  category: activeProductCategoryValidator,
  categories: v.array(activeProductCategoryValidator),
  imageUrl: v.union(v.string(), v.null()),
  defaultUnitId: v.id("units"),
  // Set for temperature tracked Produkter.
  maxTemperatureCelsius: v.optional(v.number()),
  units: v.array(
    v.object({
      id: v.id("units"),
      name: v.string(),
      pluralName: v.optional(v.string()),
      factorToDefault: v.number(),
      // Set when the unit is an active container.
      container: v.optional(
        v.object({
          id: v.id("containers"),
          name: v.string(),
          weightGrams: v.number(),
        }),
      ),
    }),
  ),
});

export type ActiveProductCatalogItem = Infer<typeof activeProductCatalogValidator>;

export function catalogPaginationOptions(
  options: PaginationOptions,
  maximumPageSize = MAX_CATALOG_PAGE_SIZE,
  maximumBytesRead = MAX_CATALOG_PAGE_BYTES,
) {
  const limit = Math.max(MAX_CATALOG_PAGE_SIZE, maximumPageSize);
  if (
    !Number.isInteger(options.numItems) ||
    options.numItems < 1 ||
    options.numItems > limit
  ) {
    throw new ConvexError(`Vælg mellem 1 og ${limit} produkter pr. side`);
  }
  const numItems = Math.min(options.numItems, maximumPageSize);
  return {
    ...options,
    numItems,
    // Clients load a page a second time in halves when it comes near these
    // limits, so a full page must stay well below them.
    maximumRowsRead: numItems * 2,
    maximumBytesRead,
  };
}
export async function paginateActiveProducts(
  ctx: QueryCtx,
  organizationId: string,
  paginationOpts: PaginationOptions,
  locationId?: Id<"locations">,
  knownAccess?: Awaited<ReturnType<typeof getLocationProductAccess>>,
) {
  const access = knownAccess ?? (locationId
    ? await getLocationProductAccess(ctx, organizationId, locationId)
    : { kind: "all" as const, unusedProductIds: new Set<Id<"products">>() });
  const products = ctx.db
    .query("products")
    .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
      q.eq("organizationId", organizationId).eq("status", "active"),
    );
  const eligible = access.kind === "all"
    ? access.unusedProductIds.size === 0
      ? products
      : products.filter((q) =>
          q.and(
            ...[...access.unusedProductIds].map((id) =>
              q.neq(q.field("_id"), id),
            ),
          ),
        )
    : products.filter((q) =>
        q.or(
          ...[...access.effectiveProductIds].map((id) =>
            q.eq(q.field("_id"), id),
          ),
        ),
      );
  return await eligible.paginate(catalogPaginationOptions(paginationOpts));
}

export async function listActiveProductPage(
  ctx: QueryCtx,
  organizationId: string,
  paginationOpts: PaginationOptions,
  locationId?: Id<"locations">,
  options?: { includeContainers?: boolean },
) {
  const [completeUnits, access] = await Promise.all([
    ctx.db
      .query("units")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_COMPLETE_UNITS + 1),
    locationId
      ? getLocationProductAccess(ctx, organizationId, locationId)
      : undefined,
  ]);
  const maximumPageSize =
    completeUnits.length <= MAX_COMPLETE_UNITS
      ? MAX_CATALOG_PAGE_SIZE
      : MAX_FALLBACK_PAGE_SIZE;
  const result = await paginateActiveProducts(
    ctx,
    organizationId,
    {
      ...paginationOpts,
      numItems: Math.min(paginationOpts.numItems, maximumPageSize),
    },
    locationId,
    access,
  );
  return {
    ...result,
    page: await hydrateActiveProductCatalog(
      ctx,
      organizationId,
      result.page,
      completeUnits.length <= MAX_COMPLETE_UNITS ? completeUnits : undefined,
      options,
    ),
  };
}

export async function listActiveProductSearchOptionsPage(
  ctx: QueryCtx,
  organizationId: string,
  paginationOpts: PaginationOptions,
) {
  const [result, categories] = await Promise.all([
    ctx.db
      .query("products")
      .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId).eq("status", "active"),
      )
      .paginate(catalogPaginationOptions(paginationOpts)),
    ctx.db
      .query("categories")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_CATEGORIES_PER_ORGANIZATION + 1),
  ]);
  const hierarchy = buildCategoryHierarchy(categories, organizationId);
  const paths = new Map(hierarchy.map((category) => [category.id, category.path]));
  const productCategoryIds = await getProductsCategoryIds(
    ctx,
    organizationId,
    result.page,
  );
  return {
    ...result,
    page: result.page.map((product, index) => ({
      id: product._id,
      name: product.name,
      categoryIds: productCategoryIds[index],
      categoryPath: productCategoryIds[index]
        .flatMap((id) => paths.get(id) ?? [])
        .join(" · "),
    })),
  };
}

export async function listActiveProductSearchOptions(
  ctx: QueryCtx,
  organizationId: string,
): Promise<
  Array<{
    id: Id<"products">;
    name: string;
    categoryIds: Id<"categories">[];
    categoryPath: string;
  }>
> {
  const [products, categories] = await Promise.all([
    ctx.db
      .query("products")
      .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId).eq("status", "active"),
      )
      .take(MAX_PRODUCTS + 1),
    ctx.db
      .query("categories")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_CATEGORIES_PER_ORGANIZATION + 1),
  ]);
  if (products.length > MAX_PRODUCTS) {
    throw new ConvexError(
      "Der er over 500 produkter. Arkivér produkter, du ikke bruger, eller kontakt en bruger med rollen Administrator",
    );
  }
  const hierarchy = buildCategoryHierarchy(categories, organizationId);
  const categoriesById = new Map(
    hierarchy.map((category) => [category.id, category]),
  );

  return await Promise.all(
    products.map(async (product) => {
      const category = categoriesById.get(product.categoryId);
      if (!category) {
        throw new ConvexError("Produktets kategori blev ikke fundet");
      }
      const categoryIds = await getProductCategoryIds(ctx, product);
      return {
        id: product._id,
        name: product.name,
        categoryIds,
        categoryPath: categoryIds
          .flatMap((categoryId) => {
            const item = categoriesById.get(categoryId);
            return item ? [item.path] : [];
          })
          .join(" · "),
      };
    }),
  );
}

export async function listActiveProductCatalog(
  ctx: QueryCtx,
  organizationId: string,
): Promise<ActiveProductCatalogItem[]> {
  return await hydrateActiveProductCatalog(
    ctx,
    organizationId,
    await loadActiveProducts(ctx, organizationId),
  );
}

async function loadActiveProducts(ctx: QueryCtx, organizationId: string) {
  const products = await ctx.db
    .query("products")
    .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
      q.eq("organizationId", organizationId).eq("status", "active"),
    )
    .take(MAX_PRODUCTS + 1);
  if (products.length > MAX_PRODUCTS) {
    throw new ConvexError(
      "Der er over 500 produkter. Arkivér produkter, du ikke bruger, eller kontakt en bruger med rollen Administrator",
    );
  }
  return products;
}

async function hydrateActiveProductCatalog(
  ctx: QueryCtx,
  organizationId: string,
  products: Doc<"products">[],
  knownUnits?: Doc<"units">[],
  options?: { includeContainers?: boolean },
): Promise<ActiveProductCatalogItem[]> {
  if (products.length === 0) return [];
  const [categories, productUnits, productCategoryIds] = await Promise.all([
    ctx.db
      .query("categories")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_CATEGORIES_PER_ORGANIZATION + 1),
    productUnitsByProduct(ctx, organizationId, products),
    getProductsCategoryIds(ctx, organizationId, products),
  ]);
  if (productUnits.some((rows) => rows.length > MAX_PRODUCT_UNITS)) {
    throw new ConvexError("Produktet har for mange enheder");
  }
  const hierarchy = buildCategoryHierarchy(categories, organizationId);
  const categoriesById = new Map(
    hierarchy.map((category) => [category.id, category]),
  );

  const unitIds = [
    ...new Set(productUnits.flatMap((rows) => rows.map((row) => row.unitId))),
  ];
  const includeContainers = options?.includeContainers ?? true;
  const containerIds = includeContainers
    ? [
        ...new Set(
          productUnits.flatMap((rows) =>
            rows.flatMap((row) => (row.containerId ? [row.containerId] : [])),
          ),
        ),
      ]
    : [];
  const [units, imageUrls, containers] = await Promise.all([
    knownUnits ?? Promise.all(unitIds.map((unitId) => ctx.db.get("units", unitId))),
    Promise.all(
      products.map((product) =>
        product.imageStorageId
          ? ctx.storage.getUrl(product.imageStorageId)
          : null,
      ),
    ),
    containerIds.length
      ? Promise.all(
          containerIds.map((containerId) => ctx.db.get("containers", containerId)),
        )
      : [],
  ]);
  const containersById = new Map(
    containers.flatMap((container) =>
      container?.organizationId === organizationId &&
      container.status === "active"
        ? [[container._id, container] as const]
        : [],
    ),
  );
  const unitsById = new Map(
    units.flatMap((unit) =>
      unit?.organizationId === organizationId
        ? [[unit._id, unit] as const]
        : [],
    ),
  );

  return products.map((product, index) => {
    const category = categoriesById.get(product.categoryId);
    if (!category) {
      throw new ConvexError("Produktets kategori blev ikke fundet");
    }
    const productCategories = productCategoryIds[index].flatMap(
      (categoryId) => {
        const item = categoriesById.get(categoryId);
        return item ? [item] : [];
      },
    );
    return {
      id: product._id,
      name: product.name,
      category: {
        id: category.id,
        name: category.name,
        path: category.path,
        parentCategoryId: category.parentCategoryId,
      },
      categories: productCategories.map((item) => ({
        id: item.id,
        name: item.name,
        path: item.path,
        parentCategoryId: item.parentCategoryId,
      })),
      imageUrl: imageUrls[index],
      defaultUnitId: product.defaultUnitId,
      maxTemperatureCelsius: product.maxTemperatureCelsius,
      units: productUnits[index].flatMap((row) => {
        const unit = unitsById.get(row.unitId);
        const container = row.containerId
          ? containersById.get(row.containerId)
          : undefined;
        return unit
          ? [
              {
                id: unit._id,
                name: unit.name,
                pluralName: unit.pluralName,
                factorToDefault: row.factorToDefault,
                ...(container
                  ? {
                      container: {
                        id: container._id,
                        name: container.name,
                        weightGrams: container.weightGrams,
                      },
                    }
                  : {}),
              },
            ]
          : [];
      }),
    };
  });
}

export async function listLocationActiveProductCatalog(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  excludedProductIds?: ReadonlySet<Id<"products">>,
) {
  const access = await getLocationProductAccess(ctx, organizationId, locationId);
  if (access.kind === "all") {
    const products = (await loadActiveProducts(ctx, organizationId)).filter(
      (product) =>
        !access.unusedProductIds.has(product._id) &&
        !excludedProductIds?.has(product._id),
    );
    return await hydrateActiveProductCatalog(ctx, organizationId, products);
  }
  const products = (
    await Promise.all(
      [...access.effectiveProductIds]
        .filter((productId) => !excludedProductIds?.has(productId))
        .map((productId) => ctx.db.get("products", productId)),
    )
  )
    .filter(
      (product): product is Doc<"products"> =>
        product !== null &&
        product.organizationId === organizationId &&
        product.status === "active",
    )
    .sort((left, right) =>
      left.normalizedName < right.normalizedName
        ? -1
        : left.normalizedName > right.normalizedName
          ? 1
          : left._creationTime - right._creationTime,
    );
  return await hydrateActiveProductCatalog(ctx, organizationId, products);
}
