/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { dayStartOf } from "./lib/salesRollup";
import {
  DASHBOARD_HEALTH_SUCCESS_STEP_MS,
  syncOnlinePosDashboardHealth,
} from "./integrations/onlinepos/lib/dashboardHealth";
import { getOnlinePosDashboardHealth } from "./lib/dashboardMetrics";

const modules = import.meta.glob("./**/*.ts");

test("tidszonegenopbygning bevarer omsætningen og kan genstartes", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const organizationId = "org";
  const originalTimeZone = "Europe/Copenhagen";
  const nextTimeZone = "America/New_York";
  const occurredAt = Date.UTC(2026, 7, 10, 0, 30);
  const { locationId, statusId } = await t.run(async (ctx) => {
    const locationId = await ctx.db.insert("locations", {
      organizationId,
      name: "Centrum",
      normalizedName: "centrum",
      timeZone: originalTimeZone,
    });
    const statusId = await ctx.db.insert("onlinePosSyncStatus", {
      organizationId,
      locationId,
      state: "idle",
      dayStartRerollToken: "initial",
      dayStartRerollTimeZone: originalTimeZone,
      updatedAt: Date.now(),
    });
    const dayStart = dayStartOf(occurredAt, originalTimeZone);
    await ctx.db.insert("salesOrders", {
      organizationId,
      locationId,
      occurredAt,
      dayStart,
      orderNumber: 1,
      revenue: 12_500,
      itemCount: 2,
      paymentType: "card",
      department: "counter",
      source: "onlinePos",
      externalId: "1",
      updatedAt: Date.now(),
    });
    await ctx.db.insert("salesDaily", {
      organizationId,
      locationId,
      dayStart,
      date: "2026-08-10",
      revenue: 12_500,
      orderCount: 1,
      itemCount: 2,
      updatedAt: Date.now(),
    });
    return { locationId, statusId };
  });

  const noOp = await t.mutation(
    internal.onlinePosSync.rerollLocationDayStarts,
    {
      organizationId,
      locationId,
      timeZone: originalTimeZone,
      token: "initial",
      phase: "orders",
    },
  );
  expect(noOp.patched).toBe(0);
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());

  await t.run(async (ctx) => {
    await ctx.db.patch("locations", locationId, { timeZone: nextTimeZone });
    await ctx.db.patch("onlinePosSyncStatus", statusId, {
      dayStartRerollToken: "next",
      dayStartRerollTimeZone: nextTimeZone,
      updatedAt: Date.now(),
    });
  });
  await t.mutation(internal.onlinePosSync.rerollLocationDayStarts, {
    organizationId,
    locationId,
    timeZone: nextTimeZone,
    token: "next",
    phase: "orders",
  });
  await t.mutation(internal.onlinePosSync.rerollLocationDayStarts, {
    organizationId,
    locationId,
    timeZone: nextTimeZone,
    token: "next",
    phase: "orders",
  });
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());

  const result = await t.run(async (ctx) => {
    const orders = await ctx.db
      .query("salesOrders")
      .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .take(10);
    const daily = await ctx.db
      .query("salesDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", locationId),
      )
      .take(10);
    return { orders, daily };
  });
  expect(result.orders[0]?.dayStart).toBe(
    dayStartOf(occurredAt, nextTimeZone),
  );
  expect(result.daily.reduce((sum, day) => sum + day.revenue, 0)).toBe(
    result.orders.reduce((sum, order) => sum + order.revenue, 0),
  );
  vi.useRealTimers();
});

async function seedLiveLocation(t: ReturnType<typeof convexTest>) {
  return await t.run(async (ctx) => {
    const organizationId = "org-live";
    await ctx.db.insert("integrationSettings", {
      organizationId,
      integration: "onlinepos",
      enabled: true,
      updatedAt: Date.now(),
    });
    const locationId = await ctx.db.insert("locations", {
      organizationId,
      name: "Centrum",
      normalizedName: "centrum",
      timeZone: "Europe/Copenhagen",
    });
    const statusId = await ctx.db.insert("onlinePosSyncStatus", {
      organizationId,
      locationId,
      state: "idle",
      runToken: "run-1",
      updatedAt: Date.now(),
    });
    return { organizationId, locationId, statusId };
  });
}

