/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { expect, test } from "vitest";
import { api, components, internal } from "./_generated/api";
import schema from "./schema";
import betterAuthSchema from "./betterAuth/schema";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { defaultRolePermissions } from "../lib/auth-permissions";
import { getIntegrationState } from "./integrations/state";
import { getEntitlements } from "./lib/features";
import {
  getLocationProductAccess,
  requireLocationProduct,
} from "./lib/locationProducts";

const modules = import.meta.glob("./**/*.ts");
const betterAuthModules = import.meta.glob("./betterAuth/**/*.ts");

async function baCreate(
  t: ReturnType<typeof convexTest>,
  model: string,
  data: Record<string, unknown>,
) {
  return await t.mutation(components.betterAuth.adapter.create, {
    input: { model, data },
  } as never);
}

async function setupAuthOrg(t: ReturnType<typeof convexTest>) {
  process.env.SITE_URL = "http://localhost:3000";
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  const now = Date.now();
  const user = await baCreate(t, "user", {
    name: "Ada Lovelace",
    email: "ada@example.com",
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  const org = await baCreate(t, "organization", {
    name: "Chain",
    slug: `chain-${now}`,
    createdAt: now,
  });
  const member = await baCreate(t, "member", {
    organizationId: org._id,
    userId: user._id,
    role: "admin",
    createdAt: now,
  });
  const session = await baCreate(t, "session", {
    expiresAt: now + 60 * 60 * 1000,
    token: `test-token-${now}`,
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
  return { now, user, org, member, session, asUser };
}

async function createUser(
  t: ReturnType<typeof convexTest>,
  organizationId: string,
  role: "admin" | "manager" | "member",
  index: number,
  options?: { kioskLocationId?: string; isKioskAccount?: boolean },
) {
  const now = Date.now();
  const user = await baCreate(t, "user", {
    name: `Bruger ${index}`,
    email: `user-${index}-${now}@example.com`,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  const member = await baCreate(t, "member", {
    organizationId,
    userId: user._id,
    role,
    kioskLocationId: options?.kioskLocationId,
    createdAt: now,
  });
  const session = await baCreate(t, "session", {
    expiresAt: now + 60 * 60 * 1000,
    token: `test-token-${index}-${now}`,
    createdAt: now,
    updatedAt: now,
    userId: user._id,
    activeOrganizationId: organizationId,
    isKioskAccount: options?.isKioskAccount ?? false,
    kioskModeEnabled: options?.isKioskAccount ?? false,
  });
  const asUser = t.withIdentity({
    subject: user._id,
    issuer: "http://localhost:3000",
    tokenIdentifier: `http://localhost:3000|${user._id}`,
    sessionId: session._id,
  } as never);
  return { user, member, session, asUser };
}

async function seedLocations(
  t: ReturnType<typeof convexTest>,
  organizationId: string,
) {
  return await t.run(async (ctx) => {
    const allowedLocationId = await ctx.db.insert("locations", {
      organizationId,
      name: "Nord",
      normalizedName: "nord",
    });
    const foreignLocationId = await ctx.db.insert("locations", {
      organizationId,
      name: "Syd",
      normalizedName: "syd",
    });
    const categoryId = await ctx.db.insert("categories", {
      organizationId,
      name: "Drikke",
      normalizedName: "drikke",
    });
    const unitId = await ctx.db.insert("units", {
      organizationId,
      name: "stk",
      normalizedName: "stk",
    });
    const productId = await ctx.db.insert("products", {
      organizationId,
      name: "Cola",
      normalizedName: "cola",
      categoryId,
      defaultUnitId: unitId,
      status: "active",
      createdBy: "test",
      updatedAt: Date.now(),
    });
    await ctx.db.insert("productUnits", {
      organizationId,
      productId,
      unitId,
      factorToDefault: 1,
    });
    return { allowedLocationId, foreignLocationId, productId, unitId };
  });
}

test("udløbet session afvises", async () => {
  const t = convexTest(schema, modules);
  const { user, org, now } = await setupAuthOrg(t);
  const session = await baCreate(t, "session", {
    expiresAt: now - 1,
    token: `expired-token-${now}`,
    createdAt: now,
    updatedAt: now,
    userId: user._id,
    activeOrganizationId: org._id,
  });
  const asExpiredUser = t.withIdentity({
    subject: user._id,
    issuer: "http://localhost:3000",
    tokenIdentifier: `http://localhost:3000|${user._id}`,
    sessionId: session._id,
  } as never);

  await expect(
    asExpiredUser.query(api.access.getRuntimeContext, {}),
  ).rejects.toThrowError("Ingen aktiv organisation");
});

function wasteRow(
  organizationId: string,
  locationId: Id<"locations">,
  productId: Id<"products">,
  unitId: Id<"units">,
  registeredAt: number,
) {
  return {
    organizationId,
    locationId,
    locationName: "Lokation",
    productId,
    productName: "Cola",
    unitId,
    unitName: "stk",
    quantity: 1,
    quantityKey: "1",
    factorToDefault: 1,
    defaultUnitId: unitId,
    defaultUnitName: "stk",
    defaultQuantity: 1,
    registeredAt,
    registeredBy: "test",
    registeredByName: "Test",
    source: "custom" as const,
    status: "active" as const,
    activeIn30Days: true,
    activeIn90Days: true,
  };
}

test("en manager uden waste.report kan ikke se spildregistreringer", async () => {
  const t = convexTest(schema, modules);
  const { org, asUser } = await setupAuthOrg(t);
  const manager = await createUser(t, org._id, "manager", 1);
  await asUser.mutation(api.access.saveRolePermissions, {
    role: "manager",
    reason: "Testændring",
    permissions: defaultRolePermissions.manager.filter(
      (permission) => permission !== "waste.report",
    ),
  });
  await expect(
    manager.asUser.query(api.waste.listRegistrations, {
      paginationOpts: { numItems: 10, cursor: null },
      startAt: 0,
      endAt: Date.now(),
    }),
  ).rejects.toThrowError("Du har ikke adgang");
});

test("rolleindstillinger beskytter administrationsadgang og afviser ukendte tilladelser", async () => {
  const t = convexTest(schema, modules);
  const { asUser } = await setupAuthOrg(t);
  await expect(
    asUser.mutation(api.access.saveRolePermissions, {
      role: "admin",
      reason: "Testændring",
      permissions: [],
    }),
  ).rejects.toThrowError(
    "Mindst én rolle skal kunne administrere både roller og brugere",
  );
  await expect(
    asUser.mutation(api.access.saveRolePermissions, {
      role: "manager",
      reason: "Testændring",
      permissions: ["not.a.permission"],
    }),
  ).rejects.toThrowError("En eller flere tilladelser findes ikke");
});

test("adgangsændringer kræver en begrundelse og opretter ét auditspor", async () => {
  const t = convexTest(schema, modules);
  const { user, org, asUser } = await setupAuthOrg(t);
  const { allowedLocationId } = await seedLocations(t, org._id);

  await expect(
    asUser.mutation(api.access.saveRolePermissions, {
      role: "manager",
      reason: " ",
      permissions: [...defaultRolePermissions.manager],
    }),
  ).rejects.toThrowError("Angiv en begrundelse");

  await asUser.mutation(api.access.saveRolePermissions, {
    role: "manager",
    reason: "Managerrollen skal begrænses",
    permissions: defaultRolePermissions.manager.filter(
      (permission) => permission !== "waste.report",
    ),
  });
  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: user._id,
    reason: "Brugeren arbejder kun i Nord",
    scope: "selected",
    locationIds: [allowedLocationId],
  });

  const rows = await t.run(async (ctx) =>
    ctx.db
      .query("auditLog")
      .withIndex("by_organizationId_and_at", (q) =>
        q.eq("organizationId", org._id),
      )
      .take(10),
  );
  expect(rows.map(({ action, reason }) => ({ action, reason }))).toEqual([
    {
      action: "roles.permissionsChanged",
      reason: "Managerrollen skal begrænses",
    },
    {
      action: "members.locationAccessChanged",
      reason: "Brugeren arbejder kun i Nord",
    },
  ]);
});

test("valgte lokationer filtrerer valgmuligheder og optællinger", async () => {
  const t = convexTest(schema, modules);
  const { user, org, asUser } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, productId, unitId } =
    await seedLocations(t, org._id);
  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: user._id,
    reason: "Testændring",
    scope: "selected",
    locationIds: [allowedLocationId],
  });
  const runtime = await asUser.query(api.access.getRuntimeContext, {});
  expect(runtime.locations).toEqual([{ id: allowedLocationId, name: "Nord" }]);
  await expect(
    asUser.mutation(api.count.setCountQuantity, {
      locationId: foreignLocationId,
      countAreaId: null,
      productId,
      unitId,
      quantity: 1,
    }),
  ).rejects.toThrowError("Du har ikke adgang til denne lokation");
});

test("spildrapport uden lokation viser kun brugerens valgte lokationer", async () => {
  const t = convexTest(schema, modules);
  const { user, org, now, asUser } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, productId, unitId } =
    await seedLocations(t, org._id);
  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: user._id,
    reason: "Testændring",
    scope: "selected",
    locationIds: [allowedLocationId],
  });
  await t.run(async (ctx) => {
    await ctx.db.insert(
      "wasteRegistrations",
      wasteRow(org._id, allowedLocationId, productId, unitId, now - 10),
    );
    await ctx.db.insert(
      "wasteRegistrations",
      wasteRow(org._id, foreignLocationId, productId, unitId, now - 5),
    );
  });
  const result = await asUser.query(api.waste.listRegistrations, {
    paginationOpts: { numItems: 10, cursor: null },
    startAt: now - 100,
    endAt: now + 100,
  });
  expect(result.page).toHaveLength(1);
  expect(result.page[0]?.locationId).toBe(allowedLocationId);
  await expect(
    asUser.query(api.waste.listRegistrations, {
      paginationOpts: { numItems: 10, cursor: null },
      startAt: now - 100,
      endAt: now + 100,
      locationId: foreignLocationId,
    }),
  ).rejects.toThrowError("Du har ikke adgang til denne lokation");
});

