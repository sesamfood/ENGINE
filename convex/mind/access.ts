import { ConvexError, v } from "convex/values";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  getOrganizationFromDatabase,
  requireFeatureEnabled,
  requireLocationAccess,
  type OrganizationAuth,
} from "../lib/auth";
import { recordAudit } from "../lib/audit";
import { ORGANIZATION_MEMBERSHIP_LIMIT } from "../lib/memberLifecycle";
import type { PermissionId } from "../../lib/auth-permissions";

type Ctx = QueryCtx | MutationCtx;
type MindPermission = Extract<PermissionId, `mind.${string}`>;
export type MindAuth = OrganizationAuth & { userId: string };

/** Leaves out API keys, AI assistants, shared kiosk accounts and platform support. */
export function isSignedInPerson(auth: OrganizationAuth): auth is MindAuth {
  return (
    auth.principalKind === "user" &&
    Boolean(auth.userId && auth.sessionId) &&
    !auth.sessionId?.startsWith("oauth:") &&
    !auth.isKioskAccount &&
    !auth.kioskModeEnabled
  );
}

// SESAM FAMILY holds staff data, so it only answers a person signed in to the app.
export async function requireMind(
  ctx: Ctx,
  permission: MindPermission = "mind.use",
): Promise<MindAuth> {
  const auth = await getOrganizationFromDatabase(ctx);
  if (!isSignedInPerson(auth)) {
    throw new ConvexError("Du har ikke adgang til SESAM FAMILY");
  }
  requireFeatureEnabled(auth, "mind");
  if (!auth.permissions.has("mind.use") || !auth.permissions.has(permission)) {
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
    .query("mindEmployees")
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
    .query("mindAvatars")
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
  employee: Doc<"mindEmployees"> | null,
) {
  if (employee?.avatar) return employee.avatar;
  return (await getUserAvatar(ctx, organizationId, userId))?.avatar ?? null;
}

export async function setUserAvatar(
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
  avatar: Doc<"mindAvatars">["avatar"],
) {
  const current = await getUserAvatar(ctx, organizationId, userId);
  if (current) await ctx.db.patch("mindAvatars", current._id, { avatar });
  else await ctx.db.insert("mindAvatars", { organizationId, userId, avatar });
}

export async function requireOwnEmployee(ctx: Ctx) {
  const auth = await requireMind(ctx);
  const employee = await getEmployeeForUser(ctx, auth.organizationId, auth.userId);
  if (!employee) throw new ConvexError("Du er ikke oprettet som medarbejder");
  return { auth, employee };
}

export async function getEmployee(
  ctx: Ctx,
  auth: MindAuth,
  employeeId: Id<"mindEmployees">,
) {
  const employee = await ctx.db.get("mindEmployees", employeeId);
  if (!employee || employee.organizationId !== auth.organizationId) {
    throw new ConvexError("Medarbejderen blev ikke fundet");
  }
  return employee;
}

/** May manage the person: invite, plan, change and end the employment. */
export function canManage(auth: MindAuth, employee: Doc<"mindEmployees">) {
  return (
    auth.permissions.has("mind.people") &&
    (auth.locationScope.all || auth.locationScope.ids.has(employee.locationId))
  );
}

/** May follow and sign off the person's training. Nobody signs off their own. */
export function canTrain(auth: MindAuth, employee: Doc<"mindEmployees">) {
  if (employee.userId === auth.userId) return false;
  return (
    employee.onboarderUserId === auth.userId ||
    employee.storeLeadUserId === auth.userId ||
    canManage(auth, employee)
  );
}

export async function requireManagedEmployee(
  ctx: Ctx,
  employeeId: Id<"mindEmployees">,
  permission: MindPermission = "mind.people",
) {
  const auth = await requireMind(ctx, "mind.people");
  if (!auth.permissions.has(permission)) throw new ConvexError("Du har ikke adgang");
  const employee = await getEmployee(ctx, auth, employeeId);
  requireLocationAccess(auth, employee.locationId);
  return { auth, employee };
}

export async function requireTrainee(ctx: Ctx, employeeId: Id<"mindEmployees">) {
  const auth = await requireMind(ctx);
  const employee = await getEmployee(ctx, auth, employeeId);
  // The onboarder's access stops with the employment.
  if (!canTrain(auth, employee) || (employee.status !== "active" && !canManage(auth, employee))) {
    throw new ConvexError("Du har ikke adgang");
  }
  return { auth, employee };
}

export async function getSettings(ctx: Ctx, organizationId: string) {
  return await ctx.db
    .query("mindSettings")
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
  auth: MindAuth,
  employeeId: Id<"mindEmployees">,
  action: string,
  summary: string,
) {
  await recordAudit(ctx, auth, {
    action: `mind.${action}`,
    entityTable: "mindEmployees",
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
