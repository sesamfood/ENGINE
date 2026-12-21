/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import schema from "../schema";
import {
  consumptionStock,
  createProductStockResolver,
} from "./productStock";
import { createSalesStockResolver } from "./salesStock";
import { createForecastConsumptionResolver } from "./forecastConsumption";

const modules = import.meta.glob("../**/*.ts");

async function setupPrepFixture(t: ReturnType<typeof convexTest>) {
  const now = Date.UTC(2026, 10, 1, 12, 0);
  const organizationId = "org-prep-test";
  const userId = "user-1";

  return await t.run(async (ctx) => {
    const prepLocationId = await ctx.db.insert("locations", {
      organizationId,
      name: "PREP",
      normalizedName: "prep",
    });
    const risskovId = await ctx.db.insert("locations", {
      organizationId,
      name: "Risskov",
      normalizedName: "risskov",
    });
    const unlistedId = await ctx.db.insert("locations", {
      organizationId,
      name: "Aarhus C",
      normalizedName: "aarhus c",
    });
    const categoryId = await ctx.db.insert("categories", {
      organizationId,
      name: "Mad",
      normalizedName: "mad",
    });
    const stkUnitId = await ctx.db.insert("units", {
      organizationId,
      name: "stk",
      normalizedName: "stk",
    });
    const kgUnitId = await ctx.db.insert("units", {
      organizationId,
      name: "kg",
      normalizedName: "kg",
    });
    const gUnitId = await ctx.db.insert("units", {
      organizationId,
      name: "g",
      normalizedName: "g",
    });

    async function makeProduct(
      name: string,
      defaultUnitId: typeof stkUnitId,
      extra?: { salesPrice?: number; recipeYield?: { quantity: number; unitId: typeof kgUnitId } },
    ) {
      const id = await ctx.db.insert("products", {
        organizationId,
        name,
        normalizedName: name.toLowerCase(),
        categoryId,
        defaultUnitId,
        status: "active",
        createdBy: userId,
        updatedAt: now,
        ...extra,
      });
      await ctx.db.insert("productUnits", {
        organizationId,
        productId: id,
        unitId: defaultUnitId,
        factorToDefault: 1,
      });
      if (defaultUnitId === kgUnitId) {
        await ctx.db.insert("productUnits", {
          organizationId,
          productId: id,
          unitId: gUnitId,
          factorToDefault: 0.001,
        });
      }
      return id;
    }

    // Raw ingredients
    const cashewNutsId = await makeProduct("Cashewnødder", kgUnitId);
    const mayoId = await makeProduct("Mayonnaise", kgUnitId);
    const rawChickenId = await makeProduct("Kylling (frost)", kgUnitId);
    const saladId = await makeProduct("Salat", kgUnitId);
    const cucumberId = await makeProduct("Agurk", kgUnitId);

    // Non-PREP sub-recipe (made locally in restaurants)
    const pickledCucumberId = await makeProduct("Syltet agurk", kgUnitId, {
      recipeYield: { quantity: 1, unitId: kgUnitId },
    });
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId: pickledCucumberId,
      ingredientProductId: cucumberId,
      quantity: 1,
      unitId: kgUnitId,
    });

    // PREP semi-finished products (have recipes so PREP can produce them)
    const cashewDressingId = await makeProduct("Cashew dressing", kgUnitId, {
      recipeYield: { quantity: 1, unitId: kgUnitId },
    });
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId: cashewDressingId,
      ingredientProductId: cashewNutsId,
      quantity: 0.4,
      unitId: kgUnitId,
    });
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId: cashewDressingId,
      ingredientProductId: mayoId,
      quantity: 0.6,
      unitId: kgUnitId,
    });

    const chickenId = await makeProduct("Kylling", kgUnitId, {
      recipeYield: { quantity: 1, unitId: kgUnitId },
    });
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId: chickenId,
      ingredientProductId: rawChickenId,
      quantity: 1.2,
      unitId: kgUnitId,
    });

    // Finished dish sold at restaurants
    const bowlId = await makeProduct("Kylling Bowl", stkUnitId, {
      salesPrice: 129,
    });
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId: bowlId,
      ingredientProductId: cashewDressingId,
      quantity: 50,
      unitId: gUnitId,
      removable: true,
    });
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId: bowlId,
      ingredientProductId: chickenId,
      quantity: 100,
      unitId: gUnitId,
      removable: true,
    });
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId: bowlId,
      ingredientProductId: saladId,
      quantity: 80,
      unitId: gUnitId,
    });
    await ctx.db.insert("productIngredients", {
      organizationId,
      productId: bowlId,
      ingredientProductId: pickledCucumberId,
      quantity: 30,
      unitId: gUnitId,
    });

    // Configure PREP as an active internal supplier for Risskov (not Aarhus C)
    const supplierId = await ctx.db.insert("internalSuppliers", {
      organizationId,
      locationId: prepLocationId,
      active: true,
      allLocations: false,
      orderingLocationIds: [risskovId],
      productIds: [cashewDressingId, chickenId],
      updatedAt: now,
    });

    return {
      organizationId,
      prepLocationId,
      risskovId,
      unlistedId,
      supplierId,
      stkUnitId,
      kgUnitId,
      gUnitId,
      cashewNutsId,
      mayoId,
      rawChickenId,
      saladId,
      cucumberId,
      pickledCucumberId,
      cashewDressingId,
      chickenId,
      bowlId,
      now,
    };
  });
}

