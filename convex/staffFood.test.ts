/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, components } from "./_generated/api";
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

test("getSessionSummary and getTierMenu match legacy getSessionState", async () => {
  const t = convexTest(schema, modules);
  process.env.SITE_URL = "http://localhost:3000";
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);

  const now = Date.UTC(2026, 6, 15, 12, 0, 0);
  const user = await baCreate(t, "user", {
    name: "Ada Lovelace",
    email: `ada-staff-${now}@example.com`,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  const org = await baCreate(t, "organization", {
    name: "Chain",
    slug: `chain-staff-${now}`,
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
    token: `token-staff-${now}`,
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
    const parentCategoryId = await ctx.db.insert("categories", {
      organizationId: org._id,
      name: "Mad",
      normalizedName: "mad",
    });
    const childCategoryId = await ctx.db.insert("categories", {
      organizationId: org._id,
      name: "Burger",
      normalizedName: "burger",
      parentCategoryId,
    });
    const unitId = await ctx.db.insert("units", {
      organizationId: org._id,
      name: "stk",
      normalizedName: "stk",
    });
    const productId = await ctx.db.insert("products", {
      organizationId: org._id,
      name: "Cheeseburger",
      normalizedName: "cheeseburger",
      categoryId: childCategoryId,
      defaultUnitId: unitId,
      status: "active",
      createdBy: user._id,
      updatedAt: now,
    });
    await ctx.db.insert("productCategories", {
      organizationId: org._id,
      productId,
      categoryId: childCategoryId,
    });
    const employeeId = await ctx.db.insert("employees", {
      organizationId: org._id,
      firstName: "Bo",
      lastName: "Hansen",
      displayName: "Bo Hansen",
      normalizedName: "bo hansen",
      imageUrl: null,
      active: true,
      updatedAt: now,
    });
    const tierId = await ctx.db.insert("staffFoodRuleTiers", {
      organizationId: org._id,
      minimumShiftMinutes: 180,
      updatedAt: now,
    });
    const allowanceId = await ctx.db.insert("staffFoodRuleAllowances", {
      organizationId: org._id,
      tierId,
      categoryId: parentCategoryId,
      categoryIds: [parentCategoryId],
      amount: 2,
    });
    await ctx.db.insert("staffFoodRuleProducts", {
      organizationId: org._id,
      allowanceId,
      productId,
    });
    const staffFoodSessionId = await ctx.db.insert("staffFoodSessions", {
      organizationId: org._id,
      locationId,
      employeeId,
      source: "manual",
      workDate: "2026-07-15",
      durationMinutes: 240,
      createdAt: now,
      createdBy: user._id,
    });
    return {
      locationId,
      parentCategoryId,
      childCategoryId,
      productId,
      tierId,
      staffFoodSessionId,
    };
  });

  const [legacy, summary, menu] = await Promise.all([
    asUser.query(api.staffFood.getSessionState, {
      sessionId: ids.staffFoodSessionId,
      now,
    }),
    asUser.query(api.staffFood.getSessionSummary, {
      sessionId: ids.staffFoodSessionId,
      now,
    }),
    asUser.query(api.staffFood.getTierMenu, {
      locationId: ids.locationId,
      tierId: ids.tierId,
    }),
  ]);

  expect(summary.session).toEqual(legacy.session);
  expect(summary.tierId).toBe(ids.tierId);
  expect(summary.tierMinimumShiftMinutes).toBe(legacy.tierMinimumShiftMinutes);
  expect(summary.registrations).toEqual(legacy.registrations);
  expect(menu.products).toEqual(legacy.products);
  expect(menu.allowances).toHaveLength(1);
  expect(menu.allowances[0].expandedCategoryIds).toEqual(
    expect.arrayContaining([ids.parentCategoryId, ids.childCategoryId]),
  );
});
