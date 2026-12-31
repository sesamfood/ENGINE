import { v } from "convex/values";
import { deleteMemberLocationAccess } from "../access";
import { getDatabaseAdapter } from "../auth";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx } from "../_generated/server";
import { MAX_SIGNOFFS } from "../lib/courses";
import { revokeOAuthGrants } from "../mcpOAuth";
import { getSettings } from "./access";
import { addMonths, defaultRetention } from "../../lib/family/privacy";

export const STAFF_ROLE = "family-staff";
const DAY_MS = 86_400_000;
const STALE_INVITATION_DAYS = 90;
const PAGE_SIZE = 25;

async function deleteRecord(
  ctx: MutationCtx,
  employee: Doc<"familyEmployees">,
  group: Doc<"familyRecords">["group"],
) {
  const record = await ctx.db
    .query("familyRecords")
    .withIndex("by_organizationId_and_employeeId_and_group", (q) =>
      q
        .eq("organizationId", employee.organizationId)
        .eq("employeeId", employee._id)
        .eq("group", group),
    )
    .unique();
  if (record) await ctx.db.delete("familyRecords", record._id);
}

/** Location access for staff who only use SESAM FAMILY. Other users keep their own. */
export async function setStaffLocation(
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
  locationId: Id<"locations"> | null,
) {
  const member = await getDatabaseAdapter(ctx).findOne<{ role: string }>({
    model: "member",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "userId", value: userId },
    ],
  });
  if (member?.role !== STAFF_ROLE) return;
  const current = await ctx.db
    .query("memberLocationAccess")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .unique();
  const access = {
    scope: locationId === null ? ("all" as const) : ("selected" as const),
    locationIds: locationId === null ? [] : [locationId],
    operatorId: undefined,
    updatedAt: Date.now(),
  };
  if (current) await ctx.db.patch("memberLocationAccess", current._id, access);
  else {
    await ctx.db.insert("memberLocationAccess", { organizationId, userId, ...access });
  }
}

export const getInvitedName = internalQuery({
  args: { invitationId: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const employee = await ctx.db
      .query("familyEmployees")
      .withIndex("by_invitationId", (q) => q.eq("invitationId", args.invitationId))
      .unique();
    return employee?.name ?? null;
  },
});

export const acceptInvitation = internalMutation({
  args: {
    invitationId: v.string(),
    userId: v.string(),
    accountName: v.string(),
    accountCreatedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const employee = await ctx.db
      .query("familyEmployees")
      .withIndex("by_invitationId", (q) => q.eq("invitationId", args.invitationId))
      .unique();
    if (employee?.status !== "invited") return null;
    const name = args.accountName.trim();
    // Signup starts from the manager's version of the name, so a difference is a correction.
    // An older account has its own name.
    const corrected =
      args.accountCreatedAt > employee.createdAt && name.length >= 2 && name.length <= 200;
    await ctx.db.patch("familyEmployees", employee._id, {
      userId: args.userId,
      status: "active",
      ...(corrected ? { name } : {}),
    });
    await setStaffLocation(
      ctx,
      employee.organizationId,
      args.userId,
      employee.locationId,
    );
    return null;
  },
});

/** Ends the employment. The contact details are no longer needed, so they go at once. */
export async function endEmployment(ctx: MutationCtx, employee: Doc<"familyEmployees">) {
  if (employee.status === "ended") return;
  await ctx.db.patch("familyEmployees", employee._id, {
    status: "ended",
    endedAt: Date.now(),
  });
  await deleteRecord(ctx, employee, "contact");
}

export async function endEmploymentForUser(
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
) {
  const employees = await ctx.db
    .query("familyEmployees")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .take(10);
  for (const employee of employees) await endEmployment(ctx, employee);
}

/** Removes the login of staff who only use SESAM FAMILY. */
export async function removeStaffMembership(
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
) {
  const adapter = getDatabaseAdapter(ctx);
  const member = await adapter.findOne<{ id: string; role: string }>({
    model: "member",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "userId", value: userId },
    ],
  });
  if (member?.role !== STAFF_ROLE) return false;
  await adapter.delete({ model: "member", where: [{ field: "id", value: member.id }] });
  await deleteMemberLocationAccess(ctx, organizationId, userId);
  await revokeOAuthGrants(ctx, userId);
  return true;
}