test("createProductStockResolver stops at PREP-supplied products at restaurant locations but expands at PREP and unlisted locations", async () => {
  const t = convexTest(schema, modules);
  const f = await setupPrepFixture(t);

  await t.run(async (ctx) => {
    // At Risskov: stops at Cashew dressing & Kylling, still expands Syltet agurk -> Agurk
    const risskovResolver = createProductStockResolver(
      ctx,
      f.organizationId,
      f.risskovId,
    );
    const risskovEntries = await risskovResolver.expand(f.bowlId, 2);
    expect(risskovEntries).toEqual([
      { productId: f.cashewDressingId, unitId: f.kgUnitId, quantity: 0.1 },
      { productId: f.chickenId, unitId: f.kgUnitId, quantity: 0.2 },
      { productId: f.saladId, unitId: f.kgUnitId, quantity: 0.16 },
      { productId: f.cucumberId, unitId: f.kgUnitId, quantity: 0.06 },
    ]);

    // Direct expansion of a PREP product at Risskov stops immediately
    expect(await risskovResolver.expand(f.cashewDressingId, 0.5)).toEqual([
      { productId: f.cashewDressingId, unitId: f.kgUnitId, quantity: 0.5 },
    ]);

    // At PREP itself: expands through Cashew dressing & Kylling into raw ingredients
    const prepResolver = createProductStockResolver(
      ctx,
      f.organizationId,
      f.prepLocationId,
    );
    expect(await prepResolver.expand(f.cashewDressingId, 1)).toEqual([
      { productId: f.cashewNutsId, unitId: f.kgUnitId, quantity: 0.4 },
      { productId: f.mayoId, unitId: f.kgUnitId, quantity: 0.6 },
    ]);

    // At unlisted location (Aarhus C): not supplied by PREP, so expands to raw ingredients
    const unlistedResolver = createProductStockResolver(
      ctx,
      f.organizationId,
      f.unlistedId,
    );
    const unlistedEntries = await unlistedResolver.expand(f.bowlId, 1);
    expect(unlistedEntries.map((e) => e.productId)).toEqual([
      f.cashewNutsId,
      f.mayoId,
      f.rawChickenId,
      f.saladId,
      f.cucumberId,
    ]);

    // Inactive supplier: Risskov expands to raw ingredients again
    await ctx.db.patch("internalSuppliers", f.supplierId, { active: false });
    const inactiveResolver = createProductStockResolver(
      ctx,
      f.organizationId,
      f.risskovId,
    );
    const inactiveEntries = await inactiveResolver.expand(f.bowlId, 1);
    expect(inactiveEntries.map((e) => e.productId)).toEqual([
      f.cashewNutsId,
      f.mayoId,
      f.rawChickenId,
      f.saladId,
      f.cucumberId,
    ]);
  });
});

