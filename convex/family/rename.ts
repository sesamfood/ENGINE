import { ConvexError, v, type Value } from "convex/values";
import { currentPermissionId } from "../../lib/auth-permissions";
import { currentSidebarItemId, normalizeSidebarOrder } from "../../lib/sidebar-navigation";
import { internal } from "../_generated/api";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import { getDatabaseAdapter } from "../auth";
import { storedFeatures } from "../lib/features";
import { decryptRecord, encryptRecord } from "./crypto";

// SESAM MIND became SESAM FAMILY. Convex cannot rename tables, so this moves the rows.
// Run once after the deploy: `npx convex run family/rename:run '{"dryRun": true}'`, then
// without dryRun. Each organization moves in one transaction, so it is never half moved, and
// the old rows go with it, so no second copy of staff data is left behind.

type Row = { _id: string; _creationTime: number } & Record<string, Value>;

// Rows are inserted in this order, so the ids they point to exist.
const movedTables = [
  { from: "mindSettings", to: "familySettings", index: "by_organizationId" },
  { from: "mindCourses", to: "familyCourses", index: "by_organizationId" },
  { from: "mindModules", to: "familyModules", index: "by_organizationId_and_courseId" },
  { from: "mindRecipes", to: "familyRecipes", index: "by_organizationId_and_productId" },
  { from: "mindPrograms", to: "familyPrograms", index: "by_organizationId" },
  { from: "mindAnnouncements", to: "familyAnnouncements", index: "by_organizationId_and_publishAt" },
  { from: "mindImages", to: "familyImages", index: "by_organizationId_and_ownerId" },
  { from: "mindMedia", to: "familyMedia", index: "by_organizationId" },
  { from: "mindEmployees", to: "familyEmployees", index: "by_organizationId" },
  {
    from: "mindRecords",
    to: "familyRecords",
    index: "by_organizationId_and_employeeId_and_group",
  },
  {
    from: "mindSignoffs",
    to: "familySignoffs",
    index: "by_organizationId_and_employeeId_and_moduleId",
  },
  { from: "mindAvatars", to: "familyAvatars", index: "by_organizationId_and_userId" },
  {
    from: "mindAnnouncementReads",
    to: "familyAnnouncementReads",
    index: "by_organizationId_and_userId",
  },
] as const;

const otherTables = [
  { from: "roles", index: "by_organizationId_and_key" },
  { from: "rolePermissions", index: "by_organizationId_and_role" },
  { from: "apiKeyPolicies", index: "by_organizationId_and_createdAt" },
  { from: "featureSettings", index: "by_organizationId" },
  { from: "organizationEntitlements", index: "by_organizationId" },
  { from: "sidebarSettings", index: "by_organizationId" },
] as const;

// Written by people, so the product's old name can be in it.
const contentTables = new Set<string>([
  "mindCourses",
  "mindModules",
  "mindRecipes",
  "mindPrograms",
  "mindAnnouncements",
]);

const OLD_ROLE = "mind-staff";
const NEW_ROLE = "family-staff";
const ID_PATTERN = /[0-9a-z]{31,37}/g;

const newName = (text: string) =>
  text.replaceAll("SESAM MIND", "SESAM FAMILY").replaceAll("Mind Camp", "Onboarding");

type AnyQuery = {
  withIndex(
    index: string,
    range: (q: {
      eq(field: string, value: string): unknown;
      gt(field: string, value: string): unknown;
    }) => unknown,
  ): { first(): Promise<Row | null>; collect(): Promise<Row[]> };
};

// The tables are looped over, so these reads cannot be typed per table.
const queryTable = (ctx: QueryCtx | MutationCtx, table: string) =>
  ctx.db.query(table as TableNames) as unknown as AnyQuery;

/** Stops SESAM FAMILY for an organization until its data has moved. */
export async function requireMoved(ctx: QueryCtx | MutationCtx, organizationId: string) {
  const rows = await Promise.all(
    movedTables.map(({ from, index }) =>
      queryTable(ctx, from)
        .withIndex(index, (q) => q.eq("organizationId", organizationId))
        .first(),
    ),
  );
  if (rows.some(Boolean)) {
    throw new ConvexError("SESAM FAMILY bliver opdateret lige nu. Prøv igen om lidt");
  }
}

function mapStrings(value: Value, map: (text: string) => string): Value {
  if (typeof value === "string") return map(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map));
  if (value !== null && typeof value === "object" && !(value instanceof ArrayBuffer)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, mapStrings(item as Value, map)]),
    );
  }
  return value;
}

