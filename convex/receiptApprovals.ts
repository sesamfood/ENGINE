import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { addDays, inclusiveDateRangeDays, zonedStart } from "../lib/date";
import { recordAudit } from "./lib/audit";
import {
  requireFoodSafetyViewer,
  requireGoodsReceiptApprover,
  requireHumanPrincipal,
  requireLocationAccess,
  resolveLocationFilter,
} from "./lib/auth";
import {
  manualReceiptLines,
  receiptLineValidator,
  transferLines,
} from "./lib/receiptLines";
import { resolveTimeZone } from "./lib/timeZone";

const MAX_SUMMARY_ROWS = 500;
const MAX_PENDING_RECEIPTS = 25;
const MAX_TRACEABILITY_PAGE = 25;
const MAX_TRACEABILITY_DAYS = 366;

const receiptValidator = v.object({
  id: v.id("receiptApprovals"),
  kind: v.union(v.literal("transfer"), v.literal("manual")),
  receivedAt: v.number(),
  receivedByName: v.string(),
  receiptComment: v.union(v.string(), v.null()),
  // The sending location or the supplier. Null when a manual receipt has no order.
  fromName: v.union(v.string(), v.null()),
  toLocationName: v.string(),
  // Null for manual goods receipts.
  sentAt: v.union(v.number(), v.null()),
  sentByName: v.union(v.string(), v.null()),
  sentComment: v.union(v.string(), v.null()),
  quantityChanged: v.boolean(),
  approved: v.boolean(),
  // Null for receipts approved by the backfill of pre-approval history.
  approvedAt: v.union(v.number(), v.null()),
  approvedByName: v.union(v.string(), v.null()),
  lines: v.array(receiptLineValidator),
});

async function locationName(ctx: QueryCtx, locationId: Id<"locations">) {
  return (await ctx.db.get("locations", locationId))?.name ?? "Ukendt lokation";
}

async function hydrate(ctx: QueryCtx, approval: Doc<"receiptApprovals">) {
  const shared = {
    id: approval._id,
    receivedAt: approval.receivedAt,
    approved: approval.status === "approved",
    approvedAt: approval.approvedAt ?? null,
    approvedByName: approval.approvedByName ?? null,
  };
  const [transfer, receipt, toLocationName] = await Promise.all([
    approval.transferId ? ctx.db.get("transfers", approval.transferId) : null,
    approval.manualGoodsReceiptId
      ? ctx.db.get("manualGoodsReceipts", approval.manualGoodsReceiptId)
      : null,
    locationName(ctx, approval.locationId),
  ]);
  if (transfer) {
    const [fromName, lines] = await Promise.all([
      locationName(ctx, transfer.fromLocationId),
      transferLines(ctx, transfer),
    ]);
    return {
      ...shared,
      kind: "transfer" as const,
      receivedByName: transfer.receiptRegisteredByName ?? "Ukendt bruger",
      receiptComment: transfer.receiptComment ?? null,
      fromName,
      toLocationName,
      sentAt: transfer.transferredAt,
      sentByName: transfer.responsibleName,
      sentComment: transfer.comment ?? null,
      quantityChanged:
        transfer.sentQuantityChanged === true ||
        transfer.receivedQuantityChanged === true,
      lines,
    };
  }
  if (receipt) {
    const [order, lines] = await Promise.all([
      receipt.orderId ? ctx.db.get("orders", receipt.orderId) : null,
      manualReceiptLines(ctx, receipt),
    ]);
    return {
      ...shared,
      kind: "manual" as const,
      receivedByName: receipt.registeredByName,
      receiptComment: receipt.comment ?? null,
      fromName: order?.supplierName ?? null,
      toLocationName,
      sentAt: null,
      sentByName: null,
      sentComment: null,
      quantityChanged: receipt.quantityChanged === true,
      lines,
    };
  }
  return null;
}

async function hydrateAll(ctx: QueryCtx, rows: Doc<"receiptApprovals">[]) {
  return (await Promise.all(rows.map((row) => hydrate(ctx, row)))).filter(
    (row) => row !== null,
  );
}

