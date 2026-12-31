import { revokeOAuthGrants } from "./mcpOAuth";
import { getUserAvatar, isSignedInPerson } from "./family/access";
import { getSignature } from "./signature";
import { avatarValidator } from "./family/schema";
import { endEmploymentForUser } from "./family/lifecycle";
import { deleteUserDevices } from "./family/push";
import {
  assertApiKeyRoleWithinCeiling,
  organizationRoleCatalog,
} from "./lib/roles";
import { kioskDashboardValidator } from "./lib/dashboardValidators";
import { ConvexError, v } from "convex/values";
import {
  dataGranularities,
  hasPermission,
  isPermissionId,
  permissionsForRole,
  systemRoleKeys,
  systemRoleNames,
} from "../lib/auth-permissions";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getDatabaseAdapter } from "./auth";
import { components, internal } from "./_generated/api";
import { deleteKioskAccountRecords } from "./kiosk";
import { listScopedLocationOptions } from "./locations";
import {
  ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS,
  ORGANIZATION_MEMBERSHIP_LIMIT,
  hasAnotherAdminMember,
  sendOrganizationInvitationEmail,
} from "./lib/memberLifecycle";
import { rateLimiter } from "./lib/rateLimits";
import { getTestOrganization } from "./lib/testOrganizations";
import {
  getKioskSettings,
  kioskPinOpen,
  requireAllLocationAccess,
  requireMemberManager,
  requireOrganization,
  requirePermission,
  type OrganizationAuth,
} from "./lib/auth";
import { recordAudit, requireAuditReason } from "./lib/audit";
import {
  featureIdValidator,
  getDefaultUnavailableDisplay,
  getEntitlements,
  nonEntitledFeatures,
  unavailableDisplayValidator,
} from "./lib/features";
import { integrationIdValidator } from "./integrations/state";

const roleValidator = v.string();
const granularityValidator = v.union(
  v.literal("detail"),
  v.literal("aggregate"),
  v.literal("anonymous"),
);

const locationScopeValidator = v.object({
  all: v.boolean(),
  ids: v.array(v.id("locations")),
});

const locationOptionValidator = v.object({
  id: v.id("locations"),
  name: v.string(),
});

const kioskSettingsValidator = v.object({
  enabledPages: v.array(v.string()),
  homePage: v.string(),
  inactivitySeconds: v.union(v.number(), v.null()),
  allowLeavingStartOfDay: v.boolean(),
  pinFeatures: v.array(v.string()),
  dashboards: v.optional(v.array(kioskDashboardValidator)),
  updatedAt: v.number(),
});

const kioskContextValidator = v.object({
  isKioskAccount: v.boolean(),
  kioskModeEnabled: v.boolean(),
  locationId: v.union(v.id("locations"), v.null()),
  locationName: v.union(v.string(), v.null()),
  role: v.string(),
  settings: v.union(kioskSettingsValidator, v.null()),
  // False when the kiosk location has no PIN or the session entered it.
  pinLocked: v.boolean(),
});

const accessContextValidator = v.object({
  role: roleValidator,
  granularity: granularityValidator,
  permissions: v.array(v.string()),
  locationScope: locationScopeValidator,
  kiosk: kioskContextValidator,
});

export const runtimeContextValidator = accessContextValidator.extend({
  locations: v.array(locationOptionValidator),
  disabledFeatures: v.array(featureIdValidator),
  nonEntitledFeatures: v.array(featureIdValidator),
  hideUnavailable: v.boolean(),
});

const authEntitlementsValidator = v.union(
  v.object({
    status: v.union(v.literal("active"), v.literal("suspended")),
    fullAccess: v.optional(v.boolean()),
    features: v.array(featureIdValidator),
    integrations: v.array(integrationIdValidator),
    unavailableDisplay: v.optional(unavailableDisplayValidator),
  }),
  v.null(),
);

const roleContextValidator = v.object({
  organizationId: v.string(),
  role: roleValidator,
  granularity: granularityValidator,
  permissions: v.array(v.string()),
  locationScope: locationScopeValidator,
  disabledFeatures: v.array(featureIdValidator),
  entitlements: authEntitlementsValidator,
  principalKind: v.union(v.literal("user"), v.literal("apiKey"), v.literal("support")),
  supportGrantId: v.union(v.id("supportGrants"), v.null()),
  readOnly: v.boolean(),
  apiKeyId: v.union(v.string(), v.null()),
  userId: v.union(v.string(), v.null()),
  sessionId: v.union(v.string(), v.null()),
  isKioskAccount: v.boolean(),
  kioskModeEnabled: v.boolean(),
  kioskLocationId: v.union(v.id("locations"), v.null()),
  userIdentifier: v.string(),
  userName: v.string(),
  requestId: v.union(v.string(), v.null()),
});

const memberLocationAccessValidator = v.object({
  userId: v.string(),
  scope: v.union(
    v.literal("all"),
    v.literal("selected"),
    v.literal("operator"),
  ),
  locationIds: v.array(v.id("locations")),
  operatorId: v.union(v.id("operators"), v.null()),
});

const memberPermissionContextValidator = v.object({
  role: roleValidator,
  permissions: v.array(v.string()),
});

type AuthMember = {
  id: string;
  organizationId: string;
  userId: string;
  role: string;
  kioskLocationId?: string | null;
};

type AuthOrganizationRole = {
  id: string;
  organizationId: string;
  role: string;
  permission: string;
  createdAt: Date;
  updatedAt?: Date | null;
};

const BETTER_AUTH_ROLE_PERMISSIONS = JSON.stringify({
  organization: [],
  member: ["create", "update", "delete"],
  invitation: ["create", "cancel"],
  team: [],
  ac: ["read"],
  apiKey: ["create", "read", "update", "delete"],
});

