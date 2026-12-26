import { requireOrganizationLocation as requireLocation } from "./lib/locations";
import { ConvexError, v, type Infer, type ObjectType } from "convex/values";
import { hasPermission } from "../lib/auth-permissions";
import { kioskDestinations } from "../lib/kiosk";
import { internal } from "./_generated/api";
import {
  action,
  internalMutation,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { createAuth, getDatabaseAdapter } from "./auth";
import { kioskDashboardValidator } from "./lib/dashboardValidators";
import {
  requireAllLocationAccess,
  requireLocationAccess,
  requireMemberManager,
  requireOrganization,
  requireOrganizationAdmin,
} from "./lib/auth";
import { ORGANIZATION_MEMBERSHIP_LIMIT } from "./lib/memberLifecycle";
import { assertApiKeyRoleWithinCeiling } from "./lib/roles";

const pageIds = new Set<string>(kioskDestinations.map((page) => page.id));
const roleValidator = v.union(
  v.literal("admin"),
  v.literal("manager"),
  v.literal("member"),
);
const settingsValidator = v.object({
  enabledPages: v.array(v.string()),
  homePage: v.string(),
  inactivitySeconds: v.union(v.number(), v.null()),
  allowLeavingStartOfDay: v.boolean(),
  pinFeatures: v.array(v.string()),
  dashboards: v.optional(v.array(kioskDashboardValidator)),
  updatedAt: v.number(),
});
const accountValidator = v.object({
  memberId: v.string(),
  userId: v.string(),
  name: v.string(),
  username: v.string(),
  role: roleValidator,
  locationId: v.id("locations"),
  locationName: v.string(),
  activeSessionCount: v.number(),
  // Null means the organization's kiosk pages.
  pages: v.union(v.object({ enabledPages: v.array(v.string()), homePage: v.string() }), v.null()),
});

type Member = {
  id: string;
  organizationId: string;
  userId: string;
  role: "admin" | "manager" | "member";
  kioskLocationId?: string | null;
  createdAt: Date;
};

type User = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  username?: string | null;
  displayUsername?: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function validateSettings(
  enabledPages: string[],
  homePage: string,
  inactivitySeconds: number | null,
  pinFeatures: string[] = [],
) {
  if (!enabledPages.length) throw new ConvexError("Vælg mindst én kioskside");
  if (new Set(enabledPages).size !== enabledPages.length) {
    throw new ConvexError("En kioskside er valgt flere gange");
  }
  if (enabledPages.some((page) => !pageIds.has(page))) {
    throw new ConvexError("En valgt kioskside findes ikke");
  }
  if (!enabledPages.includes(homePage)) {
    throw new ConvexError("Startsiden skal være aktiveret");
  }
  if (
    pinFeatures.some(
      (feature) =>
        !kioskDestinations.some(
          (page) => page.feature === feature && enabledPages.includes(page.id),
        ),
    )
  ) {
    throw new ConvexError("PIN-kode kan kun kræves for moduler med aktiverede sider");
  }
  if (
    inactivitySeconds !== null &&
    (!Number.isInteger(inactivitySeconds) ||
      inactivitySeconds < 5 ||
      inactivitySeconds > 3600)
  ) {
    throw new ConvexError("Inaktivitet skal være mellem 5 og 3600 sekunder");
  }
}

function validateUsername(value: string) {
  const username = value.trim().toLowerCase();
  if (!/^[a-z0-9_.]{3,30}$/.test(username)) {
    throw new ConvexError(
      "Brugernavnet skal have 3–30 tegn. Brug kun bogstaver, tal, punktum og understregning",
    );
  }
  return username;
}

function validatePassword(password: string) {
  if (password.length < 12 || password.length > 256) {
    throw new ConvexError("Adgangskoden skal være mellem 12 og 256 tegn");
  }
}

async function requireKioskAccountManager(ctx: QueryCtx | MutationCtx) {
  const auth = await requireMemberManager(ctx);
  requireAllLocationAccess(auth);
  if (!hasPermission(auth.role, auth.permissions, "roles.manage")) {
    throw new ConvexError("Du har ikke adgang til at administrere roller");
  }
  return auth;
}

function getAccountPages(ctx: QueryCtx | MutationCtx, organizationId: string, userId: string) {
  return ctx.db
    .query("kioskAccountPages")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .unique();
}

async function requireKioskMember(
  ctx: Parameters<typeof getDatabaseAdapter>[0],
  organizationId: string,
  memberId: string,
) {
  const member = await getDatabaseAdapter(ctx).findOne<Member>({
    model: "member",
    where: [{ field: "id", value: memberId }],
  });
  if (
    !member ||
    member.organizationId !== organizationId ||
    !member.kioskLocationId
  ) {
    throw new ConvexError("Kioskkontoen blev ikke fundet");
  }
  return member;
}

export const getAdminSettings = query({
  args: {},
  returns: v.union(settingsValidator, v.null()),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganizationAdmin(ctx);
    const settings = await ctx.db
      .query("kioskSettings")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique();
    return settings
      ? {
          enabledPages: settings.enabledPages,
          homePage: settings.homePage,
          inactivitySeconds: settings.inactivitySeconds,
          allowLeavingStartOfDay: settings.allowLeavingStartOfDay ?? false,
          pinFeatures: settings.pinFeatures ?? [],
          dashboards: settings.dashboards,
          updatedAt: settings.updatedAt,
        }
      : null;
  },
});

