import { ConvexError, v } from "convex/values";
import {
  currentSidebarItemId,
  defaultSidebarOrder,
  normalizeHiddenSidebarItems,
  normalizeSidebarOrder,
} from "../lib/sidebar-navigation";
import { mutation, query } from "./_generated/server";
import { requireOrganization, requireOrganizationAdmin } from "./lib/auth";

const sidebarItemValidator = v.union(
  v.literal("dashboard"),
  v.literal("manager"),
  v.literal("dateLabels"),
  v.literal("woltOrders"),
  v.literal("ordering"),
  v.literal("prepplan"),
  v.literal("recipes"),
  v.literal("transfers"),
  v.literal("invoices"),
  v.literal("expenses"),
  v.literal("finance"),
  v.literal("goodsReceipts"),
  v.literal("waste"),
  v.literal("foodSafety"),
  v.literal("staffFood"),
  v.literal("count"),
  v.literal("employees"),
  v.literal("family"),
  v.literal("organization"),
  // The old id of family, in stored orders and in tabs opened before the rename.
  v.literal("mind"),
);
export const sidebarOrderValidator = v.array(sidebarItemValidator);
export const hiddenSidebarItemsValidator = v.array(sidebarItemValidator);

function validateOrder(itemOrder: string[]) {
  if (
    itemOrder.length !== defaultSidebarOrder.length ||
    new Set(itemOrder).size !== defaultSidebarOrder.length ||
    defaultSidebarOrder.some((id) => !itemOrder.includes(id))
  ) {
    throw new ConvexError("Sidemenuen skal indeholde alle menupunkter én gang");
  }
}

export const getSettings = query({
  args: {},
  returns: v.object({
    itemOrder: sidebarOrderValidator,
    hiddenItems: hiddenSidebarItemsValidator,
  }),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    const settings = await ctx.db
      .query("sidebarSettings")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique();
    return {
      itemOrder: normalizeSidebarOrder(settings?.itemOrder),
      hiddenItems: normalizeHiddenSidebarItems(settings?.hiddenItems),
    };
  },
});

// Kept for clients deployed before getSettings.
export const getOrder = query({
  args: {},
  returns: sidebarOrderValidator,
  handler: async (ctx) => {
    const { organizationId } = await requireOrganization(ctx);
    const settings = await ctx.db
      .query("sidebarSettings")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique();
    return normalizeSidebarOrder(settings?.itemOrder);
  },
});

export const saveOrder = mutation({
  args: {
    itemOrder: sidebarOrderValidator,
    // Omitted by older clients, which leaves the hidden items unchanged.
    hiddenItems: v.optional(hiddenSidebarItemsValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId } = await requireOrganizationAdmin(ctx);
    const itemOrder = args.itemOrder.map(currentSidebarItemId);
    validateOrder(itemOrder);
    const current = await ctx.db
      .query("sidebarSettings")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique();
    const data = {
      itemOrder: normalizeSidebarOrder(itemOrder),
      ...(args.hiddenItems && {
        hiddenItems: normalizeHiddenSidebarItems(args.hiddenItems),
      }),
      updatedAt: Date.now(),
    };
    if (current) await ctx.db.patch("sidebarSettings", current._id, data);
    else await ctx.db.insert("sidebarSettings", { organizationId, ...data });
    return null;
  },
});
