/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { zonedStart } from "../lib/date";
import { internal } from "./_generated/api";
import { queueFinancialRange } from "./integrations/onlinepos/financial";
import { queueLaborMonth, readLaborMonth } from "./integrations/workfeed/labor";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const HOUR_MS = 60 * 60 * 1_000;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("OnlinePOS financial sync skips closed/already-synced months and unchanged salesDaily rows", async () => {
  vi.useFakeTimers();
  // 2026-12-09 08:00 UTC (Europe/Copenhagen -> 09:00 CET, yesterday = 2026-12-08)
  const t0 = Date.UTC(2026, 11, 9, 8, 0);
  vi.setSystemTime(t0);

  const t = convexTest(schema, modules);
  const organizationId = "org-onlinepos-fin";
  const timeZone = "Europe/Copenhagen";

  const { locationId, day1Start, day2Start } = await t.run(async (ctx) => {
    await ctx.db.insert("integrationSettings", {
      organizationId,
      integration: "onlinepos",
      enabled: true,
      updatedAt: t0,
    });
    const locationId = await ctx.db.insert("locations", {
      organizationId,
      name: "City",
      normalizedName: "city",
      timeZone,
    });
    const masterId = await ctx.db.insert("onlinePosIntegrations", {
      organizationId,
      token: "master-token",
      companyId: 100,
      enabled: true,
      connectedAt: t0,
      updatedAt: t0,
    });
    await ctx.db.insert("onlinePosLocationIntegrations", {
      organizationId,
      masterIntegrationId: masterId,
      locationId,
      token: "loc-token",
      companyId: 101,
      connectedAt: t0,
      updatedAt: t0,
    });
    const day1Start = zonedStart("2026-12-01", timeZone);
    const day2Start = zonedStart("2026-12-02", timeZone);
    await ctx.db.insert("salesDaily", {
      organizationId,
      locationId,
      dayStart: day1Start,
      date: "2026-12-01",
      revenue: 10_000,
      orderCount: 10,
      itemCount: 20,
      updatedAt: t0,
    });
    await ctx.db.insert("salesDaily", {
      organizationId,
      locationId,
      dayStart: day2Start,
      date: "2026-12-02",
      revenue: 15_000,
      orderCount: 15,
      itemCount: 30,
      updatedAt: t0,
    });
    return { locationId, day1Start, day2Start };
  });

  // Queue initial sync for 2026-11 (closed) and 2026-12 through 2026-12-01.
  const firstQueued = await t.run(async (ctx) =>
    queueFinancialRange(ctx, {
      organizationId,
      locationId,
      fromMonth: "2026-11",
      toMonth: "2026-12",
      through: "2026-12-01",
      onlyMissing: true,
    }),
  );
  expect(firstQueued).toBe(true);

  const initialRecords = await t.run(async (ctx) => {
    const nov = await ctx.db
      .query("onlinePosFinancialMonths")
      .withIndex("by_organizationId_and_locationId_and_month", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("month", "2026-11"),
      )
      .unique();
    const dec = await ctx.db
      .query("onlinePosFinancialMonths")
      .withIndex("by_organizationId_and_locationId_and_month", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("month", "2026-12"),
      )
      .unique();
    return { nov: nov!, dec: dec! };
  });

  const novDays = Array.from({ length: 30 }, (_, index) => ({
    date: `2026-11-${String(index + 1).padStart(2, "0")}`,
    netRevenue: 5_000,
    transactionCount: 5,
  }));

  await t.mutation(internal.onlinePosFinancial.publishMonth, {
    organizationId,
    locationId,
    months: ["2026-11", "2026-12"],
    through: "2026-12-01",
    sourceKey: initialRecords.nov.sourceKey,
    runToken: initialRecords.nov.runToken!,
    month: "2026-11",
    days: novDays,
  });
  await t.mutation(internal.onlinePosFinancial.publishMonth, {
    organizationId,
    locationId,
    months: ["2026-11", "2026-12"],
    through: "2026-12-01",
    sourceKey: initialRecords.dec.sourceKey,
    runToken: initialRecords.dec.runToken!,
    month: "2026-12",
    days: [{ date: "2026-12-01", netRevenue: 10_000, transactionCount: 10 }],
  });

  // 6 hours later (same day, same through): BOTH months are already synced -> skip!
  const t6h = t0 + 6 * HOUR_MS;
  vi.setSystemTime(t6h);
  const sameDayQueued = await t.run(async (ctx) =>
    queueFinancialRange(ctx, {
      organizationId,
      locationId,
      fromMonth: "2026-11",
      toMonth: "2026-12",
      through: "2026-12-01",
      onlyMissing: true,
    }),
  );
  expect(sameDayQueued).toBe(false);

  // Next day (through advances to 2026-12-02): closed 2026-11 is skipped, ONLY 2026-12 queues!
  const tNextDay = t0 + 24 * HOUR_MS;
  vi.setSystemTime(tNextDay);
  const nextDayQueued = await t.run(async (ctx) =>
    queueFinancialRange(ctx, {
      organizationId,
      locationId,
      fromMonth: "2026-11",
      toMonth: "2026-12",
      through: "2026-12-02",
      onlyMissing: true,
    }),
  );
  expect(nextDayQueued).toBe(true);

  const nextRecords = await t.run(async (ctx) => {
    const nov = await ctx.db
      .query("onlinePosFinancialMonths")
      .withIndex("by_organizationId_and_locationId_and_month", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("month", "2026-11"),
      )
      .unique();
    const dec = await ctx.db
      .query("onlinePosFinancialMonths")
      .withIndex("by_organizationId_and_locationId_and_month", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("month", "2026-12"),
      )
      .unique();
    return { nov: nov!, dec: dec! };
  });

  expect(nextRecords.nov.state).toBe("idle");
  expect(nextRecords.nov.updatedAt).toBe(t0);
  expect(nextRecords.dec.state).toBe("queued");

  // Publish 2026-12 through 2026-12-02 with day 1 unchanged and day 2 new.
  await t.mutation(internal.onlinePosFinancial.publishMonth, {
    organizationId,
    locationId,
    months: ["2026-12"],
    through: "2026-12-02",
    sourceKey: nextRecords.dec.sourceKey,
    runToken: nextRecords.dec.runToken!,
    month: "2026-12",
    days: [
      { date: "2026-12-01", netRevenue: 10_000, transactionCount: 10 },
      { date: "2026-12-02", netRevenue: 15_000, transactionCount: 15 },
    ],
  });

  const dailyRows = await t.run(async (ctx) => {
    const day1 = await ctx.db
      .query("salesDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("dayStart", day1Start),
      )
      .unique();
    const day2 = await ctx.db
      .query("salesDaily")
      .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("dayStart", day2Start),
      )
      .unique();
    return { day1, day2 };
  });

  // Unchanged day 1 was NOT patched (syncedAt stays at t0); new day 2 got syncedAt = tNextDay.
  expect(dailyRows.day1?.financial?.syncedAt).toBe(t0);
  expect(dailyRows.day2?.financial?.syncedAt).toBe(tNextDay);
  // A manual refresh is not limited to missing months.
  const manualQueued = await t.run(async (ctx) =>
    queueFinancialRange(ctx, {
      organizationId,
      locationId,
      fromMonth: "2026-11",
      toMonth: "2026-11",
      through: "2026-12-02",
    }),
  );
  expect(manualQueued).toBe(true);
});