async function ensureSystemRoles(ctx: MutationCtx, organizationId: string) {
  const existing = await Promise.all(
    systemRoleKeys.map((key) =>
      ctx.db
        .query("roles")
        .withIndex("by_organizationId_and_key", (q) =>
          q.eq("organizationId", organizationId).eq("key", key),
        )
        .unique(),
    ),
  );
  const updatedAt = Date.now();
  for (const [index, key] of systemRoleKeys.entries()) {
    if (existing[index]) continue;
    await ctx.db.insert("roles", {
      organizationId,
      key,
      name: systemRoleNames[key],
      isSystem: true,
      granularity: "detail",
      updatedAt,
    });
  }
}

function customRoleKey(name: string) {
  const key = name
    .trim()
    .toLocaleLowerCase("da")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!key)
    throw new ConvexError("Rollen skal have et navn med bogstaver eller tal");
  return key;
}

function roleDisplayName(value: string) {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) throw new ConvexError("Rollens navn skal udfyldes");
  if (name.length > 100) {
    throw new ConvexError("Rollens navn må højst være 100 tegn");
  }
  return name;
}

async function assertManagementRoleRemains(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  override?:
    { role: string; permissions: readonly string[] } | { remove: string },
) {
  const { roles, permissionRows, configured } = await organizationRoleCatalog(ctx, organizationId);
  const roleKeys = new Set<string>([
    ...systemRoleKeys,
    ...roles.map((role) => role.key),
    ...permissionRows.map((row) => row.role),
  ]);
  if (override && "remove" in override) roleKeys.delete(override.remove);
  const managementRoleKeys = [...roleKeys].filter((role) => {
    const permissions =
      override && "role" in override && override.role === role
        ? override.permissions
        : permissionsForRole(role, configured.get(role));
    return (
      permissions.includes("roles.manage") &&
      permissions.includes("members.manage")
    );
  });
  const adapter = getDatabaseAdapter(ctx);
  const members = await Promise.all(
    managementRoleKeys.map((role) =>
      adapter.findMany<AuthMember>({
        model: "member",
        where: [
          { field: "organizationId", value: organizationId },
          { field: "role", value: role },
        ],
        limit: 1,
      }),
    ),
  );
  const hasManager = members.some((matches) => matches.length > 0);
  if (!hasManager) {
    throw new ConvexError(
      "Mindst én rolle skal kunne administrere både roller og brugere",
    );
  }
}

async function getRoleContextForQuery(ctx: QueryCtx) {
  const auth = await requireOrganization(ctx);
  return {
    organizationId: auth.organizationId,
    role: auth.role,
    granularity: auth.granularity,
    permissions: [...auth.permissions],
    locationScope: {
      all: auth.locationScope.all,
      ids: [...auth.locationScope.ids],
    },
    disabledFeatures: [...auth.disabledFeatures],
    entitlements: auth.entitlements
      ? {
          status: auth.entitlements.status,
          ...(auth.entitlements.fullAccess !== undefined
            ? { fullAccess: auth.entitlements.fullAccess }
            : {}),
          features: [...auth.entitlements.features],
          integrations: [...auth.entitlements.integrations],
          ...(auth.entitlements.unavailableDisplay !== undefined
            ? { unavailableDisplay: auth.entitlements.unavailableDisplay }
            : {}),
        }
      : null,
    principalKind: auth.principalKind,
    supportGrantId: auth.supportGrantId,
    readOnly: auth.readOnly,
    apiKeyId: auth.apiKeyId,
    userId: auth.userId,
    sessionId: auth.sessionId,
    isKioskAccount: auth.isKioskAccount,
    kioskModeEnabled: auth.kioskModeEnabled,
    kioskLocationId: auth.kioskLocationId,
    userIdentifier: auth.userIdentifier,
    userName: auth.userName,
    requestId: auth.requestId,
  };
}

export const getRoleContext = internalQuery({
  args: {},
  returns: roleContextValidator,
  handler: async (ctx) => getRoleContextForQuery(ctx),
});

export const isOrganizationSuspended = internalQuery({
  args: { organizationId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) =>
    (await getEntitlements(ctx, args.organizationId))?.status === "suspended",
});

export const getMemberPermissionContext = internalQuery({
  args: { organizationId: v.string(), userId: v.string() },
  returns: memberPermissionContextValidator,
  handler: async (ctx, args) => {
    const member = await ctx.runQuery(components.betterAuth.lookup.member, {
      organizationId: args.organizationId,
      userId: args.userId,
    });
    if (!member) throw new ConvexError("Du har ikke adgang");
    const configured = await ctx.db
      .query("rolePermissions")
      .withIndex("by_organizationId_and_role", (q) =>
        q.eq("organizationId", args.organizationId).eq("role", member.role),
      )
      .unique();
    return {
      role: member.role,
      permissions: [
        ...permissionsForRole(member.role, configured?.permissions),
      ],
    };
  },
});

export const getRuntimeContext = query({
  args: {},
  returns: runtimeContextValidator,
  handler: async (ctx) => {
    return await getRuntimeContextFor(ctx, await requireOrganization(ctx));
  },
});

