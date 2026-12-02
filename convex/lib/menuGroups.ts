import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export const MAX_ORGANIZATION_MENUS = 200;

export const menuGroupValidator = v.object({
  id: v.string(),
  title: v.string(),
  quantity: v.number(),
});

export const menuGroupInputValidator = menuGroupValidator.extend({
  productIds: v.array(v.id("products")),
});

// A POS product sold as the menu. integrationId is the master catalog; it is
// absent only for an organization's legacy unscoped catalog.
export const menuLinkValidator = v.object({
  integrationId: v.optional(v.id("onlinePosIntegrations")),
  onlinePosProductId: v.number(),
  name: v.string(),
});
type MenuLink = Infer<typeof menuLinkValidator>;

export function menuLink(
  integrationId: Id<"onlinePosIntegrations"> | undefined,
  onlinePosProductId: number,
  name: string,
): MenuLink {
  return integrationId === undefined
    ? { onlinePosProductId, name }
    : { integrationId, onlinePosProductId, name };
}

// Menus are company-wide. Older menus still store one owning master.
export function menuLinks(menu: Doc<"onlinePosMenus">): MenuLink[] {
  if (menu.onlinePosProducts) return menu.onlinePosProducts;
  return [
    ...(menu.onlinePosProductId === undefined
      ? []
      : [
          menuLink(
            menu.integrationId,
            menu.onlinePosProductId,
            menu.onlinePosProductName ?? menu.name,
          ),
        ]),
    ...(menu.extraOnlinePosProducts ?? []).map((extra) =>
      menuLink(
        extra.integrationId ?? menu.integrationId,
        extra.onlinePosProductId,
        extra.name,
      ),
    ),
  ];
}

// Every link write also clears the legacy owner fields.
export function menuLinksPatch(links: MenuLink[]) {
  return {
    onlinePosProducts: links,
    integrationId: undefined,
    onlinePosProductId: undefined,
    onlinePosProductName: undefined,
    extraOnlinePosProducts: undefined,
    groupName: undefined,
  };
}

// POS ids that sell the menu in one master catalog.
export function menuOnlinePosProductIds(
  menu: Doc<"onlinePosMenus">,
  catalogId: Id<"onlinePosIntegrations"> | undefined,
) {
  return menuLinks(menu).flatMap((link) =>
    link.integrationId === catalogId ? [link.onlinePosProductId] : [],
  );
}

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