const saleLine = {
  externalId: "line-1",
  orderNumber: 7,
  occurredAt: Date.UTC(2026, 7, 10, 10),
  externalProductId: "42",
  productName: "Burger",
  quantity: 2,
  unitPrice: 5_000,
  revenue: 10_000,
  paymentType: "card",
  department: "counter",
};

test("uændrede salgslinjer giver ingen ændringer ved ny indlæsning", async () => {
  const t = convexTest(schema, modules);
  const { organizationId, locationId, statusId } = await seedLiveLocation(t);
  const args = {
    organizationId,
    locationId,
    runToken: "run-1",
    timeZone: "Europe/Copenhagen",
    lines: [saleLine],
  };
  expect(await t.mutation(internal.onlinePosSync.ingestSalesBatch, args)).toEqual({ changed: true });
  const before = await t.run((ctx) => ctx.db.get("onlinePosSyncStatus", statusId));
  const productsBefore = await t.run((ctx) => ctx.db.query("onlinePosSoldProducts").collect());

  expect(await t.mutation(internal.onlinePosSync.ingestSalesBatch, args)).toEqual({ changed: false });
  const after = await t.run((ctx) => ctx.db.get("onlinePosSyncStatus", statusId));
  const productsAfter = await t.run((ctx) => ctx.db.query("onlinePosSoldProducts").collect());
  expect(after).toEqual(before);
  expect(productsAfter).toEqual(productsBefore);
});

test("gemt dag serialiseres som kildelinjerne til reconcile-hash", async () => {
  const t = convexTest(schema, modules);
  const { organizationId, locationId } = await seedLiveLocation(t);
  await t.mutation(internal.onlinePosSync.ingestSalesBatch, {
    organizationId,
    locationId,
    runToken: "run-1",
    timeZone: "Europe/Copenhagen",
    lines: [saleLine],
  });
  const page = await t.query(internal.onlinePosSync.getStoredDayHashPage, {
    organizationId,
    locationId,
    runToken: "run-1",
    dayStart: dayStartOf(saleLine.occurredAt, "Europe/Copenhagen"),
    cursor: null,
  });
  expect(page.eligible).toBe(true);
  expect(page.lines).toEqual([
    JSON.stringify([
      saleLine.externalId,
      saleLine.orderNumber,
      saleLine.occurredAt,
      saleLine.externalProductId,
      saleLine.quantity,
      saleLine.unitPrice,
      saleLine.revenue,
      saleLine.paymentType,
      saleLine.department,
      saleLine.productName,
    ]),
  ]);
  expect(page.dailySummary).toEqual({ revenue: 10_000, orderCount: 1, itemCount: 2 });
});

test("reconcile af én dag markerer kun lagerændring fra den dag", async () => {
  const t = convexTest(schema, modules);
  const { organizationId, locationId, statusId } = await seedLiveLocation(t);
  await t.mutation(internal.onlinePosSync.ingestSalesBatch, {
    organizationId,
    locationId,
    runToken: "run-1",
    timeZone: "Europe/Copenhagen",
    lines: [saleLine],
  });
  const dayStart = dayStartOf(saleLine.occurredAt, "Europe/Copenhagen");
  await t.run((ctx) =>
    ctx.db.patch("onlinePosSyncStatus", statusId, {
      stockChangedFrom: undefined,
      stockFullSyncRevision: undefined,
    }),
  );
  await t.mutation(internal.onlinePosSync.deleteDayOrdersPage, {
    organizationId,
    locationId,
    runToken: "run-1",
    dayStart,
    cursor: null,
  });
  const status = await t.run((ctx) => ctx.db.get("onlinePosSyncStatus", statusId));
  expect(status?.stockChangedFrom).toBe(dayStart);
  expect(status?.stockFullSyncRevision).toBeUndefined();
  expect(status?.stockRemovedRevision).toBe(status?.stockRevision);
});

