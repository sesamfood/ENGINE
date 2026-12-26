import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import {
  claimStorageForOrganization,
  preserveStorageOwnership,
} from "../lib/storageOwnership";
import {
  MAX_MEDIA_NAME_LENGTH,
  mediaKind,
  mediaProblem,
  splitFileName,
} from "../../lib/mind/media";
import { requireMind, requireText, type MindAuth } from "./access";
import { requireEditor } from "./content";
import { mediaKindValidator } from "./schema";

const MAX_MEDIA = 500;

export const list = query({
  args: {},
  returns: v.object({
    items: v.array(
      v.object({
        id: v.id("mindMedia"),
        kind: mediaKindValidator,
        name: v.string(),
        format: v.optional(v.string()),
        url: v.union(v.string(), v.null()),
        uploadedAt: v.number(),
      }),
    ),
    canEdit: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireMind(ctx, "mind.content");
    const rows = await ctx.db
      .query("mindMedia")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .order("desc")
      .take(MAX_MEDIA);
    return {
      items: await Promise.all(
        rows.map(async (row) => ({
          id: row._id,
          kind: row.kind,
          name: row.name,
          format: row.format,
          url: await ctx.storage.getUrl(row.storageId),
          uploadedAt: row._creationTime,
        })),
      ),
      canEdit: auth.locationScope.all,
    };
  },
});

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
      .query("mindMedia")
      .withIndex("by_storageId", (q) => q.eq("storageId", args.storageId))
      .first();
    if (existing) throw new ConvexError("Filen er allerede tilføjet");
    const rows = await ctx.db
      .query("mindMedia")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .take(MAX_MEDIA);
    if (rows.length >= MAX_MEDIA) {
      throw new ConvexError(`Der kan højst være ${MAX_MEDIA} medier`);
    }
    const { name, format } = splitFileName(args.fileName);
    await ctx.db.insert("mindMedia", {
      organizationId: auth.organizationId,
      storageId: args.storageId,
      kind: mediaKind(type),
      name: requireText(name, "Navn", MAX_MEDIA_NAME_LENGTH),
      format,
    });
    return null;
  },
});

async function getOwnMedia(ctx: MutationCtx, auth: MindAuth, mediaId: Id<"mindMedia">) {
  const row = await ctx.db.get("mindMedia", mediaId);
  if (!row || row.organizationId !== auth.organizationId) {
    throw new ConvexError("Mediet blev ikke fundet");
  }
  return row;
}

export const rename = mutation({
  args: { mediaId: v.id("mindMedia"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnMedia(ctx, auth, args.mediaId);
    await ctx.db.patch("mindMedia", row._id, {
      name: requireText(args.name, "Navn", MAX_MEDIA_NAME_LENGTH),
    });
    return null;
  },
});

export const remove = mutation({
  args: { mediaId: v.id("mindMedia") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnMedia(ctx, auth, args.mediaId);
    await ctx.db.delete("mindMedia", row._id);
    await preserveStorageOwnership(ctx, auth.organizationId, row.storageId);
    return null;
  },
});
