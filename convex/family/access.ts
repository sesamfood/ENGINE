import { ConvexError, v } from "convex/values";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  getOrganizationFromDatabase,
  requireAllLocationAccess,
  requireFeatureEnabled,
  requireLocationAccess,
  type OrganizationAuth,
} from "../lib/auth";
import { recordAudit } from "../lib/audit";
import { ORGANIZATION_MEMBERSHIP_LIMIT } from "../lib/memberLifecycle";
import type { PermissionId } from "../../lib/auth-permissions";

type Ctx = QueryCtx | MutationCtx;
type FamilyPermission = Extract<PermissionId, `family.${string}`>;
export type FamilyAuth = OrganizationAuth & { userId: string };

/** Leaves out API keys, AI assistants, shared kiosk accounts and platform support. */
export function isSignedInPerson(auth: OrganizationAuth): auth is FamilyAuth {
  return (
    auth.principalKind === "user" &&
    Boolean(auth.userId && auth.sessionId) &&
    !auth.sessionId?.startsWith("oauth:") &&
    !auth.isKioskAccount &&
    !auth.kioskModeEnabled
  );
}

// SESAM FAMILY holds staff data, so it only answers a person signed in to the app.
export async function requireFamily(
  ctx: Ctx,
  permission: FamilyPermission = "family.use",
): Promise<FamilyAuth> {
  const auth = await getOrganizationFromDatabase(ctx);
  if (!isSignedInPerson(auth)) {
    throw new ConvexError("Du har ikke adgang til SESAM FAMILY");
  }
  requireFeatureEnabled(auth, "family");
  if (!auth.permissions.has("family.use") || !auth.permissions.has(permission)) {
    throw new ConvexError("Du har ikke adgang");
  }
  return auth;
}

export async function getEmployeeForUser(
  ctx: Ctx,
  organizationId: string,
  userId: string,
) {
  const rows = await ctx.db
    .query("familyEmployees")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .order("desc")
    .take(5);
  // A rehired person has an ended row too.
  return rows.find((row) => row.status === "active") ?? null;
}

/** The avatar of a user without an employment. */
export async function getUserAvatar(ctx: Ctx, organizationId: string, userId: string) {
  return await ctx.db
    .query("familyAvatars")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .unique();
}

/** The user's avatar in both SESAM FAMILY and ENGINE. */
export async function loadAvatar(
  ctx: Ctx,
  organizationId: string,
  userId: string,
  employee: Doc<"familyEmployees"> | null,
) {
  if (employee?.avatar) return employee.avatar;
  return (await getUserAvatar(ctx, organizationId, userId))?.avatar ?? null;
}

export async function setUserAvatar(
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
  avatar: Doc<"familyAvatars">["avatar"],
) {
  const current = await getUserAvatar(ctx, organizationId, userId);
  if (current) await ctx.db.patch("familyAvatars", current._id, { avatar });
  else await ctx.db.insert("familyAvatars", { organizationId, userId, avatar });
}

export async function requireOwnEmployee(ctx: Ctx) {
  const auth = await requireFamily(ctx);
  const employee = await getEmployeeForUser(ctx, auth.organizationId, auth.userId);
  if (!employee) throw new ConvexError("Du er ikke oprettet som medarbejder");
  return { auth, employee };
}

export async function getEmployee(
  ctx: Ctx,
  auth: FamilyAuth,
  employeeId: Id<"familyEmployees">,
) {
  const employee = await ctx.db.get("familyEmployees", employeeId);
  if (!employee || employee.organizationId !== auth.organizationId) {
    throw new ConvexError("Medarbejderen blev ikke fundet");
  }
  return employee;
}

/** Only someone with access to all locations handles staff at all locations. */
export function requireEmployeeLocation(
  auth: FamilyAuth,
  locationId: Doc<"familyEmployees">["locationId"],
) {
  if (locationId === null) requireAllLocationAccess(auth);
  else requireLocationAccess(auth, locationId);
}

export const ALL_LOCATIONS_NAME = "Alle lokationer";

export async function getLocationName(ctx: Ctx, employee: Doc<"familyEmployees">) {
  if (employee.locationId === null) return ALL_LOCATIONS_NAME;
  return (await ctx.db.get("locations", employee.locationId))?.name ?? null;
}

/** May manage the person: invite, plan, change and end the employment. */
export function canManage(auth: FamilyAuth, employee: Doc<"familyEmployees">) {
  return (
    auth.permissions.has("family.people") &&
    (auth.locationScope.all ||
      (employee.locationId !== null && auth.locationScope.ids.has(employee.locationId)))
  );
}

/** May follow and sign off the person's training. Nobody signs off their own. */
export function canTrain(auth: FamilyAuth, employee: Doc<"familyEmployees">) {
  if (employee.userId === auth.userId) return false;
  return (
    employee.onboarderUserId === auth.userId ||
    employee.storeLeadUserId === auth.userId ||
    canManage(auth, employee)
  );
}

export async function requireManagedEmployee(
  ctx: Ctx,
  employeeId: Id<"familyEmployees">,
  permission: FamilyPermission = "family.people",
) {
  const auth = await requireFamily(ctx, "family.people");
  if (!auth.permissions.has(permission)) throw new ConvexError("Du har ikke adgang");
  const employee = await getEmployee(ctx, auth, employeeId);
  requireEmployeeLocation(auth, employee.locationId);
  return { auth, employee };
}

export async function requireTrainee(ctx: Ctx, employeeId: Id<"familyEmployees">) {
  const auth = await requireFamily(ctx);
  const employee = await getEmployee(ctx, auth, employeeId);
  // The onboarder's access stops with the employment.
  if (!canTrain(auth, employee) || (employee.status !== "active" && !canManage(auth, employee))) {
    throw new ConvexError("Du har ikke adgang");
  }
  return { auth, employee };
}

export async function getSettings(ctx: Ctx, organizationId: string) {
  return await ctx.db
    .query("familySettings")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .unique();
}

/** Name and e-mail of the organization's users by id. */
export async function getMembers(ctx: Ctx, organizationId: string) {
  const users = await ctx.runQuery(components.betterAuth.lookup.memberUsers, {
    organizationId,
    limit: ORGANIZATION_MEMBERSHIP_LIMIT,
  });
  return new Map(users.map((user) => [user.userId, user]));
}

// Summaries never name the person. The row is found through entityId, and the person can
// see the entries about themselves under Profil.
export async function auditEmployee(
  ctx: MutationCtx,
  auth: FamilyAuth,
  employeeId: Id<"familyEmployees">,
  action: string,
  summary: string,
) {
  await recordAudit(ctx, auth, {
    action: `family.${action}`,
    entityTable: "familyEmployees",
    entityId: employeeId,
    summary,
  });
}

export function requireText(value: string, label: string, max: number, required = true) {
  const text = value.trim();
  if (required && !text) throw new ConvexError(`${label} skal udfyldes`);
  if (text.length > max) {
    throw new ConvexError(`${label} må højst være ${max} tegn`);
  }
  return text;
}

export function requireDate(value: string, label: string) {
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new ConvexError(`${label} er ikke en gyldig dato`);
  }
  return value;
}

export const personValidator = v.object({ userId: v.string(), name: v.string() });