export const listDashboardOptions = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("dashboards"),
      name: v.string(),
      defaultPreset: v.string(),
    }),
  ),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganizationAdmin(ctx);
    const dashboards = await ctx.db
      .query("dashboards")
      .withIndex("by_organizationId_and_sortOrder", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(200);
    return dashboards.map((dashboard) => ({
      id: dashboard._id,
      name: dashboard.name,
      defaultPreset: dashboard.defaultRange.preset,
    }));
  },
});

export const saveSettings = mutation({
  args: {
    enabledPages: v.array(v.string()),
    homePage: v.string(),
    inactivitySeconds: v.union(v.number(), v.null()),
    allowLeavingStartOfDay: v.optional(v.boolean()),
    pinFeatures: v.optional(v.array(v.string())),
    dashboards: v.optional(v.array(kioskDashboardValidator)),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId } = await requireOrganizationAdmin(ctx);
    validateSettings(
      args.enabledPages,
      args.homePage,
      args.inactivitySeconds,
      args.pinFeatures,
    );
    if (args.dashboards) {
      const ids = args.dashboards.map((item) => item.dashboardId);
      if (args.enabledPages.includes("dashboard.view") && !ids.length) {
        throw new ConvexError("Vælg mindst ét dashboard");
      }
      if (new Set(ids).size !== ids.length) {
        throw new ConvexError("Et dashboard er valgt flere gange");
      }
      const dashboards = await Promise.all(ids.map((id) => ctx.db.get("dashboards", id)));
      if (dashboards.some((dashboard) => dashboard?.organizationId !== organizationId)) {
        throw new ConvexError("Dashboardet blev ikke fundet");
      }
    }
    const current = await ctx.db
      .query("kioskSettings")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique();
    const data = { ...args, updatedAt: Date.now() };
    if (current) await ctx.db.patch("kioskSettings", current._id, data);
    else await ctx.db.insert("kioskSettings", { organizationId, ...data });
    return null;
  },
});

