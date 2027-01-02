import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { normalizeStock, toDefaultUnit } from "./stock";

const MAX_LINES = 500;

// What was ordered, sent and received of one Produkt in one unit.
export const receiptLineValidator = v.object({
  key: v.string(),
  productName: v.string(),
  imageUrl: v.union(v.string(), v.null()),
  unitName: v.string(),
  // Null without an order to compare with.
  orderedQuantity: v.union(v.number(), v.null()),
  // Null for a manual goods receipt, which has no sender.
  sentQuantity: v.union(v.number(), v.null()),
  // Null until the goods are received.
  receivedQuantity: v.union(v.number(), v.null()),
  receivedUnitName: v.string(),
  sentTemperatureCelsius: v.union(v.number(), v.null()),
  receivedTemperatureCelsius: v.union(v.number(), v.null()),
  maxTemperatureCelsius: v.union(v.number(), v.null()),
  quantityChanged: v.boolean(),
});

export type ReceiptLine = Infer<typeof receiptLineValidator>;

type LineWithProduct = Omit<ReceiptLine, "imageUrl"> & {
  productId: Id<"products">;
};

// Adds each Produkt's picture, loading every Produkt once.
async function withImages(
  ctx: QueryCtx,
  organizationId: string,
  lines: LineWithProduct[],
): Promise<ReceiptLine[]> {
  const imageUrls = new Map<Id<"products">, Promise<string | null>>();
  for (const { productId } of lines) {
    if (imageUrls.has(productId)) continue;
    imageUrls.set(
      productId,
      ctx.db
        .get("products", productId)
        .then((product) =>
          product?.organizationId === organizationId && product.imageStorageId
            ? ctx.storage.getUrl(product.imageStorageId)
            : null,
        ),
    );
  }
  return Promise.all(
    lines.map(async ({ productId, ...line }) => ({
      ...line,
      imageUrl: await imageUrls.get(productId)!,
    })),
  );
}

async function loadOrderLines(
  ctx: QueryCtx,
  organizationId: string,
  orderId: Id<"orders">,
) {
  const lines = await ctx.db
    .query("orderLines")
    .withIndex("by_organizationId_and_orderId", (q) =>
      q.eq("organizationId", organizationId).eq("orderId", orderId),
    )
    .take(MAX_LINES);
  // Supplier items without a Produkt can't be received, so they don't count as missing.
  return lines.flatMap(({ productId, ...line }) =>
    productId ? [{ ...line, productId }] : [],
  );
}

// Finds the ordered quantity behind each delivered line, in that line's unit.
export async function compareWithOrder(
  ctx: QueryCtx,
  organizationId: string,
  orderId: Id<"orders">,
  items: readonly {
    productId: Id<"products">;
    unitId: Id<"units">;
    unitName: string;
    quantity: number;
    factorToDefault?: number;
  }[],
) {
  const ordered = items.map(() => 0);
  let changed = false;
  for (const line of await loadOrderLines(ctx, organizationId, orderId)) {
    const ofProduct = items.flatMap((item, index) =>
      item.productId === line.productId ? [index] : [],
    );
    const sameUnit = ofProduct.find(
      (index) =>
        items[index].unitId === line.unitId ||
        items[index].unitName === line.unitName,
    );
    if (sameUnit !== undefined) {
      ordered[sameUnit] += line.quantity;
      continue;
    }
    // Delivered in another unit than it was ordered in.
    const index = ofProduct[0];
    const factor = items[index]?.factorToDefault;
    const inDefault =
      factor && line.unitId
        ? await toDefaultUnit(
            ctx,
            organizationId,
            line.productId,
            line.unitId,
            line.quantity,
          )
        : null;
    if (inDefault === null || !factor) changed = true;
    else ordered[index] += inDefault / factor;
  }
  const orderedQuantities = ordered.map(normalizeStock);
  return {
    orderedQuantities,
    changed:
      changed ||
      items.some(
        (item, index) =>
          normalizeStock(item.quantity) !== orderedQuantities[index],
      ),
  };
}