/** A valid id that points at nothing. Sign-offs outlive the lessons they were given on. */
async function deletedId(ctx: MutationCtx, organizationId: string, oldId: string) {
  const base = { organizationId, updatedAt: 0, updatedByName: "" };
  if (ctx.db.normalizeId("mindModules", oldId)) {
    const id = await ctx.db.insert("familyModules", {
      ...base,
      title: "",
      summary: "",
      minutes: 0,
      required: false,
      status: "draft",
      blocks: [],
    });
    await ctx.db.delete("familyModules", id);
    return id;
  }
  if (ctx.db.normalizeId("mindPrograms", oldId)) {
    const id = await ctx.db.insert("familyPrograms", { ...base, stages: [] });
    await ctx.db.delete("familyPrograms", id);
    return id;
  }
  if (ctx.db.normalizeId("mindAnnouncements", oldId)) {
    const id = await ctx.db.insert("familyAnnouncements", {
      organizationId,
      title: "",
      category: "news",
      slides: [],
      requireAck: false,
      publishAt: 0,
      locationIds: null,
      createdByUserId: "",
      createdByName: "",
      updatedAt: 0,
    });
    await ctx.db.delete("familyAnnouncements", id);
    return id;
  }
  // Not an id from these tables.
  return null;
}

async function moveRows(ctx: MutationCtx, organizationId: string) {
  const tables = await Promise.all(
    movedTables.map(async (table) => ({
      ...table,
      rows: (
        await queryTable(ctx, table.from)
          .withIndex(table.index, (q) => q.eq("organizationId", organizationId))
          .collect()
      ).sort((a, b) => a._creationTime - b._creationTime),
    })),
  );
  const ids = new Map<string, string>();
  const known = new Set(tables.flatMap(({ rows }) => rows.map((row) => row._id)));
  const mentioned = new Set<string>();
  for (const { rows } of tables) {
    for (const row of rows) {
      mapStrings(row, (text) => {
        for (const id of text.match(ID_PATTERN) ?? []) mentioned.add(id);
        return text;
      });
    }
  }
  for (const id of mentioned) {
    if (known.has(id)) continue;
    const replacement = await deletedId(ctx, organizationId, id);
    if (replacement) ids.set(id, replacement);
  }
  const newIds = (text: string) => text.replace(ID_PATTERN, (id) => ids.get(id) ?? id);

  const db = ctx.db as unknown as {
    insert(table: string, value: object): Promise<string>;
    patch(table: string, id: string, value: object): Promise<void>;
    delete(table: string, id: string): Promise<void>;
  };
  const content: { table: string; id: string; old: Value; saved: string }[] = [];
  const counts: Record<string, number> = {};
  for (const { from, to, rows } of tables) {
    for (const { _id, _creationTime, ...old } of rows) {
      await db.delete(from, _id);
      // Avatars can also be made in ENGINE, so a newer one can be here already.
      if (from === "mindAvatars") {
        const newer = await ctx.db
          .query("familyAvatars")
          .withIndex("by_organizationId_and_userId", (q) =>
            q.eq("organizationId", organizationId).eq("userId", old.userId as string),
          )
          .unique();
        if (newer) continue;
      }
      const text = (value: string) => newIds(contentTables.has(from) ? newName(value) : value);
      const row = mapStrings(old, text) as Record<string, Value>;
      // Courses and lessons point at each other. The second pass below fills these in.
      if (from === "mindCourses") row.lessonIds = [];
      if (from === "mindMedia") row.uploadedAt = _creationTime;
      if (from === "mindRecords") {
        const { employeeId, group, payload } = old as unknown as Doc<"mindRecords">;
        // The ciphertext is tied to the employee's id.
        row.payload = await encryptRecord(
          { organizationId, employeeId: row.employeeId as Id<"familyEmployees">, group },
          await decryptRecord({ organizationId, employeeId, group }, payload),
        );
      }
      const id = await db.insert(to, row);
      ids.set(_id, id);
      counts[to] = (counts[to] ?? 0) + 1;
      if (contentTables.has(from)) {
        content.push({ table: to, id, old, saved: JSON.stringify(row) });
      }
    }
  }
  // Text can link to rows that were inserted later.
  for (const { table, id, old, saved } of content) {
    const row = mapStrings(old, (text) => newIds(newName(text)));
    if (JSON.stringify(row) !== saved) await db.patch(table, id, row as object);
  }
  return { ids, counts };
}

async function renameAccess(ctx: MutationCtx, organizationId: string) {
  const permissions = await ctx.db
    .query("rolePermissions")
    .withIndex("by_organizationId_and_role", (q) => q.eq("organizationId", organizationId))
    .collect();
  const policies = await ctx.db
    .query("apiKeyPolicies")
    .withIndex("by_organizationId_and_createdAt", (q) => q.eq("organizationId", organizationId))
    .collect();
  const current = (row: { role: string; permissions: string[] }) => ({
    role: row.role === OLD_ROLE ? NEW_ROLE : row.role,
    permissions: [...new Set(row.permissions.map(currentPermissionId))],
  });
  const isOld = (row: { role: string; permissions: string[] }) =>
    row.role === OLD_ROLE || row.permissions.some((id) => currentPermissionId(id) !== id);
  for (const row of permissions.filter(isOld)) {
    await ctx.db.patch("rolePermissions", row._id, current(row));
  }
  for (const row of policies.filter(isOld)) {
    await ctx.db.patch("apiKeyPolicies", row._id, current(row));
  }

  const role = await ctx.db
    .query("roles")
    .withIndex("by_organizationId_and_key", (q) =>
      q.eq("organizationId", organizationId).eq("key", OLD_ROLE),
    )
    .unique();
  if (role) {
    await ctx.db.patch("roles", role._id, { key: NEW_ROLE, name: newName(role.name) });
  }
  for (const model of ["organizationRole", "member", "invitation"] as const) {
    await getDatabaseAdapter(ctx).updateMany({
      model,
      where: [
        { field: "organizationId", value: organizationId },
        { field: "role", value: OLD_ROLE },
      ],
      update: { role: NEW_ROLE },
    });
  }
}