test("valgt lokationsscope begrænser optællingslinjer", async () => {
  const t = convexTest(schema, modules);
  const { user, org, now, asUser } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, productId, unitId } =
    await seedLocations(t, org._id);
  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: user._id,
    reason: "Testændring",
    scope: "selected",
    locationIds: [allowedLocationId],
  });
  const { allowedCountId, foreignCountId } = await t.run(async (ctx) => {
    const allowedCountId = await ctx.db.insert("counts", {
      organizationId: org._id,
      locationId: allowedLocationId,
      periodKey: "2026-08",
      status: "submitted",
      submittedAt: now,
      submittedByName: "Ada Lovelace",
      createdBy: user._id,
    });
    const foreignCountId = await ctx.db.insert("counts", {
      organizationId: org._id,
      locationId: foreignLocationId,
      periodKey: "2026-08",
      status: "submitted",
      submittedAt: now,
      submittedByName: "Ada Lovelace",
      createdBy: user._id,
    });
    await ctx.db.insert("countItems", {
      organizationId: org._id,
      countId: allowedCountId,
      productId,
      unitId,
      quantity: 2,
    });
    await ctx.db.insert("countItems", {
      organizationId: org._id,
      countId: foreignCountId,
      productId,
      unitId,
      quantity: 9,
    });
    return { allowedCountId, foreignCountId };
  });

  await expect(
    asUser.query(api.count.getCountQuantities, {
      locationId: allowedLocationId,
      countId: allowedCountId,
    }),
  ).resolves.toEqual([
    { countAreaId: null, productId, unitId, quantity: 2 },
  ]);
  await expect(
    asUser.query(api.count.getCountQuantities, {
      locationId: foreignLocationId,
      countId: foreignCountId,
    }),
  ).rejects.toThrowError("Du har ikke adgang til denne lokation");
});

test("valgt lokationsscope begrænser ikke transfers", async () => {
  const t = convexTest(schema, modules);
  const { user, org, now, asUser } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, productId, unitId } =
    await seedLocations(t, org._id);
  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: user._id,
    reason: "Testændring",
    scope: "selected",
    locationIds: [allowedLocationId],
  });
  const { allowedTransferId, foreignTransferId } = await t.run(async (ctx) => {
    const otherForeignLocationId = await ctx.db.insert("locations", {
      organizationId: org._id,
      name: "Vest",
      normalizedName: "vest",
    });
    const allowedTransferId = await ctx.db.insert("transfers", {
      organizationId: org._id,
      fromLocationId: allowedLocationId,
      toLocationId: foreignLocationId,
      responsibleUserId: user._id,
      responsibleName: "Ada Lovelace",
      transferredAt: now - 10,
      createdBy: user._id,
      stockApplied: true,
    });
    const foreignTransferId = await ctx.db.insert("transfers", {
      organizationId: org._id,
      fromLocationId: foreignLocationId,
      toLocationId: otherForeignLocationId,
      responsibleUserId: user._id,
      responsibleName: "Ada Lovelace",
      transferredAt: now - 5,
      createdBy: user._id,
      stockApplied: true,
    });
    await ctx.db.insert("transferItems", {
      organizationId: org._id,
      transferId: allowedTransferId,
      productId,
      productName: "Cola",
      unitId,
      unitName: "stk",
      quantity: 1,
      factorToDefault: 1,
    });
    await ctx.db.insert("transferItems", {
      organizationId: org._id,
      transferId: foreignTransferId,
      productId,
      productName: "Cola",
      unitId,
      unitName: "stk",
      quantity: 3,
      factorToDefault: 1,
    });
    return { allowedTransferId, foreignTransferId };
  });

  const result = await asUser.query(api.transfers.listTransfers, {
    paginationOpts: { numItems: 10, cursor: null },
    startAt: now - 100,
    endAt: now + 100,
  });
  expect(result.page.map((transfer) => transfer.id)).toEqual([
    foreignTransferId,
    allowedTransferId,
  ]);
  await expect(
    asUser.query(api.locations.listAllLocationOptions, {}),
  ).resolves.toEqual([
    { id: allowedLocationId, name: "Nord" },
    { id: foreignLocationId, name: "Syd" },
    { id: expect.any(String), name: "Vest" },
  ]);
});

test("kioskkonto beholder sin faste lokation og kan overføre mellem alle lokationer", async () => {
  const t = convexTest(schema, modules);
  const { org, asUser } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, productId, unitId } =
    await seedLocations(t, org._id);
  const thirdLocationId = await t.run((ctx) =>
    ctx.db.insert("locations", {
      organizationId: org._id,
      name: "Vest",
      normalizedName: "vest",
    }),
  );
  await asUser.mutation(api.access.saveRolePermissions, {
    role: "member",
    reason: "Testændring",
    permissions: [],
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("kioskSettings", {
      organizationId: org._id,
      enabledPages: ["count.register", "transfers.new"],
      homePage: "count.register",
      inactivitySeconds: null,
      updatedAt: Date.now(),
    });
  });
  const kiosk = await createUser(t, org._id, "member", 2, {
    kioskLocationId: allowedLocationId,
    isKioskAccount: true,
  });
  const runtime = await kiosk.asUser.query(api.access.getRuntimeContext, {});
  expect(runtime.locations).toEqual([
    { id: allowedLocationId, name: "Nord" },
  ]);
  await expect(
    kiosk.asUser.query(api.locations.listAllLocationOptions, {}),
  ).resolves.toEqual([
    { id: allowedLocationId, name: "Nord" },
    { id: foreignLocationId, name: "Syd" },
    { id: thirdLocationId, name: "Vest" },
  ]);
  await expect(
    kiosk.asUser.mutation(api.transfers.createTransfer, {
      fromLocationId: foreignLocationId,
      toLocationId: thirdLocationId,
      responsibleUserId: kiosk.user._id,
      transferredAt: Date.now(),
      items: [{ productId, unitId, quantity: 1 }],
    }),
  ).resolves.toEqual(expect.any(String));
  await expect(
    kiosk.asUser.query(api.count.getCountState, {
      locationId: allowedLocationId,
      now: Date.now(),
    }),
  ).resolves.toEqual(expect.objectContaining({ count: null }));
  await expect(
    kiosk.asUser.query(api.count.getCountState, {
      locationId: foreignLocationId,
      now: Date.now(),
    }),
  ).rejects.toThrowError("Kioskkontoen har ikke adgang til denne lokation");
});

