import { requireIntegrationEnabled } from "../state";
import {
  getOnlinePosMaster,
  onlinePosCatalogId,
} from "./lib/connections";
import { ConvexError, v } from "convex/values";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { action, internalMutation, mutation, query } from "../../_generated/server";
import { requireIntegrationManager, requireVerifiedActor } from "../../lib/auth";
import { recordAudit } from "../../lib/audit";
import { invalidateSalesStockMappings } from "../../lib/salesStock";
import {
  loadOrganizationMenus,
  MAX_ORGANIZATION_MENUS,
  menuGroupInputValidator,
  menuGroups,
  menuLink,
  menuLinks,
  menuLinksPatch,
  menuLinkValidator,
  menuOnlinePosProductIds,
} from "../../lib/menuGroups";
import type { Infer } from "convex/values";
import { requestMappableProducts } from "./salesAlerts";
import {
  type OnlinePosProduct,
  type OnlinePosSettings,
} from "./lib/api";

const REMOVE_PRODUCT_BATCH_SIZE = 100;
const MAX_MENU_LINKS = 50;
const MAX_MAPPINGS_PER_MENU_PRODUCT = 200;
const MAX_MENU_PRODUCTS = 100;
const MAX_PRODUCT_MAPPINGS = 500;
const MAX_ONLINE_POS_PRODUCTS = 2_000;
const MAX_PRODUCT_NAME_LENGTH = 200;
const MAX_MENU_NAME_LENGTH = 100;
const MAX_MENU_GROUPS = 20;

const menuProductValidator = v.object({
  id: v.id("products"),
  name: v.string(),
  mapped: v.boolean(),
});

const menuValidator = v.object({
  id: v.id("onlinePosMenus"),
  name: v.string(),
  onlinePosProducts: v.array(menuLinkValidator),
  groups: v.array(menuGroupInputValidator),
  products: v.array(menuProductValidator),
});

const onlinePosProductOptionValidator = v.object({
  id: v.number(),
  name: v.string(),
  groupName: v.string(),
});

function validateProduct(product: OnlinePosProduct) {
  if (
    !Number.isSafeInteger(product.id) ||
    product.id <= 0 ||
    !product.name.trim() ||
    product.name.length > MAX_PRODUCT_NAME_LENGTH ||
    product.groupName.length > MAX_PRODUCT_NAME_LENGTH
  ) {
    throw new ConvexError("OnlinePOS returnerede et ugyldigt produkt");
  }
  return {
    id: product.id,
    name: product.name.trim(),
    groupName: product.groupName.trim(),
  };
}

function normalizeProducts(products: OnlinePosProduct[]) {
  const productsById = new Map<number, ReturnType<typeof validateProduct>>();
  for (const product of products) {
    const normalized = validateProduct(product);
    productsById.set(normalized.id, normalized);
  }
  if (productsById.size > MAX_ONLINE_POS_PRODUCTS) {
    throw new ConvexError("Der er for mange OnlinePOS-produkter");
  }
  return [...productsById.values()].sort(
    (left, right) =>
      left.groupName.localeCompare(right.groupName, "da") ||
      left.name.localeCompare(right.name, "da"),
  );
}

function normalizeMenuName(value: string) {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) throw new ConvexError("Giv menuen et navn");
  if (name.length > MAX_MENU_NAME_LENGTH) {
    throw new ConvexError(`Navnet må højst være ${MAX_MENU_NAME_LENGTH} tegn`);
  }
  return name;
}

