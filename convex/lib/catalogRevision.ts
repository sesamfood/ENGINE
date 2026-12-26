import type { MutationCtx, QueryCtx } from "../_generated/server";

export async function getCatalogRevision(
  ctx: QueryCtx,
  organizationId: string,
): Promise<number> {
  const row = await ctx.db
    .query("catalogRevisions")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .unique();
  return row?.revision ?? 0;
}

export async function bumpCatalogRevision(
  ctx: MutationCtx,
  organizationId: string,
): Promise<void> {
  const now = Date.now();
  const existing = await ctx.db
    .query("catalogRevisions")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .unique();
  if (existing) {
    await ctx.db.patch("catalogRevisions", existing._id, {
      revision: existing.revision + 1,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("catalogRevisions", {
      organizationId,
      revision: 1,
      updatedAt: now,
    });
  }
}
