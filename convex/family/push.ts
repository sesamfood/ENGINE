import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  env,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "../_generated/server";
import { permissionsForRole } from "../../lib/auth-permissions";
import { resolveStoredLocationScope } from "../lib/auth";
import { getDisabledFeatures, getEntitlements } from "../lib/features";
import { getTestOrganization } from "../lib/testOrganizations";
import { getMembers, requireFamily } from "./access";

const MAX_DEVICES_PER_USER = 10;
const MAX_DEVICES = 5_000;
const BATCH_SIZE = 100;

// The server posts to these addresses, so only the browsers' own push services are allowed.
const pushHosts = [
  /^fcm\.googleapis\.com$/,
  /^([\w-]+\.)*push\.apple\.com$/,
  /^([\w-]+\.)*push\.services\.mozilla\.com$/,
  /^([\w-]+\.)*notify\.windows\.com$/,
];

function isPushEndpoint(endpoint: string) {
  if (endpoint.length > 1_000 || !URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  return (
    url.protocol === "https:" && !url.port && pushHosts.some((host) => host.test(url.hostname))
  );
}

/** What the browser needs to turn notifications on. null when the server cannot send any. */
export const getPublicKey = query({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => {
    const { organizationId } = await requireFamily(ctx);
    if (await getTestOrganization(ctx, organizationId)) return null;
    return (env.FAMILY_PUSH_PRIVATE_KEY && env.FAMILY_PUSH_PUBLIC_KEY) || null;
  },
});

async function findDevice(ctx: MutationCtx, endpoint: string) {
  return await ctx.db
    .query("familyPushDevices")
    .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
    .unique();
}

/** Also called each time the app opens, so a device follows the person signed in on it. */
export const saveDevice = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId, userId } = await requireFamily(ctx);
    if (
      !isPushEndpoint(args.endpoint) ||
      !/^[\w-]{80,100}$/.test(args.p256dh) ||
      !/^[\w-]{16,40}$/.test(args.auth)
    ) {
      throw new ConvexError("Din browser kan ikke modtage notifikationer fra SESAM FAMILY");
    }
    // The phone keeps getting notifications from the real organization meanwhile.
    if (await getTestOrganization(ctx, organizationId)) return null;
    const device = { organizationId, userId, ...args };
    const current = await findDevice(ctx, args.endpoint);
    if (current?.organizationId === organizationId && current.userId === userId) {
      if (current.p256dh !== args.p256dh || current.auth !== args.auth) {
        await ctx.db.patch("familyPushDevices", current._id, device);
      }
      return null;
    }
    // Someone else used the phone before.
    if (current) await ctx.db.delete("familyPushDevices", current._id);
    const devices = await ctx.db
      .query("familyPushDevices")
      .withIndex("by_organizationId_and_userId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId),
      )
      .take(MAX_DEVICES_PER_USER);
    if (devices.length === MAX_DEVICES_PER_USER) {
      await ctx.db.delete("familyPushDevices", devices[0]._id);
    }
    await ctx.db.insert("familyPushDevices", device);
    return null;
  },
});

export const removeDevice = mutation({
  args: { endpoint: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = await requireFamily(ctx);
    const device = await findDevice(ctx, args.endpoint);
    if (device?.userId === userId) await ctx.db.delete("familyPushDevices", device._id);
    return null;
  },
});

/** Drops the devices whose browser no longer accepts notifications. */
export const removeExpired = internalMutation({
  args: { endpoints: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const endpoint of args.endpoints) {
      const device = await findDevice(ctx, endpoint);
      if (device) await ctx.db.delete("familyPushDevices", device._id);
    }
    return null;
  },
});

export async function deleteUserDevices(
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
) {
  const devices = await ctx.db
    .query("familyPushDevices")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .take(MAX_DEVICES_PER_USER);
  for (const device of devices) await ctx.db.delete("familyPushDevices", device._id);
}

/** The devices of everyone who can open SESAM FAMILY and see the announcement there. */
async function loadRecipients(ctx: MutationCtx, row: Doc<"familyAnnouncements">) {
  const { organizationId, locationIds } = row;
  if (await getTestOrganization(ctx, organizationId)) return [];
  const entitlements = await getEntitlements(ctx, organizationId);
  if (entitlements?.status === "suspended") return [];
  if ((await getDisabledFeatures(ctx, organizationId, entitlements)).includes("family")) return [];

  const devices = await ctx.db
    .query("familyPushDevices")
    .withIndex("by_organizationId_and_userId", (q) => q.eq("organizationId", organizationId))
    .take(MAX_DEVICES);
  if (!devices.length) return [];
  const [members, roles] = await Promise.all([
    getMembers(ctx, organizationId),
    ctx.db
      .query("rolePermissions")
      .withIndex("by_organizationId_and_role", (q) => q.eq("organizationId", organizationId))
      .take(500),
  ]);
  const configured = new Map(roles.map(({ role, permissions }) => [role, permissions]));

  // Read once for everyone with the same operator.
  const operatorScopes = new Map<string, ReturnType<typeof resolveStoredLocationScope>>();
  async function loadScope(access: Doc<"memberLocationAccess"> | null) {
    const operatorId = access?.scope === "operator" ? access.operatorId : undefined;
    const known = operatorId && operatorScopes.get(operatorId);
    if (known) return await known;
    const scope = resolveStoredLocationScope(ctx, organizationId, access, null);
    if (operatorId) operatorScopes.set(operatorId, scope);
    return await scope;
  }

  async function reaches(userId: string) {
    const member = members.get(userId);
    if (!member || member.isKioskAccount) return false;
    if (!permissionsForRole(member.role, configured.get(member.role)).includes("family.use")) {
      return false;
    }
    if (locationIds === null) return true;
    const access = await ctx.db
      .query("memberLocationAccess")
      .withIndex("by_organizationId_and_userId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId),
      )
      .unique();
    const scope = await loadScope(access);
    return scope.all || locationIds.some((id) => scope.ids.has(id));
  }

  const userIds = [...new Set(devices.map((device) => device.userId))];
  const reached = new Set(
    (await Promise.all(userIds.map(async (id) => ((await reaches(id)) ? [id] : [])))).flat(),
  );
  return devices.filter((device) => reached.has(device.userId));
}

/** Runs when the announcement is published. */
export const announce = internalMutation({
  args: { announcementId: v.id("familyAnnouncements") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("familyAnnouncements", args.announcementId);
    if (!row?.notify || row.notifiedAt) return null;
    const devices = await loadRecipients(ctx, row);
    await ctx.db.patch("familyAnnouncements", row._id, {
      notifiedAt: Date.now(),
      notificationId: undefined,
    });
    const text = row.slides[0]?.text.replace(/\s+/g, " ").trim() ?? "";
    const payload = JSON.stringify({
      title: row.title,
      body: text.length > 160 ? `${text.slice(0, 159)}…` : text,
      tag: row._id,
      url: "/",
    });
    for (let start = 0; start < devices.length; start += BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.family.pushDelivery.send, {
        payload,
        devices: devices
          .slice(start, start + BATCH_SIZE)
          .map(({ endpoint, p256dh, auth }) => ({ endpoint, p256dh, auth })),
      });
    }
    return null;
  },
});
