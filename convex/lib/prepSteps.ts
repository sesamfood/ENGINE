import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { claimVideo, preserveStorageOwnership } from "./storageOwnership";

const MAX_STEPS = 50;
// Also fits a prepMethod shown as the first step.
const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_MINUTES = 24 * 60;

export const prepStepInputValidator = v.object({
  description: v.string(),
  // Minutes for a whole batch.
  minutes: v.union(v.number(), v.null()),
  videoStorageId: v.union(v.id("_storage"), v.null()),
});

export const prepStepValidator = prepStepInputValidator.extend({
  videoUrl: v.union(v.string(), v.null()),
});

async function storedSteps(
  ctx: QueryCtx,
  product: Pick<Doc<"products">, "_id" | "organizationId">,
) {
  return await ctx.db
    .query("productPrepSteps")
    .withIndex("by_organizationId_and_productId", (q) =>
      q
        .eq("organizationId", product.organizationId)
        .eq("productId", product._id),
    )
    .take(MAX_STEPS);
}

// A product without steps shows its older prepMethod text as the only step.
export async function loadPrepSteps(
  ctx: QueryCtx,
  product: Doc<"products">,
): Promise<Infer<typeof prepStepValidator>[]> {
  const rows = await storedSteps(ctx, product);
  if (!rows.length) {
    return product.prepMethod
      ? [
          {
            description: product.prepMethod,
            minutes: null,
            videoStorageId: null,
            videoUrl: null,
          },
        ]
      : [];
  }
  return await Promise.all(
    rows.map(async (row) => ({
      description: row.description,
      minutes: row.minutes ?? null,
      videoStorageId: row.videoStorageId ?? null,
      videoUrl: row.videoStorageId
        ? await ctx.storage.getUrl(row.videoStorageId)
        : null,
    })),
  );
}

// Replaces the steps and the older prepMethod text they were loaded from.
export async function replacePrepSteps(
  ctx: MutationCtx,
  product: Pick<Doc<"products">, "_id" | "organizationId">,
  input: Infer<typeof prepStepInputValidator>[],
) {
  if (input.length > MAX_STEPS) {
    throw new ConvexError(`Et produkt må højst have ${MAX_STEPS} trin`);
  }
  const steps = input.map((step) => ({
    ...step,
    description: step.description.trim(),
  }));
  for (const { description, minutes, videoStorageId } of steps) {
    if (!description && !videoStorageId) {
      throw new ConvexError("Skriv en beskrivelse eller tilføj en video til hvert trin");
    }
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      throw new ConvexError(
        `Beskrivelsen af et trin må højst være ${MAX_DESCRIPTION_LENGTH} tegn`,
      );
    }
    if (
      minutes !== null &&
      !(Number.isInteger(minutes) && minutes > 0 && minutes <= MAX_MINUTES)
    ) {
      throw new ConvexError(
        `Tiden skal være et helt antal minutter fra 1 til ${MAX_MINUTES}`,
      );
    }
  }
  const videoIds = new Set<Id<"_storage">>(
    steps.flatMap((step) => step.videoStorageId ?? []),
  );
  for (const videoId of videoIds) {
    await claimVideo(ctx, product.organizationId, videoId);
  }
  await deletePrepSteps(ctx, product, videoIds);
  for (const { description, minutes, videoStorageId } of steps) {
    await ctx.db.insert("productPrepSteps", {
      organizationId: product.organizationId,
      productId: product._id,
      description,
      ...(minutes !== null ? { minutes } : {}),
      ...(videoStorageId ? { videoStorageId } : {}),
    });
  }
  await ctx.db.patch("products", product._id, { prepMethod: undefined });
}

export async function deletePrepSteps(
  ctx: MutationCtx,
  product: Pick<Doc<"products">, "_id" | "organizationId">,
  keptVideoIds: ReadonlySet<Id<"_storage">> = new Set(),
) {
  for (const row of await storedSteps(ctx, product)) {
    if (row.videoStorageId && !keptVideoIds.has(row.videoStorageId)) {
      await preserveStorageOwnership(
        ctx,
        product.organizationId,
        row.videoStorageId,
      );
    }
    await ctx.db.delete("productPrepSteps", row._id);
  }
}