function normalizeMenuGroups(groups: Infer<typeof menuGroupInputValidator>[]) {
  if (groups.length === 0 || groups.length > MAX_MENU_GROUPS) {
    throw new ConvexError("Tilføj mellem 1 og 20 produktgrupper");
  }
  const ids = new Set<string>();
  const normalized = groups.map((group) => {
    if (!group.id.trim() || group.id.length > 100 || ids.has(group.id)) {
      throw new ConvexError("Produktgruppen har et ugyldigt ID");
    }
    ids.add(group.id);
    const title = group.title.trim().replace(/\s+/g, " ");
    if (!title || title.length > 100) {
      throw new ConvexError(
        "Giv hver produktgruppe en titel på højst 100 tegn",
      );
    }
    if (
      !Number.isSafeInteger(group.quantity) ||
      group.quantity < 1 ||
      group.quantity > 100
    ) {
      throw new ConvexError(
        "Antallet i en produktgruppe skal være et helt tal mellem 1 og 100",
      );
    }
    if (group.productIds.length === 0) {
      throw new ConvexError("Vælg mindst ét produkt i hver gruppe");
    }
    return { ...group, title };
  });
  const productIds = normalized.flatMap((group) => group.productIds);
  if (normalized.reduce((total, group) => total + group.quantity, 0) > 100) {
    throw new ConvexError("En menu må højst kræve 100 valg i alt");
  }
  if (productIds.length > MAX_MENU_PRODUCTS) {
    throw new ConvexError("Vælg højst 100 produkter til menuen");
  }
  if (new Set(productIds).size !== productIds.length) {
    throw new ConvexError("Et produkt kan kun vælges én gang i menuen");
  }
  return normalized;
}

async function enabledSettings(
  ctx: ActionCtx,
  organizationId: string,
  integrationId?: Id<"onlinePosIntegrations">,
): Promise<{
  integrationId: Id<"onlinePosIntegrations">;
  settings: OnlinePosSettings;
}> {
  const settings = await ctx.runQuery(internal.onlinePos.getPrivateSettings, {
    organizationId,
    integrationId,
  });
  if (!settings?.enabled) {
    throw new ConvexError("OnlinePOS-integrationen er ikke aktiveret");
  }
  return {
    integrationId: settings.integrationId,
    settings,
  };
}

// Menus are company-wide; `mapped` is relative to the given master's catalog.
export const list = query({
  args: { integrationId: v.optional(v.id("onlinePosIntegrations")) },
  returns: v.object({
    connected: v.boolean(),
    enabled: v.boolean(),
    menus: v.array(menuValidator),
  }),
  handler: async (ctx, args) => {
    const { organizationId } = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, organizationId, "onlinepos");
    const integration = await getOnlinePosMaster(
      ctx,
      organizationId,
      args.integrationId,
    );
    const [menus, mappings] = await Promise.all([
      loadOrganizationMenus(ctx, organizationId),
      ctx.db
        .query("onlinePosProductMappings")
        .withIndex("by_organizationId_and_integrationId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("integrationId", onlinePosCatalogId(integration)),
        )
        .take(MAX_PRODUCT_MAPPINGS + 1),
    ]);
    if (mappings.length > MAX_PRODUCT_MAPPINGS) {
      throw new ConvexError("Der er for mange produktkoblinger");
    }
    const mappedProductIds = new Set(
      mappings.map((mapping) => mapping.productId),
    );
    return {
      connected: integration !== null,
      enabled: integration?.enabled === true,
      menus: menus
        .map((menu) => ({
          id: menu._id,
          name: menu.name,
          onlinePosProducts: menuLinks(menu),
          groups: menuGroups(menu),
          products: menu.products.map((product) => ({
            id: product.productId,
            name: product.name,
            mapped: mappedProductIds.has(product.productId),
          })),
        }))
        .sort((left, right) => left.name.localeCompare(right.name, "da")),
    };
  },
});

export const listOnlinePosProducts = action({
  args: { integrationId: v.optional(v.id("onlinePosIntegrations")) },
  returns: v.array(onlinePosProductOptionValidator),
  handler: async (ctx, args): Promise<OnlinePosProduct[]> => {
    const { organizationId } = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, organizationId, "onlinepos");
    const { integrationId, settings } = await enabledSettings(
      ctx,
      organizationId,
      args.integrationId,
    );
    return normalizeProducts(
      await requestMappableProducts(ctx, organizationId, integrationId, settings),
    );
  },
});

