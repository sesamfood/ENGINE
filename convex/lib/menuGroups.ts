import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

const MAX_ORGANIZATION_MENUS = 300;

export const menuGroupValidator = v.object({
  id: v.string(),
  title: v.string(),
  quantity: v.number(),
});

export const menuGroupInputValidator = menuGroupValidator.extend({
  productIds: v.array(v.id("products")),
});

// POS ids that sell the menu in one master catalog.
export function menuOnlinePosProductIds(
  menu: Pick<
    Doc<"onlinePosMenus">,
    "integrationId" | "onlinePosProductId" | "extraOnlinePosProducts"
  >,
  catalogId: Id<"onlinePosIntegrations"> | undefined,
) {
  return [
    ...(menu.integrationId === catalogId ? [menu.onlinePosProductId] : []),
    ...(menu.extraOnlinePosProducts ?? []).flatMap((row) =>
      (row.integrationId ?? menu.integrationId) === catalogId
        ? [row.onlinePosProductId]
        : [],
    ),
  ];
}

// A menu can be shared: other masters link their sold products to it.
export async function loadOrganizationMenus(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
) {
  const menus = await ctx.db
    .query("onlinePosMenus")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(MAX_ORGANIZATION_MENUS + 1);
  if (menus.length > MAX_ORGANIZATION_MENUS)
    throw new ConvexError("Der er for mange OnlinePOS-menuer");
  return menus;
}

export async function loadCatalogMenus(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  catalogId: Id<"onlinePosIntegrations"> | undefined,
) {
  return (await loadOrganizationMenus(ctx, organizationId)).filter(
    (menu) => menuOnlinePosProductIds(menu, catalogId).length > 0,
  );
}

export function menuGroups(
  menu: Pick<Doc<"onlinePosMenus">, "groups" | "products">,
) {
  if (menu.groups) {
    return menu.groups.map((group) => ({
      ...group,
      productIds: menu.products
        .filter((product) => product.groupId === group.id)
        .map((product) => product.productId),
    }));
  }
  return [
    { id: "primary", title: "Primære produkter" },
    { id: "additional", title: "Ekstra produkter" },
  ].flatMap((group) => {
    const productIds = menu.products
      .filter((product) => product.kind === group.id)
      .map((product) => product.productId);
    return productIds.length ? [{ ...group, quantity: 1, productIds }] : [];
  });
}
