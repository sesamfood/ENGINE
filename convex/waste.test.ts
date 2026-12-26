/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import { api, components, internal } from "./_generated/api";
import schema from "./schema";
import betterAuthSchema from "./betterAuth/schema";

const modules = import.meta.glob("./**/*.ts");
const betterAuthModules = import.meta.glob("./betterAuth/**/*.ts");

const DAY_MS = 24 * 60 * 60 * 1_000;

async function baCreate(
  t: ReturnType<typeof convexTest>,
  model: string,
  data: Record<string, unknown>,
) {
  return await t.mutation(components.betterAuth.adapter.create, {
    input: { model, data },
  } as never);
}

async function setupWasteFixture(t: ReturnType<typeof convexTest>) {
  process.env.SITE_URL = "http://localhost:3000";
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  const now = Date.now();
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
    expiresAt: now + 365 * DAY_MS,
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

  const ids = await t.run(async (ctx) => {
    const locationId = await ctx.db.insert("locations", {
      organizationId: org._id,
      name: "Nord",
      normalizedName: "nord",
    });
    const categoryId = await ctx.db.insert("categories", {
      organizationId: org._id,
      name: "Grønt",
      normalizedName: "grønt",
    });
    const gramUnitId = await ctx.db.insert("units", {
      organizationId: org._id,
      name: "g",
      normalizedName: "g",
    });
    const pieceUnitId = await ctx.db.insert("units", {
      organizationId: org._id,
      name: "stk",
      normalizedName: "stk",
    });
    const boxUnitId = await ctx.db.insert("units", {
      organizationId: org._id,
      name: "bakke",
      normalizedName: "bakke",
    });
    const productA = await ctx.db.insert("products", {
      organizationId: org._id,
      name: "Avocado",
      normalizedName: "avocado",
      categoryId,
      defaultUnitId: pieceUnitId,
      status: "active",
      createdBy: user._id,
      updatedAt: now,
    });
    const productB = await ctx.db.insert("products", {
      organizationId: org._id,
      name: "Citron",
      normalizedName: "citron",
      categoryId,
      defaultUnitId: pieceUnitId,
      status: "active",
      createdBy: user._id,
      updatedAt: now,
    });
    const productC = await ctx.db.insert("products", {
      organizationId: org._id,
      name: "Lime",
      normalizedName: "lime",
      categoryId,
      defaultUnitId: pieceUnitId,
      status: "active",
      createdBy: user._id,
      updatedAt: now,
    });
    for (const productId of [productA, productB, productC]) {
      for (const [unitId, factorToDefault] of [
        [pieceUnitId, 1],
        [gramUnitId, 0.01],
        [boxUnitId, 10],
      ] as const) {
        await ctx.db.insert("productUnits", {
          organizationId: org._id,
          productId,
          unitId,
          factorToDefault,
        });
      }
    }
    return {
      locationId,
      gramUnitId,
      pieceUnitId,
      boxUnitId,
      productA,
      productB,
      productC,
    };
  });

  return { org, user, asUser, ...ids };
}