// How many receipts wait for the caller's approval at each location.
export const getSummary = query({
  args: {},
  returns: v.array(
    v.object({
      locationId: v.id("locations"),
      locationName: v.string(),
      count: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const auth = await requireGoodsReceiptApprover(ctx);
    const filter = resolveLocationFilter(auth);
    const pending = (locationId?: Id<"locations">) =>
      ctx.db
        .query("receiptApprovals")
        .withIndex(
          "by_organizationId_and_status_and_locationId_and_receivedAt",
          (q) => {
            const byStatus = q
              .eq("organizationId", auth.organizationId)
              .eq("status", "pending");
            return locationId
              ? byStatus.eq("locationId", locationId)
              : byStatus;
          },
        )
        .take(MAX_SUMMARY_ROWS);
    const rows =
      filter === "all"
        ? await pending()
        : (
            await Promise.all(
              ("locationId" in filter
                ? [filter.locationId]
                : filter.locationIds
              ).map((locationId) => pending(locationId)),
            )
          ).flat();
    const counts = new Map<Id<"locations">, number>();
    for (const row of rows) {
      counts.set(row.locationId, (counts.get(row.locationId) ?? 0) + 1);
    }
    const summary = await Promise.all(
      [...counts].map(async ([locationId, count]) => ({
        locationId,
        locationName: await locationName(ctx, locationId),
        count,
      })),
    );
    return summary.sort((a, b) =>
      a.locationName.localeCompare(b.locationName, "da"),
    );
  },
});

export const listPending = query({
  args: { locationId: v.id("locations") },
  returns: v.object({
    receipts: v.array(receiptValidator),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireGoodsReceiptApprover(ctx);
    requireLocationAccess(auth, args.locationId);
    const rows = await ctx.db
      .query("receiptApprovals")
      .withIndex(
        "by_organizationId_and_status_and_locationId_and_receivedAt",
        (q) =>
          q
            .eq("organizationId", auth.organizationId)
            .eq("status", "pending")
            .eq("locationId", args.locationId),
      )
      .order("asc")
      .take(MAX_PENDING_RECEIPTS + 1);
    return {
      receipts: await hydrateAll(ctx, rows.slice(0, MAX_PENDING_RECEIPTS)),
      truncated: rows.length > MAX_PENDING_RECEIPTS,
    };
  },
});

export const approve = mutation({
  args: { approvalId: v.id("receiptApprovals") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = requireHumanPrincipal(await requireGoodsReceiptApprover(ctx));
    const approval = await ctx.db.get("receiptApprovals", args.approvalId);
    if (!approval || approval.organizationId !== auth.organizationId) {
      throw new ConvexError("Varemodtagelsen blev ikke fundet");
    }
    requireLocationAccess(auth, approval.locationId);
    if (approval.status === "approved") {
      throw new ConvexError("Varemodtagelsen er allerede godkendt");
    }
    await ctx.db.patch("receiptApprovals", approval._id, {
      status: "approved",
      approvedAt: Date.now(),
      approvedBy: auth.userIdentifier,
      approvedByName: auth.userName,
    });
    await recordAudit(ctx, auth, {
      action: "goodsReceipts.approved",
      entityTable: "receiptApprovals",
      entityId: approval._id,
      summary: `${approval.transferId ? "Modtaget transfer" : "Varemodtagelse"} godkendt på ${await locationName(ctx, approval.locationId)}`,
      locationId: approval.locationId,
    });
    return null;
  },
});

// Food safety: all receipts, approved or not, with dates, temperatures and Produkter.
export const listTraceability = query({
  args: {
    locationId: v.id("locations"),
    fromDateKey: v.string(),
    toDateKey: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(receiptValidator),
  handler: async (ctx, args) => {
    const auth = await requireFoodSafetyViewer(ctx, "foodSafety.traceability");
    requireLocationAccess(auth, args.locationId);
    const { numItems } = args.paginationOpts;
    if (
      !Number.isInteger(numItems) ||
      numItems < 1 ||
      numItems > MAX_TRACEABILITY_PAGE
    ) {
      throw new ConvexError("Siden er for stor");
    }
    const days = inclusiveDateRangeDays(args.fromDateKey, args.toDateKey);
    if (!(days >= 1 && days <= MAX_TRACEABILITY_DAYS)) {
      throw new ConvexError("Vælg en periode på højst et år");
    }
    const location = await ctx.db.get("locations", args.locationId);
    if (location?.organizationId !== auth.organizationId) {
      throw new ConvexError("Lokationen blev ikke fundet");
    }
    const timeZone = await resolveTimeZone(ctx, auth.organizationId, location);
    const result = await ctx.db
      .query("receiptApprovals")
      .withIndex("by_organizationId_and_locationId_and_receivedAt", (q) =>
        q
          .eq("organizationId", auth.organizationId)
          .eq("locationId", args.locationId)
          .gte("receivedAt", zonedStart(args.fromDateKey, timeZone))
          .lt("receivedAt", zonedStart(addDays(args.toDateKey, 1), timeZone)),
      )
      .order("desc")
      .paginate(args.paginationOpts);
    return { ...result, page: await hydrateAll(ctx, result.page) };
  },
});