test("Workfeed labor sync skips closed/already-synced months, preserves unchanged daily rows, and keeps partial-month reads valid", async () => {
  vi.useFakeTimers();
  const t0 = Date.UTC(2026, 11, 9, 8, 0);
  vi.setSystemTime(t0);

  const t = convexTest(schema, modules);
  const organizationId = "org-workfeed-labor";

  const locationId = await t.run(async (ctx) => {
    await ctx.db.insert("integrationSettings", {
      organizationId,
      integration: "workfeed",
      enabled: true,
      updatedAt: t0,
    });
    const locationId = await ctx.db.insert("locations", {
      organizationId,
      name: "Vesterbro",
      normalizedName: "vesterbro",
    });
    await ctx.db.insert("workfeedIntegrations", {
      organizationId,
      apiKey: "secret",
      companyId: "wf-co",
      enabled: true,
      connectedAt: t0,
      updatedAt: t0,
    });
    await ctx.db.insert("workfeedLocationMappings", {
      organizationId,
      locationId,
      departmentId: "dept-1",
      departmentName: "Vesterbro",
      updatedAt: t0,
    });
    return locationId;
  });

  // Queue closed previousMonth (2026-11) and currentMonth (2026-12 through 2026-12-01).
  const queuedNov = await t.run(async (ctx) =>
    queueLaborMonth(ctx, {
      organizationId,
      locationId,
      month: "2026-11",
      through: "2026-11-30",
    }),
  );
  const queuedDec = await t.run(async (ctx) =>
    queueLaborMonth(ctx, {
      organizationId,
      locationId,
      month: "2026-12",
      through: "2026-12-01",
    }),
  );
  expect(queuedNov).toBe(true);
  expect(queuedDec).toBe(true);

  const statuses = await t.run(async (ctx) => {
    const nov = await ctx.db
      .query("workfeedLaborSyncStatus")
      .withIndex("by_organizationId_and_locationId_and_month", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("month", "2026-11"),
      )
      .unique();
    const dec = await ctx.db
      .query("workfeedLaborSyncStatus")
      .withIndex("by_organizationId_and_locationId_and_month", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("month", "2026-12"),
      )
      .unique();
    return { nov: nov!, dec: dec! };
  });

  await t.mutation(internal.workfeedLabor.beginMonth, {
    statusId: statuses.nov._id,
    runToken: statuses.nov.runToken,
  });
  await t.mutation(internal.workfeedLabor.storeMonth, {
    statusId: statuses.nov._id,
    runToken: statuses.nov.runToken,
    rows: Array.from({ length: 30 }, (_, index) => ({
      date: `2026-11-${String(index + 1).padStart(2, "0")}`,
      laborCostMinor: 25_000,
    })),
  });

  await t.mutation(internal.workfeedLabor.beginMonth, {
    statusId: statuses.dec._id,
    runToken: statuses.dec.runToken,
  });
  await t.mutation(internal.workfeedLabor.storeMonth, {
    statusId: statuses.dec._id,
    runToken: statuses.dec.runToken,
    rows: [{ date: "2026-12-01", laborCostMinor: 30_000 }],
  });

  // 7 hours later (> old 6h REFRESH_MS): BOTH closed previousMonth and already-synced currentMonth MUST be skipped!
  const t7h = t0 + 7 * HOUR_MS;
  vi.setSystemTime(t7h);
  const retryNov = await t.run(async (ctx) =>
    queueLaborMonth(ctx, {
      organizationId,
      locationId,
      month: "2026-11",
      through: "2026-11-30",
    }, true),
  );
  const retryDec = await t.run(async (ctx) =>
    queueLaborMonth(ctx, {
      organizationId,
      locationId,
      month: "2026-12",
      through: "2026-12-01",
    }, true),
  );
  expect(retryNov).toBe(false);
  expect(retryDec).toBe(false);

  // Next day (through advances to 2026-12-02): 2026-12 queues, 2026-11 stays skipped.
  const tNextDay = t0 + 24 * HOUR_MS;
  vi.setSystemTime(tNextDay);
  const novNextDay = await t.run(async (ctx) =>
    queueLaborMonth(ctx, {
      organizationId,
      locationId,
      month: "2026-11",
      through: "2026-11-30",
    }, true),
  );
  const decNextDay = await t.run(async (ctx) =>
    queueLaborMonth(ctx, {
      organizationId,
      locationId,
      month: "2026-12",
      through: "2026-12-02",
    }, true),
  );
  expect(novNextDay).toBe(false);
  expect(decNextDay).toBe(true);

  const decStatus2 = await t.run(async (ctx) =>
    ctx.db.get("workfeedLaborSyncStatus", statuses.dec._id),
  );
  await t.mutation(internal.workfeedLabor.beginMonth, {
    statusId: statuses.dec._id,
    runToken: decStatus2!.runToken,
  });
  await t.mutation(internal.workfeedLabor.storeMonth, {
    statusId: statuses.dec._id,
    runToken: decStatus2!.runToken,
    rows: [
      { date: "2026-12-01", laborCostMinor: 30_000 },
      { date: "2026-12-02", laborCostMinor: 40_000 },
    ],
  });

  const dailyAndRead = await t.run(async (ctx) => {
    const day1 = await ctx.db
      .query("workfeedLaborDaily")
      .withIndex("by_organizationId_and_locationId_and_date", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("date", "2026-12-01"),
      )
      .unique();
    const day2 = await ctx.db
      .query("workfeedLaborDaily")
      .withIndex("by_organizationId_and_locationId_and_date", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", locationId)
          .eq("date", "2026-12-02"),
      )
      .unique();
    const partialRead = await readLaborMonth(ctx, {
      organizationId,
      locationId,
      month: "2026-12",
      through: "2026-12-01",
    });
    const fullRead = await readLaborMonth(ctx, {
      organizationId,
      locationId,
      month: "2026-12",
      through: "2026-12-02",
    });
    return { day1, day2, partialRead, fullRead };
  });

  // Unchanged day 1 was NOT replaced (updatedAt stays at t0), new day 2 has updatedAt = tNextDay.
  expect(dailyAndRead.day1?.updatedAt).toBe(t0);
  expect(dailyAndRead.day2?.updatedAt).toBe(tNextDay);
  // Partial-month read (through < coveredThrough) succeeds even when unchanged rows have older updatedAt.
  expect(dailyAndRead.partialRead.reason).toBeNull();
  expect(dailyAndRead.partialRead.amount).toBe(30_000);
  expect(dailyAndRead.fullRead.reason).toBeNull();
  expect(dailyAndRead.fullRead.amount).toBe(70_000);
});
