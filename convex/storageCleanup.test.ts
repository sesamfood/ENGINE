/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { preserveStorageOwnership } from "./lib/storageOwnership";

const modules = import.meta.glob("./**/*.ts");
const DAY = 24 * 3_600_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("oprydning tjekker kun nye uploads og fjernede referencer", async () => {
  vi.setSystemTime(Date.parse("2026-12-01T10:00:00.000Z"));
  const t = convexTest(schema, modules);
  const { orphan, kept, replaced } = await t.run(async (ctx) => {
    const orphan = await ctx.storage.store(new Blob(["a"]));
    const kept = await ctx.storage.store(new Blob(["b"]));
    const replaced = await ctx.storage.store(new Blob(["c"]));
    await ctx.db.insert("organizationAssets", { organizationId: "org-1", logoStorageId: kept });
    await ctx.db.insert("containers", {
      organizationId: "org-1",
      name: "Kasse",
      normalizedName: "kasse",
      imageStorageId: replaced,
      weightGrams: 0,
      status: "active",
      createdBy: "user-1",
      updatedAt: Date.now(),
    });
    return { orphan, kept, replaced };
  });

  vi.setSystemTime(Date.now() + 2 * DAY);
  await t.mutation(internal.storageCleanup.removeOrphans, { cursor: null });
  const firstPass = await t.run(async (ctx) => ({
    orphan: await ctx.db.system.get("_storage", orphan),
    kept: await ctx.db.system.get("_storage", kept),
    state: await ctx.db.query("storageCleanupState").first(),
  }));
  expect(firstPass.orphan).toBeNull();
  expect(firstPass.kept).not.toBeNull();
  expect(firstPass.state?.checkedThroughCreationTime).toBe(Date.now() - DAY);

  // The container drops its image after the watermark passed it.
  await t.run(async (ctx) => {
    const container = await ctx.db.query("containers").first();
    await preserveStorageOwnership(ctx, "org-1", replaced);
    await ctx.db.patch("containers", container!._id, { imageStorageId: undefined });
  });
  vi.setSystemTime(Date.now() + 2 * DAY);
  await t.mutation(internal.storageCleanup.removeOrphans, { cursor: null });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const secondPass = await t.run(async (ctx) => ({
    replaced: await ctx.db.system.get("_storage", replaced),
    kept: await ctx.db.system.get("_storage", kept),
    candidates: await ctx.db.query("storageCleanupCandidates").collect(),
  }));
  expect(secondPass.replaced).toBeNull();
  expect(secondPass.kept).not.toBeNull();
  expect(secondPass.candidates).toEqual([]);
});
