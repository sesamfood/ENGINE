import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { requireLocationAccess, requirePermission } from "./lib/auth";
import { normalizeStock, toDefaultUnit } from "./lib/stock";

const MAX_COUNTS = 200;
// Convex arrays hold at most 8,192 values.
const MAX_ROWS = 8_000;
const MAX_RANGE_MS = 366 * 86_400_000;
const MAX_MOVEMENTS = 10_000;
// Count and product reads leave room under Convex's per-query read limits.
const MAX_MOVEMENT_QUERIES = 1_000;

// Svind is the stock before a Count minus the counted quantity. Stock before is the
// previous Count plus every logged movement dated between the two Counts, so late and
// edited entries land in the period they belong to. Rows only exist for products that
// were counted before, so a first Count never shows svind.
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
    type LoadedProduct = { name: string; unitName: string | null; categoryName: string; unitId: Id<"units"> } | null;
    const products = new Map<Id<"products">, Promise<LoadedProduct>>();
    const categories = new Map<Id<"categories">, Promise<string>>();
    const factors = new Map<string, Promise<number | null>>();
    const loadProduct = (id: Id<"products">) => {
      if (!products.has(id))
        products.set(id, (async () => {
          const product = await ctx.db.get("products", id);
          if (product?.organizationId !== auth.organizationId) return null;
          if (!categories.has(product.categoryId))
            categories.set(product.categoryId, ctx.db.get("categories", product.categoryId).then((category) =>
              category?.organizationId === auth.organizationId ? category.name : ""));
          const [unit, categoryName] = await Promise.all([
            ctx.db.get("units", product.defaultUnitId),
            categories.get(product.categoryId)!,
          ]);
          return {
            name: product.name,
            unitName: unit?.organizationId === auth.organizationId ? unit.name : null,
            categoryName,
            unitId: product.defaultUnitId,
          };
        })());
      return products.get(id)!;
    };
    // Products shown in the report. Deleted products keep their Count snapshot name.
    const shown = new Map<Id<"products">, { id: Id<"products">; name: string; unitName: string; categoryName: string }>();
    const show = (id: Id<"products">, product: LoadedProduct, snapshot: { name: string; unitName: string }) => {
      if (!shown.has(id))
        shown.set(id, {
          id,
          name: product?.name ?? snapshot.name,
          unitName: product?.unitName ?? snapshot.unitName,
          categoryName: product?.categoryName ?? "",
        });
    };
    // Rows saved before a default unit change are shown in the current unit.
    const factorFor = async (productId: Id<"products">, unitId: Id<"units">) => {
      const product = await loadProduct(productId);
      if (!product) return null;
      if (unitId === product.unitId) return 1;
      const key = `${productId}:${unitId}`;
      if (!factors.has(key))
        factors.set(key, toDefaultUnit(ctx, auth.organizationId, productId, unitId, 1));
      return await factors.get(key)!;
    };

    // Cutover: the movement log starts empty. A product's svind at a Count comes from
    // the log when its previous Count was logged too (the count row has
    // previousCountAt). Otherwise the frozen countReconciliationItems row is used.
    type Included = {
      count: { id: Id<"counts">; submittedAt: number; submittedByName: string | null; adHoc: boolean };
      logged: Doc<"stockMovements">[];
      frozen: Doc<"countReconciliationItems">[];
    };
    const included: Included[] = [];
    let rowCount = 0;
    for (const count of counts.slice(0, MAX_COUNTS)) {
      if (count.status !== "submitted" || count.submittedAt === undefined) continue;
      const balances = (await ctx.db
        .query("stockMovements")
        .withIndex("by_organizationId_and_sourceId", (q) =>
          q.eq("organizationId", auth.organizationId).eq("sourceId", count._id),
        )
        .take(MAX_ROWS - rowCount + 1))
        .filter((row) => row.kind === "count" && row.locationId === args.locationId);
      const logged = balances.filter((row) => row.previousCountAt !== undefined);
      const loggedIds = new Set(logged.map((row) => row.productId));
      const frozen = logged.length === balances.length && balances.length > 0
        ? []
        : (await ctx.db
          .query("countReconciliationItems")
          .withIndex("by_organizationId_and_countId", (q) =>
            q.eq("organizationId", auth.organizationId).eq("countId", count._id),
          )
          .take(MAX_ROWS - rowCount + 1))
          .filter((item) => !loggedIds.has(item.productId));
      // A location's first Count has nothing to compare against.
      if (logged.length + frozen.length === 0) continue;
      if (balances.length > MAX_ROWS - rowCount || rowCount + logged.length + frozen.length > MAX_ROWS) {
        truncated = true;
        break;
      }
      rowCount += logged.length + frozen.length;
      included.push({
        count: {
          id: count._id,
          submittedAt: count.submittedAt,
          submittedByName: count.submittedByName ?? null,
          adHoc: count.adHoc === true,
        },
        logged,
        frozen,
      });
    }

    // Reads each product's movements newest first, only as far back as its oldest
    // window, so a rarely counted product only costs its own movements.
    const movementsByProduct = new Map<Id<"products">, Doc<"stockMovements">[]>();
    const loadedFrom = new Map<Id<"products">, number>();
    let movementsRead = 0;
    let movementQueries = 0;
    const loadMovements = async (productId: Id<"products">, from: number, to: number) => {
      const upper = Math.min(to, loadedFrom.get(productId) ?? Infinity);
      if (from >= upper) return true;
      if (++movementQueries > MAX_MOVEMENT_QUERIES) return false;
      const page = await ctx.db
        .query("stockMovements")
        .withIndex("by_org_location_product_occurredAt", (q) =>
          q
            .eq("organizationId", auth.organizationId)
            .eq("locationId", args.locationId)
            .eq("productId", productId)
            .gte("occurredAt", from)
            .lt("occurredAt", upper),
        )
        .take(MAX_MOVEMENTS - movementsRead + 1);
      movementsRead += page.length;
      if (movementsRead > MAX_MOVEMENTS) return false;
      loadedFrom.set(productId, from);
      movementsByProduct.set(productId, [...(movementsByProduct.get(productId) ?? []), ...page]);
      return true;
    };

    const includedCounts = [];
    const rows = [];
    for (const { count, logged, frozen } of included) {
      let loaded = true;
      for (const balance of logged) {
        if (!(await loadMovements(balance.productId, balance.previousCountAt!, balance.occurredAt))) {
          loaded = false;
          break;
        }
      }
      if (!loaded) {
        truncated = true;
        break;
      }
      includedCounts.push(count);
      for (const balance of logged) {
        const balanceFactor = await factorFor(balance.productId, balance.unitId);
        if (balanceFactor === null) continue;
        const since = balance.previousCountAt!;
        let movements = 0;
        let sales = 0;
        let hasSales = false;
        let convertible = true;
        for (const movement of movementsByProduct.get(balance.productId) ?? []) {
          // A correction is not a real movement, so it shows up as svind instead of hiding it.
          if (movement.kind === "count" || movement.kind === "correction") continue;
          if (movement.occurredAt < since || movement.occurredAt >= balance.occurredAt) continue;
          const factor = await factorFor(movement.productId, movement.unitId);
          if (factor === null) {
            convertible = false;
            break;
          }
          movements += movement.quantity * factor;
          if (movement.kind === "sale") {
            sales -= movement.quantity * factor;
            hasSales = true;
          }
        }
        if (!convertible) continue;
        show(balance.productId, await loadProduct(balance.productId), { name: "", unitName: "" });
        rows.push({
          countId: count.id,
          productId: balance.productId,
          sinceAt: since,
          stockBefore: normalizeStock(balance.previousCountQuantity! * balanceFactor + movements),
          sales: balance.salesDeducted || hasSales ? normalizeStock(sales) : null,
          counted: normalizeStock(balance.quantity * balanceFactor),
        });
      }
      for (const item of frozen) {
        const product = await loadProduct(item.productId);
        const factor = product && item.defaultUnitId ? await factorFor(item.productId, item.defaultUnitId) : 1;
        if (factor === null) continue;
        show(item.productId, product, { name: item.productName, unitName: item.defaultUnitName });
        // Stock before the Count already had the applied sales deducted.
        const sales = item.onlinePosStockAccounting ? (item.onlinePosAppliedSalesQuantity ?? 0) : null;
        rows.push({
          countId: count.id,
          productId: item.productId,
          sinceAt: item.expectedSinceAt,
          stockBefore: normalizeStock((item.expectedQuantity - (sales ?? 0)) * factor),
          sales: sales === null ? null : normalizeStock(sales * factor),
          counted: normalizeStock(item.countedQuantity * factor),
        });
      }
    }
    return { counts: includedCounts, rows, products: [...shown.values()], truncated };
  },
});
