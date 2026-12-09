import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { getStorageReferences } from "./lib/storageOwnership";

const PAGE_SIZE = 50;
const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

async function deleteStorageOwner(ctx: MutationCtx, storageId: Id<"_storage">) {
  const owner = await ctx.db
    .query("storageOwners")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .unique();
  if (owner) await ctx.db.delete("storageOwners", owner._id);
}

async function deleteIfOrphaned(ctx: MutationCtx, storageId: Id<"_storage">) {
  const references = await getStorageReferences(ctx, storageId);
  if (references.some((rows) => rows.length > 0)) return false;
  await ctx.storage.delete(storageId);
  await deleteStorageOwner(ctx, storageId);
  return true;
}

export const removeOrphans = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    cutoff: v.optional(v.number()),
    phase: v.optional(v.union(v.literal("candidates"), v.literal("uploads"))),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const cutoff = args.cutoff ?? Date.now() - ORPHAN_GRACE_MS;
    const phase = args.phase ?? "candidates";

    if (phase === "candidates") {
      const candidates = await ctx.db
        .query("storageCleanupCandidates")
        .withIndex("by_queuedAt", (q) => q.lte("queuedAt", cutoff))
        .take(PAGE_SIZE);

      for (const candidate of candidates) {
        const exists = await ctx.db.system.get("_storage", candidate.storageId);
        if (exists) {
          await deleteIfOrphaned(ctx, candidate.storageId);
        } else {
          await deleteStorageOwner(ctx, candidate.storageId);
        }
        await ctx.db.delete("storageCleanupCandidates", candidate._id);
      }

      if (candidates.length === PAGE_SIZE) {
        await ctx.scheduler.runAfter(0, internal.storageCleanup.removeOrphans, {
          cursor: null,
          cutoff,
          phase: "candidates",
        });
        return null;
      }
      if (candidates.length > 0) {
        await ctx.scheduler.runAfter(0, internal.storageCleanup.removeOrphans, {
          cursor: null,
          cutoff,
          phase: "uploads",
        });
        return null;
      }
    }

    const state = await ctx.db.query("storageCleanupState").first();
    const since = state?.checkedThroughCreationTime ?? -1;
    if (since >= cutoff) return null;

    const page = await ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) =>
        since >= 0
          ? q.gt("_creationTime", since).lte("_creationTime", cutoff)
          : q.lte("_creationTime", cutoff),
      )
      .order("asc")
      .paginate({ cursor: args.cursor, numItems: PAGE_SIZE });

    for (const file of page.page) {
      if (await deleteIfOrphaned(ctx, file._id)) {
        const candidate = await ctx.db
          .query("storageCleanupCandidates")
          .withIndex("by_storageId", (q) => q.eq("storageId", file._id))
          .unique();
        if (candidate) {
          await ctx.db.delete("storageCleanupCandidates", candidate._id);
        }
      }
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.storageCleanup.removeOrphans, {
        cursor: page.continueCursor,
        cutoff,
        phase: "uploads",
      });
    } else {
      const now = Date.now();
      if (state) {
        if (cutoff > state.checkedThroughCreationTime) {
          await ctx.db.patch("storageCleanupState", state._id, {
            checkedThroughCreationTime: cutoff,
            updatedAt: now,
          });
        }
      } else {
        await ctx.db.insert("storageCleanupState", {
          checkedThroughCreationTime: cutoff,
          updatedAt: now,
        });
      }
    }
    return null;
  },
});
