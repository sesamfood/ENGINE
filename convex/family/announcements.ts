import { ConvexError, v } from "convex/values";
import { permissionsForRole } from "../../lib/auth-permissions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import {
  requireAllLocationAccess,
  requireLocationAccess,
  resolveStoredLocationScope,
} from "../lib/auth";
import { requireOrganizationLocation } from "../lib/locations";
import { listScopedLocationOptions } from "../locations";
import { getMembers, requireFamily, requireText, type FamilyAuth } from "./access";
import { syncImages } from "./images";
import { announcementFields } from "./schema";

type Ctx = QueryCtx | MutationCtx;
const FEED_SIZE = 12;
const MAX_SLIDES = 8;

// Location-limited users see what is sent to one of their locations or to everyone.
function reaches(auth: FamilyAuth, row: Doc<"familyAnnouncements">) {
  return (
    row.locationIds === null ||
    auth.locationScope.all ||
    row.locationIds.some((id) => auth.locationScope.ids.has(id))
  );
}

function canEdit(auth: FamilyAuth, row: Doc<"familyAnnouncements">) {
  return (
    auth.permissions.has("family.announce") &&
    (auth.locationScope.all ||
      (row.locationIds?.every((id) => auth.locationScope.ids.has(id)) ?? false))
  );
}

function isAdmin(auth: FamilyAuth) {
  return auth.role === "admin" || auth.permissions.has("family.settings");
}

function coversAnnouncement(auth: FamilyAuth, row: Doc<"familyAnnouncements">) {
  return (
    auth.locationScope.all ||
    (row.locationIds !== null &&
      row.locationIds.every((id) => auth.locationScope.ids.has(id)))
  );
}

function canViewReadStatus(auth: FamilyAuth, row: Doc<"familyAnnouncements">) {
  return (
    (row.createdByUserId === auth.userId || isAdmin(auth)) &&
    coversAnnouncement(auth, row)
  );
}

async function withImages(ctx: Ctx, slides: Doc<"familyAnnouncements">["slides"]) {
  return await Promise.all(
    slides.map(async (slide) => ({
      text: slide.text,
      alt: slide.alt,
      imageUrl: slide.storageId ? await ctx.storage.getUrl(slide.storageId) : null,
    })),
  );
}

export async function visibleAnnouncements(ctx: Ctx, auth: FamilyAuth, now: number) {
  const rows = await ctx.db
    .query("familyAnnouncements")
    .withIndex("by_organizationId_and_publishAt", (q) =>
      q.eq("organizationId", auth.organizationId).lte("publishAt", now),
    )
    .order("desc")
    .take(200);
  return await Promise.all(
    rows
      .filter((row) => reaches(auth, row))
      .slice(0, FEED_SIZE)
      .map(async (row) => {
        const read = await findRead(ctx, row._id, auth.userId);
        return {
          id: row._id,
          title: row.title,
          category: row.category,
          slides: await withImages(ctx, row.slides),
          requireAck: true,
          publishAt: row.publishAt,
          authorName: row.createdByName,
          readAt: read?.at ?? null,
          canViewReadStatus: canViewReadStatus(auth, row),
        };
      }),
  );
}

async function findRead(ctx: Ctx, announcementId: Id<"familyAnnouncements">, userId: string) {
  return await ctx.db
    .query("familyAnnouncementReads")
    .withIndex("by_announcementId_and_userId", (q) =>
      q.eq("announcementId", announcementId).eq("userId", userId),
    )
    .unique();
}

export const markRead = mutation({
  args: { announcementId: v.id("familyAnnouncements") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx);
    const row = await ctx.db.get("familyAnnouncements", args.announcementId);
    if (
      !row ||
      row.organizationId !== auth.organizationId ||
      row.publishAt > Date.now() ||
      !reaches(auth, row)
    ) {
      throw new ConvexError("Nyheden blev ikke fundet");
    }
    if (await findRead(ctx, row._id, auth.userId)) return null;
    await ctx.db.insert("familyAnnouncementReads", {
      organizationId: auth.organizationId,
      announcementId: row._id,
      userId: auth.userId,
      at: Date.now(),
    });
    return null;
  },
});

export async function hasSeenReadIntro(ctx: Ctx, auth: FamilyAuth) {
  const row = await ctx.db
    .query("familyAnnouncementIntros")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", auth.organizationId).eq("userId", auth.userId),
    )
    .unique();
  return row !== null;
}

export const dismissReadIntro = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx);
    if (await hasSeenReadIntro(ctx, auth)) return null;
    await ctx.db.insert("familyAnnouncementIntros", {
      organizationId: auth.organizationId,
      userId: auth.userId,
      seenAt: Date.now(),
    });
    return null;
  },
});

