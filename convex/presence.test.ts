/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import presenceTest from "@convex-dev/presence/test";
import { expect, test } from "vitest";
import { api, components } from "./_generated/api";
import { HEARTBEAT_INTERVAL_MS } from "./presence";
import schema from "./schema";
import betterAuthSchema from "./betterAuth/schema";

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

test("presence heartbeat uses 45s default interval while keeping 10s legacy compatibility", async () => {
  expect(HEARTBEAT_INTERVAL_MS).toBe(45_000);

  const t = convexTest(schema, modules);
  process.env.SITE_URL = "http://localhost:3000";
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  presenceTest.register(t);

  const now = Date.now();
  const user = await baCreate(t, "user", {
    name: "Ada Lovelace",
    email: `ada-presence-${now}@example.com`,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  const org = await baCreate(t, "organization", {
    name: "Chain",
    slug: `chain-presence-${now}`,
    createdAt: now,
  });
  await baCreate(t, "member", {
    organizationId: org._id,
    userId: user._id,
    role: "admin",
    createdAt: now,
  });
  const session = await baCreate(t, "session", {
    expiresAt: now + 3_600_000,
    token: `token-presence-${now}`,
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

  const { locationId, countAreaId } = await t.run(async (ctx) => {
    const locationId = await ctx.db.insert("locations", {
      organizationId: org._id,
      name: "Nord",
      normalizedName: "nord",
    });
    const countAreaId = await ctx.db.insert("countAreas", {
      organizationId: org._id,
      locationId,
      name: "Køl",
      normalizedName: "køl",
    });
    return { locationId, countAreaId };
  });

  const nextRes = await asUser.mutation(api.presence.heartbeat, {
    roomId: countAreaId,
    userId: "counter",
    sessionId: "session-45s",
    interval: 45_000,
  });
  expect(nextRes.roomToken).toBeTruthy();
  expect(nextRes.sessionToken).toBeTruthy();

  const legacyRes = await asUser.mutation(api.presence.heartbeat, {
    roomId: countAreaId,
    userId: "counter",
    sessionId: "session-10s",
    interval: 10_000,
  });
  expect(legacyRes.roomToken).toBeTruthy();

  await expect(
    asUser.mutation(api.presence.heartbeat, {
      roomId: countAreaId,
      userId: "counter",
      sessionId: "session-bad",
      interval: 5_000,
    }),
  ).rejects.toThrowError("Presence-sessionen er ugyldig");

  const active = await asUser.query(api.presence.listActiveCountAreas, {
    locationId,
  });
  expect(active).toEqual([countAreaId]);

  await asUser.mutation(api.presence.disconnect, {
    sessionToken: nextRes.sessionToken,
  });
  await asUser.mutation(api.presence.disconnect, {
    sessionToken: legacyRes.sessionToken,
  });
});