export const listAccounts = query({
  args: {},
  returns: v.array(accountValidator),
  handler: async (ctx) => {
    const { organizationId } = await requireKioskAccountManager(ctx);
    const adapter = getDatabaseAdapter(ctx);
    const members = await adapter.findMany<Member>({
      model: "member",
      where: [{ field: "organizationId", value: organizationId }],
      limit: ORGANIZATION_MEMBERSHIP_LIMIT,
    });
    const result = [];
    for (const member of members) {
      if (!member.kioskLocationId) continue;
      const locationId = member.kioskLocationId as Id<"locations">;
      const [user, location, activeSessionCount, pages] = await Promise.all([
        adapter.findOne<User>({
          model: "user",
          where: [{ field: "id", value: member.userId }],
        }),
        ctx.db.get("locations", locationId),
        adapter.count({
          model: "session",
          where: [
            { field: "userId", value: member.userId },
            { field: "expiresAt", value: Date.now(), operator: "gt" },
          ],
        }),
        getAccountPages(ctx, organizationId, member.userId),
      ]);
      if (!user?.username || !location || location.organizationId !== organizationId) {
        continue;
      }
      result.push({
        memberId: member.id,
        userId: member.userId,
        name: user.name,
        username: user.displayUsername || user.username,
        role: member.role,
        locationId,
        locationName: location.name,
        activeSessionCount,
        pages: pages && { enabledPages: pages.enabledPages, homePage: pages.homePage },
      });
    }
    return result;
  },
});

/** The organization's kiosk pages, which accounts without their own pages use. */
export const getDefaultPages = query({
  args: {},
  returns: v.union(v.object({ enabledPages: v.array(v.string()), homePage: v.string() }), v.null()),
  handler: async (ctx) => {
    const { organizationId } = await requireKioskAccountManager(ctx);
    const settings = await ctx.db
      .query("kioskSettings")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique();
    return settings && { enabledPages: settings.enabledPages, homePage: settings.homePage };
  },
});

const accountArgs = {
  name: v.string(),
  username: v.string(),
  locationId: v.id("locations"),
  role: roleValidator,
};
const createdAccountValidator = v.object({ memberId: v.string(), userId: v.string() });

async function insertAccount(
  ctx: MutationCtx,
  args: ObjectType<typeof accountArgs>,
  passwordHash: string,
) {
  const auth = await requireKioskAccountManager(ctx);
  await assertApiKeyRoleWithinCeiling(ctx, auth, args.role);
  const { organizationId } = auth;
  const settings = await ctx.db
    .query("kioskSettings")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .unique();
  if (!settings) {
    throw new ConvexError("Gem kioskopsætningen, før du opretter en konto");
  }
  validateSettings(
    settings.enabledPages,
    settings.homePage,
    settings.inactivitySeconds,
  );
  await requireLocation(ctx, organizationId, args.locationId);
  const name = args.name.trim();
  if (!name) throw new ConvexError("Navn er påkrævet");
  const username = validateUsername(args.username);

  const adapter = getDatabaseAdapter(ctx);
  const existing = await adapter.findOne<User>({
    model: "user",
    where: [{ field: "username", value: username }],
  });
  if (existing) throw new ConvexError("Brugernavnet er allerede i brug");

  const now = new Date();
  const user = await adapter.create<User>({
    model: "user",
    data: {
      name,
      email: `${crypto.randomUUID()}@kiosk.invalid`,
      emailVerified: true,
      username,
      displayUsername: args.username.trim(),
      createdAt: now,
      updatedAt: now,
    },
  });
  await adapter.create({
    model: "account",
    data: {
      accountId: user.id,
      providerId: "credential",
      userId: user.id,
      password: passwordHash,
      createdAt: now,
      updatedAt: now,
    },
  });
  const member = await adapter.create<Member>({
    model: "member",
    data: {
      organizationId,
      userId: user.id,
      role: args.role,
      kioskLocationId: args.locationId,
      createdAt: now,
    },
  });
  return { memberId: member.id, userId: user.id };
}

// Hashing needs the Node runtime, so the actions below hash first and save after.
// The mutations with the same job stay for clients loaded before this change.
async function hashInNode(ctx: ActionCtx, password: string): Promise<string> {
  if (!(await ctx.auth.getUserIdentity())) throw new ConvexError("Du er ikke logget ind");
  return await ctx.runAction(internal.passwords.hash, { password });
}

