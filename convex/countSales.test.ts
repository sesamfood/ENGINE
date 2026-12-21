/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, components } from "./_generated/api";
import schema from "./schema";
import betterAuthSchema from "./betterAuth/schema";
import { stockSalesFingerprint } from "./lib/salesStock";
import { salesOrderExternalId } from "./lib/salesRollup";

const modules = import.meta.glob("./**/*.ts");
const betterAuthModules = import.meta.glob("./betterAuth/**/*.ts");

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;

async function baCreate(
  t: ReturnType<typeof convexTest>,
  model: string,
  data: Record<string, unknown>,
) {
  return await t.mutation(components.betterAuth.adapter.create, {
    input: { model, data },
  } as never);
}

async function setupCountSalesFixture(t: ReturnType<typeof convexTest>) {
  process.env.SITE_URL = "http://localhost:3000";
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  const now = Date.UTC(2026, 5, 10, 20, 0);
  const from = Date.UTC(2026, 5, 8, 8, 0);
  const to = now;

  const user = await baCreate(t, "user", {
    name: "Ada Lovelace",
    email: `ada-${now}@example.com`,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  const org = await baCreate(t, "organization", {
    name: "Chain",
    slug: `chain-${now}`,
    createdAt: now,
  });
  await baCreate(t, "member", {
    organizationId: org._id,
    userId: user._id,
    role: "admin",
    createdAt: now,
  });
  const session = await baCreate(t, "session", {
    expiresAt: Date.now() + 3_600_000,
    token: `token-${now}`,
    createdAt: now,
    updatedAt: now,
    userId: user._id,
    activeOrganizationId: org._id,
  });
  const asUser = t.withIdentity({
    subject: user._id,
    issuer: "http://localhost:3000",
    tokenIdentifier: `http://localhost:3000|${user._id}`,
    sessionId: session._id,
  } as never);

  const fixture = await t.run(async (ctx) => {
    await ctx.db.insert("integrationSettings", {
      organizationId: org._id,
      integration: "onlinepos",
      enabled: true,
      updatedAt: now,
    });
    const locationId = await ctx.db.insert("locations", {
      organizationId: org._id,
      name: "Centrum",
      normalizedName: "centrum",
    });
    const categoryId = await ctx.db.insert("categories", {
      organizationId: org._id,
      name: "Mad",
      normalizedName: "mad",
    });
    const unitId = await ctx.db.insert("units", {
      organizationId: org._id,
      name: "stk",
      normalizedName: "stk",
    });
    const productId = await ctx.db.insert("products", {
      organizationId: org._id,
      name: "Burger",
      normalizedName: "burger",
      categoryId,
      defaultUnitId: unitId,
      status: "active",
      createdBy: user._id,
      updatedAt: now,
    });
    await ctx.db.insert("productUnits", {
      organizationId: org._id,
      productId,
      unitId,
      factorToDefault: 1,
    });
    const integrationId = await ctx.db.insert("onlinePosIntegrations", {
      organizationId: org._id,
      token: "test-token",
      companyId: 42,
      enabled: true,
      stockSyncEnabled: true,
      stockMappingRevision: 1,
      connectedAt: from - DAY_MS,
      updatedAt: now,
    });
    const connectionId = await ctx.db.insert("onlinePosLocationIntegrations", {
      organizationId: org._id,
      masterIntegrationId: integrationId,
      locationId,
      token: "loc-token",
      companyId: 42,
      connectedAt: from - DAY_MS,
      updatedAt: now,
    });
    await ctx.db.insert("onlinePosSyncStatus", {
      organizationId: org._id,
      locationId,
      state: "idle",
      syncedThroughAt: to + HOUR_MS,
      backfillThroughAt: from - DAY_MS,
      lastSuccessAt: to,
      updatedAt: to,
    });
    await ctx.db.insert("onlinePosProductMappings", {
      organizationId: org._id,
      integrationId: undefined,
      productId,
      onlinePosProductId: 1001,
    });
    const countId = await ctx.db.insert("counts", {
      organizationId: org._id,
      locationId,
      periodKey: "2026-06-10",
      status: "submitted",
      submittedAt: to,
      submittedByName: "Ada Lovelace",
      createdBy: user._id,
    });
    await ctx.db.insert("countReconciliationItems", {
      organizationId: org._id,
      countId,
      productId,
      productName: "Burger",
      defaultUnitName: "stk",
      defaultUnitId: unitId,
      expectedQuantity: 20,
      countedQuantity: 10,
      expectedSinceAt: from,
      onlinePosStockAccounting: true,
      onlinePosAppliedSalesQuantity: 0,
    });
    return {
      locationId,
      productId,
      unitId,
      integrationId,
      connectionId,
      countId,
    };
  });

  return { org, user, asUser, from, to, ...fixture };
}

test("buildCountWasteReport reuses fetched salesLines for stored and completed-day orders while handling straddling orders", async () => {
  const t = convexTest(schema, modules);
  const {
    org,
    asUser,
    from,
    to,
    locationId,
    productId,
    unitId,
    connectionId,
    countId,
  } = await setupCountSalesFixture(t);

  await t.run(async (ctx) => {
    // Order 1: Same day as `to`, with stored salesStockApplications matching fetchedLines
    // (reuses fetchedLines without re-querying salesLines)
    const order1Time = to - 2 * HOUR_MS;
    const order1Day = Date.UTC(2026, 5, 10, 0, 0);
    const order1Id = await ctx.db.insert("salesOrders", {
      organizationId: org._id,
      locationId,
      occurredAt: order1Time,
      dayStart: order1Day,
      orderNumber: 101,
      revenue: 20_000,
      itemCount: 2,
      paymentType: "card",
      department: "Main",
      source: "onlinePos",
      updatedAt: order1Time,
    });
    const order1Line = {
      externalId: "101:1",
      externalProductId: "1001",
      quantity: 2,
      occurredAt: order1Time,
      revenue: 20_000,
    };
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId: order1Id,
      occurredAt: order1Line.occurredAt,
      externalProductId: order1Line.externalProductId,
      productName: "Burger",
      quantity: order1Line.quantity,
      unitPrice: 10_000,
      revenue: order1Line.revenue,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: order1Line.externalId,
    });
    await ctx.db.insert("salesStockApplications", {
      organizationId: org._id,
      integrationId: undefined,
      mappingRevision: 1,
      locationId,
      source: "onlinePos",
      connectionId,
      externalId: `42:${salesOrderExternalId({
        locationId,
        dayStart: order1Day,
        orderNumber: 101,
        department: "Main",
      })}`,
      dayStart: order1Day,
      orderNumber: 101,
      department: "Main",
      fingerprint: stockSalesFingerprint([order1Line]),
      activationAt: from - DAY_MS,
      unmappedQuantity: 0,
      entries: [
        {
          externalId: order1Line.externalId,
          occurredAt: order1Time,
          productId,
          unitId,
          quantity: 2,
          eligible: true,
        },
      ],
      applied: [],
    });

    // Order 2: Earlier day (dayStart + 26h <= to), no salesStockApplications
    // (resolved directly from fetchedLines without re-querying salesLines)
    const order2Time = from + HOUR_MS;
    const order2Day = Date.UTC(2026, 5, 8, 0, 0);
    const order2Id = await ctx.db.insert("salesOrders", {
      organizationId: org._id,
      locationId,
      occurredAt: order2Time,
      dayStart: order2Day,
      orderNumber: 102,
      revenue: 30_000,
      itemCount: 3,
      paymentType: "card",
      department: "Main",
      source: "onlinePos",
      updatedAt: order2Time,
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId: order2Id,
      occurredAt: order2Time,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 3,
      unitPrice: 10_000,
      revenue: 30_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "102:1",
    });

    // Order 3: Straddles `from` (line 1 before `from`, line 2 after `from`)
    // Must fall back to full order read and only count the in-range entry (qty 1, not qty 4).
    const order3Day = Date.UTC(2026, 5, 8, 0, 0);
    const order3Before = from - 30_000;
    const order3Inside = from + 30_000;
    const order3Id = await ctx.db.insert("salesOrders", {
      organizationId: org._id,
      locationId,
      occurredAt: order3Before,
      dayStart: order3Day,
      orderNumber: 103,
      revenue: 50_000,
      itemCount: 5,
      paymentType: "card",
      department: "Main",
      source: "onlinePos",
      updatedAt: order3Inside,
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId: order3Id,
      occurredAt: order3Before,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 4,
      unitPrice: 10_000,
      revenue: 40_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "103:1",
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId: order3Id,
      occurredAt: order3Inside,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 1,
      unitPrice: 10_000,
      revenue: 10_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "103:2",
    });

    // Order 4: Straddles `to` (line 1 before `to`, line 2 after `to`)
    // Must detect totals mismatch, read full order, and only count line 1 (qty 1).
    const order4Day = Date.UTC(2026, 5, 10, 0, 0);
    const order4Inside = to - 30_000;
    const order4After = to + 30_000;
    const order4Id = await ctx.db.insert("salesOrders", {
      organizationId: org._id,
      locationId,
      occurredAt: order4Inside,
      dayStart: order4Day,
      orderNumber: 104,
      revenue: 30_000,
      itemCount: 3,
      paymentType: "card",
      department: "Main",
      source: "onlinePos",
      updatedAt: order4After,
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId: order4Id,
      occurredAt: order4Inside,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 1,
      unitPrice: 10_000,
      revenue: 10_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "104:1",
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId: order4Id,
      occurredAt: order4After,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 2,
      unitPrice: 10_000,
      revenue: 20_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "104:2",
    });
  });

  const report = await asUser.query(api.countSales.buildCountWasteReport, {
    countId,
  });

  expect(report.salesIncluded).toBe(true);
  expect(report.salesOmittedReason).toBeNull();
  // Total in-range sales: 2 (order 1) + 3 (order 2) + 1 (order 3) + 1 (order 4) = 7
  // Waste: expected (20) - sales (7) - counted (10) = 3
  expect(report.rows).toEqual([
    {
      productName: "Burger",
      defaultUnitName: "stk",
      expectedQuantity: 20,
      salesQuantity: 7,
      countedQuantity: 10,
      wasteQuantity: 3,
    },
  ]);
});