test("createSalesStockResolver, consumptionStock, and createForecastConsumptionResolver respect location-aware PREP stopping", async () => {
  const t = convexTest(schema, modules);
  const f = await setupPrepFixture(t);

  await t.run(async (ctx) => {
    const integrationId = await ctx.db.insert("onlinePosIntegrations", {
      organizationId: f.organizationId,
      catalogScoped: true,
      token: "t",
      companyId: 1,
      enabled: true,
      stockSyncEnabled: true,
      connectedAt: f.now,
      updatedAt: f.now,
    });
    await ctx.db.insert("onlinePosProductMappings", {
      organizationId: f.organizationId,
      integrationId,
      productId: f.bowlId,
      onlinePosProductId: 100,
    });
    await ctx.db.insert("onlinePosModifierMappings", {
      organizationId: f.organizationId,
      integrationId,
      ingredientProductId: f.chickenId,
      kind: "removal",
      onlinePosProductId: 200,
    });
    await ctx.db.insert("onlinePosModifierMappings", {
      organizationId: f.organizationId,
      integrationId,
      ingredientProductId: f.cashewDressingId,
      kind: "addition",
      onlinePosProductId: 201,
    });
    await ctx.db.insert("productIngredientAdditions", {
      organizationId: f.organizationId,
      productId: f.bowlId,
      ingredientProductId: f.cashewDressingId,
      quantity: 25,
      unitId: f.gUnitId,
    });

    // OnlinePOS order at Risskov: 1 Bowl, Uden Kylling, Ekstra Cashew dressing
    const resolveSale = createSalesStockResolver(
      ctx,
      f.organizationId,
      integrationId,
      f.risskovId,
    );
    const { entries, unmappedQuantity } = await resolveSale(
      [
        {
          externalId: "1:1",
          externalProductId: "100",
          quantity: 1,
          occurredAt: f.now,
          revenue: 12900,
        },
        {
          externalId: "1:2",
          externalProductId: "200",
          quantity: 1,
          occurredAt: f.now,
          revenue: 0,
        },
        {
          externalId: "1:3",
          externalProductId: "201",
          quantity: 1,
          occurredAt: f.now,
          revenue: 1500,
        },
      ],
      "card",
    );
    expect(unmappedQuantity).toBe(0);
    const totals = new Map<string, number>();
    for (const entry of entries) {
      totals.set(
        entry.productId,
        Math.round(((totals.get(entry.productId) ?? 0) + entry.quantity) * 1e6) /
          1e6,
      );
    }
    expect(totals.get(f.cashewDressingId)).toBe(0.075); // 50g + 25g
    expect(totals.get(f.chickenId)).toBe(0); // 100g - 100g
    expect(totals.get(f.saladId)).toBe(0.08);
    expect(totals.get(f.cucumberId)).toBe(0.03);
    expect(totals.has(f.cashewNutsId)).toBe(false);
    expect(totals.has(f.rawChickenId)).toBe(false);

    // Staff food consumptionStock at Risskov: 1 Bowl without Kylling + 50g extra Cashew dressing
    const bowl = (await ctx.db.get("products", f.bowlId))!;
    const staffEntries = await consumptionStock(
      ctx,
      f.organizationId,
      f.risskovId,
      bowl,
      1,
      [f.chickenId],
      [{ productId: f.cashewDressingId, unitId: f.gUnitId, quantity: 50 }],
    );
    expect(staffEntries).toEqual([
      { productId: f.cashewDressingId, quantity: 0.1 },
      { productId: f.saladId, quantity: 0.08 },
      { productId: f.cucumberId, quantity: 0.03 },
    ]);

    // Forecast consumption resolver: stops at Cashew dressing for Risskov, expands for PREP
    const risskovForecast = createForecastConsumptionResolver(
      ctx,
      f.organizationId,
      { locationId: f.risskovId },
    );
    const prepForecast = createForecastConsumptionResolver(
      ctx,
      f.organizationId,
      { locationId: f.prepLocationId },
    );
    expect(
      await risskovForecast(f.bowlId, f.stkUnitId, 1),
    ).toEqual([
      { productId: f.cashewDressingId, unitId: f.kgUnitId, quantity: 0.05 },
      { productId: f.chickenId, unitId: f.kgUnitId, quantity: 0.1 },
      { productId: f.saladId, unitId: f.kgUnitId, quantity: 0.08 },
      { productId: f.cucumberId, unitId: f.kgUnitId, quantity: 0.03 },
    ]);
    expect(
      await prepForecast(f.cashewDressingId, f.kgUnitId, 1),
    ).toEqual([
      { productId: f.cashewNutsId, unitId: f.kgUnitId, quantity: 0.4 },
      { productId: f.mayoId, unitId: f.kgUnitId, quantity: 0.6 },
    ]);

    // Directly sold PREP-supplied product with a removable ingredient:
    // removal line must be recognized (unmappedQuantity === 0) without crediting raw stock
    const cashewRows = await ctx.db
      .query("productIngredients")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", f.organizationId).eq("productId", f.cashewDressingId),
      )
      .collect();
    const cashewNutIngredient = cashewRows.find(
      (row) => row.ingredientProductId === f.cashewNutsId,
    )!;
    await ctx.db.patch("productIngredients", cashewNutIngredient._id, {
      removable: true,
    });
    await ctx.db.insert("onlinePosProductMappings", {
      organizationId: f.organizationId,
      integrationId,
      productId: f.cashewDressingId,
      onlinePosProductId: 105,
    });
    await ctx.db.insert("onlinePosModifierMappings", {
      organizationId: f.organizationId,
      integrationId,
      ingredientProductId: f.cashewNutsId,
      kind: "removal",
      onlinePosProductId: 205,
    });
    const resolveDirectPrep = createSalesStockResolver(
      ctx,
      f.organizationId,
      integrationId,
      f.risskovId,
    );
    const directResult = await resolveDirectPrep(
      [
        {
          externalId: "2:1",
          externalProductId: "105",
          quantity: 1,
          occurredAt: f.now,
          revenue: 2500,
        },
        {
          externalId: "2:2",
          externalProductId: "205",
          quantity: 1,
          occurredAt: f.now,
          revenue: 0,
        },
      ],
      "card",
    );
    expect(directResult.unmappedQuantity).toBe(0);
    expect(directResult.entries).toEqual([
      {
        productId: f.cashewDressingId,
        unitId: f.kgUnitId,
        quantity: 1,
        isRefund: false,
        externalId: "2:1",
        occurredAt: f.now,
      },
    ]);
  });
});