export async function getRuntimeContextFor(ctx: QueryCtx, auth: OrganizationAuth) {
  const unavailableDisplayFromEntitlements =
    auth.entitlements?.unavailableDisplay;
  const [settings, location, pinOpen, unavailableDisplay, locations] =
    await Promise.all([
      getKioskSettings(ctx, auth),
      auth.kioskLocationId
        ? ctx.db.get("locations", auth.kioskLocationId)
        : Promise.resolve(null),
      auth.kioskModeEnabled && auth.kioskLocationId
        ? kioskPinOpen(
            ctx,
            auth.organizationId,
            auth.kioskLocationId,
            auth.sessionId,
          )
        : Promise.resolve(true),
      unavailableDisplayFromEntitlements !== undefined
        ? Promise.resolve(unavailableDisplayFromEntitlements)
        : getDefaultUnavailableDisplay(ctx),
      listScopedLocationOptions(ctx, auth.organizationId, auth.locationScope),
    ]);
  return {
    role: auth.role,
    granularity: auth.granularity,
    permissions: [...auth.permissions],
    locationScope: {
      all: auth.locationScope.all,
      ids: [...auth.locationScope.ids],
    },
    kiosk: {
      isKioskAccount: auth.isKioskAccount,
      kioskModeEnabled: auth.kioskModeEnabled,
      locationId: location?._id ?? null,
      locationName: location?.name ?? null,
      role: auth.role,
      settings: settings
        ? {
            enabledPages: settings.enabledPages,
            homePage: settings.homePage,
            inactivitySeconds: settings.inactivitySeconds,
            allowLeavingStartOfDay: settings.allowLeavingStartOfDay ?? false,
            pinFeatures: settings.pinFeatures ?? [],
            dashboards: settings.dashboards,
            updatedAt: settings.updatedAt,
          }
        : null,
      pinLocked:
        auth.kioskModeEnabled && auth.kioskLocationId ? !pinOpen : false,
    },
    disabledFeatures: [...auth.disabledFeatures],
    nonEntitledFeatures: nonEntitledFeatures(auth.entitlements),
    hideUnavailable: unavailableDisplay === "hidden",
    locations,
  };
}

export const listRolePermissions = query({
  args: {},
  returns: v.array(
    v.object({
      role: roleValidator,
      name: v.string(),
      isSystem: v.boolean(),
      granularity: granularityValidator,
      permissions: v.array(v.string()),
    }),
  ),
  handler: async (ctx) => {
    const auth = await requirePermission(ctx, "roles.manage");
    const { catalog } = await organizationRoleCatalog(ctx, auth.organizationId);
    return catalog.map(({ key, ...role }) => ({ role: key, ...role }));
  },
});

export const listRoles = query({
  args: {},
  returns: v.array(v.object({ key: v.string(), name: v.string() })),
  handler: async (ctx) => {
    const auth = await requireMemberManager(ctx);
    const { catalog } = await organizationRoleCatalog(ctx, auth.organizationId);
    return catalog.map(({ key, name }) => ({ key, name }));
  },
});

export const ensureRoles = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const auth = await requirePermission(ctx, "roles.manage");
    await ensureSystemRoles(ctx, auth.organizationId);
    return null;
  },
});

export const isRoleRegistered = internalQuery({
  args: { organizationId: v.string(), role: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    if (systemRoleKeys.includes(args.role as never)) return true;
    return Boolean(
      await ctx.db
        .query("roles")
        .withIndex("by_organizationId_and_key", (q) =>
          q.eq("organizationId", args.organizationId).eq("key", args.role),
        )
        .unique(),
    );
  },
});

export async function deleteMemberLocationAccess(
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
) {
  const access = await ctx.db
    .query("memberLocationAccess")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .unique();
  if (access) await ctx.db.delete("memberLocationAccess", access._id);
  // The person has left the organization, so their devices, avatar and signature go too.
  await deleteUserDevices(ctx, organizationId, userId);
  const avatar = await getUserAvatar(ctx, organizationId, userId);
  if (avatar) await ctx.db.delete("familyAvatars", avatar._id);
  const intro = await ctx.db
    .query("familyAnnouncementIntros")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .unique();
  if (intro) await ctx.db.delete("familyAnnouncementIntros", intro._id);
  const signature = await getSignature(ctx, organizationId, userId);
  if (signature) await ctx.db.delete("emailSignatures", signature._id);
}

export const removeMemberLocationAccess = internalMutation({
  args: { organizationId: v.string(), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await deleteMemberLocationAccess(ctx, args.organizationId, args.userId);
    await revokeOAuthGrants(ctx, args.userId);
    await endEmploymentForUser(ctx, args.organizationId, args.userId);
    return null;
  },
});

export const purgeOrphanedMemberLocationAccess = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const page = await ctx.db
      .query("memberLocationAccess")
      .paginate({ cursor: args.cursor, numItems: 50 });
    const adapter = getDatabaseAdapter(ctx);
    for (const access of page.page) {
      const member = await adapter.findOne<AuthMember>({
        model: "member",
        where: [
          { field: "organizationId", value: access.organizationId },
          { field: "userId", value: access.userId },
        ],
      });
      if (!member) {
        await ctx.db.delete("memberLocationAccess", access._id);
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.access.purgeOrphanedMemberLocationAccess,
        { cursor: page.continueCursor },
      );
    }
    return null;
  },
});

export const createRole = mutation({
  args: { name: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "roles.manage");
    const name = roleDisplayName(args.name);
    const key = customRoleKey(name);
    await ensureSystemRoles(ctx, auth.organizationId);
    const existing = await ctx.db
      .query("roles")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", auth.organizationId).eq("key", key),
      )
      .unique();
    if (existing) throw new ConvexError("Rollen findes allerede");
    const now = new Date();
    await getDatabaseAdapter(ctx).create<AuthOrganizationRole>({
      model: "organizationRole",
      data: {
        organizationId: auth.organizationId,
        role: key,
        permission: BETTER_AUTH_ROLE_PERMISSIONS,
        createdAt: now,
        updatedAt: now,
      },
    });
    await ctx.db.insert("roles", {
      organizationId: auth.organizationId,
      key,
      name,
      isSystem: false,
      granularity: auth.principalKind === "apiKey" ? auth.granularity : "detail",
      updatedAt: Date.now(),
    });
    await ctx.db.insert("rolePermissions", {
      organizationId: auth.organizationId,
      role: key,
      permissions: [],
      updatedAt: Date.now(),
    });
    return key;
  },
});