test("buildCountWasteReport uses pre-aggregated stockMovements when onlinePosStockAccounting is active and skips the 5,000 salesLines cap", async () => {
  const t = convexTest(schema, modules);
  const {
    org,
    asUser,
    from,
    to,
    locationId,
    productId,
    unitId,
    connectionId,
    countId,
  } = await setupCountSalesFixture(t);

  await t.run(async (ctx) => {
    const syncStatus = await ctx.db
      .query("onlinePosSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", org._id).eq("locationId", locationId),
      )
      .unique();
    await ctx.db.patch("onlinePosSyncStatus", syncStatus!._id, {
      stockRevision: 5,
    });
    const connection = (await ctx.db.get("onlinePosLocationIntegrations", connectionId))!;
    await ctx.db.patch("onlinePosIntegrations", connection.masterIntegrationId!, {
      stockSyncStartedAt: from - DAY_MS,
    });
    await ctx.db.insert("onlinePosStockSyncStatus", {
      organizationId: org._id,
      locationId,
      runToken: "run-1",
      activationAt: from - DAY_MS,
      state: "idle",
      updatedAt: to,
      lastSuccessAt: to,
      syncedThroughAt: to + HOUR_MS,
      salesStatusId: syncStatus!._id,
      orderRevisionsVersion: 1,
      salesRevision: 5,
      mappingRevision: 1,
      connectionId,
      connectedAt: connection.connectedAt,
      unmappedQuantity: 0,
    });

    // Previous Count movement + current Count movement linked via previousCountAt
    await ctx.db.insert("stockMovements", {
      organizationId: org._id,
      locationId,
      productId,
      unitId,
      kind: "count",
      quantity: 20,
      occurredAt: from,
    });
    await ctx.db.insert("stockMovements", {
      organizationId: org._id,
      locationId,
      productId,
      unitId,
      kind: "count",
      quantity: 10,
      occurredAt: to,
      sourceId: countId,
      previousCountAt: from,
      previousCountQuantity: 20,
      salesDeducted: true,
    });

    // Daily pre-aggregated sale movements inside [from, to) totaling 6 sold
    await ctx.db.insert("stockMovements", {
      organizationId: org._id,
      locationId,
      productId,
      unitId,
      kind: "sale",
      quantity: -4,
      occurredAt: from,
    });
    await ctx.db.insert("stockMovements", {
      organizationId: org._id,
      locationId,
      productId,
      unitId,
      kind: "sale",
      quantity: -2,
      occurredAt: from + DAY_MS,
    });
    // Sale outside the Count window must be ignored
    await ctx.db.insert("stockMovements", {
      organizationId: org._id,
      locationId,
      productId,
      unitId,
      kind: "sale",
      quantity: -99,
      occurredAt: from - HOUR_MS,
    });

    // Refund-to-waste included before Count reduces salesQuantity by 1 (6 - 1 = 5)
    // Note: _creationTime is Date.now() in convex-test, so set count.submittedAt in future
    // or test refund after Count; here we test a refund synced AFTER Count (_creationTime > to)
    // which must NOT reduce salesQuantity because expectedQuantity didn't include it.
    await ctx.db.insert("wasteRegistrations", {
      organizationId: org._id,
      locationId,
      locationName: "Centrum",
      productId,
      productName: "Burger",
      unitId,
      unitName: "stk",
      quantity: 1,
      quantityKey: "1",
      factorToDefault: 1,
      defaultUnitId: unitId,
      defaultUnitName: "stk",
      defaultQuantity: 1,
      status: "active",
      source: "onlinePos",
      activeIn30Days: true,
      activeIn90Days: true,
      registeredAt: from + 2 * HOUR_MS,
      registeredBy: "system",
      registeredByName: "OnlinePOS",
    });

    // Insert 5,005 raw salesLines to prove the 5,000-line cap is bypassed
    const orderId = await ctx.db.insert("salesOrders", {
      organizationId: org._id,
      locationId,
      occurredAt: from + HOUR_MS,
      dayStart: Date.UTC(2026, 5, 8, 0, 0),
      orderNumber: 999,
      revenue: 1000,
      itemCount: 5005,
      paymentType: "card",
      department: "Main",
      source: "onlinePos",
      updatedAt: from + HOUR_MS,
    });
    for (let i = 0; i < 5_005; i++) {
      await ctx.db.insert("salesLines", {
        organizationId: org._id,
        locationId,
        orderId,
        occurredAt: from + HOUR_MS + i,
        externalProductId: "1001",
        productName: "Burger",
        quantity: 1,
        unitPrice: 100,
        revenue: 100,
        pricingVersion: 1,
        source: "onlinePos",
        externalId: `999:${i}`,
      });
    }
  });

  const report = await asUser.query(api.countSales.buildCountWasteReport, {
    countId,
  });

  expect(report.salesIncluded).toBe(true);
  expect(report.salesOmittedReason).toBeNull();
  // Sales from stockMovements: 4 + 2 = 6; Waste: expected (20) - sales (6) - counted (10) = 4
  expect(report.rows).toEqual([
    {
      productName: "Burger",
      defaultUnitName: "stk",
      expectedQuantity: 20,
      salesQuantity: 6,
      countedQuantity: 10,
      wasteQuantity: 4,
    },
  ]);
});

