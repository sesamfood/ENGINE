import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  permissionsForRole,
  systemRoleKeys,
  systemRoleNames,
  type DataGranularity,
} from "../../lib/auth-permissions";
import type { OrganizationAuth } from "./auth";

const systemRoles: ReadonlySet<string> = new Set(systemRoleKeys);
const MAX_ROLE_ROWS = 2_000;

export function granularityRank(value: string) {
  if (value === "detail") return 2;
  if (value === "aggregate") return 1;
  return 0;
}

export async function assertApiKeyRoleWithinCeiling(
  ctx: QueryCtx | MutationCtx,
  auth: OrganizationAuth,
  roleKey: string,
  options?: {
    forbidOwnRole?: boolean;
    nextPermissions?: readonly string[];
    nextGranularity?: DataGranularity;
  },
) {
  if (auth.principalKind !== "apiKey") return;
  if (options?.forbidOwnRole && roleKey === auth.role) {
    throw new ConvexError(
      "En API-nøgle kan ikke ændre eller slette sin egen rolle",
    );
  }
  const [roleDoc, configured] = await Promise.all([
    ctx.db
      .query("roles")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", auth.organizationId).eq("key", roleKey),
      )
      .unique(),
    ctx.db
      .query("rolePermissions")
      .withIndex("by_organizationId_and_role", (q) =>
        q.eq("organizationId", auth.organizationId).eq("role", roleKey),
      )
      .unique(),
  ]);
  const currentPermissions = permissionsForRole(roleKey, configured?.permissions);
  const currentGranularity = roleDoc?.granularity ?? "detail";
  if (granularityRank(currentGranularity) > granularityRank(auth.granularity)) {
    throw new ConvexError(
      "API-nøglen kan ikke håndtere roller med mere detaljeret datavisning end nøglen selv",
    );
  }
  if (currentPermissions.some((permission) => !auth.permissions.has(permission))) {
    throw new ConvexError(
      "API-nøglen kan ikke håndtere roller med flere tilladelser end nøglen selv",
    );
  }
  if (
    options?.nextGranularity !== undefined &&
    granularityRank(options.nextGranularity) > granularityRank(auth.granularity)
  ) {
    throw new ConvexError(
      "API-nøglen kan ikke give en mere detaljeret datavisning end nøglen selv",
    );
  }
  if (
    options?.nextPermissions &&
    options.nextPermissions.some((permission) => !auth.permissions.has(permission))
  ) {
    throw new ConvexError(
      "API-nøglen kan ikke tildele tilladelser, som nøglen ikke selv har",
    );
  }
}

export async function organizationRoleCatalog(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
) {
  const [roles, permissionRows] = await Promise.all([
    ctx.db
      .query("roles")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_ROLE_ROWS + 1),
    ctx.db
      .query("rolePermissions")
      .withIndex("by_organizationId_and_role", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_ROLE_ROWS + 1),
  ]);
  if (roles.length > MAX_ROLE_ROWS || permissionRows.length > MAX_ROLE_ROWS)
    throw new ConvexError("Organisationen har for mange roller");
  const configured = new Map(
    permissionRows.map((row) => [row.role, row.permissions]),
  );
  const byKey = new Map(roles.map((role) => [role.key, role]));
  const builtins = systemRoleKeys.map((key) => ({
    key,
    name: byKey.get(key)?.name ?? systemRoleNames[key],
    isSystem: true,
    granularity: byKey.get(key)?.granularity ?? ("detail" as const),
    permissions: [...permissionsForRole(key, configured.get(key))],
  }));
  const custom = roles
    .filter((role) => !systemRoles.has(role.key))
    .map((role) => ({
      key: role.key,
      name: role.name,
      isSystem: false,
      granularity: role.granularity ?? ("detail" as const),
      permissions: [...permissionsForRole(role.key, configured.get(role.key))],
    }));
  return {
    roles,
    permissionRows,
    configured,
    catalog: [...builtins, ...custom],
  };
}