export const renameRole = mutation({
  args: { role: v.string(), name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "roles.manage");
    await assertApiKeyRoleWithinCeiling(ctx, auth, args.role, {
      forbidOwnRole: true,
    });
    const role = await ctx.db
      .query("roles")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", auth.organizationId).eq("key", args.role),
      )
      .unique();
    if (!role || role.isSystem) {
      throw new ConvexError("Rollen kan ikke omdøbes");
    }
    await ctx.db.patch("roles", role._id, {
      name: roleDisplayName(args.name),
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const deleteRole = mutation({
  args: { role: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "roles.manage");
    await assertApiKeyRoleWithinCeiling(ctx, auth, args.role, {
      forbidOwnRole: true,
    });
    const role = await ctx.db
      .query("roles")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", auth.organizationId).eq("key", args.role),
      )
      .unique();
    if (!role || role.isSystem) {
      throw new ConvexError("Systemroller kan ikke slettes");
    }
    const members = await getDatabaseAdapter(ctx).findMany<AuthMember>({
      model: "member",
      where: [
        { field: "organizationId", value: auth.organizationId },
        { field: "role", value: role.key },
      ],
      limit: 1,
    });
    if (members.length) {
      throw new ConvexError("Rollen bruges af en bruger og kan ikke slettes");
    }
    const apiKeyPolicy = await ctx.db
      .query("apiKeyPolicies")
      .withIndex("by_organizationId_and_role", (q) =>
        q.eq("organizationId", auth.organizationId).eq("role", role.key),
      )
      .filter((q) =>
        q.and(
          q.eq(q.field("status"), "active"),
          q.gt(q.field("expiresAt"), Date.now()),
        ),
      )
      .first();
    if (apiKeyPolicy) {
      throw new ConvexError(
        "Rollen bruges af en aktiv API-nøgle og kan ikke slettes",
      );
    }
    await assertManagementRoleRemains(ctx, auth.organizationId, {
      remove: role.key,
    });
    const permissions = await ctx.db
      .query("rolePermissions")
      .withIndex("by_organizationId_and_role", (q) =>
        q.eq("organizationId", auth.organizationId).eq("role", role.key),
      )
      .unique();
    await getDatabaseAdapter(ctx).deleteMany({
      model: "organizationRole",
      where: [
        { field: "organizationId", value: auth.organizationId },
        { field: "role", value: role.key },
      ],
    });
    if (permissions) await ctx.db.delete("rolePermissions", permissions._id);
    await ctx.db.delete("roles", role._id);
    return null;
  },
});

export const saveRolePermissions = mutation({
  args: {
    role: roleValidator,
    permissions: v.array(v.string()),
    granularity: v.optional(granularityValidator),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "roles.manage");
    const reason = requireAuditReason(args.reason);
    await ensureSystemRoles(ctx, auth.organizationId);
    const role = await ctx.db
      .query("roles")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", auth.organizationId).eq("key", args.role),
      )
      .unique();
    if (!role) throw new ConvexError("Rollen blev ikke fundet");
    if (args.permissions.some((permission) => !isPermissionId(permission))) {
      throw new ConvexError("En eller flere tilladelser findes ikke");
    }
    const permissions = [...new Set(args.permissions)];
    if (
      args.granularity !== undefined &&
      !dataGranularities.includes(args.granularity)
    ) {
      throw new ConvexError("Datavisningen findes ikke");
    }
    await assertApiKeyRoleWithinCeiling(ctx, auth, args.role, {
      forbidOwnRole: true,
      nextPermissions: permissions,
      nextGranularity: args.granularity,
    });
    await assertManagementRoleRemains(ctx, auth.organizationId, {
      role: args.role,
      permissions,
    });
    const current = await ctx.db
      .query("rolePermissions")
      .withIndex("by_organizationId_and_role", (q) =>
        q.eq("organizationId", auth.organizationId).eq("role", args.role),
      )
      .unique();
    if (current) {
      await ctx.db.patch("rolePermissions", current._id, {
        permissions,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("rolePermissions", {
        organizationId: auth.organizationId,
        role: args.role,
        permissions,
        updatedAt: Date.now(),
      });
    }
    if (args.granularity !== undefined) {
      await ctx.db.patch("roles", role._id, {
        granularity: args.granularity,
        updatedAt: Date.now(),
      });
    }
    await recordAudit(ctx, auth, {
      action: "roles.permissionsChanged",
      entityTable: "rolePermissions",
      entityId: args.role,
      summary: `Tilladelser for rollen ${role.name} ændret`,
      reason,
    });
    return null;
  },
});

/** The avatars users have made, for the list of users. */
export const listMemberAvatars = query({
  args: {},
  returns: v.array(v.object({ userId: v.string(), avatar: avatarValidator })),
  handler: async (ctx) => {
    const auth = await requireMemberManager(ctx);
    if (!isSignedInPerson(auth)) return [];
    const [own, employees] = await Promise.all([
      ctx.db
        .query("familyAvatars")
        .withIndex("by_organizationId_and_userId", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .take(1000),
      ctx.db
        .query("familyEmployees")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .take(1000),
    ]);
    const avatars = new Map(own.map(({ userId, avatar }) => [userId, avatar]));
    for (const { userId, status, avatar } of employees) {
      if (userId && avatar && status === "active") avatars.set(userId, avatar);
    }
    return [...avatars].map(([userId, avatar]) => ({ userId, avatar }));
  },
});

export const listMemberLocationAccess = query({
  args: {},
  returns: v.object({
    access: v.array(memberLocationAccessValidator),
    locations: v.array(v.object({
      id: v.id("locations"),
      name: v.string(),
      operatorId: v.union(v.id("operators"), v.null()),
    })),
    operators: v.array(v.object({ id: v.id("operators"), name: v.string() })),
  }),
  handler: async (ctx) => {
    const auth = await requireMemberManager(ctx);
    const [rows, locations, operators] = await Promise.all([
      ctx.db
        .query("memberLocationAccess")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .take(1000),
      ctx.db
        .query("locations")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .take(200),
      ctx.db
        .query("operators")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .take(200),
    ]);
    return {
      access: rows.map(({ userId, scope, locationIds, operatorId }) => ({
        userId,
        scope,
        locationIds,
        operatorId: operatorId ?? null,
      })),
      locations: locations.map(({ _id, name, operatorId }) => ({
        id: _id, name, operatorId: operatorId ?? null,
      })),
      operators: operators.map(({ _id, name }) => ({ id: _id, name })),
    };
  },
});

export const setMemberLocationAccess = mutation({
  args: {
    userId: v.string(),
    scope: v.union(
      v.literal("all"),
      v.literal("selected"),
      v.literal("operator"),
    ),
    locationIds: v.array(v.id("locations")),
    operatorId: v.optional(v.id("operators")),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireMemberManager(ctx);
    const changingOwnAccess = auth.userId === args.userId;
    if (!changingOwnAccess) requireAllLocationAccess(auth);
    const reason = requireAuditReason(args.reason);
    const member = await getDatabaseAdapter(ctx).findOne<AuthMember>({
      model: "member",
      where: [
        { field: "organizationId", value: auth.organizationId },
        { field: "userId", value: args.userId },
      ],
    });
    if (!member)
      throw new ConvexError("Brugeren er ikke tilknyttet organisationen");
    await assertApiKeyRoleWithinCeiling(ctx, auth, member.role);
    const locationIds = [...new Set(args.locationIds)];
    if (args.scope === "selected" && locationIds.length === 0) {
      throw new ConvexError("Vælg mindst én lokation");
    }
    let operatorName: string | undefined;
    let effectiveLocationIds = locationIds;
    if (args.scope === "operator") {
      if (!args.operatorId) throw new ConvexError("Vælg en operatør");
      const [operator, operatorLocations] = await Promise.all([
        ctx.db.get("operators", args.operatorId),
        ctx.db
          .query("locations")
          .withIndex("by_organizationId_and_operatorId", (q) =>
            q
              .eq("organizationId", auth.organizationId)
              .eq("operatorId", args.operatorId),
          )
          .take(201),
      ]);
      if (!operator || operator.organizationId !== auth.organizationId) {
        throw new ConvexError("Operatøren blev ikke fundet");
      }
      if (operatorLocations.length > 200) {
        throw new ConvexError("Operatøren har for mange lokationer");
      }
      operatorName = operator.name;
      effectiveLocationIds = operatorLocations.map((location) => location._id);
    }
    if (
      changingOwnAccess &&
      !auth.locationScope.all &&
      (args.scope === "all" ||
        effectiveLocationIds.some(
          (locationId) => !auth.locationScope.ids.has(locationId),
        ))
    ) {
      throw new ConvexError(
        "Du kan kun give adgang til lokationer, du selv har adgang til",
      );
    }
    for (const locationId of locationIds) {
      const location = await ctx.db.get("locations", locationId);
      if (!location || location.organizationId !== auth.organizationId) {
        throw new ConvexError("Lokationen blev ikke fundet");
      }
    }
    const current = await ctx.db
      .query("memberLocationAccess")
      .withIndex("by_organizationId_and_userId", (q) =>
        q.eq("organizationId", auth.organizationId).eq("userId", args.userId),
      )
      .unique();
    const data = {
      scope: args.scope,
      locationIds: args.scope === "selected" ? locationIds : [],
      operatorId: args.scope === "operator" ? args.operatorId : undefined,
      updatedAt: Date.now(),
    } as const;
    if (current) await ctx.db.patch("memberLocationAccess", current._id, data);
    else {
      await ctx.db.insert("memberLocationAccess", {
        organizationId: auth.organizationId,
        userId: args.userId,
        ...data,
      });
    }
    await recordAudit(ctx, auth, {
      action: "members.locationAccessChanged",
      entityTable: "memberLocationAccess",
      entityId: args.userId,
      summary:
        args.scope === "all"
          ? "Brugeren har fået adgang til alle lokationer"
          : args.scope === "operator"
            ? `Brugeren har fået adgang til operatøren ${operatorName}`
            : `Brugeren har fået adgang til ${locationIds.length} lokationer`,
      reason,
    });
    return null;
  },
});

// The app manages members through Better Auth, which also guards the admin role.
// These functions are the API key equivalent and must not bypass it for people.
async function requireApiKeyMemberManager(ctx: QueryCtx | MutationCtx) {
  const auth = await requireMemberManager(ctx);
  if (auth.principalKind !== "apiKey") {
    throw new ConvexError(
      auth.sessionId?.startsWith("oauth:")
        ? "Brugere og invitationer administreres i appen under Administration → Brugere eller med en API-nøgle"
        : "Handlingen kræver en API-nøgle",
    );
  }
  return auth;
}

type AuthUser = {
  id: string;
  name: string;
  email: string;
  image?: string | null;
};

type AuthInvitation = {
  id: string;
  organizationId: string;
  email: string;
  role?: string | null;
  status: string;
  expiresAt: Date | number;
  createdAt: Date | number;
  inviterId: string;
};

type AuthOrganization = {
  id: string;
  name: string;
};

function toTimestampMs(value: Date | number) {
  return value instanceof Date ? value.getTime() : value;
}

function normalizeEmail(value: string) {
  const email = value.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ConvexError("Indtast en gyldig e-mailadresse");
  }
  return email;
}

async function isOrganizationRoleRegistered(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  role: string,
) {
  if (systemRoleKeys.includes(role as never)) return true;
  return Boolean(
    await ctx.db
      .query("roles")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", organizationId).eq("key", role),
      )
      .unique(),
  );
}

