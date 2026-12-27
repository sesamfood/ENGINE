import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, type MutationCtx } from "../_generated/server";
import {
  claimStorageForOrganization,
  claimVideo,
  preserveStorageOwnership,
} from "../lib/storageOwnership";
import { requireMind } from "./access";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const generateUploadUrl = mutation({
  args: { for: v.union(v.literal("module"), v.literal("announcement")) },
  returns: v.string(),
  handler: async (ctx, args) => {
    await requireMind(ctx, args.for === "module" ? "mind.content" : "mind.announce");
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
    .query("mindImages")
    .withIndex("by_organizationId_and_ownerId", (q) =>
      q.eq("organizationId", organizationId).eq("ownerId", ownerId),
    )
    .take(200);
  const known = new Set(rows.map((row) => row.storageId));
  for (const storageId of wanted) {
    if (known.has(storageId)) continue;
    if (videos.has(storageId)) {
      await claimVideo(ctx, organizationId, storageId);
      await ctx.db.insert("mindImages", { organizationId, ownerId, storageId });
      continue;
    }
    // Claimed first, so another organization's file is rejected before it is inspected.
    await claimStorageForOrganization(ctx, organizationId, storageId);
    const file = await ctx.db.system.get("_storage", storageId);
    if (!file || !IMAGE_TYPES.includes(file.contentType ?? "")) {
      throw new ConvexError("Brug et billede i JPEG, PNG, WebP eller AVIF");
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new ConvexError("Billedet må højst fylde 10 MB");
    }
    await ctx.db.insert("mindImages", { organizationId, ownerId, storageId });
  }
  for (const row of rows) {
    if (wanted.has(row.storageId)) continue;
    await ctx.db.delete("mindImages", row._id);
    await preserveStorageOwnership(ctx, organizationId, row.storageId);
  }
}