export const createAccount = mutation({
  args: { ...accountArgs, password: v.string() },
  returns: createdAccountValidator,
  handler: async (ctx, { password, ...args }) => {
    validatePassword(password);
    const authContext = await createAuth(ctx).$context;
    return await insertAccount(ctx, args, await authContext.password.hash(password));
  },
});

export const saveNewAccount = internalMutation({
  args: { ...accountArgs, passwordHash: v.string() },
  returns: createdAccountValidator,
  handler: async (ctx, { passwordHash, ...args }) =>
    await insertAccount(ctx, args, passwordHash),
});

export const addAccount = action({
  args: { ...accountArgs, password: v.string() },
  returns: createdAccountValidator,
  handler: async (
    ctx,
    { password, ...args },
  ): Promise<Infer<typeof createdAccountValidator>> => {
    validatePassword(password);
    const passwordHash = await hashInNode(ctx, password);
    return await ctx.runMutation(internal.kiosk.saveNewAccount, { ...args, passwordHash });
  },
});

export const updateAccount = mutation({
  args: {
    memberId: v.string(),
    name: v.string(),
    locationId: v.id("locations"),
    role: roleValidator,
    pages: v.union(v.object({ enabledPages: v.array(v.string()), homePage: v.string() }), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireKioskAccountManager(ctx);
    const { organizationId } = auth;
    const member = await requireKioskMember(ctx, organizationId, args.memberId);
    await assertApiKeyRoleWithinCeiling(ctx, auth, member.role);
    await assertApiKeyRoleWithinCeiling(ctx, auth, args.role);
    await requireLocation(ctx, organizationId, args.locationId);
    const name = args.name.trim();
    if (!name) throw new ConvexError("Navn er påkrævet");
    if (args.pages) validateSettings(args.pages.enabledPages, args.pages.homePage, null);
    const current = await getAccountPages(ctx, organizationId, member.userId);
    if (!args.pages) {
      if (current) await ctx.db.delete("kioskAccountPages", current._id);
    } else if (current) {
      await ctx.db.patch("kioskAccountPages", current._id, args.pages);
    } else {
      await ctx.db.insert("kioskAccountPages", {
        organizationId,
        userId: member.userId,
        ...args.pages,
      });
    }
    const adapter = getDatabaseAdapter(ctx);
    await Promise.all([
      adapter.update({
        model: "user",
        where: [{ field: "id", value: member.userId }],
        update: { name, updatedAt: new Date() },
      }),
      adapter.update({
        model: "member",
        where: [{ field: "id", value: member.id }],
        update: { kioskLocationId: args.locationId, role: args.role },
      }),
    ]);
    return null;
  },
});

async function updatePassword(
  ctx: MutationCtx,
  memberId: string,
  passwordHash: string,
) {
  const auth = await requireKioskAccountManager(ctx);
  const { organizationId } = auth;
  const member = await requireKioskMember(ctx, organizationId, memberId);
  await assertApiKeyRoleWithinCeiling(ctx, auth, member.role);
  await getDatabaseAdapter(ctx).update({
    model: "account",
    where: [
      { field: "userId", value: member.userId },
      { field: "providerId", value: "credential" },
    ],
    update: { password: passwordHash, updatedAt: new Date() },
  });
  return null;
}

export const setPassword = mutation({
  args: { memberId: v.string(), password: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    validatePassword(args.password);
    const authContext = await createAuth(ctx).$context;
    return await updatePassword(
      ctx,
      args.memberId,
      await authContext.password.hash(args.password),
    );
  },
});

export const savePassword = internalMutation({
  args: { memberId: v.string(), passwordHash: v.string() },
  returns: v.null(),
  handler: async (ctx, args) =>
    await updatePassword(ctx, args.memberId, args.passwordHash),
});

export const changePassword = action({
  args: { memberId: v.string(), password: v.string() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    validatePassword(args.password);
    const passwordHash = await hashInNode(ctx, args.password);
    return await ctx.runMutation(internal.kiosk.savePassword, {
      memberId: args.memberId,
      passwordHash,
    });
  },
});

export const revokeAccountSessions = mutation({
  args: { memberId: v.string() },
  returns: v.object({ revokedSessions: v.number() }),
  handler: async (ctx, args) => {
    const auth = await requireKioskAccountManager(ctx);
    const { organizationId } = auth;
    const member = await requireKioskMember(ctx, organizationId, args.memberId);
    await assertApiKeyRoleWithinCeiling(ctx, auth, member.role);
    const adapter = getDatabaseAdapter(ctx);
    const revokedSessions = await adapter.count({
      model: "session",
      where: [
        { field: "userId", value: member.userId },
        { field: "expiresAt", value: Date.now(), operator: "gt" },
      ],
    });
    await adapter.deleteMany({
      model: "session",
      where: [{ field: "userId", value: member.userId }],
    });
    return { revokedSessions };
  },
});

export async function deleteKioskAccountRecords(
  ctx: MutationCtx,
  organizationId: string,
  member: { id: string; userId: string },
) {
  const adapter = getDatabaseAdapter(ctx);
  await adapter.deleteMany({
    model: "session",
    where: [{ field: "userId", value: member.userId }],
  });
  await adapter.deleteMany({
    model: "account",
    where: [{ field: "userId", value: member.userId }],
  });
  await adapter.delete({
    model: "member",
    where: [{ field: "id", value: member.id }],
  });
  const locationAccess = await ctx.db
    .query("memberLocationAccess")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", member.userId),
    )
    .unique();
  if (locationAccess) {
    await ctx.db.delete("memberLocationAccess", locationAccess._id);
  }
  const pages = await getAccountPages(ctx, organizationId, member.userId);
  if (pages) await ctx.db.delete("kioskAccountPages", pages._id);
  await adapter.delete({
    model: "user",
    where: [{ field: "id", value: member.userId }],
  });
}