async function assertAnotherManagementMemberRemains(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  member: AuthMember,
  nextRole?: string,
) {
  const { roles, permissionRows, configured } = await organizationRoleCatalog(
    ctx,
    organizationId,
  );
  const isManagementRole = (roleKey: string) => {
    const perms = permissionsForRole(roleKey, configured.get(roleKey));
    return perms.includes("roles.manage") && perms.includes("members.manage");
  };
  if (!isManagementRole(member.role)) return;
  if (nextRole && isManagementRole(nextRole)) return;

  const roleKeys = new Set<string>([
    ...systemRoleKeys,
    ...roles.map((role) => role.key),
    ...permissionRows.map((row) => row.role),
  ]);
  const managementRoleKeys = [...roleKeys].filter(isManagementRole);
  const adapter = getDatabaseAdapter(ctx);
  const memberGroups = await Promise.all(
    managementRoleKeys.map((roleKey) =>
      adapter.findMany<AuthMember>({
        model: "member",
        where: [
          { field: "organizationId", value: organizationId },
          { field: "role", value: roleKey },
        ],
        limit: 2,
      }),
    ),
  );
  const hasOtherManager = memberGroups
    .flat()
    .some((candidate) => candidate.id !== member.id);
  if (!hasOtherManager) {
    throw new ConvexError(
      "Den sidste bruger med adgang til at administrere roller og brugere kan ikke fjernes eller skifte rolle",
    );
  }
}

