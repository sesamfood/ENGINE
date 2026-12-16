import { v } from "convex/values";
import { planWeekdays, weekdayOnOrAfter } from "../../lib/prep-days";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  manualReceiptLines,
  receiptLineValidator,
  transferLines,
} from "./receiptLines";

const MAX_PACKINGS = 2000;

// Tells whether someone changed the quantities of an order: while loading it
// for an open internal order, and when sending or receiving it afterwards.
// One reader per query, so orders for the same delivery share their packings.
export function orderChangeReader(ctx: QueryCtx) {
  const suppliers = new Map<string, Promise<Doc<"internalSuppliers"> | null>>();
  const packings = new Map<string, Promise<Doc<"prepPlanPackings">[]>>();

  async function changedWhileLoading(order: Doc<"orders">) {
    const { organizationId, fulfillingLocationId, planDate } = order;
    if (!fulfillingLocationId || !planDate) return false;
    let supplier = suppliers.get(fulfillingLocationId);
    if (!supplier) {
      supplier = ctx.db
        .query("internalSuppliers")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", fulfillingLocationId),
        )
        .unique();
      suppliers.set(fulfillingLocationId, supplier);
    }
    const deliveryDate = weekdayOnOrAfter(
      planDate,
      planWeekdays(await supplier).deliveryWeekdays,
    );
    const key = `${fulfillingLocationId}:${deliveryDate}`;
    let rows = packings.get(key);
    if (!rows) {
      rows = ctx.db
        .query("prepPlanPackings")
        .withIndex("by_organizationId_and_locationId_and_planDate", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", fulfillingLocationId)
            .eq("planDate", deliveryDate),
        )
        .take(MAX_PACKINGS);
      packings.set(key, rows);
    }
    // Editing the order reopens what was packed before the edit.
    const changed = (await rows).filter(
      (row) =>
        row.deliveryLocationId === order.locationId &&
        row.packedQuantity !== undefined &&
        row.packedAt > (order.editedAt ?? order.createdAt),
    );
    if (!changed.length) return false;
    const lines = await ctx.db
      .query("orderLines")
      .withIndex("by_organizationId_and_orderId", (q) =>
        q.eq("organizationId", organizationId).eq("orderId", order._id),
      )
      .take(200);
    return lines.some((line) =>
      changed.some((row) => row.productId === line.productId),
    );
  }

  return async (order: Doc<"orders">) => {
    if (order.fulfillmentStatus === "open") return changedWhileLoading(order);
    if (order.transferId) {
      const transfer = await ctx.db.get("transfers", order.transferId);
      return (
        transfer?.sentQuantityChanged === true ||
        transfer?.receivedQuantityChanged === true
      );
    }
    if (order.manualGoodsReceiptId) {
      const receipt = await ctx.db.get(
        "manualGoodsReceipts",
        order.manualGoodsReceiptId,
      );
      return receipt?.quantityChanged === true;
    }
    return false;
  };
}

export const orderDeliveryValidator = v.union(
  v.object({
    quantityChanged: v.boolean(),
    received: v.boolean(),
    // Null without a receipt, and for receipts from before approval existed.
    approvalStatus: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.null(),
    ),
    lines: v.array(receiptLineValidator),
  }),
  v.null(),
);

export async function orderDelivery(ctx: QueryCtx, order: Doc<"orders">) {
  if (order.transferId) {
    const transfer = await ctx.db.get("transfers", order.transferId);
    if (!transfer) return null;
    const [lines, approval] = await Promise.all([
      transferLines(ctx, transfer),
      ctx.db
        .query("receiptApprovals")
        .withIndex("by_transferId", (q) => q.eq("transferId", transfer._id))
        .unique(),
    ]);
    return {
      quantityChanged:
        transfer.sentQuantityChanged === true ||
        transfer.receivedQuantityChanged === true,
      received: transfer.receiptStatus === "registered",
      approvalStatus: approval?.status ?? null,
      lines,
    };
  }
  const receiptId = order.manualGoodsReceiptId;
  const receipt = receiptId
    ? await ctx.db.get("manualGoodsReceipts", receiptId)
    : null;
  if (!receipt) return null;
  const [lines, approval] = await Promise.all([
    manualReceiptLines(ctx, receipt),
    ctx.db
      .query("receiptApprovals")
      .withIndex("by_manualGoodsReceiptId", (q) =>
        q.eq("manualGoodsReceiptId", receipt._id),
      )
      .unique(),
  ]);
  return {
    quantityChanged: receipt.quantityChanged === true,
    received: true,
    approvalStatus: approval?.status ?? null,
    lines,
  };
}
