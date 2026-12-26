import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { requireMind, type MindAuth } from "./access";
import { cleanModule, requireEditor } from "./content";
import { syncImages } from "./images";
import { imageUrls, loadProgram } from "./journey";
import { imageBlockValidator, linkBlockValidator, moduleStatusValidator } from "./schema";

const mediaBlockValidator = v.union(imageBlockValidator, linkBlockValidator);

type Block = Doc<"mindModules">["blocks"][number];
type MediaBlock = Infer<typeof mediaBlockValidator>;

// Links to another page in SESAM MIND are not media.
function isMedia(block: Block): block is MediaBlock {
  return block.type === "image" || (block.type === "link" && !block.url.startsWith("/"));
}

/** The images and external links in each training module, in the order of the plan. */
export const list = query({
  args: {},
  returns: v.object({
    groups: v.array(
      v.object({
        id: v.string(),
        title: v.union(v.string(), v.null()),
        modules: v.array(
          v.object({
            id: v.id("mindModules"),
            title: v.string(),
            summary: v.string(),
            status: moduleStatusValidator,
            media: v.array(
              v.union(
                imageBlockValidator.extend({ imageUrl: v.union(v.string(), v.null()) }),
                linkBlockValidator,
              ),
            ),
          }),
        ),
      }),
    ),
    canEdit: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireMind(ctx, "mind.content");
    const { stages, modules } = await loadProgram(ctx, auth.organizationId);
    const urls = new Map(
      (
        await imageUrls(
          ctx,
          [...modules.values()].flatMap(({ blocks }) =>
            blocks.flatMap((block) => (block.type === "image" ? [block.storageId] : [])),
          ),
        )
      ).map(({ storageId, url }) => [storageId, url]),
    );
    const planned = new Set(stages.flatMap((stage) => stage.moduleIds));
    const describe = (row: Doc<"mindModules">) => ({
      id: row._id,
      title: row.title,
      summary: row.summary,
      status: row.status,
      media: row.blocks
        .filter(isMedia)
        .map((block) =>
          block.type === "image"
            ? { ...block, imageUrl: urls.get(block.storageId) ?? null }
            : block,
        ),
    });
    return {
      groups: [
        ...stages.map((stage) => ({
          id: stage.id,
          title: stage.title,
          modules: stage.moduleIds.flatMap((id) => {
            const row = modules.get(id);
            return row ? [describe(row)] : [];
          }),
        })),
        {
          id: "unplanned",
          title: null,
          modules: [...modules.values()]
            .filter((row) => !planned.has(row._id))
            .map(describe)
            .sort((a, b) => a.title.localeCompare(b.title, "da")),
        },
      ].filter((group) => group.modules.length),
      canEdit: auth.locationScope.all,
    };
  },
});

async function getModule(ctx: MutationCtx, auth: MindAuth, moduleId: Id<"mindModules">) {
  const row = await ctx.db.get("mindModules", moduleId);
  if (!row || row.organizationId !== auth.organizationId) {
    throw new ConvexError("Modulet blev ikke fundet");
  }
  return row;
}

async function writeBlocks(
  ctx: MutationCtx,
  auth: MindAuth,
  row: Doc<"mindModules">,
  next: Block[],
) {
  const { title, summary, minutes, required, status } = row;
  const { blocks } = cleanModule({ title, summary, minutes, required, status, blocks: next });
  await ctx.db.patch("mindModules", row._id, {
    blocks,
    updatedAt: Date.now(),
    updatedByName: auth.userName,
  });
  await syncImages(
    ctx,
    auth.organizationId,
    row._id,
    blocks.flatMap((block) => (block.type === "image" ? [block.storageId] : [])),
  );
}

/** Replaces the block with the same id, or adds a new one at the end of the module. */
export const save = mutation({
  args: { moduleId: v.id("mindModules"), block: mediaBlockValidator, isNew: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { moduleId, block, isNew }) => {
    const auth = await requireEditor(ctx);
    const row = await getModule(ctx, auth, moduleId);
    if (!isMedia(block)) throw new ConvexError("Et link skal starte med https://");
    const current = row.blocks.find((item) => item.id === block.id);
    // Without this, saving an open dialog brings back what someone else deleted.
    if (isNew ? current : current?.type !== block.type) {
      throw new ConvexError("Modulet er ændret imens. Luk vinduet, og prøv igen");
    }
    await writeBlocks(
      ctx,
      auth,
      row,
      current
        ? row.blocks.map((item) => (item.id === block.id ? block : item))
        : [...row.blocks, block],
    );
    return null;
  },
});

export const remove = mutation({
  args: { moduleId: v.id("mindModules"), blockId: v.string() },
  returns: v.null(),
  handler: async (ctx, { moduleId, blockId }) => {
    const auth = await requireEditor(ctx);
    const row = await getModule(ctx, auth, moduleId);
    const next = row.blocks.filter((block) => block.id !== blockId || !isMedia(block));
    if (next.length === row.blocks.length) return null;
    if (row.status === "published" && !next.length) {
      throw new ConvexError(
        "Modulet er udgivet og har ikke andet indhold. Gør det til kladde under Onboardingplan først",
      );
    }
    await writeBlocks(ctx, auth, row, next);
    return null;
  },
});