// Saves the company-wide menu and, when given, links a POS product from this
// master to it beside its other links.
export const saveConfiguration = internalMutation({
  args: {
    organizationId: v.string(),
    menuId: v.union(v.id("onlinePosMenus"), v.null()),
    integrationId: v.id("onlinePosIntegrations"),
    companyId: v.number(),
    name: v.string(),
    menuProduct: v.optional(
      v.object({ onlinePosProductId: v.number(), name: v.string() }),
    ),
    groups: v.array(menuGroupInputValidator),
    actorKind: v.optional(
      v.union(v.literal("user"), v.literal("apiKey"), v.literal("support")),
    ),
    actorUserId: v.union(v.string(), v.null()),
    actorApiKeyId: v.optional(v.union(v.string(), v.null())),
    actorName: v.string(),
    requestId: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.id("onlinePosMenus"),
  handler: async (ctx, args) => {
    await requireIntegrationEnabled(ctx, args.organizationId, "onlinepos");
    const name = normalizeMenuName(args.name);
    const groups = normalizeMenuGroups(args.groups);
    const productIds = groups.flatMap((group) => group.productIds);
    const integration = await getOnlinePosMaster(
      ctx,
      args.organizationId,
      args.integrationId,
    );
    const catalogId = onlinePosCatalogId(integration);
    const [current, menus, products, mappings] = await Promise.all([
      args.menuId === null
        ? Promise.resolve(null)
        : ctx.db.get("onlinePosMenus", args.menuId),
      loadOrganizationMenus(ctx, args.organizationId),
      Promise.all(
        productIds.map((productId) => ctx.db.get("products", productId)),
      ),
      ctx.db
        .query("onlinePosProductMappings")
        .withIndex("by_organizationId_and_integrationId", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("integrationId", catalogId),
        )
        .take(MAX_PRODUCT_MAPPINGS + 1),
    ]);
    if (
      !integration ||
      !integration.enabled ||
      integration._id !== args.integrationId ||
      integration.companyId !== args.companyId
    ) {
      throw new ConvexError(
        "OnlinePOS-forbindelsen blev ændret. Opdatér produktlisten og prøv igen.",
      );
    }
    if (
      args.menuId !== null &&
      (!current || current.organizationId !== args.organizationId)
    ) {
      throw new ConvexError("Menuen blev ikke fundet");
    }
    if (!current && !args.menuProduct) {
      throw new ConvexError("Vælg menuen fra OnlinePOS");
    }
    if (!current && menus.length >= MAX_ORGANIZATION_MENUS) {
      throw new ConvexError(
        `Der kan højst oprettes ${MAX_ORGANIZATION_MENUS} OnlinePOS-menuer`,
      );
    }
    const otherMenuProductIds = new Set(
      menus
        .filter((menu) => menu._id !== args.menuId)
        .flatMap((menu) => menuOnlinePosProductIds(menu, catalogId)),
    );
    const currentLinks = current ? menuLinks(current) : [];
    const links = [...currentLinks];
    const menuProduct = args.menuProduct;
    if (menuProduct) {
      if (otherMenuProductIds.has(menuProduct.onlinePosProductId)) {
        throw new ConvexError("OnlinePOS-produktet bruges allerede som menu");
      }
      if (
        mappings.some(
          (mapping) =>
            mapping.onlinePosProductId === menuProduct.onlinePosProductId,
        )
      ) {
        throw new ConvexError(
          "OnlinePOS-produktet er allerede koblet til et produkt",
        );
      }
      if (
        !links.some(
          (link) =>
            link.integrationId === catalogId &&
            link.onlinePosProductId === menuProduct.onlinePosProductId,
        )
      ) {
        if (links.length >= MAX_MENU_LINKS) {
          throw new ConvexError(
            `En menu kan højst have ${MAX_MENU_LINKS} OnlinePOS-koblinger`,
          );
        }
        links.push(
          menuLink(catalogId, menuProduct.onlinePosProductId, menuProduct.name),
        );
      }
    }
    const groupByProductId = new Map(
      groups.flatMap((group) =>
        group.productIds.map((productId) => [productId, group.id] as const),
      ),
    );
    const menuProducts: Array<{
      groupId: string;
      productId: Id<"products">;
      name: string;
    }> = [];
    for (const product of products) {
      if (!product || product.organizationId !== args.organizationId) {
        throw new ConvexError("Et af produkterne blev ikke fundet");
      }
      const groupId = groupByProductId.get(product._id);
      if (!groupId) throw new ConvexError("Produktgruppen blev ikke fundet");
      menuProducts.push({
        groupId,
        productId: product._id,
        name: product.name,
      });
    }
    if (mappings.length > MAX_PRODUCT_MAPPINGS) {
      throw new ConvexError("Der er for mange produktkoblinger");
    }
    // No produkt in the menu may be linked to a POS product that sells a
    // menu, in any master's catalog.
    const menuIdsByCatalog = new Map<string, Set<number>>();
    for (const link of [
      ...menus
        .filter((menu) => menu._id !== args.menuId)
        .flatMap((menu) => menuLinks(menu)),
      ...links,
    ]) {
      const key = link.integrationId ?? "";
      const ids = menuIdsByCatalog.get(key) ?? new Set<number>();
      ids.add(link.onlinePosProductId);
      menuIdsByCatalog.set(key, ids);
    }
    const productMappings = (
      await Promise.all(
        productIds.map((productId) =>
          ctx.db
            .query("onlinePosProductMappings")
            .withIndex("by_organizationId_and_productId", (q) =>
              q
                .eq("organizationId", args.organizationId)
                .eq("productId", productId),
            )
            .take(MAX_MAPPINGS_PER_MENU_PRODUCT),
        ),
      )
    ).flat();
    if (
      productMappings.some((mapping) =>
        menuIdsByCatalog
          .get(mapping.integrationId ?? "")
          ?.has(mapping.onlinePosProductId),
      )
    ) {
      throw new ConvexError(
        "Et produkt i menuen bruges også som menu i OnlinePOS",
      );
    }

    const values = {
      name,
      groups: groups.map(({ id, title, quantity }) => ({
        id,
        title,
        quantity,
      })),
      products: menuProducts,
      updatedAt: Date.now(),
    };
    const menuId: Id<"onlinePosMenus"> = current
      ? current._id
      : await ctx.db.insert("onlinePosMenus", {
          organizationId: args.organizationId,
          ...values,
          onlinePosProducts: links,
        });
    if (current)
      await ctx.db.patch("onlinePosMenus", current._id, {
        ...values,
        ...menuLinksPatch(links),
      });
    if (
      !current ||
      links.length !== currentLinks.length ||
      current.products.length !== productIds.length ||
      current.products.some(
        (product) => !productIds.includes(product.productId),
      )
    ) {
      await invalidateSalesStockMappings(ctx, args.organizationId);
    }

    await recordAudit(
      ctx,
      {
        organizationId: args.organizationId,
        principalKind: args.actorKind ?? "user",
        userId: args.actorUserId,
        apiKeyId: args.actorApiKeyId ?? null,
        userName: args.actorName,
        requestId: args.requestId ?? null,
      },
      {
        action: current ? "onlinePos.menuUpdated" : "onlinePos.menuCreated",
        entityTable: "onlinePosMenus",
        entityId: menuId,
        summary: current
          ? `OnlinePOS-menuen ${name} blev opdateret`
          : `OnlinePOS-menuen ${name} blev oprettet`,
      },
    );
    return menuId;
  },
});

export const save = action({
  args: {
    integrationId: v.optional(v.id("onlinePosIntegrations")),
    menuId: v.union(v.id("onlinePosMenus"), v.null()),
    name: v.string(),
    // A POS product from this master to link; optional when editing.
    onlinePosProductId: v.optional(v.number()),
    groups: v.array(menuGroupInputValidator),
  },
  returns: v.id("onlinePosMenus"),
  handler: async (ctx, args): Promise<Id<"onlinePosMenus">> => {
    const auth = requireVerifiedActor(await requireIntegrationManager(ctx));
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    const name = normalizeMenuName(args.name);
    if (
      args.onlinePosProductId !== undefined &&
      (!Number.isSafeInteger(args.onlinePosProductId) ||
        args.onlinePosProductId <= 0)
    ) {
      throw new ConvexError("Vælg et gyldigt OnlinePOS-produkt til menuen");
    }
    const groups = normalizeMenuGroups(args.groups);

    const connection = await enabledSettings(
      ctx,
      auth.organizationId,
      args.integrationId,
    );
    let menuProduct: { onlinePosProductId: number; name: string } | undefined;
    if (args.onlinePosProductId !== undefined) {
      const product = normalizeProducts(
        await requestMappableProducts(
          ctx,
          auth.organizationId,
          connection.integrationId,
          connection.settings,
        ),
      ).find((row) => row.id === args.onlinePosProductId);
      if (!product) {
        throw new ConvexError(
          "Menuen findes ikke længere i OnlinePOS. Opdatér listen og prøv igen.",
        );
      }
      menuProduct = { onlinePosProductId: product.id, name: product.name };
    }

    const menuId: Id<"onlinePosMenus"> = await ctx.runMutation(
      internal.onlinePosMenus.saveConfiguration,
      {
        organizationId: auth.organizationId,
        menuId: args.menuId,
        integrationId: connection.integrationId,
        companyId: connection.settings.companyId,
        name,
        menuProduct,
        groups,
        actorKind: auth.principalKind,
        actorUserId: auth.userId,
        actorApiKeyId: auth.apiKeyId,
        actorName: auth.userName,
        requestId: auth.requestId,
      },
    );
    return menuId;
  },
});

export const removeProductReferences = internalMutation({
  args: {
    organizationId: v.string(),
    productId: v.id("products"),
    cursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("onlinePosMenus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .paginate({ numItems: REMOVE_PRODUCT_BATCH_SIZE, cursor: args.cursor ?? null });
    const menus = page.page;
    const updatedAt = Date.now();
    let changed = false;
    for (const menu of menus) {
      const products = menu.products.filter(
        (product) => product.productId !== args.productId,
      );
      if (products.length !== menu.products.length) {
        await ctx.db.patch(menu._id, { products, updatedAt });
        changed = true;
      }
    }
    if (changed) await invalidateSalesStockMappings(ctx, args.organizationId);
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.onlinePosMenus.removeProductReferences, {
        ...args, cursor: page.continueCursor,
      });
    }
    return null;
  },
});

