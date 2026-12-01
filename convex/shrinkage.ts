import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { requireLocationAccess, requirePermission } from "./lib/auth";
import { normalizeStock, toDefaultUnit } from "./lib/stock";

const MAX_COUNTS = 200;
// Convex arrays hold at most 8,192 values.
const MAX_ROWS = 8_000;
const MAX_RANGE_MS = 366 * 86_400_000;

// Svind is the stock before a Count minus the counted quantity. Rows only exist for
// products that were counted before, so a first Count never shows svind.
export const getOverview = query({
  args: { locationId: v.id("locations"), from: v.number(), to: v.number() },
  returns: v.object({
    counts: v.array(
      v.object({
        id: v.id("counts"),
        submittedAt: v.number(),
        submittedByName: v.union(v.string(), v.null()),
        adHoc: v.boolean(),
      }),
    ),
    rows: v.array(
      v.object({
        countId: v.id("counts"),
        productId: v.id("products"),
        sinceAt: v.number(),
        stockBefore: v.number(),
        sales: v.union(v.number(), v.null()),
        counted: v.number(),
      }),
    ),
    products: v.array(
      v.object({
        id: v.id("products"),
        name: v.string(),
        unitName: v.string(),
        categoryName: v.string(),
      }),
    ),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "count.shrinkage");
    requireLocationAccess(auth, args.locationId);
    if (!Number.isFinite(args.from) || !Number.isFinite(args.to) || args.from > args.to || args.to - args.from > MAX_RANGE_MS)
      throw new ConvexError("Perioden er ugyldig");
    const counts = await ctx.db
      .query("counts")
      .withIndex("by_organizationId_and_locationId_and_submittedAt", (q) =>
        q
          .eq("organizationId", auth.organizationId)
          .eq("locationId", args.locationId)
          .gte("submittedAt", args.from)
          .lte("submittedAt", args.to),
      )
      .order("desc")
      .take(MAX_COUNTS + 1);
    let truncated = counts.length > MAX_COUNTS;
    const includedCounts = [];
    const rows = [];
    const products = new Map<Id<"products">, Promise<{ id: Id<"products">; name: string; unitName: string; categoryName: string; unitId: Id<"units"> | null }>>();
    const categories = new Map<Id<"categories">, Promise<string>>();
    const factors = new Map<string, Promise<number | null>>();
    const loadProduct = (id: Id<"products">, snapshot: { name: string; unitName: string }) => {
      if (!products.has(id))
        products.set(id, (async () => {
          const product = await ctx.db.get("products", id);
          if (product?.organizationId !== auth.organizationId) return { id, ...snapshot, categoryName: "", unitId: null };
          if (!categories.has(product.categoryId))
            categories.set(product.categoryId, ctx.db.get("categories", product.categoryId).then((category) =>
              category?.organizationId === auth.organizationId ? category.name : ""));
          const [unit, categoryName] = await Promise.all([
            ctx.db.get("units", product.defaultUnitId),
            categories.get(product.categoryId)!,
          ]);
          return {
            id,
            name: product.name,
            unitName: unit?.organizationId === auth.organizationId ? unit.name : snapshot.unitName,
            categoryName,
            unitId: product.defaultUnitId,
          };
        })());
      return products.get(id)!;
    };
    for (const count of counts.slice(0, MAX_COUNTS)) {
      if (count.status !== "submitted" || count.submittedAt === undefined) continue;
      const items = await ctx.db
        .query("countReconciliationItems")
        .withIndex("by_organizationId_and_countId", (q) =>
          q.eq("organizationId", auth.organizationId).eq("countId", count._id),
        )
        .take(MAX_ROWS - rows.length + 1);
      // A location's first Count has nothing to compare against.
      if (items.length === 0) continue;
      if (rows.length + items.length > MAX_ROWS) {
        truncated = true;
        break;
      }
      includedCounts.push({
        id: count._id,
        submittedAt: count.submittedAt,
        submittedByName: count.submittedByName ?? null,
        adHoc: count.adHoc === true,
      });
      for (const item of items) {
        const product = await loadProduct(item.productId, { name: item.productName, unitName: item.defaultUnitName });
        // Rows saved before a default unit change are shown in the current unit.
        let factor: number | null = 1;
        if (product.unitId && item.defaultUnitId && item.defaultUnitId !== product.unitId) {
          const key = `${item.productId}:${item.defaultUnitId}`;
          if (!factors.has(key))
            factors.set(key, toDefaultUnit(ctx, auth.organizationId, item.productId, item.defaultUnitId, 1));
          factor = await factors.get(key)!;
        }
        if (factor === null) continue;
        // Stock before the Count already had the applied sales deducted.
        const sales = item.onlinePosStockAccounting ? (item.onlinePosAppliedSalesQuantity ?? 0) : null;
        rows.push({
          countId: count._id,
          productId: item.productId,
          sinceAt: item.expectedSinceAt,
          stockBefore: normalizeStock((item.expectedQuantity - (sales ?? 0)) * factor),
          sales: sales === null ? null : normalizeStock(sales * factor),
          counted: normalizeStock(item.countedQuantity * factor),
        });
      }
    }
    const productRows = (await Promise.all(products.values())).map((product) => ({
      id: product.id,
      name: product.name,
      unitName: product.unitName,
      categoryName: product.categoryName,
    }));
    return { counts: includedCounts, rows, products: productRows, truncated };
  },
});