export const listMembers = query({
  args: {
    search: v.optional(v.string()),
    role: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    members: v.array(
      v.object({
        id: v.string(),
        userId: v.string(),
        role: v.string(),
        isKioskAccount: v.boolean(),
        kioskLocationId: v.union(v.string(), v.null()),
        user: v.object({
          id: v.string(),
          name: v.string(),
          email: v.string(),
          image: v.union(v.string(), v.null()),
        }),
        locationAccess: v.object({
          scope: v.union(
            v.literal("all"),
            v.literal("selected"),
            v.literal("operator"),
          ),
          locationIds: v.array(v.id("locations")),
          operatorId: v.union(v.id("operators"), v.null()),
        }),
      }),
    ),
    total: v.number(),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireApiKeyMemberManager(ctx);
    const limit = Math.max(1, Math.min(200, Math.floor(args.limit ?? 100)));
    const adapter = getDatabaseAdapter(ctx);
    const [members, accessRows] = await Promise.all([
      adapter.findMany<AuthMember>({
        model: "member",
        where: [
          { field: "organizationId", value: auth.organizationId },
          ...(args.role ? [{ field: "role", value: args.role }] : []),
        ],
        limit: 201,
      }),
      ctx.db
        .query("memberLocationAccess")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .take(500),
    ]);
    const accessByUserId = new Map(accessRows.map((row) => [row.userId, row]));
    const users = await Promise.all(
      members.map((member) =>
        adapter.findOne<AuthUser>({
          model: "user",
          where: [{ field: "id", value: member.userId }],
        }),
      ),
    );
    const search = args.search?.trim().toLocaleLowerCase("da") ?? "";
    const mapped = members.flatMap((member, index) => {
      const user = users[index];
      if (!user) return [];
      if (
        search &&
        !`${user.name} ${user.email}`.toLocaleLowerCase("da").includes(search)
      ) {
        return [];
      }
      const access = accessByUserId.get(member.userId);
      return [
        {
          id: member.id,
          userId: member.userId,
          role: member.role,
          isKioskAccount: Boolean(member.kioskLocationId),
          kioskLocationId: member.kioskLocationId ?? null,
          user: {
            id: user.id,
            name: user.name,
            email: user.email,
            image: user.image ?? null,
          },
          locationAccess: access
            ? {
                scope: access.scope,
                locationIds: access.locationIds,
                operatorId: access.operatorId ?? null,
              }
            : {
                scope: "all" as const,
                locationIds: [],
                operatorId: null,
              },
        },
      ];
    });
    return {
      members: mapped.slice(0, limit),
      total: mapped.length,
      truncated: mapped.length > limit || members.length > 200,
    };
  },
});

export const listInvitations = query({
  args: {
    status: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("accepted"),
        v.literal("rejected"),
        v.literal("canceled"),
        v.literal("all"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    invitations: v.array(
      v.object({
        id: v.string(),
        email: v.string(),
        role: v.string(),
        status: v.string(),
        expiresAt: v.number(),
        createdAt: v.number(),
        inviterId: v.string(),
      }),
    ),
    total: v.number(),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireApiKeyMemberManager(ctx);
    const status = args.status ?? "pending";
    const limit = Math.max(1, Math.min(200, Math.floor(args.limit ?? 100)));
    const rows = await getDatabaseAdapter(ctx).findMany<AuthInvitation>({
      model: "invitation",
      where: [
        { field: "organizationId", value: auth.organizationId },
        ...(status === "all" ? [] : [{ field: "status", value: status }]),
      ],
      limit: limit + 1,
    });
    const truncated = rows.length > limit;
    const invitations = rows.slice(0, limit).map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role ?? "member",
      status: row.status,
      expiresAt: toTimestampMs(row.expiresAt),
      createdAt: toTimestampMs(row.createdAt),
      inviterId: row.inviterId,
    }));
    return { invitations, total: invitations.length, truncated };
  },
});