export const remove = mutation({
  args: { menuId: v.id("onlinePosMenus") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = requireVerifiedActor(await requireIntegrationManager(ctx));
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    const menu = await ctx.db.get("onlinePosMenus", args.menuId);
    if (!menu || menu.organizationId !== auth.organizationId) {
      throw new ConvexError("Menuen blev ikke fundet");
    }
    await ctx.db.delete(menu._id);
    await invalidateSalesStockMappings(ctx, auth.organizationId);
    await recordAudit(ctx, auth, {
      action: "onlinePos.menuRemoved",
      entityTable: "onlinePosMenus",
      entityId: menu._id,
      summary: `OnlinePOS-menuen ${menu.name} blev fjernet`,
    });
    return null;
  },
});

// Adds a sold POS product to a menu beside the POS products it has.
export const linkSoldProduct = mutation({
  args: {
    integrationId: v.id("onlinePosIntegrations"),
    menuId: v.id("onlinePosMenus"),
    onlinePosProductId: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = requireVerifiedActor(await requireIntegrationManager(ctx));
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    const master = await getOnlinePosMaster(
      ctx,
      auth.organizationId,
      args.integrationId,
    );
    const catalogId = onlinePosCatalogId(master);
    const [menu, sold, mapping, menus] = await Promise.all([
      ctx.db.get("onlinePosMenus", args.menuId),
      ctx.db
        .query("onlinePosSoldProducts")
        .withIndex(
          "by_organizationId_and_integrationId_and_onlinePosProductId",
          (q) =>
            q
              .eq("organizationId", auth.organizationId)
              .eq("integrationId", args.integrationId)
              .eq("onlinePosProductId", args.onlinePosProductId),
        )
        .unique(),
      ctx.db
        .query("onlinePosProductMappings")
        .withIndex(
          "by_organizationId_and_integrationId_and_onlinePosProductId",
          (q) =>
            q
              .eq("organizationId", auth.organizationId)
              .eq("integrationId", catalogId)
              .eq("onlinePosProductId", args.onlinePosProductId),
        )
        .first(),
      loadOrganizationMenus(ctx, auth.organizationId),
    ]);
    if (!menu || menu.organizationId !== auth.organizationId) {
      throw new ConvexError("Menuen blev ikke fundet");
    }
    if (!sold) throw new ConvexError("Salgsproduktet blev ikke fundet");
    if (mapping) {
      throw new ConvexError("OnlinePOS-produktet er allerede koblet til et produkt");
    }
    if (
      menus.some((row) =>
        menuOnlinePosProductIds(row, catalogId).includes(args.onlinePosProductId),
      )
    ) {
      throw new ConvexError("OnlinePOS-produktet bruges allerede som menu");
    }
    const links = menuLinks(menu);
    if (links.length >= MAX_MENU_LINKS) {
      throw new ConvexError(
        `En menu kan højst have ${MAX_MENU_LINKS} OnlinePOS-koblinger`,
      );
    }
    await ctx.db.patch("onlinePosMenus", menu._id, {
      ...menuLinksPatch([
        ...links,
        menuLink(catalogId, args.onlinePosProductId, sold.name),
      ]),
      updatedAt: Date.now(),
    });
    await invalidateSalesStockMappings(ctx, auth.organizationId);
    await recordAudit(ctx, auth, {
      action: "onlinePos.menuUpdated",
      entityTable: "onlinePosMenus",
      entityId: menu._id,
      summary: `${sold.name} blev koblet til OnlinePOS-menuen ${menu.name}`,
    });
    return null;
  },
});