export const deleteAccount = mutation({
  args: { memberId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireKioskAccountManager(ctx);
    const { organizationId } = auth;
    const member = await requireKioskMember(ctx, organizationId, args.memberId);
    await assertApiKeyRoleWithinCeiling(ctx, auth, member.role);
    await deleteKioskAccountRecords(ctx, organizationId, member);
    return null;
  },
});

export const enterSessionKiosk = mutation({
  args: { locationId: v.id("locations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireOrganizationAdmin(ctx);
    if (auth.isKioskAccount || !auth.sessionId || auth.principalKind !== "user") {
      throw new ConvexError("Kiosktilstand kan ikke startes for denne konto");
    }
    requireLocationAccess(auth, args.locationId);
    await requireLocation(ctx, auth.organizationId, args.locationId);
    const settings = await ctx.db
      .query("kioskSettings")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .unique();
    if (!settings) throw new ConvexError("Gem kioskopsætningen, før du starter kiosktilstand");
    const sessionId = auth.sessionId;
    const current = await ctx.db
      .query("kioskSessions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .unique();
    const data = { sessionId, organizationId: auth.organizationId, locationId: args.locationId };
    if (current) await ctx.db.replace("kioskSessions", current._id, data);
    else await ctx.db.insert("kioskSessions", data);
    await getDatabaseAdapter(ctx).update({
      model: "session",
      where: [{ field: "id", value: sessionId }],
      update: { kioskModeEnabled: true, updatedAt: new Date() },
    });
    return null;
  },
});

export const setMode = mutation({
  args: { enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireOrganization(ctx);
    if (!auth.isKioskAccount) throw new ConvexError("Kontoen er ikke en kiosk");
    const sessionId = auth.sessionId;
    const kioskSession = sessionId
      ? await ctx.db
          .query("kioskSessions")
          .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
          .unique()
      : null;
    // A regular user's session leaves kiosk mode completely.
    if (kioskSession && !args.enabled) {
      await ctx.db.delete("kioskSessions", kioskSession._id);
    }
    await getDatabaseAdapter(ctx).update({
      model: "session",
      where: [{ field: "id", value: auth.sessionId }],
      update: { kioskModeEnabled: args.enabled, updatedAt: new Date() },
    });
    return null;
  },
});

export const listPinLocations = query({
  args: {},
  returns: v.array(v.id("locations")),
  handler: async (ctx) => {
    const { organizationId } = await requireOrganizationAdmin(ctx);
    const pins = await ctx.db
      .query("kioskPins")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    return pins.map((pin) => pin.locationId);
  },
});

async function updateLocationPin(
  ctx: MutationCtx,
  locationId: Id<"locations">,
  pinHash: string | null,
) {
  const auth = await requireOrganizationAdmin(ctx);
  const { organizationId } = auth;
  requireLocationAccess(auth, locationId);
  await requireLocation(ctx, organizationId, locationId);
  const current = await ctx.db
    .query("kioskPins")
    .withIndex("by_organizationId_and_locationId", (q) =>
      q.eq("organizationId", organizationId).eq("locationId", locationId),
    )
    .unique();
  if (pinHash === null) {
    if (current) await ctx.db.delete("kioskPins", current._id);
    return null;
  }
  const data = { pinHash, updatedAt: Date.now() };
  if (current) await ctx.db.patch("kioskPins", current._id, data);
  else {
    await ctx.db.insert("kioskPins", { organizationId, locationId, ...data });
  }
  return null;
}

function validatePin(pin: string | null) {
  if (pin !== null && !/^\d{4,8}$/.test(pin)) {
    throw new ConvexError("PIN-koden skal være 4–8 cifre");
  }
}

export const setLocationPin = mutation({
  args: { locationId: v.id("locations"), pin: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    validatePin(args.pin);
    const pinHash =
      args.pin === null
        ? null
        : await (await createAuth(ctx).$context).password.hash(args.pin);
    return await updateLocationPin(ctx, args.locationId, pinHash);
  },
});

export const saveLocationPin = internalMutation({
  args: { locationId: v.id("locations"), pinHash: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) =>
    await updateLocationPin(ctx, args.locationId, args.pinHash),
});

export const changeLocationPin = action({
  args: { locationId: v.id("locations"), pin: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    validatePin(args.pin);
    const pinHash = args.pin === null ? null : await hashInNode(ctx, args.pin);
    return await ctx.runMutation(internal.kiosk.saveLocationPin, {
      locationId: args.locationId,
      pinHash,
    });
  },
});

const MAX_PIN_ATTEMPTS = 5;
const PIN_BLOCK_MS = 5 * 60_000;

// Returns an error message instead of throwing so failed attempts are saved.
export const unlockPinPages = mutation({
  args: { pin: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const auth = await requireOrganization(ctx);
    const sessionId = auth.sessionId;
    if (!auth.kioskModeEnabled || !auth.kioskLocationId || !sessionId) {
      throw new ConvexError("Kiosktilstand er ikke aktiv");
    }
    const kioskLocationId = auth.kioskLocationId;
    const pin = await ctx.db
      .query("kioskPins")
      .withIndex("by_organizationId_and_locationId", (q) =>
        q.eq("organizationId", auth.organizationId).eq("locationId", kioskLocationId),
      )
      .unique();
    if (!pin) return null;
    const current = await ctx.db
      .query("kioskPinUnlocks")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .unique();
    const now = Date.now();
    if (current?.blockedUntil && current.blockedUntil > now) {
      return "For mange forkerte forsøg. Prøv igen om et par minutter";
    }
    const valid = await (await createAuth(ctx).$context).password.verify({
      password: args.pin,
      hash: pin.pinHash,
    });
    const failedAttempts = valid ? 0 : (current?.failedAttempts ?? 0) + 1;
    const blocked = failedAttempts >= MAX_PIN_ATTEMPTS;
    const data = {
      sessionId,
      unlocked: valid,
      failedAttempts: blocked ? 0 : failedAttempts,
      blockedUntil: blocked ? now + PIN_BLOCK_MS : null,
    };
    if (current) await ctx.db.replace("kioskPinUnlocks", current._id, data);
    else await ctx.db.insert("kioskPinUnlocks", data);
    if (valid) return null;
    return blocked
      ? "For mange forkerte forsøg. Prøv igen om et par minutter"
      : "Forkert PIN-kode";
  },
});

// Counts the attempt as failed before the PIN is checked, so parallel guesses
// cannot get past the limit. A correct PIN clears it in finishPinAttempt.
export const beginPinAttempt = internalMutation({
  args: {},
  returns: v.union(
    v.object({ pinHash: v.string(), blocked: v.boolean() }),
    v.literal("blocked"),
    v.null(),
  ),
  handler: async (ctx) => {
    const auth = await requireOrganization(ctx);
    const { organizationId, kioskLocationId, sessionId } = auth;
    if (!auth.kioskModeEnabled || !kioskLocationId || !sessionId) {
      throw new ConvexError("Kiosktilstand er ikke aktiv");
    }
    const [pin, current] = await Promise.all([
      ctx.db
        .query("kioskPins")
        .withIndex("by_organizationId_and_locationId", (q) =>
          q.eq("organizationId", organizationId).eq("locationId", kioskLocationId),
        )
        .unique(),
      ctx.db
        .query("kioskPinUnlocks")
        .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
        .unique(),
    ]);
    if (!pin) return null;
    const now = Date.now();
    if (current?.blockedUntil && current.blockedUntil > now) return "blocked";
    const failedAttempts = (current?.failedAttempts ?? 0) + 1;
    const blocked = failedAttempts >= MAX_PIN_ATTEMPTS;
    const data = {
      sessionId,
      unlocked: false,
      failedAttempts: blocked ? 0 : failedAttempts,
      blockedUntil: blocked ? now + PIN_BLOCK_MS : null,
    };
    if (current) await ctx.db.replace("kioskPinUnlocks", current._id, data);
    else await ctx.db.insert("kioskPinUnlocks", data);
    return { pinHash: pin.pinHash, blocked };
  },
});

export const finishPinAttempt = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const auth = await requireOrganization(ctx);
    const sessionId = auth.sessionId;
    if (!auth.kioskModeEnabled || !sessionId) {
      throw new ConvexError("Kiosktilstand er ikke aktiv");
    }
    const current = await ctx.db
      .query("kioskPinUnlocks")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .unique();
    if (current) {
      await ctx.db.patch("kioskPinUnlocks", current._id, {
        unlocked: true,
        failedAttempts: 0,
        blockedUntil: null,
      });
    }
    return null;
  },
});

// Returns an error message instead of throwing, like unlockPinPages.
export const unlockWithPin = action({
  args: { pin: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args): Promise<string | null> => {
    const tooMany = "For mange forkerte forsøg. Prøv igen om et par minutter";
    const attempt = await ctx.runMutation(internal.kiosk.beginPinAttempt, {});
    if (attempt === null) return null;
    if (attempt === "blocked") return tooMany;
    const valid = await ctx.runAction(internal.passwords.verify, {
      password: args.pin,
      hash: attempt.pinHash,
    });
    if (!valid) return attempt.blocked ? tooMany : "Forkert PIN-kode";
    await ctx.runMutation(internal.kiosk.finishPinAttempt, {});
    return null;
  },
});

export const lockPinPages = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const { sessionId } = await requireOrganization(ctx);
    if (!sessionId) return null;
    const current = await ctx.db
      .query("kioskPinUnlocks")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .unique();
    if (current?.unlocked) {
      await ctx.db.patch("kioskPinUnlocks", current._id, { unlocked: false });
    }
    return null;
  },
});