test("registerWaste updates top-2 shortcuts with tie-breaking and schedules zero per-tap expiry jobs", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
  try {
    const t = convexTest(schema, modules);
    const { org, asUser, locationId, productA, pieceUnitId, boxUnitId, gramUnitId } =
      await setupWasteFixture(t);

    // Register 3x quantity 2 stk (should be #1)
    for (let i = 0; i < 3; i += 1) {
      vi.advanceTimersByTime(1_000);
      await asUser.mutation(api.waste.registerWaste, {
        locationId,
        productId: productA,
        unitId: pieceUnitId,
        quantity: 2,
        source: "shortcut",
      });
    }
    // Register two different units with identical count (1), identical timestamp,
    // and identical quantity (5): "bakke" sorts before "g" in Danish locale.
    vi.advanceTimersByTime(1_000);
    await asUser.mutation(api.waste.registerWaste, {
      locationId,
      productId: productA,
      unitId: gramUnitId,
      quantity: 5,
      source: "custom",
    });
    await asUser.mutation(api.waste.registerWaste, {
      locationId,
      productId: productA,
      unitId: boxUnitId,
      quantity: 5,
      source: "custom",
    });

    const state = await t.run(async (ctx) => {
      const productStat = await ctx.db
        .query("wasteProductStats")
        .withIndex("by_org_location_product", (q) =>
          q
            .eq("organizationId", org._id)
            .eq("locationId", locationId)
            .eq("productId", productA),
        )
        .unique();
      const orgStat = await ctx.db
        .query("wasteOrganizationProductStats")
        .withIndex("by_org_product", (q) =>
          q.eq("organizationId", org._id).eq("productId", productA),
        )
        .unique();
      const scheduled = await ctx.db.system.query("_scheduled_functions").collect();
      return { productStat, orgStat, scheduled };
    });

    expect(state.productStat).toMatchObject({
      allTimeCount: 5,
      count30Days: 5,
      count90Days: 5,
      topAllTime: [
        { unitId: pieceUnitId, quantity: 2 },
        { unitId: boxUnitId, quantity: 5 },
      ],
      top30Days: [
        { unitId: pieceUnitId, quantity: 2 },
        { unitId: boxUnitId, quantity: 5 },
      ],
      top90Days: [
        { unitId: pieceUnitId, quantity: 2 },
        { unitId: boxUnitId, quantity: 5 },
      ],
    });
    expect(state.orgStat).toMatchObject({
      allTimeCount: 5,
      count30Days: 5,
      count90Days: 5,
      topAllTime: [
        { unitId: pieceUnitId, quantity: 2 },
        { unitId: boxUnitId, quantity: 5 },
      ],
    });
    // No per-registration expiry jobs should be scheduled.
    expect(state.scheduled).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

test("expireStaleStatsBatch expires 30d and 90d registrations in batches while legacy compat handlers no-op", async () => {
  vi.useFakeTimers();
  const baseTime = new Date("2026-01-01T10:00:00Z").getTime();
  vi.setSystemTime(baseTime);
  try {
    const t = convexTest(schema, modules);
    const { org, asUser, locationId, productA, pieceUnitId, boxUnitId } =
      await setupWasteFixture(t);

    // Day 0: 2 registrations of 1 box (will be > 90 days old at day 100)
    const old90First = await asUser.mutation(api.waste.registerWaste, {
      locationId,
      productId: productA,
      unitId: boxUnitId,
      quantity: 1,
      source: "custom",
    });
    vi.advanceTimersByTime(1_000);
    const old90Second = await asUser.mutation(api.waste.registerWaste, {
      locationId,
      productId: productA,
      unitId: boxUnitId,
      quantity: 1,
      source: "custom",
    });

    // Day 65: 1 registration of 3 stk (at day 100 it is 35 days old -> expired from 30d, active in 90d)
    vi.setSystemTime(baseTime + 65 * DAY_MS);
    const old30 = await asUser.mutation(api.waste.registerWaste, {
      locationId,
      productId: productA,
      unitId: pieceUnitId,
      quantity: 3,
      source: "custom",
    });

    // Day 95: 1 registration of 4 stk (at day 100 it is 5 days old -> active in 30d and 90d)
    vi.setSystemTime(baseTime + 95 * DAY_MS);
    const recent = await asUser.mutation(api.waste.registerWaste, {
      locationId,
      productId: productA,
      unitId: pieceUnitId,
      quantity: 4,
      source: "custom",
    });

    // Advance to day 100
    vi.setSystemTime(baseTime + 100 * DAY_MS);

    // Legacy compat handlers must succeed as no-ops without mutating stats
    await expect(
      t.mutation(internal.waste.expireRegistrationFrom30DayStats, {
        registrationId: old30.registrationId,
      }),
    ).resolves.toBeNull();
    await expect(
      t.mutation(internal.waste.expireRegistrationFrom90DayStats, {
        registrationId: old90First.registrationId,
      }),
    ).resolves.toBeNull();

    const batchResult = await t.mutation(internal.waste.expireStaleStatsBatch, {});
    expect(batchResult).toEqual({
      expired30Count: 3,
      expired90Count: 2,
      hasMore: false,
    });

    // Second run should find nothing left to expire
    const secondRun = await t.mutation(internal.waste.expireStaleStatsBatch, {});
    expect(secondRun).toEqual({
      expired30Count: 0,
      expired90Count: 0,
      hasMore: false,
    });

    const after = await t.run(async (ctx) => {
      const [reg90a, reg90b, reg30, regRecent, productStat, orgStat] =
        await Promise.all([
          ctx.db.get("wasteRegistrations", old90First.registrationId),
          ctx.db.get("wasteRegistrations", old90Second.registrationId),
          ctx.db.get("wasteRegistrations", old30.registrationId),
          ctx.db.get("wasteRegistrations", recent.registrationId),
          ctx.db
            .query("wasteProductStats")
            .withIndex("by_org_location_product", (q) =>
              q
                .eq("organizationId", org._id)
                .eq("locationId", locationId)
                .eq("productId", productA),
            )
            .unique(),
          ctx.db
            .query("wasteOrganizationProductStats")
            .withIndex("by_org_product", (q) =>
              q.eq("organizationId", org._id).eq("productId", productA),
            )
            .unique(),
        ]);
      return { reg90a, reg90b, reg30, regRecent, productStat, orgStat };
    });

    expect(after.reg90a).toMatchObject({ activeIn30Days: false, activeIn90Days: false });
    expect(after.reg90b).toMatchObject({ activeIn30Days: false, activeIn90Days: false });
    expect(after.reg30).toMatchObject({ activeIn30Days: false, activeIn90Days: true });
    expect(after.regRecent).toMatchObject({ activeIn30Days: true, activeIn90Days: true });

    expect(after.productStat).toMatchObject({
      allTimeCount: 4,
      count30Days: 1,
      count90Days: 2,
      topAllTime: [
        { unitId: boxUnitId, quantity: 1 },
        { unitId: pieceUnitId, quantity: 4 },
      ],
      top30Days: [{ unitId: pieceUnitId, quantity: 4 }],
      top90Days: [
        { unitId: pieceUnitId, quantity: 4 },
        { unitId: pieceUnitId, quantity: 3 },
      ],
    });
    expect(after.orgStat).toMatchObject({
      allTimeCount: 4,
      count30Days: 1,
      count90Days: 2,
      top30Days: [{ unitId: pieceUnitId, quantity: 4 }],
      top90Days: [
        { unitId: pieceUnitId, quantity: 4 },
        { unitId: pieceUnitId, quantity: 3 },
      ],
    });
  } finally {
    vi.useRealTimers();
  }
});

test("getViewState and listProductViewStatePage skip zero-count rows and preserve location/org fallback", async () => {
  const t = convexTest(schema, modules);
  const { org, asUser, locationId, productA, productB, productC, pieceUnitId } =
    await setupWasteFixture(t);
  const now = Date.now();

  await t.run(async (ctx) => {
    await ctx.db.insert("wasteSettings", {
      organizationId: org._id,
      popularityPeriod: "30Days",
      historyScope: "location",
    });
    // Product A: zero in 30Days, positive in 90Days/allTime
    await ctx.db.insert("wasteProductStats", {
      organizationId: org._id,
      locationId,
      productId: productA,
      allTimeCount: 10,
      count30Days: 0,
      count90Days: 4,
      lastRegisteredAt: now - 40 * DAY_MS,
      topAllTime: [{ unitId: pieceUnitId, quantity: 1 }],
      top30Days: [],
      top90Days: [{ unitId: pieceUnitId, quantity: 1 }],
    });
    await ctx.db.insert("wasteOrganizationProductStats", {
      organizationId: org._id,
      productId: productA,
      allTimeCount: 10,
      count30Days: 0,
      count90Days: 4,
      lastRegisteredAt: now - 40 * DAY_MS,
      topAllTime: [{ unitId: pieceUnitId, quantity: 1 }],
      top30Days: [],
      top90Days: [{ unitId: pieceUnitId, quantity: 1 }],
    });
    // Product B: >= 20 at location -> location stat takes precedence over org stat
    await ctx.db.insert("wasteProductStats", {
      organizationId: org._id,
      locationId,
      productId: productB,
      allTimeCount: 25,
      count30Days: 25,
      count90Days: 25,
      lastRegisteredAt: now - 1_000,
      topAllTime: [{ unitId: pieceUnitId, quantity: 2 }],
      top30Days: [{ unitId: pieceUnitId, quantity: 2 }],
      top90Days: [{ unitId: pieceUnitId, quantity: 2 }],
    });
    await ctx.db.insert("wasteOrganizationProductStats", {
      organizationId: org._id,
      productId: productB,
      allTimeCount: 60,
      count30Days: 60,
      count90Days: 60,
      lastRegisteredAt: now - 500,
      topAllTime: [{ unitId: pieceUnitId, quantity: 9 }],
      top30Days: [{ unitId: pieceUnitId, quantity: 9 }],
      top90Days: [{ unitId: pieceUnitId, quantity: 9 }],
    });
    // Product C: < 20 at location -> org stat used as fallback
    await ctx.db.insert("wasteProductStats", {
      organizationId: org._id,
      locationId,
      productId: productC,
      allTimeCount: 3,
      count30Days: 3,
      count90Days: 3,
      lastRegisteredAt: now - 2_000,
      topAllTime: [{ unitId: pieceUnitId, quantity: 3 }],
      top30Days: [{ unitId: pieceUnitId, quantity: 3 }],
      top90Days: [{ unitId: pieceUnitId, quantity: 3 }],
    });
    await ctx.db.insert("wasteOrganizationProductStats", {
      organizationId: org._id,
      productId: productC,
      allTimeCount: 15,
      count30Days: 15,
      count90Days: 15,
      lastRegisteredAt: now - 1_500,
      topAllTime: [{ unitId: pieceUnitId, quantity: 7 }],
      top30Days: [{ unitId: pieceUnitId, quantity: 7 }],
      top90Days: [{ unitId: pieceUnitId, quantity: 7 }],
    });
    await ctx.db.insert("wasteProductConfigs", {
      organizationId: org._id,
      locationId,
      productId: productB,
      pinnedAt: now,
    });
  });

  const view = await asUser.query(api.waste.getViewState, { locationId });
  expect(view.settings).toEqual({
    popularityPeriod: "30Days",
    historyScope: "location",
  });
  expect(view.rankings).toEqual([
    {
      productId: productB,
      count: 25,
      lastRegisteredAt: expect.any(Number),
      learnedShortcuts: [{ unitId: pieceUnitId, quantity: 2 }],
    },
    {
      productId: productC,
      count: 15,
      lastRegisteredAt: expect.any(Number),
      learnedShortcuts: [{ unitId: pieceUnitId, quantity: 7 }],
    },
  ]);
  expect(view.configs).toEqual([
    { productId: productB, pinnedAt: now, shortcutOverrides: null },
  ]);

  const omitted = await asUser.query(api.waste.getViewState, {
    locationId,
    omitProducts: true,
  });
  expect(omitted).toEqual({
    settings: { popularityPeriod: "30Days", historyScope: "location" },
    catalogRevision: 0,
    rankings: [],
    configs: [],
  });

  await asUser.mutation(api.catalog.createUnit, {
    name: "kasse",
  });
  const afterUnitCreate = await asUser.query(api.waste.getViewState, {
    locationId,
    omitProducts: true,
  });
  expect(afterUnitCreate.catalogRevision).toBe(1);

  const page = await asUser.query(api.waste.listProductViewStatePage, {
    locationId,
    paginationOpts: { numItems: 10, cursor: null },
  });
  const byProduct = new Map(page.page.map((entry) => [entry.productId, entry]));
  expect(byProduct.get(productA)?.ranking).toBeNull();
  expect(byProduct.get(productB)?.ranking).toMatchObject({
    count: 25,
    learnedShortcuts: [{ unitId: pieceUnitId, quantity: 2 }],
  });
  expect(byProduct.get(productB)?.config).toEqual({
    productId: productB,
    pinnedAt: now,
    shortcutOverrides: null,
  });
  expect(byProduct.get(productC)?.ranking).toMatchObject({
    count: 15,
    learnedShortcuts: [{ unitId: pieceUnitId, quantity: 7 }],
  });
});