test("buildCountWasteReport uses salesProductDaily for interior days in non-stock-accounting mode", async () => {
  const t = convexTest(schema, modules);
  const {
    org,
    asUser,
    from,
    to,
    locationId,
    productId,
    countId,
  } = await setupCountSalesFixture(t);

  await t.run(async (ctx) => {
    // Switch Count reconciliation row to non-stock-accounting mode
    const items = await ctx.db
      .query("countReconciliationItems")
      .withIndex("by_organizationId_and_countId", (q) =>
        q.eq("organizationId", org._id).eq("countId", countId),
      )
      .collect();
    for (const item of items) {
      await ctx.db.patch("countReconciliationItems", item._id, {
        onlinePosStockAccounting: false,
      });
    }

    // Europe/Copenhagen in June is UTC+2:
    // 2026-06-08 00:00 CEST = 2026-06-07T22:00:00Z
    // 2026-06-09 00:00 CEST = 2026-06-08T22:00:00Z (interior full day)
    // 2026-06-10 00:00 CEST = 2026-06-09T22:00:00Z
    const day8Start = Date.UTC(2026, 5, 7, 22, 0);
    const day9Start = Date.UTC(2026, 5, 8, 22, 0);
    const day10Start = Date.UTC(2026, 5, 9, 22, 0);

    const syncStatus = await ctx.db
      .query("onlinePosSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", org._id).eq("locationId", locationId),
      )
      .unique();
    await ctx.db.patch("onlinePosSyncStatus", syncStatus!._id, {
      productDailyFrom: day8Start,
    });

    // Interior day (June 9) rolled up in salesProductDaily: 5 sold
    await ctx.db.insert("salesProductDaily", {
      organizationId: org._id,
      locationId,
      dayStart: day9Start,
      date: "2026-06-09",
      source: "onlinePos",
      externalProductId: "1001",
      quantity: 5,
      revenue: 50_000,
      updatedAt: to,
    });
    // Boundary days in salesProductDaily must NOT be double-counted
    await ctx.db.insert("salesProductDaily", {
      organizationId: org._id,
      locationId,
      dayStart: day8Start,
      date: "2026-06-08",
      source: "onlinePos",
      externalProductId: "1001",
      quantity: 99,
      revenue: 990_000,
      updatedAt: to,
    });
    await ctx.db.insert("salesProductDaily", {
      organizationId: org._id,
      locationId,
      dayStart: day10Start,
      date: "2026-06-10",
      source: "onlinePos",
      externalProductId: "1001",
      quantity: 88,
      revenue: 880_000,
      updatedAt: to,
    });

    // Boundary day 1 (June 8): 1 line before `from` (ignored) + 1 line after `from` (qty 2)
    const orderId = await ctx.db.insert("salesOrders", {
      organizationId: org._id,
      locationId,
      occurredAt: from + HOUR_MS,
      dayStart: day8Start,
      orderNumber: 201,
      revenue: 20_000,
      itemCount: 2,
      paymentType: "card",
      department: "Main",
      source: "onlinePos",
      updatedAt: from + HOUR_MS,
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId,
      occurredAt: from - HOUR_MS,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 10,
      unitPrice: 10_000,
      revenue: 100_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "201:1",
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId,
      occurredAt: from + HOUR_MS,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 2,
      unitPrice: 10_000,
      revenue: 20_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "201:2",
    });

    // Boundary day 2 (June 10): 1 line before `to` (qty 1) + 1 line after `to` (ignored)
    const order2Id = await ctx.db.insert("salesOrders", {
      organizationId: org._id,
      locationId,
      occurredAt: to - HOUR_MS,
      dayStart: day10Start,
      orderNumber: 202,
      revenue: 10_000,
      itemCount: 1,
      paymentType: "card",
      department: "Main",
      source: "onlinePos",
      updatedAt: to - HOUR_MS,
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId: order2Id,
      occurredAt: to - HOUR_MS,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 1,
      unitPrice: 10_000,
      revenue: 10_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "202:1",
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId: order2Id,
      occurredAt: to + HOUR_MS,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 7,
      unitPrice: 10_000,
      revenue: 70_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "202:2",
    });
  });

  const report = await asUser.query(api.countSales.buildCountWasteReport, {
    countId,
  });

  expect(report.salesIncluded).toBe(true);
  expect(report.salesOmittedReason).toBeNull();
  // Sales: 2 (June 8 after from) + 5 (June 9 from salesProductDaily) + 1 (June 10 before to) = 8
  // Waste: expected (20) - sales (8) - counted (10) = 2
  expect(report.rows).toEqual([
    {
      productName: "Burger",
      defaultUnitName: "stk",
      expectedQuantity: 20,
      salesQuantity: 8,
      countedQuantity: 10,
      wasteQuantity: 2,
    },
  ]);
});