// Ordered Produkter that were left out entirely, so the change can be explained.
async function missingLines(
  ctx: QueryCtx,
  organizationId: string,
  orderId: Id<"orders">,
  items: readonly { productId: Id<"products"> }[],
  sentQuantity: number | null,
  received: boolean,
): Promise<LineWithProduct[]> {
  const productIds = new Set(items.map((item) => item.productId));
  return (await loadOrderLines(ctx, organizationId, orderId))
    .filter((line) => !productIds.has(line.productId))
    .map((line) => ({
      key: line._id,
      productId: line.productId,
      productName: line.productName,
      unitName: line.unitName,
      orderedQuantity: line.quantity,
      sentQuantity,
      receivedQuantity: received ? 0 : null,
      receivedUnitName: line.unitName,
      sentTemperatureCelsius: null,
      receivedTemperatureCelsius: null,
      maxTemperatureCelsius: null,
      quantityChanged: true,
    }));
}

export function receivedDiffers(
  item: Pick<
    Doc<"transferItems">,
    | "quantity"
    | "factorToDefault"
    | "receivedQuantity"
    | "receivedFactorToDefault"
    | "addedAtReceipt"
  >,
) {
  if (item.receivedQuantity === undefined) return false;
  const factor = item.factorToDefault ?? 1;
  return (
    item.addedAtReceipt === true ||
    normalizeStock(
      item.receivedQuantity * (item.receivedFactorToDefault ?? factor),
    ) !== normalizeStock(item.quantity * factor)
  );
}

export async function transferLines(
  ctx: QueryCtx,
  transfer: Doc<"transfers">,
): Promise<ReceiptLine[]> {
  const items = await ctx.db
    .query("transferItems")
    .withIndex("by_organizationId_and_transferId", (q) =>
      q
        .eq("organizationId", transfer.organizationId)
        .eq("transferId", transfer._id),
    )
    .take(MAX_LINES);
  const lines = items.map((item) => ({
    key: item._id as string,
    productId: item.productId,
    productName: item.productName,
    unitName: item.unitName,
    orderedQuantity:
      item.orderedQuantity ??
      (item.addedAtReceipt && transfer.orderId ? 0 : null),
    sentQuantity: item.addedAtReceipt ? 0 : item.quantity,
    receivedQuantity: item.receivedQuantity ?? null,
    receivedUnitName: item.receivedUnitName ?? item.unitName,
    sentTemperatureCelsius: item.temperatureCelsius ?? null,
    receivedTemperatureCelsius: item.receivedTemperatureCelsius ?? null,
    maxTemperatureCelsius: item.maxTemperatureCelsius ?? null,
    quantityChanged:
      receivedDiffers(item) ||
      (item.orderedQuantity !== undefined &&
        item.orderedQuantity !== normalizeStock(item.quantity)),
  }));
  return withImages(
    ctx,
    transfer.organizationId,
    transfer.orderId && transfer.sentQuantityChanged
      ? [
          ...lines,
          ...(await missingLines(
            ctx,
            transfer.organizationId,
            transfer.orderId,
            items,
            0,
            transfer.receiptStatus === "registered",
          )),
        ]
      : lines,
  );
}

export async function manualReceiptLines(
  ctx: QueryCtx,
  receipt: Doc<"manualGoodsReceipts">,
): Promise<ReceiptLine[]> {
  const items = await ctx.db
    .query("manualGoodsReceiptItems")
    .withIndex("by_organizationId_and_manualGoodsReceiptId", (q) =>
      q
        .eq("organizationId", receipt.organizationId)
        .eq("manualGoodsReceiptId", receipt._id),
    )
    .take(MAX_LINES);
  const lines = items.map((item) => ({
    key: item._id as string,
    productId: item.productId,
    productName: item.productName,
    unitName: item.unitName,
    orderedQuantity: item.orderedQuantity ?? null,
    sentQuantity: null,
    receivedQuantity: item.quantity,
    receivedUnitName: item.unitName,
    sentTemperatureCelsius: null,
    receivedTemperatureCelsius: null,
    maxTemperatureCelsius: null,
    quantityChanged:
      item.orderedQuantity !== undefined &&
      item.orderedQuantity !== item.quantity,
  }));
  return withImages(
    ctx,
    receipt.organizationId,
    receipt.orderId && receipt.quantityChanged
      ? [
          ...lines,
          ...(await missingLines(
            ctx,
            receipt.organizationId,
            receipt.orderId,
            items,
            null,
            true,
          )),
        ]
      : lines,
  );
}
