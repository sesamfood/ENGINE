import {
  getOnlinePosOrganizationSettings,
  getOnlinePosMaster,
  onlinePosCatalogId,
} from "../integrations/onlinepos/lib/connections";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  loadCatalogMenus,
  menuGroups,
  menuOnlinePosProductIds,
} from "./menuGroups";
import { createProductStockResolver } from "./productStock";
import { salesOrderExternalId } from "./salesRollup";
import { toDefaultUnit } from "./stock";

type ReadCtx = QueryCtx | MutationCtx;
export const MAX_MODIFIER_DEFAULTS = 500;
export type StockSale = Pick<
  Doc<"salesStockApplications">["entries"][number],
  "externalId" | "occurredAt" | "productId" | "unitId" | "quantity" | "isRefund"
>;
type SaleLine = Pick<
  Doc<"salesLines">,
  "externalId" | "externalProductId" | "quantity" | "occurredAt" | "revenue"
>;

// OnlinePOS line ids end with the line number, which keeps the till's order.
function lineNumber(line: SaleLine) {
  const value = Number(line.externalId.slice(line.externalId.lastIndexOf(":") + 1));
  return Number.isFinite(value) ? value : 0;
}

export function stockSalesFingerprint(lines: SaleLine[]) {
  return JSON.stringify(
    lines
      .map((line) => [
        line.externalId,
        line.externalProductId,
        line.quantity,
        line.occurredAt,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

export async function invalidateSalesStockMappings(
  ctx: MutationCtx,
  organizationId: string,
) {
  const integration = await getOnlinePosOrganizationSettings(
    ctx,
    organizationId,
  );
  if (integration) {
    await ctx.db.patch(integration._id, {
      stockMappingRevision: (integration.stockMappingRevision ?? 0) + 1,
    });
  }
}

export function createSalesStockResolver(
  ctx: ReadCtx,
  organizationId: string,
  integrationId?: Id<"onlinePosIntegrations">,
  locationId?: Id<"locations">,
) {
  const { expand, isInternallySupplied, recipe, recipeYield } =
    createProductStockResolver(ctx, organizationId, locationId);
  const additions = new Map<
    Id<"products">,
    Doc<"productIngredientAdditions">[]
  >();
  const mapped = new Map<string, Id<"products"> | null>();
  let menusLoaded: Promise<Map<string, Doc<"onlinePosMenus">>> | undefined;
  let fullCatalogLoaded = false;
  let integration: ReturnType<typeof getOnlinePosMaster> | undefined;
  let modifierDefaults:
    | Promise<{
        mappings: Map<string, number[]>;
        quantities: Map<Id<"products">, Doc<"ingredientAdditionDefaults">>;
      }>
    | undefined;

  async function loadModifierDefaults(
    settings: Doc<"onlinePosIntegrations"> | null,
  ) {
    const [mappings, quantities] = await Promise.all([
      settings
        ? ctx.db
            .query("onlinePosModifierMappings")
            .withIndex("by_organizationId_and_integrationId", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("integrationId", settings._id),
            )
            .take(MAX_MODIFIER_DEFAULTS + 1)
        : Promise.resolve([]),
      ctx.db
        .query("ingredientAdditionDefaults")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_MODIFIER_DEFAULTS + 1),
    ]);
    if (
      mappings.length > MAX_MODIFIER_DEFAULTS ||
      quantities.length > MAX_MODIFIER_DEFAULTS
    )
      throw new ConvexError(
        "Der er for mange tilvalg og fravalg til lagersynkronisering",
      );
    const byIngredient = new Map<string, number[]>();
    for (const row of mappings) {
      const key = `${row.kind}:${row.ingredientProductId}`;
      byIngredient.set(key, [
        ...(byIngredient.get(key) ?? []),
        row.onlinePosProductId,
      ]);
    }
    return {
      mappings: byIngredient,
      quantities: new Map(
        quantities.map((row) => [row.ingredientProductId, row]),
      ),
    };
  }

  // Extra POS ids have no index, so load the menus once.
  async function loadMenus(settings: Doc<"onlinePosIntegrations"> | null) {
    const catalogId = onlinePosCatalogId(settings);
    const result = new Map<string, Doc<"onlinePosMenus">>();
    for (const menu of await loadCatalogMenus(ctx, organizationId, catalogId))
      for (const id of menuOnlinePosProductIds(menu, catalogId))
        if (!result.has(String(id))) result.set(String(id), menu);
    return result;
  }

  async function loadCatalog(externalId: string) {
    const settings = await (integration ??= getOnlinePosMaster(ctx, organizationId, integrationId));
    if (mapped.has(externalId)) return;
    const onlinePosProductId = Number(externalId);
    if (
      !Number.isFinite(onlinePosProductId) ||
      String(onlinePosProductId) !== externalId
    ) {
      mapped.set(externalId, null);
      return;
    }
    const mappings = await ctx.db
      .query("onlinePosProductMappings")
      .withIndex(
        "by_organizationId_and_integrationId_and_onlinePosProductId",
        (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("integrationId", onlinePosCatalogId(settings))
            .eq("onlinePosProductId", onlinePosProductId),
      )
      .take(2);
    if (mappings.length > 1)
      throw new ConvexError("Et OnlinePOS-produkt er koblet til flere produkter");
    mapped.set(externalId, mappings[0]?.productId ?? null);
  }

  return async (
    lines: SaleLine[],
    paymentType: string,
  ): Promise<{ entries: StockSale[]; unmappedQuantity: number }> => {
    const settings = await (integration ??= getOnlinePosMaster(ctx, organizationId, integrationId));
    // Wolt orders use "online" ingredient rows; all other orders use "store" rows.
    const online = paymentType.toLowerCase() === "wolt";
    const menus = await (menusLoaded ??= loadMenus(settings));
    if (!fullCatalogLoaded) {
      const missingIds = [
        ...new Set(lines.map((line) => line.externalProductId)),
      ].filter((id) => !mapped.has(id));
      // Large batches use one bounded scan to stay within the index-read limit.
      if (mapped.size + missingIds.length > 100) {
        const allMappings = await ctx.db
          .query("onlinePosProductMappings")
          .withIndex("by_organizationId_and_integrationId", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("integrationId", onlinePosCatalogId(settings)),
          )
          .take(501);
        if (allMappings.length > 500)
          throw new ConvexError(
            "Der er for mange OnlinePOS-koblinger til lagersynkronisering",
          );
        mapped.clear();
        for (const row of allMappings) {
          const id = String(row.onlinePosProductId);
          if (mapped.has(id))
            throw new ConvexError(
              "Et OnlinePOS-produkt er koblet til flere produkter",
            );
          mapped.set(id, row.productId);
        }
        fullCatalogLoaded = true;
      } else {
        await Promise.all(missingIds.map(loadCatalog));
      }
    }
    // A menu's items follow it as 0 kr lines. A group with one product and no
    // such line, like the bowl in a bowl menu, is sold by the menu line itself.
    const implied = new Map<string, Array<{ productId: Id<"products">; quantity: number }>>();
    const ordered = [...lines].sort((a, b) => lineNumber(a) - lineNumber(b));
    for (const [index, line] of ordered.entries()) {
      const menu = menus.get(line.externalProductId);
      if (!menu) continue;
      const menuProductIds = new Set(menu.products.map((row) => row.productId));
      const followed = new Set<Id<"products">>();
      for (const next of ordered.slice(index + 1)) {
        if (menus.has(next.externalProductId)) break;
        const id = mapped.get(next.externalProductId);
        if (!id) continue; // Tilvalg, fravalg and unlinked lines.
        if (next.revenue !== 0 || !menuProductIds.has(id)) break;
        followed.add(id);
      }
      const items = menuGroups(menu).flatMap((group) =>
        group.productIds.length === 1 && !followed.has(group.productIds[0])
          ? [{ productId: group.productIds[0], quantity: group.quantity }]
          : [],
      );
      if (items.length > 0) implied.set(line.externalId, items);
    }
    const soldIds = new Set([
      ...lines.flatMap((line) => {
        const id = mapped.get(line.externalProductId);
        return id && !menus.get(line.externalProductId) ? [id] : [];
      }),
      ...[...implied.values()].flat().map((item) => item.productId),
    ]);
    const modifiers = new Map<
      string,
      Array<{
        productId: Id<"products">;
        quantity: number;
        unitId: Id<"units">;
      }>
    >();
    function addModifier(
      externalId: number,
      rule: {
        productId: Id<"products">;
        quantity: number;
        unitId: Id<"units">;
      },
    ) {
      const rules = modifiers.get(String(externalId)) ?? [];
      if (
        !rules.some(
          (existing) =>
            existing.productId === rule.productId &&
            existing.quantity === rule.quantity &&
            existing.unitId === rule.unitId,
        )
      )
        rules.push(rule);
      modifiers.set(String(externalId), rules);
    }
    const defaults = await (modifierDefaults ??= loadModifierDefaults(settings));
    for (const id of soldIds) {
      const supplied = await isInternallySupplied(id);
      const batchesPerSale = supplied ? 0 : 1 / (await recipeYield(id));
      for (const ingredient of await recipe(id, online)) {
        if (!settings || !ingredient.removable) continue;
        // A per-product link overrides every shared default.
        const override =
          ingredient.onlinePosRemovalMappings?.find(
            (mapping) => mapping.integrationId === settings._id,
          )?.onlinePosProductId ??
          (ingredient.onlinePosRemovalIntegrationId === settings._id &&
          ingredient.onlinePosRemovalCompanyId === settings.companyId
            ? ingredient.onlinePosRemovalProductId
            : undefined);
        const removalIds =
          override !== undefined
            ? [override]
            : (defaults.mappings.get(
                `removal:${ingredient.ingredientProductId}`,
              ) ?? []);
        for (const removalId of removalIds) {
          addModifier(removalId, {
            productId: ingredient.ingredientProductId,
            // A directly sold internally supplied product is deducted whole, not expanded,
            // so removing one of its sub-ingredients must recognize the line without crediting raw stock.
            quantity: supplied ? 0 : -ingredient.quantity * batchesPerSale,
            unitId: ingredient.unitId,
          });
        }
      }
      let rows = additions.get(id);
      if (!rows) {
        rows = await ctx.db
          .query("productIngredientAdditions")
          .withIndex("by_organizationId_and_productId", (q) =>
            q.eq("organizationId", organizationId).eq("productId", id),
          )
          .take(201);
        if (rows.length > 200)
          throw new ConvexError(
            "Produktet har for mange tilvalg til lagersynkronisering",
          );
        additions.set(id, rows);
      }
      for (const row of rows) {
        if (!settings) continue;
        const override =
          row.onlinePosAdditionMappings?.find(
            (mapping) => mapping.integrationId === settings._id,
          )?.onlinePosProductId ??
          (row.onlinePosAdditionIntegrationId === settings._id &&
          row.onlinePosAdditionCompanyId === settings.companyId
            ? row.onlinePosAdditionProductId
            : undefined);
        const additionIds =
          override !== undefined
            ? [override]
            : (defaults.mappings.get(`addition:${row.ingredientProductId}`) ??
              []);
        for (const additionId of additionIds) {
          if (
            !lines.some((line) => line.externalProductId === String(additionId))
          )
            continue;
          const amount =
            row.quantity !== undefined && row.unitId !== undefined
              ? { quantity: row.quantity, unitId: row.unitId }
              : defaults.quantities.get(row.ingredientProductId);
          if (!amount)
            throw new ConvexError(
              "Et OnlinePOS-tilvalg mangler mængde eller enhed",
            );
          addModifier(additionId, {
            productId: row.ingredientProductId,
            quantity: amount.quantity,
            unitId: amount.unitId,
          });
        }
      }
    }
    const entries: StockSale[] = [];
    let unmappedQuantity = 0;
    function addEntries(
      line: SaleLine,
      values: Awaited<ReturnType<typeof expand>>,
    ) {
      for (const value of values)
        entries.push({
          ...value,
          isRefund: line.quantity < 0,
          externalId: line.externalId,
          occurredAt: line.occurredAt,
        });
      if (entries.length > 1_000)
        throw new ConvexError("Salgsordren giver for mange lagerlinjer");
    }
    for (const line of lines) {
      const menu = menus.get(line.externalProductId);
      if (menu) {
        const items = implied.get(line.externalId) ?? [];
        if (
          items.length === 0 &&
          !menu.products.some((row) => soldIds.has(row.productId))
        )
          unmappedQuantity += Math.abs(line.quantity);
        for (const item of items)
          addEntries(
            line,
            await expand(item.productId, item.quantity * line.quantity, online),
          );
        continue;
      }
      const rules = modifiers.get(line.externalProductId);
      let values: Awaited<ReturnType<typeof expand>>;
      if (rules) {
        if (rules.length !== 1)
          throw new ConvexError(
            "Et tilvalg eller fravalg har flere mulige lagerkoblinger på samme ordre",
          );
        const rule = rules[0];
        if (rule.quantity === 0) {
          values = [];
        } else {
          const quantity = await toDefaultUnit(
            ctx,
            organizationId,
            rule.productId,
            rule.unitId,
            rule.quantity * line.quantity,
          );
          if (quantity === null)
            throw new ConvexError(
              "Et tilvalg eller fravalg mangler en gyldig enhedsomregning",
            );
          values = await expand(rule.productId, quantity, online);
        }
      } else {
        const id = mapped.get(line.externalProductId);
        if (!id) {
          unmappedQuantity += Math.abs(line.quantity);
          continue;
        }
        values = await expand(id, line.quantity, online);
      }
      addEntries(line, values);
    }
    return { entries, unmappedQuantity };
  };
}

export async function stockApplication(
  ctx: ReadCtx,
  order: Pick<
    Doc<"salesOrders">,
    | "organizationId"
    | "locationId"
    | "externalId"
    | "dayStart"
    | "orderNumber"
    | "department"
  >,
  companyId: number,
) {
  return ctx.db
    .query("salesStockApplications")
    .withIndex("by_organizationId_and_locationId_and_externalId", (q) =>
      q
        .eq("organizationId", order.organizationId)
        .eq("locationId", order.locationId)
        .eq(
          "externalId",
          `${companyId}:${order.externalId ?? salesOrderExternalId(order)}`,
        ),
    )
    .unique();
}