export async function cancelInvitation(ctx: MutationCtx, invitationId: string) {
  await getDatabaseAdapter(ctx).updateMany({
    model: "invitation",
    where: [
      { field: "id", value: invitationId },
      { field: "status", value: "pending" },
    ],
    update: { status: "canceled" },
  });
}

/** Deletes everything stored about the person. */
export async function eraseEmployee(ctx: MutationCtx, employee: Doc<"familyEmployees">) {
  const { organizationId, userId } = employee;
  await deleteRecord(ctx, employee, "payroll");
  await deleteRecord(ctx, employee, "contact");
  const signoffs = await ctx.db
    .query("familySignoffs")
    .withIndex("by_organizationId_and_employeeId_and_moduleId", (q) =>
      q.eq("organizationId", organizationId).eq("employeeId", employee._id),
    )
    .take(MAX_SIGNOFFS);
  for (const row of signoffs) await ctx.db.delete("familySignoffs", row._id);
  await ctx.db.delete("familyEmployees", employee._id);

  const adapter = getDatabaseAdapter(ctx);
  // Invitations hold the e-mail address too.
  await adapter.deleteMany({
    model: "invitation",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "email", value: employee.email },
      { field: "role", value: STAFF_ROLE },
    ],
  });
  if (!userId) return;
  // The log still shows who handled the data, but not the person's own name.
  const log = await ctx.db
    .query("auditLog")
    .withIndex("by_organizationId_and_entityTable_and_entityId", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("entityTable", "familyEmployees")
        .eq("entityId", employee._id),
    )
    .take(1_000);
  for (const row of log) {
    if (row.actorUserId !== userId) continue;
    await ctx.db.patch("auditLog", row._id, {
      actorUserId: undefined,
      actorName: "Slettet medarbejder",
    });
  }
  const [membership, platformMember] = await Promise.all([
    adapter.findOne({ model: "member", where: [{ field: "userId", value: userId }] }),
    ctx.db
      .query("platformMembers")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique(),
  ]);
  // The person still uses the app, here or in another organization.
  if (membership || platformMember) return;
  const reads = await ctx.db
    .query("familyAnnouncementReads")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .take(1_000);
  for (const row of reads) await ctx.db.delete("familyAnnouncementReads", row._id);
  const intro = await ctx.db
    .query("familyAnnouncementIntros")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .unique();
  if (intro) await ctx.db.delete("familyAnnouncementIntros", intro._id);
  for (const model of ["session", "account"]) {
    await adapter.deleteMany({ model, where: [{ field: "userId", value: userId }] });
  }
  await adapter.delete({ model: "user", where: [{ field: "id", value: userId }] });
}

export const applyRetention = internalMutation({
  args: {
    status: v.union(v.literal("ended"), v.literal("invited")),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    const page = await ctx.db
      .query("familyEmployees")
      .withIndex("by_status_and_createdAt", (q) => {
        const rows = q.eq("status", args.status);
        return args.status === "invited"
          ? rows.lt("createdAt", now - STALE_INVITATION_DAYS * DAY_MS)
          : rows;
      })
      .paginate({ cursor: args.cursor, numItems: PAGE_SIZE });
    for (const employee of page.page) {
      if (args.status === "invited") {
        // The start date can still be ahead when someone is hired early.
        if (Date.parse(employee.startDate) + 30 * DAY_MS > now) continue;
        if (employee.invitationId) await cancelInvitation(ctx, employee.invitationId);
        await eraseEmployee(ctx, employee);
        continue;
      }
      const settings =
        (await getSettings(ctx, employee.organizationId)) ?? defaultRetention;
      const endedAt = employee.endedAt ?? employee.createdAt;
      if (addMonths(endedAt, settings.recordRetentionMonths) <= now) {
        await eraseEmployee(ctx, employee);
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.family.lifecycle.applyRetention, {
        status: args.status,
        cursor: page.continueCursor,
      });
    } else if (args.status === "ended") {
      await ctx.scheduler.runAfter(0, internal.family.lifecycle.applyRetention, {
        status: "invited",
        cursor: null,
      });
    }
    return null;
  },
});
