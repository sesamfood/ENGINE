import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { getCurrentCount } from "./countWindow";
import { bumpCatalogRevision } from "./catalogRevision";

const MAX_PRODUCTS = 500;
const MAX_INGREDIENTS_PER_PRODUCT = 500;
const MAX_COUNT_ITEMS = 5000;

type LocationProductCtx = QueryCtx | MutationCtx;

export type LocationProductAccess =
  | { kind: "all"; unusedProductIds: ReadonlySet<Id<"products">> }
  | {
      kind: "selected";
      selectedProductIds: ReadonlySet<Id<"products">>;
      effectiveProductIds: ReadonlySet<Id<"products">>;
    };

type ProductListTable = "locationProducts" | "locationUnusedProducts";

async function listRows(
  ctx: LocationProductCtx,
  table: ProductListTable,
  organizationId: string,
  locationId: Id<"locations">,
) {
  const rows = await ctx.db
    .query(table)
    .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .take(MAX_PRODUCTS + 1);
  if (rows.length > MAX_PRODUCTS) {
    throw new ConvexError("Lokationen har for mange valgte produkter");
  }
  return rows;
}

async function selectedProductIds(
  ctx: LocationProductCtx,
  organizationId: string,
  locationId: Id<"locations">,
) {
  const rows = await listRows(
    ctx,
    "locationProducts",
    organizationId,
    locationId,
  );
  return rows.map((row) => row.productId);
}

export function locationHasProduct(
  access: LocationProductAccess,
  productId: Id<"products">,
) {
  return access.kind === "all"
    ? !access.unusedProductIds.has(productId)
    : access.effectiveProductIds.has(productId);
}

export async function getLocationProductAccess(
  ctx: LocationProductCtx,
  organizationId: string,
  locationId: Id<"locations">,
): Promise<LocationProductAccess> {
  const [selectedIds, unusedRows] = await Promise.all([
    selectedProductIds(ctx, organizationId, locationId),
    ctx.db
      .query("locationUnusedProducts")
      .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .take(MAX_PRODUCTS + 1),
  ]);
  if (selectedIds.length === 0) {
    if (unusedRows.length > MAX_PRODUCTS) {
      throw new ConvexError("Lokationen har for mange valgte produkter");
    }
    return {
      kind: "all",
      unusedProductIds: new Set(unusedRows.map((row) => row.productId)),
    };
  }

  const selected = new Set(selectedIds);
  const effective = new Set(selectedIds);
  let frontier: Id<"products">[] = [...selected];

  while (frontier.length > 0) {
    const ingredientBatches = await Promise.all(
      frontier.map((productId) =>
        ctx.db
          .query("productIngredients")
          .withIndex("by_organizationId_and_productId", (q) =>
            q.eq("organizationId", organizationId).eq("productId", productId),
          )
          .take(MAX_INGREDIENTS_PER_PRODUCT + 1),
      ),
    );
    const nextFrontier: Id<"products">[] = [];
    for (const ingredients of ingredientBatches) {
      if (ingredients.length > MAX_INGREDIENTS_PER_PRODUCT) {
        throw new ConvexError("Produktet har for mange ingredienser");
      }
      for (const ingredient of ingredients) {
        if (effective.has(ingredient.ingredientProductId)) continue;
        effective.add(ingredient.ingredientProductId);
        nextFrontier.push(ingredient.ingredientProductId);
        if (effective.size > MAX_PRODUCTS) {
          throw new ConvexError("Lokationens produktliste er for stor");
        }
      }
    }
    frontier = nextFrontier;
  }

  return {
    kind: "selected",
    selectedProductIds: selected,
    effectiveProductIds: effective,
  };
}

