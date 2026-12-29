import { ConvexError } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { MAX_FOOD_SAFETY_VIDEO_BYTES } from "../../lib/food-safety-video";

export async function getStorageReferences(
  ctx: QueryCtx | MutationCtx,
  storageId: Id<"_storage">,
) {
  return await Promise.all([
    ctx.db.query("expenses")
      .withIndex("by_attachment_storageId", (q) => q.eq("attachment.storageId", storageId))
      .take(2),
    ctx.db.query("invoices")
      .withIndex("by_receiptStorageId", (q) => q.eq("receiptStorageId", storageId))
      .take(2),
    ctx.db.query("organizationAssets")
      .withIndex("by_logoStorageId", (q) => q.eq("logoStorageId", storageId))
      .take(2),
    ctx.db.query("organizationAssets")
      .withIndex("by_wideLogoStorageId", (q) => q.eq("wideLogoStorageId", storageId))
      .take(2),
    ctx.db.query("products")
      .withIndex("by_imageStorageId", (q) => q.eq("imageStorageId", storageId))
      .take(2),
    ctx.db.query("containers")
      .withIndex("by_imageStorageId", (q) => q.eq("imageStorageId", storageId))
      .take(2),
    ctx.db.query("badDeliveryAttachments")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(2),
    ctx.db.query("foodSafetyAttachments")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(2),
    // Check photos always have an owner row; one version reference keeps them alive.
    ctx.db.query("foodSafetyTemplateVersions")
      .withIndex("by_imageStorageId", (q) => q.eq("imageStorageId", storageId))
      .take(1),
    ctx.db.query("foodSafetyTemplateVersions")
      .withIndex("by_videoStorageId", (q) => q.eq("videoStorageId", storageId))
      .take(1),
    // The same video can be on more than one step.
    ctx.db.query("productPrepSteps")
      .withIndex("by_videoStorageId", (q) => q.eq("videoStorageId", storageId))
      .take(1),
    ctx.db.query("feedbackSubmissions")
      .withIndex("by_screenshotStorageId", (q) => q.eq("screenshotStorageId", storageId))
      .take(2),
    ctx.db.query("transfers")
      .withIndex("by_deliveryNoteStorageId", (q) => q.eq("deliveryNoteStorageId", storageId))
      .take(2),
    ctx.db.query("manualGoodsReceipts")
      .withIndex("by_deliveryNoteStorageId", (q) => q.eq("deliveryNoteStorageId", storageId))
      .take(2),
    ctx.db.query("orders")
      .withIndex("by_receiptStorageId", (q) => q.eq("receiptStorageId", storageId))
      .take(2),
    ctx.db.query("screenMedia")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(2),
    ctx.db.query("familyImages")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(1),
    ctx.db.query("familyMedia")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(2),
    // Keeps files alive until family/rename.ts has moved their rows.
    ctx.db.query("mindImages")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(1),
    ctx.db.query("mindMedia")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(2),
  ]);
}

export async function claimStorageForOrganization(
  ctx: MutationCtx,
  organizationId: string,
  storageId: Id<"_storage">,
) {
  const [owner, references] = await Promise.all([
    ctx.db.query("storageOwners")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .unique(),
    getStorageReferences(ctx, storageId),
  ]);
  // Legacy files have no owner row. Check every feature before the first claim.
  if (
    (owner && owner.organizationId !== organizationId) ||
    references.some((rows) =>
      rows.length > 1 || rows.some((row) => row.organizationId !== organizationId),
    )
  ) {
    throw new ConvexError("Filen blev ikke fundet");
  }
  if (!owner) {
    await ctx.db.insert("storageOwners", { organizationId, storageId });
  }
}

// Checks an uploaded instruction video and claims it for the organization.
export async function claimVideo(
  ctx: MutationCtx,
  organizationId: string,
  storageId: Id<"_storage">,
) {
  const file = await ctx.db.system.get("_storage", storageId);
  if (
    !file?.contentType?.startsWith("video/") ||
    file.size > MAX_FOOD_SAFETY_VIDEO_BYTES
  ) {
    throw new ConvexError("Brug en video på højst 200 MB");
  }
  await claimStorageForOrganization(ctx, organizationId, storageId);
}

// Files whose last reference was just removed; weekly cleanup rechecks them.
async function enqueueStorageCleanupCandidate(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
) {
  const now = Date.now();
  const existing = await ctx.db
    .query("storageCleanupCandidates")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .unique();
  if (existing) {
    await ctx.db.patch("storageCleanupCandidates", existing._id, {
      queuedAt: now,
    });
  } else {
    await ctx.db.insert("storageCleanupCandidates", {
      storageId,
      queuedAt: now,
    });
  }
}

export async function preserveStorageOwnership(
  ctx: MutationCtx,
  organizationId: string,
  storageId: Id<"_storage"> | undefined,
) {
  if (storageId && await ctx.db.system.get("_storage", storageId)) {
    await claimStorageForOrganization(ctx, organizationId, storageId);
    await enqueueStorageCleanupCandidate(ctx, storageId);
  }
}
