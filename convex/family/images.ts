import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, type MutationCtx } from "../_generated/server";
import {
  claimStorageForOrganization,
  claimVideo,
  preserveStorageOwnership,
} from "../lib/storageOwnership";
import { lessonMediaProblem } from "../../lib/family/media";
import { requireFamily } from "./access";

export const generateUploadUrl = mutation({
  args: { for: v.union(v.literal("module"), v.literal("announcement")) },
  returns: v.string(),
  handler: async (ctx, args) => {
    await requireFamily(ctx, args.for === "module" ? "family.content" : "family.announce");
    return await ctx.storage.generateUploadUrl();
  },
});

/** Keeps one row per file on a module or announcement, and releases removed ones. */
export async function syncImages(
  ctx: MutationCtx,
  organizationId: string,
  ownerId: string,
  imageIds: Id<"_storage">[],
  videoIds: Id<"_storage">[] = [],
) {
  const videos = new Set(videoIds);
  const wanted = new Set([...imageIds, ...videoIds]);
  const rows = await ctx.db
    .query("familyImages")
    .withIndex("by_organizationId_and_ownerId", (q) =>
      q.eq("organizationId", organizationId).eq("ownerId", ownerId),
    )
    .take(200);
  const known = new Set(rows.map((row) => row.storageId));
  for (const storageId of wanted) {
    if (known.has(storageId)) continue;
    if (videos.has(storageId)) {
      await claimVideo(ctx, organizationId, storageId);
      await ctx.db.insert("familyImages", { organizationId, ownerId, storageId });
      continue;
    }
    // Claimed first, so another organization's file is rejected before it is inspected.
    await claimStorageForOrganization(ctx, organizationId, storageId);
    const file = await ctx.db.system.get("_storage", storageId);
    const problem = lessonMediaProblem("image", {
      type: file?.contentType ?? "",
      size: file?.size ?? 0,
    });
    if (problem) throw new ConvexError(problem);
    await ctx.db.insert("familyImages", { organizationId, ownerId, storageId });
  }
  for (const row of rows) {
    if (wanted.has(row.storageId)) continue;
    await ctx.db.delete("familyImages", row._id);
    await preserveStorageOwnership(ctx, organizationId, row.storageId);
  }
}