export const listManaged = query({
  args: {},
  returns: v.object({
    announcements: v.array(
      v.object({
        ...announcementFields,
        id: v.id("familyAnnouncements"),
        images: v.array(v.union(v.string(), v.null())),
        // Set once the notification is sent. It is never sent twice.
        notifiedAt: v.union(v.number(), v.null()),
        createdByName: v.string(),
        locationNames: v.array(v.string()),
        canEdit: v.boolean(),
        canViewReadStatus: v.boolean(),
      }),
    ),
    locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
    canReachEveryone: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx, "family.announce");
    const [rows, locations] = await Promise.all([
      ctx.db
        .query("familyAnnouncements")
        .withIndex("by_organizationId_and_publishAt", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .order("desc")
        .take(100),
      listScopedLocationOptions(ctx, auth.organizationId, { all: true, ids: new Set() }),
    ]);
    const names = new Map(locations.map(({ id, name }) => [id, name]));
    return {
      announcements: await Promise.all(
        rows
          .filter((row) => reaches(auth, row))
          .map(async (row) => ({
            id: row._id,
            title: row.title,
            category: row.category,
            slides: row.slides,
            // Kept for deployed clients that only query readStatus when canEdit && requireAck.
            requireAck: canViewReadStatus(auth, row),
            notify: row.notify ?? false,
            notifiedAt: row.notifiedAt ?? null,
            publishAt: row.publishAt,
            locationIds: row.locationIds,
            images: (await withImages(ctx, row.slides)).map((slide) => slide.imageUrl),
            createdByName: row.createdByName,
            locationNames: (row.locationIds ?? []).flatMap((id) => names.get(id) ?? []),
            canEdit: canEdit(auth, row),
            canViewReadStatus: canViewReadStatus(auth, row),
          })),
      ),
      locations: locations.filter(
        ({ id }) => auth.locationScope.all || auth.locationScope.ids.has(id),
      ),
      canReachEveryone: auth.locationScope.all,
    };
  },
});

async function requireEditable(
  ctx: Ctx,
  auth: FamilyAuth,
  announcementId: Id<"familyAnnouncements">,
) {
  const row = await ctx.db.get("familyAnnouncements", announcementId);
  if (!row || row.organizationId !== auth.organizationId) {
    throw new ConvexError("Nyheden blev ikke fundet");
  }
  if (!canEdit(auth, row)) throw new ConvexError("Du har ikke adgang til nyheden");
  return row;
}

/** Cancelling throws once the job has run or failed, which must not block the announcement. */
async function cancelNotification(ctx: MutationCtx, row: Doc<"familyAnnouncements">) {
  if (!row.notificationId) return;
  const job = await ctx.db.system.get("_scheduled_functions", row.notificationId);
  if (job?.state.kind === "pending") await ctx.scheduler.cancel(job._id);
}

/** Schedules the notification for when the announcement is shown, or cancels it. */
async function syncNotification(ctx: MutationCtx, id: Id<"familyAnnouncements">) {
  const row = await ctx.db.get("familyAnnouncements", id);
  if (!row || row.notifiedAt) return;
  await cancelNotification(ctx, row);
  await ctx.db.patch("familyAnnouncements", id, {
    notificationId: row.notify
      ? await ctx.scheduler.runAt(
          Math.max(row.publishAt, Date.now()),
          internal.family.push.announce,
          { announcementId: id },
        )
      : undefined,
  });
}

export const save = mutation({
  args: {
    announcementId: v.union(v.id("familyAnnouncements"), v.null()),
    ...announcementFields,
    requireAck: v.optional(v.boolean()),
  },
  returns: v.id("familyAnnouncements"),
  handler: async (ctx, { announcementId, ...args }) => {
    const auth = await requireFamily(ctx, "family.announce");
    if (args.locationIds === null) requireAllLocationAccess(auth);
    else {
      if (!args.locationIds.length || args.locationIds.length > 200) {
        throw new ConvexError("Vælg mindst én lokation");
      }
      for (const locationId of args.locationIds) {
        requireLocationAccess(auth, locationId);
        await requireOrganizationLocation(ctx, auth.organizationId, locationId);
      }
    }
    if (!args.slides.length || args.slides.length > MAX_SLIDES) {
      throw new ConvexError(`En nyhed skal have mellem 1 og ${MAX_SLIDES} sider`);
    }
    if (!Number.isFinite(args.publishAt)) throw new ConvexError("Vælg et tidspunkt");
    const data = {
      title: requireText(args.title, "Titel", 120),
      category: args.category,
      slides: args.slides.map((slide) => ({
        storageId: slide.storageId,
        text: requireText(slide.text, "Tekst", 1_500, !slide.storageId),
        // Screen readers need the text when the image stands alone.
        alt: requireText(
          slide.alt,
          "Billedbeskrivelse",
          200,
          Boolean(slide.storageId) && !slide.text.trim(),
        ),
      })),
      requireAck: true,
      notify: args.notify ?? false,
      publishAt: args.publishAt,
      locationIds: args.locationIds && [...new Set(args.locationIds)],
      updatedAt: Date.now(),
    };
    let id: Id<"familyAnnouncements">;
    if (announcementId) {
      id = (await requireEditable(ctx, auth, announcementId))._id;
      await ctx.db.patch("familyAnnouncements", id, data);
    } else {
      id = await ctx.db.insert("familyAnnouncements", {
        organizationId: auth.organizationId,
        ...data,
        createdByUserId: auth.userId,
        createdByName: auth.userName,
      });
    }
    await syncImages(
      ctx,
      auth.organizationId,
      id,
      data.slides.flatMap((slide) => slide.storageId ?? []),
    );
    await syncNotification(ctx, id);
    return id;
  },
});

export const remove = mutation({
  args: { announcementId: v.id("familyAnnouncements") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx, "family.announce");
    const row = await requireEditable(ctx, auth, args.announcementId);
    await syncImages(ctx, auth.organizationId, row._id, []);
    await cancelNotification(ctx, row);
    const reads = await ctx.db
      .query("familyAnnouncementReads")
      .withIndex("by_announcementId_and_userId", (q) => q.eq("announcementId", row._id))
      .take(1_000);
    for (const read of reads) await ctx.db.delete("familyAnnouncementReads", read._id);
    await ctx.db.delete("familyAnnouncements", row._id);
    return null;
  },
});

