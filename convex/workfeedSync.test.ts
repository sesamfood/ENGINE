/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import { shiftWindow } from "./integrations/workfeed/sync";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const DAY_MS = 24 * 60 * 60 * 1_000;
const CHUNK_MS = 7 * DAY_MS;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("shiftWindow keeps chunk starts stable across daily runs", () => {
  const day0 = Date.UTC(2026, 11, 9, 3, 17);
  const starts = (now: number) => {
    const { windowStart, windowEnd, chunkCount } = shiftWindow(now);
    expect(windowStart % CHUNK_MS).toBe(0);
    expect(windowEnd - windowStart).toBe(chunkCount * CHUNK_MS);
    const anchor = Math.floor(now / DAY_MS) * DAY_MS;
    expect(windowStart).toBeLessThanOrEqual(anchor - 30 * DAY_MS);
    expect(windowEnd).toBeGreaterThanOrEqual(anchor + 61 * DAY_MS);
    return Array.from({ length: chunkCount }, (_, i) => windowStart + i * CHUNK_MS);
  };
  const today = new Set(starts(day0));
  const tomorrow = starts(day0 + DAY_MS);
  expect(tomorrow.filter((start) => today.has(start)).length).toBeGreaterThanOrEqual(12);
});

test("an unchanged shift chunk is skipped on the next daily run", async () => {
  vi.useFakeTimers();
  const day0 = Date.UTC(2026, 11, 9, 3, 17);
  vi.setSystemTime(day0);

  const t = convexTest(schema, modules);
  const organizationId = "org-workfeed-cache";
  const companyId = "company-1";
  const w0 = shiftWindow(day0);
  const chunkFrom = w0.windowStart;
  const chunkTo = chunkFrom + CHUNK_MS;
  const shiftStart = chunkFrom + 10 * 60 * 60 * 1_000;
  const shiftEnd = shiftStart + 4 * 60 * 60 * 1_000;

  const { employeeId, statusId } = await t.run(async (ctx) => {
    await ctx.db.insert("integrationSettings", {
      organizationId,
      integration: "workfeed",
      enabled: true,
      updatedAt: day0,
    });
    await ctx.db.insert("workfeedIntegrations", {
      organizationId,
      apiKey: "secret",
      companyId,
      enabled: true,
      connectedAt: day0,
      updatedAt: day0,
    });
    const locationId = await ctx.db.insert("locations", {
      organizationId,
      name: "Centrum",
      normalizedName: "centrum",
    });
    await ctx.db.insert("workfeedLocationMappings", {
      organizationId,
      locationId,
      departmentId: "dept-1",
      departmentName: "Centrum",
      updatedAt: day0,
    });
    const employeeId = await ctx.db.insert("employees", {
      organizationId,
      firstName: "Anna",
      lastName: "Hansen",
      displayName: "Anna Hansen",
      normalizedName: "anna hansen",
      imageUrl: null,
      active: true,
      updatedAt: day0,
    });
    await ctx.db.insert("workfeedEmployeeMappings", {
      organizationId,
      companyId,
      externalEmployeeId: "ext-emp-1",
      employeeId,
      syncToken: "employees:1",
      lastSeenAt: day0,
    });
    const statusId = await ctx.db.insert("workfeedSyncStatus", {
      organizationId,
      state: "running",
      runKind: "shifts",
      runToken: "shifts:day0",
      pendingShiftChunks: 1,
      lastEmployeeCompanyId: companyId,
      shiftChunkHashes: ["v2:legacy"],
      updatedAt: day0,
    });
    return { employeeId, statusId };
  });

  const apiShifts = [
    {
      id: "shift-1",
      employeeID: "ext-emp-1",
      departmentID: "dept-1",
      roleID: null,
      start: new Date(shiftStart).toISOString(),
      end: new Date(shiftEnd).toISOString(),
    },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(apiShifts), { status: 200 })),
  );

  // Day 0: cold cache miss populates scheduledShifts, mapping, and chunkStart-keyed hash.
  await t.action(internal.workfeedSync.syncShiftChunk, {
    organizationId,
    runToken: "shifts:day0",
    windowStart: chunkFrom,
    windowEnd: chunkTo,
    from: chunkFrom,
    to: chunkTo,
  });

  const afterDay0 = await t.run(async (ctx) => {
    const status = await ctx.db.get("workfeedSyncStatus", statusId);
    const mapping = await ctx.db
      .query("workfeedShiftMappings")
      .withIndex("by_organizationId_and_companyId_and_externalShiftId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("companyId", companyId)
          .eq("externalShiftId", "shift-1"),
      )
      .unique();
    const shift = mapping
      ? await ctx.db.get("scheduledShifts", mapping.shiftId)
      : null;
    return { status, mapping, shift };
  });

  expect(afterDay0.shift?.employeeId).toBe(employeeId);
  expect(afterDay0.mapping?.lastSeenAt).toBe(day0);
  const entry = afterDay0.status?.shiftChunkHashes?.find((value) =>
    value.startsWith(`${chunkFrom}:`),
  );
  // The legacy index-based entry is dropped.
  expect(afterDay0.status?.shiftChunkHashes).toEqual([entry]);

  const day1 = day0 + DAY_MS;
  vi.setSystemTime(day1);
  await t.run(async (ctx) => {
    await ctx.db.patch("workfeedSyncStatus", statusId, {
      state: "running",
      runToken: "shifts:day1",
      pendingShiftChunks: 1,
      updatedAt: day1,
    });
  });

  await t.action(internal.workfeedSync.syncShiftChunk, {
    organizationId,
    runToken: "shifts:day1",
    windowStart: chunkFrom,
    windowEnd: chunkTo,
    from: chunkFrom,
    to: chunkTo,
  });

  const afterDay1 = await t.run(async (ctx) => {
    const status = await ctx.db.get("workfeedSyncStatus", statusId);
    const mapping = await ctx.db
      .query("workfeedShiftMappings")
      .withIndex("by_organizationId_and_companyId_and_externalShiftId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("companyId", companyId)
          .eq("externalShiftId", "shift-1"),
      )
      .unique();
    const shift = mapping
      ? await ctx.db.get("scheduledShifts", mapping.shiftId)
      : null;
    return { status, mapping, shift };
  });

  // Cache hit: the shift and its mapping were not rewritten.
  expect(afterDay1.mapping?.syncToken).toBe("shifts:day0");
  expect(afterDay1.mapping?.lastSeenAt).toBe(day0);
  expect(afterDay1.shift?.updatedAt).toBe(day0);
  expect(afterDay1.status?.shiftChunkHashes).toEqual([entry]);
  expect(afterDay1.status?.state).toBe("idle");
});