test("navngivne roller registreres og håndhæves af Convex", async () => {
  const t = convexTest(schema, modules);
  const { org, now, asUser } = await setupAuthOrg(t);
  const role = await asUser.mutation(api.access.createRole, {
    name: "Franchisetager",
  });
  expect(role).toBe("franchisetager");
  const registered = await t.query(components.betterAuth.adapter.findMany, {
    model: "organizationRole",
    where: [
      { field: "organizationId", value: org._id },
      { field: "role", value: role },
    ],
    paginationOpts: { numItems: 10, cursor: null },
  } as never);
  expect(registered.page).toHaveLength(1);

  await expect(
    asUser.mutation(api.access.saveRolePermissions, {
      role: "admin",
      reason: "Testændring",
      permissions: ["count.register"],
    }),
  ).rejects.toThrowError(
    "Mindst én rolle skal kunne administrere både roller og brugere",
  );
  await asUser.mutation(api.access.saveRolePermissions, {
    role,
    reason: "Testændring",
    permissions: ["count.register", "roles.manage", "members.manage"],
  });
  await expect(
    asUser.mutation(api.access.saveRolePermissions, {
      role: "admin",
      reason: "Testændring",
      permissions: ["count.register"],
    }),
  ).rejects.toThrowError(
    "Mindst én rolle skal kunne administrere både roller og brugere",
  );

  const customUser = await baCreate(t, "user", {
    name: "Grace Hopper",
    email: "grace@example.com",
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  await baCreate(t, "member", {
    organizationId: org._id,
    userId: customUser._id,
    role,
    createdAt: now,
  });
  const customSession = await baCreate(t, "session", {
    expiresAt: now + 60 * 60 * 1000,
    token: `custom-${now}`,
    createdAt: now,
    updatedAt: now,
    userId: customUser._id,
    activeOrganizationId: org._id,
  });
  const asCustomUser = t.withIdentity({
    subject: customUser._id,
    issuer: "http://localhost:3000",
    tokenIdentifier: `http://localhost:3000|${customUser._id}`,
    sessionId: customSession._id,
  } as never);
  const context = await asCustomUser.query(api.access.getRuntimeContext, {});
  expect(context.role).toBe(role);
  expect(context.permissions).toContain("count.register");
  expect(context.locations).toEqual([]);
  await expect(
    asCustomUser.mutation(api.access.deleteRole, { role }),
  ).rejects.toThrowError("Rollen bruges af en bruger og kan ikke slettes");
});

test("operatørscope begrænser lokationer, spild og optællinger, men ikke transfers", async () => {
  const t = convexTest(schema, modules);
  const { user, org, now, asUser } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, productId, unitId } =
    await seedLocations(t, org._id);
  const { operatorId, emptyOperatorId, allowedCountId, foreignCountId } =
    await t.run(async (ctx) => {
      for (const integration of ["onlinepos", "workfeed"] as const) {
        await ctx.db.insert("integrationSettings", {
          organizationId: org._id, integration, enabled: true, updatedAt: now,
        });
      }
      const operatorId = await ctx.db.insert("operators", {
        organizationId: org._id,
        name: "Norddrift",
        normalizedName: "norddrift",
        status: "active",
      });
      const emptyOperatorId = await ctx.db.insert("operators", {
        organizationId: org._id,
        name: "Uden restauranter",
        normalizedName: "uden restauranter",
        status: "active",
      });
      await ctx.db.patch("locations", allowedLocationId, { operatorId });
      const allowedCountId = await ctx.db.insert("counts", {
        organizationId: org._id,
        locationId: allowedLocationId,
        periodKey: "2026-08",
        status: "submitted",
        submittedAt: now,
        submittedByName: "Ada Lovelace",
        createdBy: user._id,
      });
      const foreignCountId = await ctx.db.insert("counts", {
        organizationId: org._id,
        locationId: foreignLocationId,
        periodKey: "2026-08",
        status: "submitted",
        submittedAt: now,
        submittedByName: "Ada Lovelace",
        createdBy: user._id,
      });
      await ctx.db.insert(
        "wasteRegistrations",
        wasteRow(org._id, allowedLocationId, productId, unitId, now - 10),
      );
      await ctx.db.insert(
        "wasteRegistrations",
        wasteRow(org._id, foreignLocationId, productId, unitId, now - 5),
      );
      await ctx.db.insert("transfers", {
        organizationId: org._id,
        fromLocationId: allowedLocationId,
        toLocationId: foreignLocationId,
        responsibleUserId: user._id,
        responsibleName: "Ada Lovelace",
        transferredAt: now - 10,
        createdBy: user._id,
        stockApplied: true,
      });
      await ctx.db.insert("transfers", {
        organizationId: org._id,
        fromLocationId: foreignLocationId,
        toLocationId: foreignLocationId,
        responsibleUserId: user._id,
        responsibleName: "Ada Lovelace",
        transferredAt: now - 5,
        createdBy: user._id,
        stockApplied: true,
      });
      for (const [index, locationId] of [
        allowedLocationId,
        foreignLocationId,
      ].entries()) {
        await ctx.db.insert("onlinePosLocationIntegrations", {
          organizationId: org._id,
          locationId,
          token: `token-${index}`,
          companyId: index + 1,
          connectedAt: now,
          updatedAt: now,
        });
        await ctx.db.insert("workfeedLocationMappings", {
          organizationId: org._id,
          locationId,
          departmentId: `department-${index}`,
          departmentName: `Afdeling ${index}`,
          updatedAt: now,
        });
        await ctx.db.insert("salesOrders", {
          organizationId: org._id,
          locationId,
          occurredAt: now - index,
          dayStart: now - 1_000,
          orderNumber: index + 1,
          revenue: 1000,
          itemCount: 1,
          paymentType: "Kort",
          department: "Restaurant",
          source: "test",
          externalId: `order-${index}`,
          updatedAt: now,
        });
      }
      return { operatorId, emptyOperatorId, allowedCountId, foreignCountId };
    });

  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: user._id,
    reason: "Testændring",
    scope: "operator",
    locationIds: [],
    operatorId,
  });
  const runtime = await asUser.query(api.access.getRuntimeContext, {});
  expect(runtime.locations).toEqual([{ id: allowedLocationId, name: "Nord" }]);
  const waste = await asUser.query(api.waste.listRegistrations, {
    paginationOpts: { numItems: 10, cursor: null },
    startAt: now - 100,
    endAt: now + 100,
  });
  expect(waste.page.map((row) => row.locationId)).toEqual([allowedLocationId]);
  await expect(
    asUser.query(api.count.getCountQuantities, {
      locationId: allowedLocationId,
      countId: allowedCountId,
    }),
  ).resolves.toEqual([]);
  await expect(
    asUser.query(api.count.getCountQuantities, {
      locationId: foreignLocationId,
      countId: foreignCountId,
    }),
  ).rejects.toThrowError("Du har ikke adgang til denne lokation");
  const transfers = await asUser.query(api.transfers.listTransfers, {
    paginationOpts: { numItems: 10, cursor: null },
    startAt: now - 100,
    endAt: now + 100,
  });
  expect(transfers.page).toHaveLength(2);
  expect(transfers.page.map((transfer) => transfer.fromLocationName)).toEqual([
    "Syd",
    "Nord",
  ]);
  const onlinePos = await asUser.query(
    api.onlinePos.listLocationConnections,
    {},
  );
  expect(onlinePos.locations.map((location) => location.id)).toEqual([
    allowedLocationId,
  ]);
  const workfeed = await asUser.query(api.workfeed.listLocationMappings, {});
  expect(workfeed.locations.map((location) => location.id)).toEqual([
    allowedLocationId,
  ]);
  const orders = await asUser.query(api.sales.listOrders, {
    locationId: null,
    from: now - 100,
    to: now + 100,
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(orders.page.map((order) => order.locationId)).toEqual([
    allowedLocationId,
  ]);

  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: user._id,
    reason: "Testændring",
    scope: "operator",
    locationIds: [],
    operatorId: emptyOperatorId,
  });
  const emptyRuntime = await asUser.query(api.access.getRuntimeContext, {});
  expect(emptyRuntime.locations).toEqual([]);
});