test("buildCountWasteReport falls back to raw salesLines when Count starts before stockSyncStartedAt even with stockSyncSinceLastCount", async () => {
  const t = convexTest(schema, modules);
  const {
    org,
    asUser,
    from,
    to,
    locationId,
    productId,
    unitId,
    connectionId,
    countId,
  } = await setupCountSalesFixture(t);

  await t.run(async (ctx) => {
    const activationAt = from + DAY_MS; // After `from`, before `to`
    const syncStatus = await ctx.db
      .query("onlinePosSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", org._id).eq("locationId", locationId),
      )
      .unique();
    await ctx.db.patch("onlinePosSyncStatus", syncStatus!._id, {
      stockRevision: 2,
    });
    const connection = (await ctx.db.get("onlinePosLocationIntegrations", connectionId))!;
    await ctx.db.patch("onlinePosIntegrations", connection.masterIntegrationId!, {
      stockSyncStartedAt: activationAt,
      stockSyncSinceLastCount: true,
    });
    await ctx.db.insert("onlinePosStockSyncStatus", {
      organizationId: org._id,
      locationId,
      runToken: "run-2",
      activationAt,
      state: "idle",
      updatedAt: to,
      lastSuccessAt: to,
      syncedThroughAt: to + HOUR_MS,
      salesStatusId: syncStatus!._id,
      orderRevisionsVersion: 1,
      salesRevision: 2,
      mappingRevision: 1,
      connectionId,
      connectedAt: connection.connectedAt,
      unmappedQuantity: 0,
    });
    await ctx.db.insert("stockMovements", {
      organizationId: org._id,
      locationId,
      productId,
      unitId,
      kind: "count",
      quantity: 10,
      occurredAt: to,
      sourceId: countId,
      previousCountAt: from,
      previousCountQuantity: 20,
      salesDeducted: true,
    });
    // Raw sale before activationAt (not logged in stockMovements)
    const saleTime = from + HOUR_MS;
    const orderId = await ctx.db.insert("salesOrders", {
      organizationId: org._id,
      locationId,
      occurredAt: saleTime,
      dayStart: Date.UTC(2026, 5, 8, 0, 0),
      orderNumber: 301,
      revenue: 70_000,
      itemCount: 7,
      paymentType: "card",
      department: "Main",
      source: "onlinePos",
      updatedAt: saleTime,
    });
    await ctx.db.insert("salesLines", {
      organizationId: org._id,
      locationId,
      orderId,
      occurredAt: saleTime,
      externalProductId: "1001",
      productName: "Burger",
      quantity: 7,
      unitPrice: 10_000,
      revenue: 70_000,
      pricingVersion: 1,
      source: "onlinePos",
      externalId: "301:1",
    });
  });

  const report = await asUser.query(api.countSales.buildCountWasteReport, {
    countId,
  });

  expect(report.salesIncluded).toBe(true);
  // Must read the 7 pre-activation sales from raw salesLines, not 0 from stockMovements
  expect(report.rows).toEqual([
    {
      productName: "Burger",
      defaultUnitName: "stk",
      expectedQuantity: 20,
      salesQuantity: 7,
      countedQuantity: 10,
      wasteQuantity: 3,
    },
  ]);
});