test("employee sync skips unchanged roles and employees", async () => {
  vi.useFakeTimers();
  const t0 = Date.UTC(2026, 11, 9, 8, 0);
  vi.setSystemTime(t0);
  const t = convexTest(schema, modules);
  const organizationId = "org-workfeed-noop";
  const companyId = "company-1";
  const { locationId, statusId } = await t.run(async (ctx) => {
    await ctx.db.insert("integrationSettings", {
      organizationId,
      integration: "workfeed",
      enabled: true,
      updatedAt: t0,
    });
    const locationId = await ctx.db.insert("locations", {
      organizationId,
      name: "Nord",
      normalizedName: "nord",
    });
    const statusId = await ctx.db.insert("workfeedSyncStatus", {
      organizationId,
      state: "running",
      runKind: "employees",
      runToken: "employees:1",
      lastEmployeeCompanyId: companyId,
      updatedAt: t0,
    });
    return { locationId, statusId };
  });
  const sync = async (syncToken: string) => {
    await t.run((ctx) =>
      ctx.db.patch("workfeedSyncStatus", statusId, { runToken: syncToken }),
    );
    await t.mutation(internal.workfeedSync.upsertRoleBatch, {
      organizationId,
      companyId,
      syncToken,
      roles: [{ id: "r1", departmentId: "d1", name: "Køkken", active: true }],
    });
    await t.mutation(internal.workfeedSync.upsertEmployeeBatch, {
      organizationId,
      companyId,
      syncToken,
      employees: [
        {
          id: "e1",
          firstName: "Bo",
          lastName: "Madsen",
          imageUrl: null,
          roleNames: ["Køkken"],
          active: true,
          locationIds: [locationId],
        },
      ],
    });
  };
  const read = () =>
    t.run(async (ctx) => {
      const role = await ctx.db.query("workfeedRoles").first();
      const mapping = await ctx.db.query("workfeedEmployeeMappings").first();
      const employee = mapping
        ? await ctx.db.get("employees", mapping.employeeId)
        : null;
      return { role, mapping, employee };
    });

  await sync("employees:1");
  vi.setSystemTime(t0 + DAY_MS);
  await sync("employees:2");
  const after = await read();

  expect(after.role?.updatedAt).toBe(t0);
  expect(after.employee?.updatedAt).toBe(t0);
  // The mapping still records the run, which marks the employee as seen.
  expect(after.mapping?.syncToken).toBe("employees:2");
});