export const prepareMemberInvitation = internalMutation({
  args: {
    email: v.string(),
    role: v.string(),
    resend: v.optional(v.boolean()),
  },
  returns: v.object({
    invitationId: v.string(),
    email: v.string(),
    role: v.string(),
    organizationId: v.string(),
    organizationName: v.string(),
    inviterName: v.string(),
    expiresAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireApiKeyMemberManager(ctx);
    requireAllLocationAccess(auth);
    if (!hasPermission(auth.role, auth.permissions, "roles.manage")) {
      throw new ConvexError("Du har ikke adgang til at administrere roller");
    }
    const rate = await rateLimiter.limit(ctx, "memberInvitation", {
      key: auth.organizationId,
    });
    if (!rate.ok) {
      throw new ConvexError(
        "Der er sendt for mange invitationer på kort tid. Prøv igen om lidt.",
      );
    }
    if (await getTestOrganization(ctx, auth.organizationId)) {
      throw new ConvexError(
        "Brugere får adgang til testorganisationen via kildeorganisationen",
      );
    }
    const email = normalizeEmail(args.email);
    if (!(await isOrganizationRoleRegistered(ctx, auth.organizationId, args.role))) {
      throw new ConvexError("Ugyldig organisationsrolle");
    }
    await assertApiKeyRoleWithinCeiling(ctx, auth, args.role);

    const adapter = getDatabaseAdapter(ctx);
    const [organization, existingMembers, existingUser, existingInvitations] =
      await Promise.all([
        adapter.findOne<AuthOrganization>({
          model: "organization",
          where: [{ field: "id", value: auth.organizationId }],
        }),
        adapter.findMany<AuthMember>({
          model: "member",
          where: [{ field: "organizationId", value: auth.organizationId }],
          limit: ORGANIZATION_MEMBERSHIP_LIMIT,
        }),
        adapter.findOne<AuthUser>({
          model: "user",
          where: [{ field: "email", value: email }],
        }),
        adapter.findMany<AuthInvitation>({
          model: "invitation",
          where: [
            { field: "organizationId", value: auth.organizationId },
            { field: "email", value: email },
            { field: "status", value: "pending" },
          ],
          limit: 20,
        }),
      ]);
    if (!organization) {
      throw new ConvexError("Organisationen blev ikke fundet");
    }
    if (existingMembers.length >= ORGANIZATION_MEMBERSHIP_LIMIT) {
      throw new ConvexError(
        `Organisationen kan højst have ${ORGANIZATION_MEMBERSHIP_LIMIT} brugere`,
      );
    }
    if (
      existingUser &&
      existingMembers.some((member) => member.userId === existingUser.id)
    ) {
      throw new ConvexError("Brugeren er allerede tilknyttet organisationen");
    }
    const now = Date.now();
    const activePending = existingInvitations.filter(
      (inv) => toTimestampMs(inv.expiresAt) > now,
    );
    if (activePending.length > 0 && args.resend === false) {
      throw new ConvexError(
        "Der findes allerede en afventende invitation til denne e-mailadresse",
      );
    }
    for (const pending of existingInvitations) {
      if (pending.role) {
        await assertApiKeyRoleWithinCeiling(ctx, auth, pending.role);
      }
      await adapter.update({
        model: "invitation",
        where: [{ field: "id", value: pending.id }],
        update: { status: "canceled" },
      });
    }

    const { apiKeyId } = auth;
    if (!apiKeyId) {
      throw new ConvexError("API-nøglen er ugyldig");
    }
    const policy = await ctx.db
      .query("apiKeyPolicies")
      .withIndex("by_apiKeyId", (q) => q.eq("apiKeyId", apiKeyId))
      .unique();
    if (!policy || policy.organizationId !== auth.organizationId) {
      throw new ConvexError("API-nøglen blev ikke fundet");
    }
    const creatorMember = await adapter.findOne<AuthMember>({
      model: "member",
      where: [
        { field: "organizationId", value: auth.organizationId },
        { field: "userId", value: policy.createdByUserId },
      ],
    });
    if (!creatorMember) {
      throw new ConvexError(
        "API-nøglens opretter er ikke længere medlem af organisationen og kan ikke sende invitationer",
      );
    }
    const creatorUser = await adapter.findOne<AuthUser>({
      model: "user",
      where: [{ field: "id", value: policy.createdByUserId }],
    });
    if (!creatorUser) {
      throw new ConvexError(
        "API-nøglens opretter blev ikke fundet og kan ikke sende invitationer",
      );
    }
    const inviterId = creatorUser.id;
    const inviterName = creatorUser.name || policy.createdByName;

    const expiresAt = now + ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS * 1_000;
    const created = await adapter.create<AuthInvitation>({
      model: "invitation",
      data: {
        organizationId: auth.organizationId,
        email,
        role: args.role,
        status: "pending",
        expiresAt: new Date(expiresAt),
        createdAt: new Date(now),
        inviterId,
      },
    });

    await recordAudit(ctx, auth, {
      action: "members.invited",
      entityTable: "invitation",
      entityId: created.id,
      summary: `Inviterede ${email} med rollen ${args.role}`,
    });

    return {
      invitationId: created.id,
      email,
      role: args.role,
      organizationId: auth.organizationId,
      organizationName: organization.name,
      inviterName,
      expiresAt,
    };
  },
});

export const inviteMember = action({
  args: {
    email: v.string(),
    role: v.string(),
    resend: v.optional(v.boolean()),
  },
  returns: v.object({
    invitationId: v.string(),
    email: v.string(),
    role: v.string(),
    expiresAt: v.number(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{
    invitationId: string;
    email: string;
    role: string;
    expiresAt: number;
  }> => {
    const prepared = await ctx.runMutation(
      internal.access.prepareMemberInvitation,
      args,
    );
    await sendOrganizationInvitationEmail(ctx, {
      invitationId: prepared.invitationId,
      email: prepared.email,
      organizationId: prepared.organizationId,
      organizationName: prepared.organizationName,
      inviterName: prepared.inviterName,
    });
    return {
      invitationId: prepared.invitationId,
      email: prepared.email,
      role: prepared.role,
      expiresAt: prepared.expiresAt,
    };
  },
});

export const cancelInvitation = mutation({
  args: { invitationId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireApiKeyMemberManager(ctx);
    requireAllLocationAccess(auth);
    const adapter = getDatabaseAdapter(ctx);
    const invitation = await adapter.findOne<AuthInvitation>({
      model: "invitation",
      where: [{ field: "id", value: args.invitationId }],
    });
    if (!invitation || invitation.organizationId !== auth.organizationId) {
      throw new ConvexError("Invitationen blev ikke fundet");
    }
    if (invitation.status !== "pending") {
      throw new ConvexError("Invitationen er ikke længere aktiv");
    }
    if (invitation.role) {
      await assertApiKeyRoleWithinCeiling(ctx, auth, invitation.role);
    }
    await adapter.update({
      model: "invitation",
      where: [{ field: "id", value: invitation.id }],
      update: { status: "canceled" },
    });
    await recordAudit(ctx, auth, {
      action: "members.invitationCanceled",
      entityTable: "invitation",
      entityId: invitation.id,
      summary: `Annullerede invitationen til ${invitation.email}`,
    });
    return null;
  },
});

export const updateMemberRole = mutation({
  args: { memberId: v.string(), role: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireApiKeyMemberManager(ctx);
    requireAllLocationAccess(auth);
    if (!hasPermission(auth.role, auth.permissions, "roles.manage")) {
      throw new ConvexError("Du har ikke adgang til at administrere roller");
    }
    const adapter = getDatabaseAdapter(ctx);
    const member = await adapter.findOne<AuthMember>({
      model: "member",
      where: [{ field: "id", value: args.memberId }],
    });
    if (!member || member.organizationId !== auth.organizationId) {
      throw new ConvexError("Brugeren er ikke tilknyttet organisationen");
    }
    if (!(await isOrganizationRoleRegistered(ctx, auth.organizationId, args.role))) {
      throw new ConvexError("Ugyldig organisationsrolle");
    }
    await assertApiKeyRoleWithinCeiling(ctx, auth, member.role);
    await assertApiKeyRoleWithinCeiling(ctx, auth, args.role);
    if (
      member.role === "admin" &&
      args.role !== "admin" &&
      !(await hasAnotherAdminMember(adapter, auth.organizationId, member.id))
    ) {
      throw new ConvexError(
        "Den sidste bruger med rollen Administrator kan ikke skifte rolle",
      );
    }
    await assertAnotherManagementMemberRemains(
      ctx,
      auth.organizationId,
      member,
      args.role,
    );
    await adapter.update({
      model: "member",
      where: [{ field: "id", value: member.id }],
      update: { role: args.role },
    });
    await recordAudit(ctx, auth, {
      action: "members.roleChanged",
      entityTable: "member",
      entityId: member.id,
      summary: `Ændrede rolle fra ${member.role} til ${args.role}`,
    });
    return null;
  },
});

export const removeMember = mutation({
  args: { memberId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireApiKeyMemberManager(ctx);
    requireAllLocationAccess(auth);
    const adapter = getDatabaseAdapter(ctx);
    const member = await adapter.findOne<AuthMember>({
      model: "member",
      where: [{ field: "id", value: args.memberId }],
    });
    if (!member || member.organizationId !== auth.organizationId) {
      throw new ConvexError("Brugeren er ikke tilknyttet organisationen");
    }
    await assertApiKeyRoleWithinCeiling(ctx, auth, member.role);
    if (
      member.role === "admin" &&
      !(await hasAnotherAdminMember(adapter, auth.organizationId, member.id))
    ) {
      throw new ConvexError(
        "Den sidste bruger med rollen Administrator kan ikke fjernes",
      );
    }
    await assertAnotherManagementMemberRemains(
      ctx,
      auth.organizationId,
      member,
    );
    if (member.kioskLocationId) {
      requireAllLocationAccess(auth);
      if (!hasPermission(auth.role, auth.permissions, "roles.manage")) {
        throw new ConvexError("Du har ikke adgang til at administrere roller");
      }
      await deleteKioskAccountRecords(ctx, auth.organizationId, member);
    } else {
      await adapter.delete({
        model: "member",
        where: [{ field: "id", value: member.id }],
      });
      await deleteMemberLocationAccess(ctx, auth.organizationId, member.userId);
      await revokeOAuthGrants(ctx, member.userId);
      await endEmploymentForUser(ctx, auth.organizationId, member.userId);
    }
    await recordAudit(ctx, auth, {
      action: "members.removed",
      entityTable: "member",
      entityId: member.id,
      summary: `Fjernede brugeren ${member.userId} fra organisationen`,
    });
    return null;
  },
});