/** Who has read the announcement and who hasn't, among all users it reaches. */
export const readStatus = query({
  args: { announcementId: v.id("familyAnnouncements") },
  returns: v.array(v.object({ name: v.string(), readAt: v.union(v.number(), v.null()) })),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx);
    const row = await ctx.db.get("familyAnnouncements", args.announcementId);
    if (!row || row.organizationId !== auth.organizationId) {
      throw new ConvexError("Nyheden blev ikke fundet");
    }
    if (!canViewReadStatus(auth, row)) {
      throw new ConvexError("Du har ikke adgang til nyheden");
    }
    const { organizationId } = auth;
    const [employees, reads, members, roles, accesses] = await Promise.all([
      ctx.db
        .query("familyEmployees")
        .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
        .take(1_000),
      ctx.db
        .query("familyAnnouncementReads")
        .withIndex("by_announcementId_and_userId", (q) => q.eq("announcementId", row._id))
        .take(1_000),
      getMembers(ctx, organizationId),
      ctx.db
        .query("rolePermissions")
        .withIndex("by_organizationId_and_role", (q) => q.eq("organizationId", organizationId))
        .take(500),
      row.locationIds === null
        ? null
        : ctx.db
            .query("memberLocationAccess")
            .withIndex("by_organizationId_and_userId", (q) =>
              q.eq("organizationId", organizationId),
            )
            .take(1_000),
    ]);
    const readAt = new Map(reads.map((read) => [read.userId, read.at]));
    const configured = new Map(roles.map(({ role, permissions }) => [role, permissions]));
    const accessByUser = new Map((accesses ?? []).map((access) => [access.userId, access]));
    const employeeNames = new Map(
      employees.flatMap((employee) =>
        employee.status === "active" && employee.userId
          ? [[employee.userId, employee.name] as const]
          : [],
      ),
    );
    const operatorScopes = new Map<string, ReturnType<typeof resolveStoredLocationScope>>();
    async function loadScope(access: Doc<"memberLocationAccess"> | null) {
      const operatorId = access?.scope === "operator" ? access.operatorId : undefined;
      const known = operatorId && operatorScopes.get(operatorId);
      if (known) return await known;
      const scope = resolveStoredLocationScope(ctx, organizationId, access, null);
      if (operatorId) operatorScopes.set(operatorId, scope);
      return await scope;
    }

    const names = new Map<string, string>();
    for (const [userId, member] of members) {
      if (member.isKioskAccount) continue;
      if (!permissionsForRole(member.role, configured.get(member.role)).includes("family.use")) {
        continue;
      }
      if (row.locationIds !== null) {
        const scope = await loadScope(accessByUser.get(userId) ?? null);
        if (!scope.all && !row.locationIds.some((id) => scope.ids.has(id))) {
          continue;
        }
      }
      names.set(userId, employeeNames.get(userId) ?? member.name);
    }
    // Keep people who already marked it read even if their location access changed later.
    for (const userId of readAt.keys()) {
      if (names.has(userId)) continue;
      const name = employeeNames.get(userId) ?? members.get(userId)?.name;
      if (name) names.set(userId, name);
    }
    return [...names]
      .map(([userId, name]) => ({ name, readAt: readAt.get(userId) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name, "da"));
  },
});