test("dashboardets datavisning håndhæves i API-svaret", async () => {
  const t = convexTest(schema, modules);
  const { user, org, now, asUser } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, productId, unitId } =
    await seedLocations(t, org._id);
  await t.run(async (ctx) => {
    await ctx.db.patch("locations", allowedLocationId, { currency: "DKK" });
    await ctx.db.patch("locations", foreignLocationId, { currency: "EUR" });
    await ctx.db.insert(
      "wasteRegistrations",
      wasteRow(org._id, allowedLocationId, productId, unitId, now - 10),
    );
    await ctx.db.insert(
      "wasteRegistrations",
      wasteRow(org._id, foreignLocationId, productId, unitId, now - 5),
    );
    for (const locationId of [allowedLocationId, foreignLocationId]) {
      await ctx.db.insert("salesDaily", {
        organizationId: org._id,
        locationId,
        dayStart: now - 1_000,
        date: "2026-08-10",
        revenue: 10_000,
        orderCount: 10,
        itemCount: 10,
        updatedAt: now,
      });
    }
  });
  await asUser.mutation(api.access.ensureRoles, {});
  await asUser.mutation(api.access.saveRolePermissions, {
    role: "admin",
    reason: "Testændring",
    permissions: [...defaultRolePermissions.admin],
    granularity: "aggregate",
  });
  const aggregate = await asUser.query(api.dashboard.getMetrics, {
    widgets: [
      {
        key: "waste",
        metric: { kind: "builtin", id: "wasteRegistrations" },
        visualization: "kpi",
      },
    ],
    scope: {
      mode: "compare",
      locationIds: [allowedLocationId, foreignLocationId],
    },
    range: { preset: "7days" },
    now,
  });
  expect(aggregate[0]?.result.series).toHaveLength(1);
  expect(aggregate[0]?.result.breakdown).toBeUndefined();
  const mixedCurrency = await asUser.query(api.dashboard.getMetrics, {
    widgets: [
      {
        key: "sales",
        metric: { kind: "builtin", id: "salesRevenue" },
        visualization: "kpi",
      },
    ],
    scope: {
      mode: "aggregate",
      locationIds: [allowedLocationId, foreignLocationId],
    },
    range: { preset: "7days" },
    now,
  });
  expect(mixedCurrency[0]?.result.mixedCurrency).toBe(true);
  expect(mixedCurrency[0]?.result.currency).toBeUndefined();
  const singleCurrency = await asUser.query(api.dashboard.getMetrics, {
    widgets: [
      {
        key: "sales",
        metric: { kind: "builtin", id: "salesRevenue" },
        visualization: "kpi",
      },
    ],
    scope: { mode: "aggregate", locationIds: [allowedLocationId] },
    range: { preset: "7days" },
    now,
  });
  expect(singleCurrency[0]?.result.currency).toBe("DKK");
  expect(singleCurrency[0]?.result.mixedCurrency).toBeUndefined();

  await asUser.mutation(api.access.saveRolePermissions, {
    role: "admin",
    reason: "Testændring",
    permissions: defaultRolePermissions.admin.filter(
      (permission) =>
        permission !== "dashboard.viewSales" &&
        permission !== "sales.viewDetail",
    ),
    granularity: "detail",
  });
  const aggregateSalesOnly = await asUser.query(api.dashboard.getMetrics, {
    widgets: [
      {
        key: "waste",
        metric: { kind: "builtin", id: "wasteRegistrations" },
        visualization: "kpi",
      },
      {
        key: "sales",
        metric: { kind: "builtin", id: "salesRevenue" },
        visualization: "kpi",
      },
    ],
    scope: {
      mode: "compare",
      locationIds: [allowedLocationId, foreignLocationId],
    },
    range: { preset: "7days" },
    now,
  });
  expect(aggregateSalesOnly[0]?.result.series).toHaveLength(2);
  expect(aggregateSalesOnly[1]?.result.series).toHaveLength(1);

  const operatorId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("operators", {
      organizationId: org._id,
      name: "Norddrift",
      normalizedName: "norddrift",
      status: "active",
    });
    await ctx.db.patch("locations", allowedLocationId, { operatorId: id });
    return id;
  });
  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: user._id,
    reason: "Testændring",
    scope: "operator",
    locationIds: [],
    operatorId,
  });
  await asUser.mutation(api.access.saveRolePermissions, {
    role: "admin",
    reason: "Testændring",
    permissions: [...defaultRolePermissions.admin],
    granularity: "anonymous",
  });
  const anonymous = await asUser.query(api.dashboard.getMetrics, {
    widgets: [
      {
        key: "comparison",
        metric: { kind: "builtin", id: "locationComparison" },
        visualization: "table",
      },
    ],
    scope: {
      mode: "compare",
      locationIds: [allowedLocationId],
      level: "location",
      parentId: allowedLocationId,
    },
    range: { preset: "7days" },
    now,
  });
  const payload = JSON.stringify(anonymous);
  expect(payload).toContain("Nord");
  expect(payload).not.toContain("Syd");
});

test("dashboard.view uden dashboard.manage er skrivebeskyttet", async () => {
  const t = convexTest(schema, modules);
  const { org, asUser } = await setupAuthOrg(t);
  const { allowedLocationId } = await seedLocations(t, org._id);
  const manager = await createUser(t, org._id, "manager", 11);
  const dashboardId = await asUser.mutation(api.dashboard.initialize, {});
  const metricId = await asUser.mutation(api.customMetrics.create, {
    name: "Testmåling",
    spec: {
      kind: "single",
      query: { dataset: "waste", measure: "registrations", filters: [] },
      bucket: "day",
    },
  });

  const dashboards = await manager.asUser.query(api.dashboard.list, {});
  expect(dashboards.dashboards.map((dashboard) => dashboard.id)).toContain(
    dashboardId,
  );
  await expect(
    manager.asUser.query(api.dashboard.get, { dashboardId }),
  ).resolves.toEqual(expect.objectContaining({ id: dashboardId }));
  await expect(
    manager.asUser.query(api.dashboard.getMetric, {
      metricId: "wasteRegistrations",
      visualization: "kpi",
      scope: { mode: "aggregate", locationIds: [allowedLocationId] },
      range: { preset: "7days" },
      now: Date.now(),
    }),
  ).resolves.toEqual(expect.objectContaining({ unit: "count" }));
  await expect(manager.asUser.query(api.customMetrics.list, {})).resolves.toEqual(
    [expect.objectContaining({ id: metricId })],
  );

  await expect(
    manager.asUser.mutation(api.dashboard.initialize, {}),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.dashboard.create, { name: "Nyt dashboard" }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.dashboard.duplicate, {
      dashboardId,
      name: "Kopi",
    }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.dashboard.saveSettings, {
      dashboardId,
      name: "Dashboard",
      roleIds: [],
      defaultForRoleIds: [],
      defaultForLocationIds: [],
      isOrganizationDefault: true,
      expectedUpdatedAt: 0,
    }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.dashboard.reorder, { dashboardIds: [dashboardId] }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.dashboard.remove, { dashboardId }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.dashboard.saveConfigRevisioned, {
      dashboardId,
      widgets: [],
      expectedUpdatedAt: 0,
    }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.dashboard.saveDefaults, {
      dashboardId,
      defaultScope: { mode: "aggregate", locationIds: null },
      defaultRange: { preset: "7days" },
      expectedUpdatedAt: 0,
    }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.customMetrics.create, {
      name: "Måling fra manager",
      spec: {
        kind: "single",
        query: { dataset: "waste", measure: "registrations", filters: [] },
        bucket: "day",
      },
    }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.customMetrics.update, {
      metricId,
      name: "Opdateret måling",
      spec: {
        kind: "single",
        query: { dataset: "waste", measure: "registrations", filters: [] },
        bucket: "day",
      },
      expectedUpdatedAt: 0,
    }),
  ).rejects.toThrowError("Du har ikke adgang");
  await expect(
    manager.asUser.mutation(api.customMetrics.remove, { metricId }),
  ).rejects.toThrowError("Du har ikke adgang");
});