test("onlinePosDashboardHealth coarsens lastSuccessAt, skips no-op writes, and falls back when missing", async () => {
  const t = convexTest(schema, modules);
  const { organizationId, locationId, statusId } = await seedLiveLocation(t);
  const t0 = Date.UTC(2026, 6, 15, 8, 0, 0);

  // Fallback reads from onlinePosSyncStatus when onlinePosDashboardHealth is missing.
  await t.run((ctx) =>
    ctx.db.patch("onlinePosSyncStatus", statusId, {
      lastSuccessAt: t0,
      dailyHistoryFrom: t0 - 86_400_000,
    }),
  );
  const fallback = await t.run((ctx) =>
    getOnlinePosDashboardHealth(ctx, organizationId, locationId),
  );
  expect(fallback).toEqual({
    hasError: false,
    lastSuccessAt: t0,
    dailyHistoryFrom: t0 - 86_400_000,
    rerollInProgress: false,
    productDailyFrom: undefined,
  });

  // Backfill creates the companion health row.
  const backfilled = await t.mutation(
    internal.onlinePosSync.backfillOnlinePosDashboardHealth,
    {},
  );
  expect(backfilled).toEqual({ processed: 1, written: 1, isDone: true });

  // Routine sync success within the coarsening window does not rewrite the health row.
  const withinWindowWrite = await t.run((ctx) =>
    syncOnlinePosDashboardHealth(ctx, {
      organizationId,
      locationId,
      state: "idle",
      lastSuccessAt: t0 + DASHBOARD_HEALTH_SUCCESS_STEP_MS - 60_000,
      dailyHistoryFrom: t0 - 86_400_000,
    }),
  );
  expect(withinWindowWrite).toBe(false);

  // A success past the coarsening window updates lastSuccessAt.
  const afterWindowWrite = await t.run((ctx) =>
    syncOnlinePosDashboardHealth(ctx, {
      organizationId,
      locationId,
      state: "idle",
      lastSuccessAt: t0 + DASHBOARD_HEALTH_SUCCESS_STEP_MS,
      dailyHistoryFrom: t0 - 86_400_000,
    }),
  );
  expect(afterWindowWrite).toBe(true);

  // Error transitions and recovery update immediately.
  const errorWrite = await t.run((ctx) =>
    syncOnlinePosDashboardHealth(ctx, {
      organizationId,
      locationId,
      state: "error",
      lastError: "Timeout",
      lastSuccessAt: t0 + DASHBOARD_HEALTH_SUCCESS_STEP_MS,
      dailyHistoryFrom: t0 - 86_400_000,
    }),
  );
  expect(errorWrite).toBe(true);
  const healthOnError = await t.run((ctx) =>
    getOnlinePosDashboardHealth(ctx, organizationId, locationId),
  );
  expect(healthOnError?.hasError).toBe(true);

  const recoveryAt = t0 + DASHBOARD_HEALTH_SUCCESS_STEP_MS + 60_000;
  const recoveryWrite = await t.run((ctx) =>
    syncOnlinePosDashboardHealth(ctx, {
      organizationId,
      locationId,
      state: "idle",
      lastSuccessAt: recoveryAt,
      dailyHistoryFrom: t0 - 86_400_000,
    }),
  );
  expect(recoveryWrite).toBe(true);
  const healthAfterRecovery = await t.run((ctx) =>
    getOnlinePosDashboardHealth(ctx, organizationId, locationId),
  );
  expect(healthAfterRecovery?.hasError).toBe(false);
  expect(healthAfterRecovery?.lastSuccessAt).toBe(recoveryAt);
});