async function renameSettings(ctx: MutationCtx, organizationId: string) {
  const [settings, entitlements, sidebar] = await Promise.all([
    ctx.db
      .query("featureSettings")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique(),
    ctx.db
      .query("organizationEntitlements")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique(),
    ctx.db
      .query("sidebarSettings")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique(),
  ]);
  if (settings?.disabledFeatures.includes("mind")) {
    await ctx.db.patch("featureSettings", settings._id, {
      disabledFeatures: storedFeatures(settings.disabledFeatures),
    });
  }
  if (entitlements?.features.includes("mind")) {
    await ctx.db.patch("organizationEntitlements", entitlements._id, {
      features: storedFeatures(entitlements.features),
    });
  }
  if (sidebar?.itemOrder.includes("mind") || sidebar?.hiddenItems?.includes("mind")) {
    await ctx.db.patch("sidebarSettings", sidebar._id, {
      itemOrder: normalizeSidebarOrder(sidebar.itemOrder),
      ...(sidebar.hiddenItems && {
        hiddenItems: sidebar.hiddenItems.map(currentSidebarItemId) as typeof sidebar.hiddenItems,
      }),
    });
  }
}

async function renameAuditLog(
  ctx: MutationCtx,
  organizationId: string,
  ids: ReadonlyMap<string, string>,
) {
  const rows = await ctx.db
    .query("auditLog")
    .withIndex("by_organizationId_and_entityTable_and_entityId", (q) =>
      q.eq("organizationId", organizationId).eq("entityTable", "mindEmployees"),
    )
    .collect();
  for (const row of rows) {
    await ctx.db.patch("auditLog", row._id, {
      action: row.action.replace(/^mind\./, "family."),
      entityTable: "familyEmployees",
      entityId: ids.get(row.entityId) ?? row.entityId,
    });
  }
  return rows.length;
}

const runArgs = { dryRun: v.optional(v.boolean()) };
const countsValidator = v.record(v.string(), v.number());

export const nextOrganization = internalQuery({
  args: { after: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const rows = await Promise.all(
      [...movedTables, ...otherTables].map(({ from, index }) =>
        queryTable(ctx, from)
          .withIndex(index, (q) => q.gt("organizationId", args.after))
          .first(),
      ),
    );
    return rows.map((row) => row?.organizationId as string).filter(Boolean).sort()[0] ?? null;
  },
});

export const moveOrganization = internalMutation({
  args: { organizationId: v.string(), ...runArgs },
  returns: countsValidator,
  handler: async (ctx, { organizationId, dryRun }) => {
    const { ids, counts } = await moveRows(ctx, organizationId);
    await renameAccess(ctx, organizationId);
    await renameSettings(ctx, organizationId);
    const auditRows = await renameAuditLog(ctx, organizationId, ids);
    if (auditRows) counts.auditLog = auditRows;
    // Rolls everything back.
    if (dryRun) throw new ConvexError({ dryRun: counts });
    return counts;
  },
});

/** Plans and add-ons are shared by all organizations. */
export const renamePlanFeatures = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const plan of await ctx.db.query("plans").collect()) {
      if (!plan.features.includes("mind")) continue;
      await ctx.db.patch("plans", plan._id, { features: storedFeatures(plan.features) });
    }
    for (const addOn of await ctx.db.query("addOns").collect()) {
      if (!addOn.features.includes("mind")) continue;
      await ctx.db.patch("addOns", addOn._id, { features: storedFeatures(addOn.features) });
    }
    return null;
  },
});

export const run = internalAction({
  args: runArgs,
  returns: v.record(v.string(), countsValidator),
  handler: async (ctx, { dryRun }) => {
    const moved: Record<string, Record<string, number>> = {};
    let organizationId: string | null = "";
    while (
      (organizationId = await ctx.runQuery(internal.family.rename.nextOrganization, {
        after: organizationId,
      }))
    ) {
      try {
        moved[organizationId] = await ctx.runMutation(internal.family.rename.moveOrganization, {
          organizationId,
          dryRun,
        });
      } catch (error) {
        const data = error instanceof ConvexError ? error.data : null;
        if (!dryRun || !data?.dryRun) throw error;
        moved[organizationId] = data.dryRun;
      }
    }
    if (!dryRun) await ctx.runMutation(internal.family.rename.renamePlanFeatures, {});
    return moved;
  },
});