test("dashboardets rolleallowlist udvider ikke medlemmets lokationsadgang", async () => {
  const t = convexTest(schema, modules);
  const { org, now, asUser } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, productId, unitId } =
    await seedLocations(t, org._id);
  await asUser.mutation(api.access.ensureRoles, {});
  const dashboardId = await asUser.mutation(api.dashboard.initialize, {});
  const dashboard = await asUser.query(api.dashboard.get, { dashboardId });
  const settingsUpdatedAt = await asUser.mutation(api.dashboard.saveSettings, {
    dashboardId,
    name: dashboard.name,
    roleIds: ["manager"],
    defaultForRoleIds: [],
    defaultForLocationIds: [],
    isOrganizationDefault: true,
    expectedUpdatedAt: dashboard.updatedAt,
  });
  await asUser.mutation(api.dashboard.saveDefaults, {
    dashboardId,
    defaultScope: {
      mode: "compare",
      locationIds: [allowedLocationId, foreignLocationId],
    },
    defaultRange: { preset: "7days" },
    expectedUpdatedAt: settingsUpdatedAt,
  });
  await t.run(async (ctx) => {
    await ctx.db.insert(
      "wasteRegistrations",
      wasteRow(org._id, allowedLocationId, productId, unitId, now - 10),
    );
    await ctx.db.insert(
      "wasteRegistrations",
      wasteRow(org._id, foreignLocationId, productId, unitId, now - 5),
    );
  });

  const manager = await createUser(t, org._id, "manager", 12);
  await asUser.mutation(api.access.setMemberLocationAccess, {
    userId: manager.user._id,
    reason: "Manageren arbejder kun i Nord",
    scope: "selected",
    locationIds: [allowedLocationId],
  });
  const listed = await manager.asUser.query(api.dashboard.list, {});
  expect(listed.dashboards.map((item) => item.id)).toContain(dashboardId);
  const scopedDashboard = await manager.asUser.query(api.dashboard.get, {
    dashboardId,
  });
  expect(scopedDashboard.defaultScope.locationIds).toEqual([allowedLocationId]);

  const metrics = await manager.asUser.query(api.dashboard.getMetrics, {
    widgets: [
      {
        key: "waste",
        metric: { kind: "builtin", id: "wasteRegistrations" },
        visualization: "kpi",
      },
    ],
    scope: { mode: "aggregate", locationIds: null },
    range: { preset: "7days" },
    now,
  });
  expect(metrics[0]?.result.series).toHaveLength(1);
  expect(metrics[0]?.result.series[0]?.total).toBe(1);
});

test("anonymitetsgranularitet afviser medarbejderdimensioner", async () => {
  const t = convexTest(schema, modules);
  const { asUser } = await setupAuthOrg(t);
  await asUser.mutation(api.access.ensureRoles, {});
  await asUser.mutation(api.access.saveRolePermissions, {
    role: "admin",
    reason: "Anonymitetskontrol",
    permissions: [...defaultRolePermissions.admin],
    granularity: "anonymous",
  });
  const employeeSpec = {
    kind: "single" as const,
    query: { dataset: "staffFood" as const, measure: "registrations", filters: [] },
    dimension: "employee",
    bucket: "day" as const,
  };
  await expect(
    asUser.mutation(api.customMetrics.create, {
      name: "Medarbejdermåling",
      spec: employeeSpec,
    }),
  ).rejects.toThrowError("Dimensionen er ikke tilgængelig for denne rolle");
});