test("buildCountWasteReport subtracts refund-to-waste included at Count on the stockMovements fast path", async () => {
  const t = convexTest(schema, modules);
  const {
    org,
    asUser,
    from,
    locationId,
    productId,
    unitId,
    connectionId,
    countId,
  } = await setupCountSalesFixture(t);

  await t.run(async (ctx) => {
    // Place submittedAt after Date.now() so the inserted wasteRegistrations row has _creationTime <= submittedAt
    const futureTo = Date.now() + HOUR_MS;
    await ctx.db.patch("counts", countId, { submittedAt: futureTo });
    const syncStatus = await ctx.db
      .query("onlinePosSyncStatus")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", org._id).eq("locationId", locationId),
      )
      .unique();
    await ctx.db.patch("onlinePosSyncStatus", syncStatus!._id, {
      syncedThroughAt: futureTo + HOUR_MS,
      stockRevision: 3,
    });
    const connection = (await ctx.db.get("onlinePosLocationIntegrations", connectionId))!;
    await ctx.db.patch("onlinePosIntegrations", connection.masterIntegrationId!, {
      stockSyncStartedAt: from - DAY_MS,
    });
    await ctx.db.insert("onlinePosStockSyncStatus", {
      organizationId: org._id,
      locationId,
      runToken: "run-3",
      activationAt: from - DAY_MS,
      state: "idle",
      updatedAt: futureTo,
      lastSuccessAt: futureTo,
      syncedThroughAt: futureTo + HOUR_MS,
      salesStatusId: syncStatus!._id,
      orderRevisionsVersion: 1,
      salesRevision: 3,
      mappingRevision: 1,
      connectionId,
      connectedAt: connection.connectedAt,
      unmappedQuantity: 0,
    });
    await ctx.db.insert("stockMovements", {
      organizationId: org._id,
      locationId,
      productId,
      unitId,
      kind: "count",
      quantity: 10,
      occurredAt: futureTo,
      sourceId: countId,
      previousCountAt: from,
      previousCountQuantity: 20,
      salesDeducted: true,
    });
    // Gross sale of 6 in stockMovements; 1 refund-to-waste was already deducted from expectedQuantity (19)
    await ctx.db.insert("stockMovements", {
      organizationId: org._id,
      locationId,
      productId,
      unitId,
      kind: "sale",
      quantity: -6,
      occurredAt: from + HOUR_MS,
    });
    const items = await ctx.db
      .query("countReconciliationItems")
      .withIndex("by_organizationId_and_countId", (q) =>
        q.eq("organizationId", org._id).eq("countId", countId),
      )
      .collect();
    await ctx.db.patch("countReconciliationItems", items[0]._id, {
      expectedQuantity: 19,
      countedQuantity: 14,
    });
    await ctx.db.insert("wasteRegistrations", {
      organizationId: org._id,
      locationId,
      locationName: "Centrum",
      productId,
      productName: "Burger",
      unitId,
      unitName: "stk",
      quantity: 1,
      quantityKey: "1",
      factorToDefault: 1,
      defaultUnitId: unitId,
      defaultUnitName: "stk",
      defaultQuantity: 1,
      status: "active",
      source: "onlinePos",
      activeIn30Days: true,
      activeIn90Days: true,
      registeredAt: from + 2 * HOUR_MS,
      registeredBy: "system",
      registeredByName: "OnlinePOS",
    });
  });

  const report = await asUser.query(api.countSales.buildCountWasteReport, {
    countId,
  });

  expect(report.salesIncluded).toBe(true);
  // Sales: 6 (stockMovements) - 1 (includedAtCount refund-to-waste) = 5
  // Waste: expected (19) - sales (5) - counted (14) = 0 -> omitted from waste rows
  expect(report.rows).toEqual([]);
});