export async function requireLocationProduct(
  ctx: LocationProductCtx,
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
) {
  const [selectedIds, unused] = await Promise.all([
    selectedProductIds(ctx, organizationId, locationId),
    ctx.db
      .query("locationUnusedProducts")
      .withIndex("by_organizationId_and_locationId_and_productId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("productId", productId),
      )
      .first(),
  ]);
  if (selectedIds.length === 0) {
    if (unused) {
      throw new ConvexError("Produktet bruges ikke på den valgte lokation");
    }
    return;
  }
  const selected = new Set(selectedIds);
  if (selected.has(productId)) return;

  const visited = new Set<Id<"products">>([productId]);
  let frontier: Id<"products">[] = [productId];
  while (frontier.length > 0) {
    const referenceBatches = await Promise.all(
      frontier.map((ingredientProductId) =>
        ctx.db
          .query("productIngredients")
          .withIndex("by_organizationId_and_ingredientProductId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("ingredientProductId", ingredientProductId),
          )
          .take(MAX_PRODUCTS + 1),
      ),
    );
    const nextFrontier: Id<"products">[] = [];
    for (const references of referenceBatches) {
      if (references.length > MAX_PRODUCTS) {
        throw new ConvexError("Produktet bruges i for mange opskrifter");
      }
      for (const reference of references) {
        if (selected.has(reference.productId)) return;
        if (visited.has(reference.productId)) continue;
        visited.add(reference.productId);
        nextFrontier.push(reference.productId);
        if (visited.size > MAX_PRODUCTS) {
          throw new ConvexError("Produktets opskriftsgraf er for stor");
        }
      }
    }
    frontier = nextFrontier;
  }
  throw new ConvexError("Produktet bruges ikke på den valgte lokation");
}

// Without productIds every active Produkt is available except unusedProductIds.
// Returns whether anything changed.
export async function setLocationProducts(
  ctx: MutationCtx,
  organizationId: string,
  location: Doc<"locations">,
  {
    productIds,
    unusedProductIds,
  }: { productIds: Id<"products">[]; unusedProductIds: Id<"products">[] },
) {
  if (
    productIds.length > MAX_PRODUCTS ||
    unusedProductIds.length > MAX_PRODUCTS ||
    new Set(productIds).size !== productIds.length ||
    new Set(unusedProductIds).size !== unusedProductIds.length ||
    (productIds.length > 0 && unusedProductIds.length > 0)
  ) {
    throw new ConvexError("Produktvalget er ugyldigt");
  }

  const lists = [
    { table: "locationProducts" as const, productIds },
    { table: "locationUnusedProducts" as const, productIds: unusedProductIds },
  ];
  const changes = await Promise.all(
    lists.map(async (list) => {
      const current = await listRows(
        ctx,
        list.table,
        organizationId,
        location._id,
      );
      const currentIds = new Set(current.map((row) => row.productId));
      const nextIds = new Set(list.productIds);
      return {
        table: list.table,
        removed: current.filter((row) => !nextIds.has(row.productId)),
        added: list.productIds.filter((id) => !currentIds.has(id)),
      };
    }),
  );
  if (changes.every((change) => !change.removed.length && !change.added.length)) {
    return false;
  }

  const added = changes.flatMap((change) => change.added);
  const products = await Promise.all(
    added.map((productId) => ctx.db.get("products", productId)),
  );
  if (
    products.some(
      (product) =>
        !product ||
        product.organizationId !== organizationId ||
        product.status !== "active",
    )
  ) {
    throw new ConvexError("Et produkt blev ikke fundet");
  }

  for (const change of changes) {
    for (const row of change.removed) {
      await ctx.db.delete(change.table, row._id);
    }
    for (const productId of change.added) {
      await ctx.db.insert(change.table, {
        organizationId,
        locationId: location._id,
        productId,
      });
    }
  }

  // Counted lines must stay on the location; throwing rolls the writes back.
  const { count: currentCount } = await getCurrentCount(
    ctx,
    organizationId,
    location,
    Date.now(),
  );
  if (currentCount?.status === "open") {
    const countItems = await ctx.db
      .query("countItems")
      .withIndex("by_organizationId_and_countId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("countId", currentCount._id),
      )
      .take(MAX_COUNT_ITEMS + 1);
    if (countItems.length > MAX_COUNT_ITEMS) {
      throw new ConvexError("Count har for mange linjer");
    }
    if (countItems.length > 0) {
      const access = await getLocationProductAccess(
        ctx,
        organizationId,
        location._id,
      );
      if (countItems.some((item) => !locationHasProduct(access, item.productId))) {
        throw new ConvexError(
          "Et produkt, der er talt i den åbne Count, kan ikke fjernes fra lokationen",
        );
      }
    }
  }
  await bumpCatalogRevision(ctx, organizationId);
  return true;
}