function withQueryCounter(ctx: QueryCtx) {
  const counts = new Map<string, number>();
  const db = new Proxy(ctx.db, {
    get(target, prop, receiver) {
      if (prop === "query") {
        return (table: string) => {
          counts.set(table, (counts.get(table) ?? 0) + 1);
          return target.query(table as never);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return { ctx: { ...ctx, db } as QueryCtx, counts };
}

test("getIntegrationState og integrations.getState deduplikerer opslag og respekterer plan og tilkøb", async () => {
  const t = convexTest(schema, modules);
  const { org, now, asUser } = await setupAuthOrg(t);

  await t.run(async (ctx) => {
    const allowedAddOnId = await ctx.db.insert("addOns", {
      name: "Wolt",
      features: ["woltOrders"],
      integrations: ["wolt"],
      deprecated: false,
      createdAt: now,
    });
    const unofferedAddOnId = await ctx.db.insert("addOns", {
      name: "Economic",
      features: [],
      integrations: ["economic"],
      deprecated: false,
      createdAt: now,
    });
    const planId = await ctx.db.insert("plans", {
      name: "Basis",
      features: ["dashboard", "waste"],
      integrations: ["workfeed", "onlinepos"],
      addOnIds: [allowedAddOnId],
      deprecated: false,
      createdAt: now,
    });
    await ctx.db.insert("organizationEntitlements", {
      organizationId: org._id,
      status: "active",
      planId,
      addOnIds: [allowedAddOnId, unofferedAddOnId],
      features: [],
      integrations: [],
      updatedAt: now,
    });
    await ctx.db.insert("integrationSettings", {
      organizationId: org._id,
      integration: "workfeed",
      enabled: true,
      updatedAt: now,
    });
    await ctx.db.insert("integrationSettings", {
      organizationId: org._id,
      integration: "wolt",
      enabled: false,
      updatedAt: now,
    });
    await ctx.db.insert("onlinePosIntegrations", {
      organizationId: org._id,
      token: "legacy-token",
      companyId: 1,
      enabled: true,
      connectedAt: now,
      updatedAt: now,
    });

    const single = withQueryCounter(ctx);
    const state = await getIntegrationState(single.ctx, org._id);
    expect(state).toEqual({
      workfeed: true,
      onlinepos: true,
      economic: false,
      wolt: false,
      gssupply: false,
      abcatering: false,
    });
    expect(single.counts.get("organizationEntitlements")).toBe(1);
    expect(single.counts.get("integrationSettings")).toBe(1);
    expect(single.counts.get("onlinePosIntegrations")).toBe(1);

    const preloadedEntitlements = await getEntitlements(ctx, org._id);
    const preloaded = withQueryCounter(ctx);
    const preloadedState = await getIntegrationState(
      preloaded.ctx,
      org._id,
      preloadedEntitlements,
    );
    expect(preloadedState).toEqual(state);
    expect(preloaded.counts.get("organizationEntitlements")).toBeUndefined();
    expect(preloaded.counts.get("integrationSettings")).toBe(1);

    const suspended = withQueryCounter(ctx);
    expect(
      await getIntegrationState(suspended.ctx, org._id, {
        status: "suspended",
        integrations: ["workfeed"],
      }),
    ).toEqual({
      workfeed: false,
      onlinepos: false,
      economic: false,
      wolt: false,
      gssupply: false,
      abcatering: false,
    });
    expect(suspended.counts.get("integrationSettings")).toBeUndefined();
  });

  const apiState = await asUser.query(api.integrations.getState, {});
  expect(apiState).toEqual({
    organizationId: org._id,
    workfeed: true,
    onlinepos: true,
    economic: false,
    wolt: false,
    gssupply: false,
    abcatering: false,
    unavailable: ["economic", "gssupply", "abcatering"],
  });
});

test("getRuntimeContext kombinerer rettigheder, standardvisning, kioskindstillinger og PIN-lås", async () => {
  const t = convexTest(schema, modules);
  const { org, now, asUser } = await setupAuthOrg(t);
  const { allowedLocationId } = await seedLocations(t, org._id);
  const kiosk = await createUser(t, org._id, "member", 30, {
    kioskLocationId: allowedLocationId,
    isKioskAccount: true,
  });

  await t.run(async (ctx) => {
    await ctx.db.insert("platformSettings", {
      unavailableDisplay: "hidden",
    });
    await ctx.db.insert("organizationEntitlements", {
      organizationId: org._id,
      status: "active",
      features: ["dashboard", "waste", "foodSafety"],
      integrations: [],
      updatedAt: now,
    });
    await ctx.db.insert("featureSettings", {
      organizationId: org._id,
      disabledFeatures: ["waste"],
    });
    await ctx.db.insert("kioskSettings", {
      organizationId: org._id,
      enabledPages: ["waste.register"],
      homePage: "waste.register",
      inactivitySeconds: 120,
      pinFeatures: ["foodSafety"],
      updatedAt: now,
    });
    await ctx.db.insert("kioskAccountPages", {
      organizationId: org._id,
      userId: kiosk.user._id,
      enabledPages: ["foodSafety.today"],
      homePage: "foodSafety.today",
    });
    await ctx.db.insert("kioskPins", {
      organizationId: org._id,
      locationId: allowedLocationId,
      pinHash: "hash",
      updatedAt: now,
    });
  });

  const adminRuntime = await asUser.query(api.access.getRuntimeContext, {});
  expect(adminRuntime.hideUnavailable).toBe(true);
  expect(adminRuntime.disabledFeatures).toContain("waste");
  expect(adminRuntime.disabledFeatures).toContain("count");
  expect(adminRuntime.nonEntitledFeatures).toContain("count");
  expect(adminRuntime.nonEntitledFeatures).not.toContain("waste");

  const lockedKiosk = await kiosk.asUser.query(api.access.getRuntimeContext, {});
  expect(lockedKiosk.kiosk.locationId).toBe(allowedLocationId);
  expect(lockedKiosk.kiosk.locationName).toBe("Nord");
  expect(lockedKiosk.kiosk.settings?.enabledPages).toEqual(["foodSafety.today"]);
  expect(lockedKiosk.kiosk.settings?.homePage).toBe("foodSafety.today");
  expect(lockedKiosk.kiosk.pinLocked).toBe(true);
  await expect(
    kiosk.asUser.mutation(api.foodSafety.generateAttachmentUploadUrl, {}),
  ).rejects.toThrowError("Siden kræver PIN-kode");

  await t.run(async (ctx) => {
    await ctx.db.insert("kioskPinUnlocks", {
      sessionId: kiosk.session._id,
      unlocked: true,
      failedAttempts: 0,
      blockedUntil: null,
    });
  });

  const unlockedKiosk = await kiosk.asUser.query(api.access.getRuntimeContext, {});
  expect(unlockedKiosk.kiosk.pinLocked).toBe(false);
  await expect(
    kiosk.asUser.mutation(api.foodSafety.generateAttachmentUploadUrl, {}),
  ).resolves.toEqual(expect.any(String));
});

test("organization.getActive og testorganisationers rolleafvikling bevarer adgangsgrænser", async () => {
  const t = convexTest(schema, modules);
  const { user, org, now, asUser } = await setupAuthOrg(t);

  await expect(asUser.query(api.organization.getActive, {})).resolves.toEqual({
    id: org._id,
    name: "Chain",
    slug: org.slug,
    logo: null,
  });

  const outsider = await baCreate(t, "user", {
    name: "Outsider",
    email: `outsider-${now}@example.com`,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  const outsiderSession = await baCreate(t, "session", {
    expiresAt: now + 60 * 60 * 1000,
    token: `outsider-token-${now}`,
    createdAt: now,
    updatedAt: now,
    userId: outsider._id,
    activeOrganizationId: org._id,
  });
  const asOutsider = t.withIdentity({
    subject: outsider._id,
    issuer: "http://localhost:3000",
    tokenIdentifier: `http://localhost:3000|${outsider._id}`,
    sessionId: outsiderSession._id,
  } as never);
  await expect(asOutsider.query(api.organization.getActive, {})).resolves.toBeNull();

  // Test organization whose source member has a different role than the test-org member row.
  const testOrg = await baCreate(t, "organization", {
    name: "Chain Test",
    slug: `chain-test-${now}`,
    createdAt: now,
  });
  await baCreate(t, "member", {
    organizationId: testOrg._id,
    userId: user._id,
    role: "member",
    createdAt: now,
  });
  const testSession = await baCreate(t, "session", {
    expiresAt: now + 60 * 60 * 1000,
    token: `test-org-token-${now}`,
    createdAt: now,
    updatedAt: now,
    userId: user._id,
    activeOrganizationId: testOrg._id,
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("testOrganizations", {
      organizationId: testOrg._id,
      sourceOrganizationId: org._id,
      status: "ready",
      runId: 1,
      copiedAt: now,
    });
    await ctx.db.insert("rolePermissions", {
      organizationId: testOrg._id,
      role: "admin",
      permissions: ["waste.report"],
      updatedAt: now,
    });
    await ctx.db.insert("roles", {
      organizationId: testOrg._id,
      key: "admin",
      name: "Administrator",
      isSystem: true,
      granularity: "aggregate",
      updatedAt: now,
    });
  });

  const asTestOrgUser = t.withIdentity({
    subject: user._id,
    issuer: "http://localhost:3000",
    tokenIdentifier: `http://localhost:3000|${user._id}`,
    sessionId: testSession._id,
  } as never);
  const testRuntime = await asTestOrgUser.query(api.access.getRuntimeContext, {});
  expect(testRuntime.role).toBe("admin");
  expect(testRuntime.granularity).toBe("aggregate");
  expect(testRuntime.permissions).toEqual(["waste.report"]);
});

test("dashboardShare genbruger rettigheder ved adgangskontrol og widgetfiltrering", async () => {
  const t = convexTest(schema, modules);
  const { org, now, asUser } = await setupAuthOrg(t);
  const dashboardId = await asUser.mutation(api.dashboard.initialize, {});

  await t.run(async (ctx) => {
    await ctx.db.insert("organizationEntitlements", {
      organizationId: org._id,
      status: "active",
      features: ["dashboard", "waste"],
      integrations: [],
      updatedAt: now,
    });
    await ctx.db.insert("dashboardShares", {
      organizationId: org._id,
      dashboardId,
      name: "Deling",
      token: "share-token",
      unlockKey: "share-secret",
      expiresAt: now + 60 * 60 * 1000,
      createdBy: "admin",
      scope: { mode: "aggregate", locationIds: null },
      range: { preset: "7days" },
      widgets: [
        {
          key: "w1",
          metric: { kind: "builtin", id: "wasteRegistrations" },
          visualization: "kpi",
          size: "2x1",
        },
        {
          key: "w2",
          metric: { kind: "builtin", id: "countCompliance" },
          visualization: "kpi",
          size: "2x1",
        },
      ],
      customMetricSnapshots: [],
    });
  });

  const meta = await t.query(api.dashboardShare.getPublicMeta, {
    token: "share-token",
  });
  expect(meta).toEqual(expect.objectContaining({ name: "Deling" }));

  const config = await t.query(api.dashboardShare.getSharedConfig, {
    token: "share-token",
    accessKey: "share-secret",
  });
  expect(config.widgets.map((widget) => widget.key)).toEqual(["w1"]);

  await t.run(async (ctx) => {
    const ent = await ctx.db
      .query("organizationEntitlements")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", org._id))
      .unique();
    if (ent) await ctx.db.patch("organizationEntitlements", ent._id, { status: "suspended" });
  });

  await expect(
    t.query(api.dashboardShare.getPublicMeta, { token: "share-token" }),
  ).resolves.toBeNull();
  await expect(
    t.query(api.dashboardShare.getSharedConfig, {
      token: "share-token",
      accessKey: "share-secret",
    }),
  ).rejects.toThrowError("Delingen er udløbet eller ikke tilgængelig");
});

test("locationProducts BFS håndterer flerniveau-opskrifter og diamantgrafer uden ekstra opslag", async () => {
  const t = convexTest(schema, modules);
  const { org, now } = await setupAuthOrg(t);
  const { allowedLocationId, foreignLocationId, unitId } = await seedLocations(
    t,
    org._id,
  );

  await t.run(async (ctx) => {
    const categoryId = await ctx.db.insert("categories", {
      organizationId: org._id,
      name: "Mad",
      normalizedName: "mad",
    });
    const makeProduct = (name: string) =>
      ctx.db.insert("products", {
        organizationId: org._id,
        name,
        normalizedName: name.toLowerCase(),
        categoryId,
        defaultUnitId: unitId,
        status: "active",
        createdBy: "test",
        updatedAt: now,
      });
    const dishA = await makeProduct("Ret A");
    const dishB = await makeProduct("Ret B");
    const sauce = await makeProduct("Sauce");
    const base = await makeProduct("Fond");
    const salt = await makeProduct("Salt");
    const unused = await makeProduct("Ubrugt");

    // Diamond + depth-3 + cycle: dishA -> sauce -> base -> salt, dishB -> sauce, salt -> sauce
    const edges: [Id<"products">, Id<"products">][] = [
      [dishA, sauce],
      [dishB, sauce],
      [sauce, base],
      [base, salt],
      [salt, sauce],
    ];
    for (const [productId, ingredientProductId] of edges) {
      await ctx.db.insert("productIngredients", {
        organizationId: org._id,
        productId,
        ingredientProductId,
        quantity: 1,
        unitId,
      });
    }
    await ctx.db.insert("locationProducts", {
      organizationId: org._id,
      locationId: allowedLocationId,
      productId: dishA,
    });
    await ctx.db.insert("locationProducts", {
      organizationId: org._id,
      locationId: allowedLocationId,
      productId: dishB,
    });
    await ctx.db.insert("locationUnusedProducts", {
      organizationId: org._id,
      locationId: foreignLocationId,
      productId: unused,
    });

    const counted = withQueryCounter(ctx);
    const access = await getLocationProductAccess(
      counted.ctx,
      org._id,
      allowedLocationId,
    );
    expect(access.kind).toBe("selected");
    if (access.kind === "selected") {
      expect([...access.effectiveProductIds].sort()).toEqual(
        [dishA, dishB, sauce, base, salt].sort(),
      );
    }
    // Each of the 5 effective products is queried at most once.
    expect(counted.counts.get("productIngredients")).toBe(5);

    await expect(
      requireLocationProduct(ctx, org._id, allowedLocationId, salt),
    ).resolves.toBeUndefined();
    await expect(
      requireLocationProduct(ctx, org._id, allowedLocationId, unused),
    ).rejects.toThrowError("Produktet bruges ikke på den valgte lokation");

    const allAccess = await getLocationProductAccess(
      ctx,
      org._id,
      foreignLocationId,
    );
    expect(allAccess.kind).toBe("all");
    if (allAccess.kind === "all") {
      expect(allAccess.unusedProductIds.has(unused)).toBe(true);
    }
    await expect(
      requireLocationProduct(ctx, org._id, foreignLocationId, unused),
    ).rejects.toThrowError("Produktet bruges ikke på den valgte lokation");
    await expect(
      requireLocationProduct(ctx, org._id, foreignLocationId, salt),
    ).resolves.toBeUndefined();
  });
});

async function createApiKeyPrincipal(
  t: ReturnType<typeof convexTest>,
  options: {
    apiKeyId: string;
    organizationId: string;
    createdByUserId: string;
    role: string;
    permissions: string[];
    locationPolicy?:
      | { kind: "all" }
      | { kind: "selected"; locationIds: Id<"locations">[] };
  },
) {
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("apiKeyPolicies", {
      apiKeyId: options.apiKeyId,
      organizationId: options.organizationId,
      name: `Key ${options.apiKeyId}`,
      prefix: "eng_",
      start: "eng_test1234",
      role: options.role,
      permissions: options.permissions,
      locationPolicy: options.locationPolicy ?? { kind: "all" },
      status: "active",
      createdByUserId: options.createdByUserId,
      createdByName: "Ada Lovelace",
      createdAt: now,
      updatedAt: now,
      expiresAt: now + 60 * 60 * 1_000,
      revision: 1,
    });
  });
  return t.withIdentity({
    subject: `apiKey:${options.apiKeyId}`,
    issuer: "http://localhost:3000/api/v1",
    tokenIdentifier: `http://localhost:3000/api/v1|${options.apiKeyId}`,
    principalKind: "apiKey",
    apiKeyId: options.apiKeyId,
    organizationId: options.organizationId,
  } as never);
}

test("API-nøgler håndhæver rettighedsloft for roller, brugere, kioskkonti og lokationsadgang mens mennesker er upåvirkede", async () => {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const { user: adminUser, org, member: adminMember, asUser: asHumanAdmin } =
    await setupAuthOrg(t);
  const { allowedLocationId } = await seedLocations(t, org._id);

  // Second admin so human tests can demote/remove an admin without hitting last-admin rule
  const secondAdmin = await createUser(t, org._id, "admin", 2);
  const regularMember = await createUser(t, org._id, "member", 3);
  const kioskAdmin = await createUser(t, org._id, "admin", 4, {
    kioskLocationId: allowedLocationId,
    isKioskAccount: true,
  });

  // Second organization for cross-org isolation tests
  const now = Date.now();
  const otherOrg = await baCreate(t, "organization", {
    name: "Other Chain",
    slug: `other-${now}`,
    createdAt: now,
  });
  const otherUser = await createUser(t, otherOrg._id, "member", 99);

  // Give the API key a broad set of permissions (all admin permissions EXCEPT apiKeys.manage and waste.settings)
  const adminPermsWithoutSecretsOrWasteSettings = defaultRolePermissions.admin.filter(
    (p) => p !== "apiKeys.manage" && p !== "waste.settings",
  );
  const asBroadKey = await createApiKeyPrincipal(t, {
    apiKeyId: "key_broad",
    organizationId: org._id,
    createdByUserId: adminUser._id,
    role: "admin",
    permissions: adminPermsWithoutSecretsOrWasteSettings,
  });

  // 1. Escalation through role edit: cannot grant permission the key lacks (waste.settings)
  await expect(
    asBroadKey.mutation(api.access.saveRolePermissions, {
      role: "member",
      permissions: ["waste.settings"],
      reason: "Forsøg på eskalering",
    }),
  ).rejects.toThrowError("API-nøglen kan ikke tildele tilladelser");

  // 2. Own-role edit / rename / delete: key with role "admin" cannot edit its own role
  await expect(
    asBroadKey.mutation(api.access.saveRolePermissions, {
      role: "admin",
      permissions: ["members.manage", "roles.manage"],
      reason: "Egen rolle",
    }),
  ).rejects.toThrowError("kan ikke ændre eller slette sin egen rolle");

  // Also test own-role rename/delete on a custom role
  const customRoleKey = await asHumanAdmin.mutation(api.access.createRole, {
    name: "Drift",
  });
  await asHumanAdmin.mutation(api.access.saveRolePermissions, {
    role: customRoleKey,
    permissions: ["members.manage", "roles.manage", "waste.register"],
    reason: "Opsætning",
  });
  const asCustomRoleKey = await createApiKeyPrincipal(t, {
    apiKeyId: "key_custom_role",
    organizationId: org._id,
    createdByUserId: adminUser._id,
    role: customRoleKey,
    permissions: ["members.manage", "roles.manage", "waste.register"],
  });
  await expect(
    asCustomRoleKey.mutation(api.access.renameRole, {
      role: customRoleKey,
      name: "Drift 2",
    }),
  ).rejects.toThrowError("kan ikke ændre eller slette sin egen rolle");
  await expect(
    asCustomRoleKey.mutation(api.access.deleteRole, {
      role: customRoleKey,
    }),
  ).rejects.toThrowError("kan ikke ændre eller slette sin egen rolle");

  // 3. Inviting or promoting to admin: rejected because key cannot hold apiKeys.manage
  await expect(
    asBroadKey.mutation(internal.access.prepareMemberInvitation, {
      email: "new-admin@example.com",
      role: "admin",
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");

  await expect(
    asBroadKey.mutation(api.access.updateMemberRole, {
      memberId: regularMember.member._id,
      role: "admin",
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");

  // 4. Removing or demoting an admin: rejected
  await expect(
    asBroadKey.mutation(api.access.updateMemberRole, {
      memberId: secondAdmin.member._id,
      role: "member",
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");

  await expect(
    asBroadKey.mutation(api.access.removeMember, {
      memberId: secondAdmin.member._id,
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");

  // Kiosk account with admin role also protected by ceiling
  await expect(
    asBroadKey.mutation(api.kiosk.updateAccount, {
      memberId: kioskAdmin.member._id,
      name: "Kiosk",
      locationId: allowedLocationId,
      role: "member",
      pages: null,
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");
  await expect(
    asBroadKey.mutation(api.kiosk.revokeAccountSessions, {
      memberId: kioskAdmin.member._id,
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");
  await expect(
    asBroadKey.mutation(api.kiosk.deleteAccount, {
      memberId: kioskAdmin.member._id,
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");

  // 5. Partial-policy key (role is admin, policy only has members.manage + roles.manage)
  // Cannot act on "member" because "member" has operational permissions outside the key's policy
  const asNarrowKey = await createApiKeyPrincipal(t, {
    apiKeyId: "key_narrow",
    organizationId: org._id,
    createdByUserId: adminUser._id,
    role: "admin",
    permissions: ["members.manage", "roles.manage"],
  });
  await expect(
    asNarrowKey.mutation(api.access.saveRolePermissions, {
      role: "member",
      permissions: [],
      reason: "Forsøg med smal politik",
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");
  await expect(
    asNarrowKey.mutation(api.access.updateMemberRole, {
      memberId: regularMember.member._id,
      role: customRoleKey,
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");

  // 6. Cross-organization target: rejected
  await expect(
    asBroadKey.mutation(api.access.updateMemberRole, {
      memberId: otherUser.member._id,
      role: "member",
    }),
  ).rejects.toThrowError("Brugeren er ikke tilknyttet organisationen");
  await expect(
    asBroadKey.mutation(api.access.removeMember, {
      memberId: otherUser.member._id,
    }),
  ).rejects.toThrowError("Brugeren er ikke tilknyttet organisationen");
  await expect(
    asBroadKey.mutation(api.access.setMemberLocationAccess, {
      userId: otherUser.user._id,
      scope: "all",
      locationIds: [],
      reason: "Kryds-org",
    }),
  ).rejects.toThrowError("Brugeren er ikke tilknyttet organisationen");

  // 7. Location-limited key cannot change member location access
  const asLocationLimitedKey = await createApiKeyPrincipal(t, {
    apiKeyId: "key_loc_limited",
    organizationId: org._id,
    createdByUserId: adminUser._id,
    role: "admin",
    permissions: adminPermsWithoutSecretsOrWasteSettings,
    locationPolicy: { kind: "selected", locationIds: [allowedLocationId] },
  });
  await expect(
    asLocationLimitedKey.mutation(api.access.setMemberLocationAccess, {
      userId: regularMember.user._id,
      scope: "selected",
      locationIds: [allowedLocationId],
      reason: "Begrænset nøgle",
    }),
  ).rejects.toThrowError("does not have access to all locations");

  // Invited users start with every location, so a limited key may not invite or manage them
  await expect(
    asLocationLimitedKey.mutation(internal.access.prepareMemberInvitation, {
      email: "limited@example.com",
      role: "member",
    }),
  ).rejects.toThrowError("does not have access to all locations");
  await expect(
    asLocationLimitedKey.mutation(api.access.removeMember, {
      memberId: regularMember.member._id,
    }),
  ).rejects.toThrowError("does not have access to all locations");

  // 8. Allowed operations within ceiling succeed and record apiKey audit entries
  const newRoleKey = await asBroadKey.mutation(api.access.createRole, {
    name: "Assistent",
  });
  await asBroadKey.mutation(api.access.saveRolePermissions, {
    role: newRoleKey,
    permissions: ["waste.register"],
    reason: "Standard adgang",
  });
  await asBroadKey.mutation(api.access.renameRole, {
    role: newRoleKey,
    name: "Køkkenassistent",
  });
  const preparedInvite = await asBroadKey.mutation(
    internal.access.prepareMemberInvitation,
    { email: "assistant@example.com", role: newRoleKey },
  );
  expect(preparedInvite.email).toBe("assistant@example.com");
  // Re-inviting must not replace a pending invitation above the ceiling
  await t.mutation(components.betterAuth.adapter.updateOne, {
    input: {
      model: "invitation",
      where: [{ field: "_id", value: preparedInvite.invitationId }],
      update: { role: "admin" },
    },
  });
  await expect(
    asBroadKey.mutation(internal.access.prepareMemberInvitation, {
      email: "assistant@example.com",
      role: newRoleKey,
    }),
  ).rejects.toThrowError("flere tilladelser end nøglen selv");
  await t.mutation(components.betterAuth.adapter.updateOne, {
    input: {
      model: "invitation",
      where: [{ field: "_id", value: preparedInvite.invitationId }],
      update: { role: newRoleKey },
    },
  });
  await asBroadKey.mutation(api.access.cancelInvitation, {
    invitationId: preparedInvite.invitationId,
  });
  await asBroadKey.mutation(api.access.updateMemberRole, {
    memberId: regularMember.member._id,
    role: newRoleKey,
  });
  await asBroadKey.mutation(api.access.setMemberLocationAccess, {
    userId: regularMember.user._id,
    scope: "selected",
    locationIds: [allowedLocationId],
    reason: "Tildel lokation",
  });
  await asBroadKey.mutation(api.access.removeMember, {
    memberId: regularMember.member._id,
  });
  await asBroadKey.mutation(api.access.deleteRole, { role: newRoleKey });

  const auditRows = await t.run(async (ctx) =>
    ctx.db
      .query("auditLog")
      .withIndex("by_organizationId_and_at", (q) =>
        q.eq("organizationId", org._id),
      )
      .collect(),
  );
  const apiKeyAudits = auditRows.filter((row) => row.actorKind === "apiKey");
  expect(apiKeyAudits.map((row) => row.action)).toEqual(
    expect.arrayContaining([
      "roles.permissionsChanged",
      "members.invited",
      "members.invitationCanceled",
      "members.roleChanged",
      "members.locationAccessChanged",
      "members.removed",
    ]),
  );
  expect(apiKeyAudits.every((row) => row.actorApiKeyId === "key_broad")).toBe(
    true,
  );

  // 9. People keep managing members through Better Auth and cannot use the key-only functions
  await expect(
    asHumanAdmin.mutation(api.access.saveRolePermissions, {
      role: "admin",
      permissions: [...defaultRolePermissions.admin],
      reason: "Menneskelig admin",
    }),
  ).resolves.toBeNull();
  await expect(
    asHumanAdmin.mutation(api.access.updateMemberRole, {
      memberId: secondAdmin.member._id,
      role: "manager",
    }),
  ).rejects.toThrowError("kræver en API-nøgle");
  await expect(
    asHumanAdmin.mutation(api.access.setMemberLocationAccess, {
      userId: adminUser._id,
      scope: "all",
      locationIds: [],
      reason: "Egen adgang",
    }),
  ).resolves.toBeNull();
  expect(adminMember._id).toBeTruthy();
});
