import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import {
  claimStorageForOrganization,
  preserveStorageOwnership,
} from "../lib/storageOwnership";
import {
  lessonMediaProblem,
  MAX_MEDIA_NAME_LENGTH,
  mediaKind,
  mediaProblem,
  splitFileName,
} from "../../lib/family/media";
import { requireFamily, requireText, type FamilyAuth } from "./access";
import { requireEditor } from "./content";
import { mediaKindValidator } from "./schema";

const MAX_MEDIA = 500;

export const list = query({
  args: {},
  returns: v.object({
    items: v.array(
      v.object({
        id: v.id("familyMedia"),
        storageId: v.id("_storage"),
        kind: mediaKindValidator,
        name: v.string(),
        format: v.optional(v.string()),
        url: v.union(v.string(), v.null()),
        uploadedAt: v.number(),
        // Why a lesson or recipe cannot show the image or video.
        lessonProblem: v.optional(v.string()),
      }),
    ),
    canEdit: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx, "family.content");
    const rows = await ctx.db
      .query("familyMedia")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .order("desc")
      .take(MAX_MEDIA);
    return {
      items: await Promise.all(
        rows.map(async (row) => ({
          id: row._id,
          storageId: row.storageId,
          kind: row.kind,
          name: row.name,
          format: row.format,
          url: await ctx.storage.getUrl(row.storageId),
          uploadedAt: row.uploadedAt ?? row._creationTime,
          lessonProblem: await loadLessonProblem(ctx, row),
        })),
      ),
      canEdit: auth.locationScope.all,
    };
  },
});

async function loadLessonProblem(ctx: QueryCtx, { kind, storageId }: Doc<"familyMedia">) {
  if (kind !== "image" && kind !== "video") return undefined;
  const file = await ctx.db.system.get("_storage", storageId);
  if (!file) return undefined;
  return lessonMediaProblem(kind, { type: file.contentType ?? "", size: file.size }) ?? undefined;
}

export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await requireEditor(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const add = mutation({
  args: { storageId: v.id("_storage"), fileName: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    // Claimed first, so another organization's file is rejected before it is inspected.
    await claimStorageForOrganization(ctx, auth.organizationId, args.storageId);
    const file = await ctx.db.system.get("_storage", args.storageId);
    if (!file) throw new ConvexError("Uploaden blev ikke fundet");
    const type = file.contentType ?? "";
    const problem = mediaProblem({ type, size: file.size });
    if (problem) throw new ConvexError(problem);
    const existing = await ctx.db
      .query("familyMedia")
      .withIndex("by_storageId", (q) => q.eq("storageId", args.storageId))
      .first();
    if (existing) throw new ConvexError("Filen er allerede tilføjet");
    const rows = await ctx.db
      .query("familyMedia")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .take(MAX_MEDIA);
    if (rows.length >= MAX_MEDIA) {
      throw new ConvexError(`Der kan højst være ${MAX_MEDIA} medier`);
    }
    const { name, format } = splitFileName(args.fileName);
    await ctx.db.insert("familyMedia", {
      organizationId: auth.organizationId,
      storageId: args.storageId,
      kind: mediaKind(type),
      name: requireText(name, "Navn", MAX_MEDIA_NAME_LENGTH),
      format,
    });
    return null;
  },
});

async function getOwnMedia(ctx: MutationCtx, auth: FamilyAuth, mediaId: Id<"familyMedia">) {
  const row = await ctx.db.get("familyMedia", mediaId);
  if (!row || row.organizationId !== auth.organizationId) {
    throw new ConvexError("Mediet blev ikke fundet");
  }
  return row;
}

export const rename = mutation({
  args: { mediaId: v.id("familyMedia"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnMedia(ctx, auth, args.mediaId);
    await ctx.db.patch("familyMedia", row._id, {
      name: requireText(args.name, "Navn", MAX_MEDIA_NAME_LENGTH),
    });
    return null;
  },
});

export const remove = mutation({
  args: { mediaId: v.id("familyMedia") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnMedia(ctx, auth, args.mediaId);
    await ctx.db.delete("familyMedia", row._id);
    await preserveStorageOwnership(ctx, auth.organizationId, row.storageId);
    return null;
  },
});