export const unlinkOnlinePosProduct = mutation({
  args: {
    menuId: v.id("onlinePosMenus"),
    onlinePosProductId: v.number(),
    integrationId: v.optional(v.id("onlinePosIntegrations")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = requireVerifiedActor(await requireIntegrationManager(ctx));
    await requireIntegrationEnabled(ctx, auth.organizationId, "onlinepos");
    const menu = await ctx.db.get("onlinePosMenus", args.menuId);
    if (!menu || menu.organizationId !== auth.organizationId) {
      throw new ConvexError("Menuen blev ikke fundet");
    }
    const links = menuLinks(menu);
    const removed = links.find(
      (link) =>
        link.onlinePosProductId === args.onlinePosProductId &&
        link.integrationId === args.integrationId,
    );
    if (!removed) return null;
    await ctx.db.patch("onlinePosMenus", menu._id, {
      ...menuLinksPatch(links.filter((link) => link !== removed)),
      updatedAt: Date.now(),
    });
    await invalidateSalesStockMappings(ctx, auth.organizationId);
    await recordAudit(ctx, auth, {
      action: "onlinePos.menuUpdated",
      entityTable: "onlinePosMenus",
      entityId: menu._id,
      summary: `${removed.name} blev fjernet fra OnlinePOS-menuen ${menu.name}`,
    });
    return null;
  },
});
