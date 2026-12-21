import { isIntegrationEnabled } from "../state";
import { v, type Infer } from "convex/values";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "../../_generated/server";
import {
  parseEmployees,
  parsePayPeriod,
  parseRoles,
  parseShiftPay,
  parseShifts,
  requestWorkfeed,
  workfeedErrorMessage,
  type WorkfeedSettings,
} from "./lib/api";
import { payPeriodValidator, plannedPayDayValidator } from "./schema";
import { dateKey } from "../../../lib/date";
import {
  dashboardSummaryTimeZone,
  reconcileDashboardSummaryContributions,
  scheduledShiftSummaryContribution,
} from "../../lib/dashboardSummaries";

const DAY_MS = 24 * 60 * 60 * 1_000;
const HISTORY_MS = 30 * DAY_MS;
const FORECAST_MS = 60 * DAY_MS;
const CHUNK_MS = 7 * DAY_MS;
const STUCK_MS = 30 * 60 * 1_000;
const MAX_LOCATIONS = 200;
const MAX_ROLES = 1_000;
const MAX_SHIFTS_PER_CHUNK = 5_000;
const EMPLOYEE_BATCH_SIZE = 25;
const SHIFT_BATCH_SIZE = 100;

const settingsValidator = v.object({
  apiKey: v.string(),
  companyId: v.string(),
  enabled: v.boolean(),
});

const locationMappingValidator = v.object({
  locationId: v.id("locations"),
  departmentId: v.string(),
});

const employeeSyncContextValidator = v.union(
  v.object({
    settings: settingsValidator,
    locations: v.array(locationMappingValidator),
  }),
  v.null(),
);

const shiftSyncContextValidator = v.union(
  v.object({
    settings: settingsValidator,
    locations: v.array(locationMappingValidator),
    roles: v.array(
      v.object({
        externalRoleId: v.string(),
        externalDepartmentId: v.string(),
        name: v.string(),
        active: v.boolean(),
      }),
    ),
  }),
  v.null(),
);

const shiftRunStateValidator = v.union(
  v.object({
    runToken: v.union(v.string(), v.null()),
    lastEmployeeCompanyId: v.union(v.string(), v.null()),
    shiftChunkHashes: v.array(v.string()),
    summaryTimeZone: v.string(),
  }),
  v.null(),
);

type EmployeeSyncContext = {
  settings: WorkfeedSettings;
  locations: Array<{
    locationId: Id<"locations">;
    departmentId: string;
  }>;
};

type ShiftSyncContext = EmployeeSyncContext & {
  roles: Array<{
    externalRoleId: string;
    externalDepartmentId: string;
    name: string;
    active: boolean;
  }>;
};

type ShiftRunState = {
  runToken: string | null;
  lastEmployeeCompanyId: string | null;
  shiftChunkHashes: string[];
  summaryTimeZone: string;
};

type StoredShift = {
  id: string;
  employeeId: Id<"employees">;
  locationId: Id<"locations">;
  externalDepartmentId: string;
  startsAt: number;
  endsAt: number;
  roleName: string | null;
};

type ShiftChunkCompletion = {
  organizationId: string;
  companyId: string;
  runToken: string;
  windowStart: number;
  windowEnd: number;
  from: number;
  to: number;
  sourceHash?: string;
};

function runToken(kind: "employees" | "shifts", now: number) {
  return `${kind}:${now}`;
}

// Chunk boundaries sit on fixed 7-day epochs so a chunk keeps its start, and
// its cached hash, across daily runs.
export function shiftWindow(now: number) {
  const anchor = Math.floor(now / DAY_MS) * DAY_MS;
  const windowStart =
    Math.floor((anchor - HISTORY_MS) / CHUNK_MS) * CHUNK_MS;
  const windowEnd =
    Math.ceil((anchor + FORECAST_MS + DAY_MS) / CHUNK_MS) * CHUNK_MS;
  return {
    windowStart,
    windowEnd,
    chunkCount: (windowEnd - windowStart) / CHUNK_MS,
  };
}

// Hash entries are stored as `${chunkStart}:${hash}`.
export function shiftChunkHashEntry(from: number, sourceHash: string) {
  return `${from}:${sourceHash}`;
}

async function hashShiftSnapshot(
  version: number,
  serializedShifts: string[],
  companyId: string,
  summaryTimeZone: string,
) {
  const value = JSON.stringify([
    version,
    summaryTimeZone,
    companyId,
    serializedShifts,
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `v${version}:${hex}`;
}

async function shiftProviderHash(
  shifts: ReturnType<typeof parseShifts>,
  companyId: string,
  summaryTimeZone: string,
) {
  const serializedShifts = shifts
    .map((shift) =>
      JSON.stringify([
        shift.id,
        shift.employeeId,
        shift.departmentId,
        shift.roleId,
        shift.start,
        shift.end,
      ]),
    )
    .sort();
  return hashShiftSnapshot(1, serializedShifts, companyId, summaryTimeZone);
}

async function shiftSourceHash(
  shifts: StoredShift[],
  companyId: string,
  summaryTimeZone: string,
) {
  const serializedShifts = shifts
    .map((shift) =>
      JSON.stringify([
        shift.id,
        shift.employeeId,
        shift.locationId,
        shift.externalDepartmentId,
        shift.startsAt,
        shift.endsAt,
        shift.roleName,
      ]),
    )
    .sort();
  return hashShiftSnapshot(2, serializedShifts, companyId, summaryTimeZone);
}

async function finishShiftChunk(
  ctx: MutationCtx,
  status: Doc<"workfeedSyncStatus">,
  args: ShiftChunkCompletion,
) {
  const pendingShiftChunks = Math.max(0, (status.pendingShiftChunks ?? 1) - 1);
  // Drops legacy index-based entries and chunks that left the window.
  const hashPatch =
    args.sourceHash !== undefined
      ? {
          shiftChunkHashes: [
            ...(status.shiftChunkHashes ?? []).filter((entry) => {
              const from = Number(entry.slice(0, entry.indexOf(":")));
              return (
                from >= args.windowStart &&
                from < args.windowEnd &&
                from !== args.from
              );
            }),
            shiftChunkHashEntry(args.from, args.sourceHash),
          ],
        }
      : {};
  const nextFrom = args.to;
  const now = Date.now();
  if (nextFrom < args.windowEnd) {
    await ctx.db.patch(status._id, {
      pendingShiftChunks,
      state: "running",
      updatedAt: now,
      ...hashPatch,
    });
    await ctx.scheduler.runAfter(0, internal.workfeedSync.syncShiftChunk, {
      organizationId: args.organizationId,
      runToken: args.runToken,
      windowStart: args.windowStart,
      windowEnd: args.windowEnd,
      from: nextFrom,
      to: Math.min(nextFrom + CHUNK_MS, args.windowEnd),
    });
    return;
  }

  const timeZone = await dashboardSummaryTimeZone(ctx, args.organizationId);
  const continuous =
    status.shiftCoverageCompanyId === args.companyId &&
    status.shiftCoverageTimeZone === timeZone &&
    status.shiftCoverageFrom !== undefined &&
    status.shiftCoverageThrough !== undefined &&
    args.windowStart <=
      Math.min(status.shiftCoverageThrough, status.lastShiftSuccessAt ?? 0);
  await ctx.db.patch(status._id, {
    shiftCoverageFrom: continuous
      ? Math.min(status.shiftCoverageFrom!, args.windowStart)
      : args.windowStart,
    shiftCoverageThrough: args.windowEnd,
    shiftCoverageCompanyId: args.companyId,
    shiftCoverageTimeZone: timeZone,
    state: "idle",
    pendingShiftChunks: 0,
    lastShiftSuccessAt: now,
    lastError: undefined,
    updatedAt: now,
    ...hashPatch,
  });
  await ctx.scheduler.runAfter(0, internal.workfeedSync.pruneShifts, {
    organizationId: args.organizationId,
    companyId: args.companyId,
    windowStart: args.windowStart,
    windowEnd: args.windowEnd,
    phase: "before",
  });
}

async function startSync(
  ctx: MutationCtx,
  organizationId: string,
  requestedKind: "employees" | "shifts",
  force = false,
) {
  const settings = await ctx.db
    .query("workfeedIntegrations")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .unique();
  if (!settings?.enabled || !await isIntegrationEnabled(ctx, organizationId, "workfeed")) return false;

  const status = await ctx.db
    .query("workfeedSyncStatus")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .unique();
  const now = Date.now();
  if (
    !force &&
    status &&
    (status.state === "queued" || status.state === "running") &&
    now - status.updatedAt < STUCK_MS
  ) {
    return false;
  }

  const kind: "employees" | "shifts" =
    requestedKind === "shifts" &&
    status?.lastEmployeeCompanyId === settings.companyId
      ? "shifts"
      : "employees";
  const token = runToken(kind, now);
  const window = shiftWindow(now);
  if (status) {
    await ctx.db.patch(status._id, {
      state: "queued",
      runKind: kind,
      runToken: token,
      pendingShiftChunks:
        kind === "shifts"
          ? window.chunkCount
          : undefined,
      ...(kind === "employees"
        ? { lastEmployeeAttemptAt: now }
        : { lastShiftAttemptAt: now }),
      lastError: undefined,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("workfeedSyncStatus", {
      organizationId,
      state: "queued",
      runKind: kind,
      runToken: token,
      ...(kind === "employees"
        ? { lastEmployeeAttemptAt: now }
        : {
            pendingShiftChunks: window.chunkCount,
            lastShiftAttemptAt: now,
          }),
      updatedAt: now,
    });
  }

  if (kind === "employees") {
    await ctx.scheduler.runAfter(0, internal.workfeedSync.syncEmployees, {
      organizationId,
      runToken: token,
    });
  } else {
    const { windowStart, windowEnd } = window;
    await ctx.scheduler.runAfter(0, internal.workfeedSync.syncShiftChunk, {
      organizationId,
      runToken: token,
      windowStart,
      windowEnd,
      from: windowStart,
      to: Math.min(windowStart + CHUNK_MS, windowEnd),
    });
  }
  return true;
}

export const getEmployeeSyncContext = internalQuery({
  args: { organizationId: v.string() },
  returns: employeeSyncContextValidator,
  handler: async (ctx, args): Promise<EmployeeSyncContext | null> => {
    const settings = await ctx.db
      .query("workfeedIntegrations")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (!settings?.enabled || !await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const locations = await ctx.db
      .query("workfeedLocationMappings")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .take(MAX_LOCATIONS + 1);
    if (locations.length > MAX_LOCATIONS) {
      throw new Error("Der er for mange Workfeed-koblinger");
    }
    return {
      settings: {
        apiKey: settings.apiKey,
        companyId: settings.companyId,
        enabled: settings.enabled,
      },
      locations: locations.map((mapping) => ({
        locationId: mapping.locationId,
        departmentId: mapping.departmentId,
      })),
    };
  },
});

export const getEmployeeSnapshotPresence = internalQuery({
  args: { organizationId: v.string() },
  returns: v.object({ employees: v.boolean(), roles: v.boolean() }),
  handler: async (ctx, args) => {
    const [employees, roles] = await Promise.all([
      ctx.db
        .query("workfeedEmployeeMappings")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", args.organizationId),
        )
        .take(1),
      ctx.db
        .query("workfeedRoles")
        .withIndex(
          "by_organizationId_and_companyId_and_externalRoleId",
          (q) => q.eq("organizationId", args.organizationId),
        )
        .take(1),
    ]);
    return { employees: employees.length > 0, roles: roles.length > 0 };
  },
});

export const getShiftMappingCount = internalQuery({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    from: v.number(),
    to: v.number(),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const mappings = await ctx.db
      .query("workfeedShiftMappings")
      .withIndex("by_organizationId_and_companyId_and_startsAt", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("companyId", args.companyId)
          .gte("startsAt", args.from)
          .lt("startsAt", args.to),
      )
      .take(MAX_SHIFTS_PER_CHUNK + 1);
    if (mappings.length > MAX_SHIFTS_PER_CHUNK) {
      throw new Error("Der er for mange Workfeed-vagter i perioden");
    }
    return mappings.length;
  },
});

export const getShiftSyncContext = internalQuery({
  args: { organizationId: v.string(), companyId: v.string() },
  returns: shiftSyncContextValidator,
  handler: async (ctx, args): Promise<ShiftSyncContext | null> => {
    const [settings, locations, roles] = await Promise.all([
      ctx.db
        .query("workfeedIntegrations")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", args.organizationId),
        )
        .unique(),
      ctx.db
        .query("workfeedLocationMappings")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", args.organizationId),
        )
        .take(MAX_LOCATIONS + 1),
      ctx.db
        .query("workfeedRoles")
        .withIndex(
          "by_organizationId_and_companyId_and_externalRoleId",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("companyId", args.companyId),
        )
        .take(MAX_ROLES + 1),
    ]);
    if (!settings?.enabled || settings.companyId !== args.companyId || !await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    if (
      locations.length > MAX_LOCATIONS ||
      roles.length > MAX_ROLES
    ) {
      throw new Error("Workfeed-data overskrider grænsen");
    }
    return {
      settings: {
        apiKey: settings.apiKey,
        companyId: settings.companyId,
        enabled: settings.enabled,
      },
      locations: locations.map((mapping) => ({
        locationId: mapping.locationId,
        departmentId: mapping.departmentId,
      })),
      roles: roles.map((role) => ({
        externalRoleId: role.externalRoleId,
        externalDepartmentId: role.externalDepartmentId,
        name: role.name,
        active: role.active,
      })),
    };
  },
});

export const getShiftRequestSettings = internalQuery({
  args: { organizationId: v.string() },
  returns: v.union(settingsValidator, v.null()),
  handler: async (ctx, args): Promise<WorkfeedSettings | null> => {
    const settings = await ctx.db
      .query("workfeedIntegrations")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (!settings?.enabled || !await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    return {
      apiKey: settings.apiKey,
      companyId: settings.companyId,
      enabled: settings.enabled,
    };
  },
});

export const getShiftRunState = internalQuery({
  args: { organizationId: v.string() },
  returns: shiftRunStateValidator,
  handler: async (ctx, args): Promise<ShiftRunState | null> => {
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (!status) return null;
    return {
      runToken: status.runToken ?? null,
      lastEmployeeCompanyId: status.lastEmployeeCompanyId ?? null,
      shiftChunkHashes: status.shiftChunkHashes ?? [],
      summaryTimeZone: await dashboardSummaryTimeZone(ctx, args.organizationId),
    };
  },
});

export const resolveEmployeeMappings = internalQuery({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    externalEmployeeIds: v.array(v.string()),
  },
  returns: v.array(
    v.object({
      externalEmployeeId: v.string(),
      employeeId: v.id("employees"),
    }),
  ),
  handler: async (ctx, args) => {
    if (args.externalEmployeeIds.length > 100) {
      throw new Error("For mange medarbejdere i vagtsynkroniseringen");
    }
    const mappings = await Promise.all(
      args.externalEmployeeIds.map((externalEmployeeId) =>
        ctx.db
          .query("workfeedEmployeeMappings")
          .withIndex(
            "by_organizationId_and_companyId_and_externalEmployeeId",
            (q) =>
              q
                .eq("organizationId", args.organizationId)
                .eq("companyId", args.companyId)
                .eq("externalEmployeeId", externalEmployeeId),
          )
          .unique(),
      ),
    );
    return mappings.flatMap((mapping) =>
      mapping
        ? [
            {
              externalEmployeeId: mapping.externalEmployeeId,
              employeeId: mapping.employeeId,
            },
          ]
        : [],
    );
  },
});

export const enqueueOrganizationSync = internalMutation({
  args: {
    organizationId: v.string(),
    kind: v.union(v.literal("employees"), v.literal("shifts")),
    force: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await startSync(ctx, args.organizationId, args.kind, args.force);
    return null;
  },
});

export const dispatchEnabledIntegrations = internalMutation({
  args: {
    kind: v.union(v.literal("employees"), v.literal("shifts")),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("workfeedIntegrations")
      .withIndex("by_enabled_and_organizationId", (q) => q.eq("enabled", true))
      .paginate({ numItems: 25, cursor: args.cursor });
    for (const integration of result.page) {
      await ctx.scheduler.runAfter(
        0,
        internal.workfeedSync.enqueueOrganizationSync,
        { organizationId: integration.organizationId, kind: args.kind },
      );
    }
    if (!result.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.workfeedSync.dispatchEnabledIntegrations,
        { kind: args.kind, cursor: result.continueCursor },
      );
    }
    return null;
  },
});

export const savePayPeriod = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    payPeriod: v.union(payPeriodValidator, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const integration = await ctx.db
      .query("workfeedIntegrations")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (integration?.companyId !== args.companyId) return null;
    const current = integration.payPeriod;
    const next = args.payPeriod ?? undefined;
    if (
      current?.frequency === next?.frequency &&
      current?.startsAt === next?.startsAt &&
      current?.monthDay === next?.monthDay
    ) {
      return null;
    }
    await ctx.db.patch(integration._id, { payPeriod: next });
    return null;
  },
});

export const markRunning = internalMutation({
  args: { organizationId: v.string(), runToken: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (status?.runToken === args.runToken) {
      await ctx.db.patch(status._id, {
        state: "running",
        updatedAt: Date.now(),
      });
    }
    return null;
  },
});

export const upsertRoleBatch = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    syncToken: v.string(),
    roles: v.array(
      v.object({
        id: v.string(),
        departmentId: v.string(),
        name: v.string(),
        active: v.boolean(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (status?.runToken !== args.syncToken) return null;
    const now = Date.now();
    for (const role of args.roles) {
      const current = await ctx.db
        .query("workfeedRoles")
        .withIndex(
          "by_organizationId_and_companyId_and_externalRoleId",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("companyId", args.companyId)
              .eq("externalRoleId", role.id),
        )
        .unique();
      const value = {
        externalDepartmentId: role.departmentId,
        name: role.name,
        active: role.active,
        syncToken: args.syncToken,
        updatedAt: now,
      };
      if (current) {
        if (
          current.externalDepartmentId !== value.externalDepartmentId ||
          current.name !== value.name ||
          current.active !== value.active
        ) {
          await ctx.db.patch(current._id, value);
        }
      } else {
        await ctx.db.insert("workfeedRoles", {
          organizationId: args.organizationId,
          companyId: args.companyId,
          externalRoleId: role.id,
          ...value,
        });
      }
    }
    return null;
  },
});

export const upsertEmployeeBatch = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    syncToken: v.string(),
    employees: v.array(
      v.object({
        id: v.string(),
        firstName: v.string(),
        lastName: v.string(),
        imageUrl: v.union(v.string(), v.null()),
        // Optional for batches queued before role names were synced.
        roleNames: v.optional(v.array(v.string())),
        active: v.boolean(),
        locationIds: v.array(v.id("locations")),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (status?.runToken !== args.syncToken) return null;
    const now = Date.now();
    for (const source of args.employees) {
      const mapping = await ctx.db
        .query("workfeedEmployeeMappings")
        .withIndex(
          "by_organizationId_and_companyId_and_externalEmployeeId",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("companyId", args.companyId)
              .eq("externalEmployeeId", source.id),
        )
        .unique();
      const displayName =
        [source.firstName, source.lastName].filter(Boolean).join(" ") ||
        "Ukendt medarbejder";
      const employeeValue = {
        firstName: source.firstName,
        lastName: source.lastName,
        displayName,
        normalizedName: displayName.toLocaleLowerCase("da"),
        imageUrl: source.imageUrl,
        active:
          status.lastEmployeeCompanyId &&
          status.lastEmployeeCompanyId !== args.companyId
            ? false
            : source.active,
        updatedAt: now,
      };
      let employeeId: Id<"employees">;
      const currentEmployee = mapping
        ? await ctx.db.get("employees", mapping.employeeId)
        : null;
      const roleNames =
        source.roleNames && !currentEmployee?.roleNamesManaged
          ? { roleNames: source.roleNames }
          : {};
      if (currentEmployee?.organizationId === args.organizationId) {
        employeeId = currentEmployee._id;
        const changed =
          currentEmployee.firstName !== employeeValue.firstName ||
          currentEmployee.lastName !== employeeValue.lastName ||
          currentEmployee.displayName !== employeeValue.displayName ||
          currentEmployee.normalizedName !== employeeValue.normalizedName ||
          currentEmployee.imageUrl !== employeeValue.imageUrl ||
          currentEmployee.active !== employeeValue.active ||
          (roleNames.roleNames !== undefined &&
            roleNames.roleNames.join("\n") !==
              currentEmployee.roleNames?.join("\n"));
        if (changed) {
          await ctx.db.patch(employeeId, { ...employeeValue, ...roleNames });
        }
      } else {
        employeeId = await ctx.db.insert("employees", {
          organizationId: args.organizationId,
          ...employeeValue,
          ...roleNames,
        });
      }

      if (mapping) {
        await ctx.db.patch(mapping._id, {
          employeeId,
          syncToken: args.syncToken,
          lastSeenAt: now,
          pendingLocationIds: source.active ? source.locationIds : [],
          pendingActive: source.active,
        });
      } else {
        await ctx.db.insert("workfeedEmployeeMappings", {
          organizationId: args.organizationId,
          companyId: args.companyId,
          externalEmployeeId: source.id,
          employeeId,
          syncToken: args.syncToken,
          lastSeenAt: now,
          pendingLocationIds: source.active ? source.locationIds : [],
          pendingActive: source.active,
        });
      }
    }
    return null;
  },
});

export const completeEmployeeSnapshot = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    runToken: v.string(),
    phase: v.union(v.literal("employees"), v.literal("roles")),
    cursor: v.union(v.string(), v.null()),
    previousCompanyRetired: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (status?.runToken !== args.runToken) return null;

    if (
      args.phase === "employees" &&
      args.cursor === null &&
      !args.previousCompanyRetired &&
      status.lastEmployeeCompanyId &&
      status.lastEmployeeCompanyId !== args.companyId
    ) {
      await ctx.scheduler.runAfter(0, internal.workfeedSync.retireCompanyData, {
        organizationId: args.organizationId,
        companyId: status.lastEmployeeCompanyId,
        phase: "shifts",
        resumeEmployeeCompletion: { ...args, previousCompanyRetired: true },
      });
      return null;
    }

    if (args.phase === "employees") {
      const result = await ctx.db
        .query("workfeedEmployeeMappings")
        .withIndex(
          "by_organizationId_and_companyId_and_externalEmployeeId",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("companyId", args.companyId),
        )
        .paginate({ numItems: 100, cursor: args.cursor });
      const now = Date.now();
      for (const mapping of result.page) {
        const seen = mapping.syncToken === args.runToken;
        if (!seen) {
          if (
            mapping.pendingLocationIds !== undefined ||
            mapping.pendingActive !== undefined
          ) {
            await ctx.db.patch(mapping._id, {
              pendingLocationIds: undefined,
              pendingActive: undefined,
            });
          }
          continue;
        }
        const employee = await ctx.db.get("employees", mapping.employeeId);
        if (
          employee?.organizationId === args.organizationId &&
          mapping.pendingActive !== undefined &&
          employee.active !== mapping.pendingActive
        ) {
          await ctx.db.patch(employee._id, {
            active: mapping.pendingActive,
            updatedAt: now,
          });
        }
        const assignments = await ctx.db
          .query("employeeLocationAssignments")
          .withIndex("by_organizationId_and_employeeId", (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("employeeId", mapping.employeeId),
          )
          .take(MAX_LOCATIONS + 1);
        const desired = new Set(mapping.pendingLocationIds ?? []);
        for (const assignment of assignments) {
          if (!desired.has(assignment.locationId)) {
            await ctx.db.delete(assignment._id);
          } else {
            desired.delete(assignment.locationId);
          }
        }
        for (const locationId of desired) {
          await ctx.db.insert("employeeLocationAssignments", {
            organizationId: args.organizationId,
            employeeId: mapping.employeeId,
            locationId,
            updatedAt: now,
          });
        }
        if (
          mapping.pendingLocationIds !== undefined ||
          mapping.pendingActive !== undefined
        ) {
          await ctx.db.patch(mapping._id, {
            pendingLocationIds: undefined,
            pendingActive: undefined,
          });
        }
      }
      await ctx.scheduler.runAfter(
        0,
        internal.workfeedSync.completeEmployeeSnapshot,
        {
          organizationId: args.organizationId,
          companyId: args.companyId,
          runToken: args.runToken,
          phase: result.isDone ? "roles" : "employees",
          cursor: result.isDone ? null : result.continueCursor,
          previousCompanyRetired: args.previousCompanyRetired,
        },
      );
      return null;
    }

    const now = Date.now();
    const shiftToken = runToken("shifts", now);
    const { windowStart, windowEnd, chunkCount } = shiftWindow(now);
    await ctx.db.patch(status._id, {
      state: "queued",
      runKind: "shifts",
      runToken: shiftToken,
      pendingShiftChunks: chunkCount,
      lastEmployeeSuccessAt: now,
      lastEmployeeCompanyId: args.companyId,
      lastShiftAttemptAt: now,
      lastError: undefined,
      updatedAt: now,
    });
    const shiftRun = {
      organizationId: args.organizationId,
      runToken: shiftToken,
      windowStart,
      windowEnd,
      from: windowStart,
      to: Math.min(windowStart + CHUNK_MS, windowEnd),
    };
    await ctx.scheduler.runAfter(
      0,
      internal.workfeedSync.syncShiftChunk,
      shiftRun,
    );
    return null;
  },
});

export const syncEmployees = internalAction({
  args: { organizationId: v.string(), runToken: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.runMutation(internal.workfeedSync.markRunning, args);
    try {
      const context: EmployeeSyncContext | null = await ctx.runQuery(
        internal.workfeedSync.getEmployeeSyncContext,
        { organizationId: args.organizationId },
      );
      if (!context) throw new Error("Workfeed-integrationen er ikke aktiv");
      const [employeePayload, rolePayload, settingsPayload] = await Promise.all([
        requestWorkfeed("/employees", context.settings),
        requestWorkfeed("/roles", context.settings),
        // The pay period is optional; a failed request keeps the stored value.
        requestWorkfeed("/settings", context.settings).catch(() => undefined),
      ]);
      if (settingsPayload !== undefined) {
        await ctx.runMutation(internal.workfeedSync.savePayPeriod, {
          organizationId: args.organizationId,
          companyId: context.settings.companyId,
          payPeriod: parsePayPeriod(settingsPayload),
        });
      }
      const roles = parseRoles(rolePayload);
      const roleNameById = new Map(
        roles.flatMap((role) => (role.active ? [[role.id, role.name]] : [])),
      );
      const locationByDepartment = new Map(
        context.locations.map((location) => [
          location.departmentId,
          location.locationId,
        ]),
      );
      const employees = parseEmployees(employeePayload).map((employee) => ({
        id: employee.id,
        firstName: employee.firstName,
        lastName: employee.lastName,
        imageUrl: employee.imageUrl,
        roleNames: [
          ...new Set(
            employee.roleIds.flatMap((roleId) => {
              const name = roleNameById.get(roleId);
              return name ? [name] : [];
            }),
          ),
        ].sort((left, right) => left.localeCompare(right, "da")),
        active: employee.active,
        locationIds: employee.departmentIds.flatMap((departmentId) => {
          const locationId = locationByDepartment.get(departmentId);
          return locationId ? [locationId] : [];
        }),
      }));
      const presence = await ctx.runQuery(
        internal.workfeedSync.getEmployeeSnapshotPresence,
        {
          organizationId: args.organizationId,
        },
      );
      if (roles.length === 0 && presence.roles) {
        throw new Error("Workfeed returnerede et tomt rolleudsnit");
      }
      if (employees.length === 0 && presence.employees) {
        throw new Error("Workfeed returnerede et tomt medarbejderudsnit");
      }
      for (let index = 0; index < roles.length; index += 100) {
        await ctx.runMutation(internal.workfeedSync.upsertRoleBatch, {
          organizationId: args.organizationId,
          companyId: context.settings.companyId,
          syncToken: args.runToken,
          roles: roles.slice(index, index + 100),
        });
      }
      for (
        let index = 0;
        index < employees.length;
        index += EMPLOYEE_BATCH_SIZE
      ) {
        await ctx.runMutation(internal.workfeedSync.upsertEmployeeBatch, {
          organizationId: args.organizationId,
          companyId: context.settings.companyId,
          syncToken: args.runToken,
          employees: employees.slice(index, index + EMPLOYEE_BATCH_SIZE),
        });
      }
      await ctx.runMutation(internal.workfeedSync.completeEmployeeSnapshot, {
        organizationId: args.organizationId,
        companyId: context.settings.companyId,
        runToken: args.runToken,
        phase: "employees",
        cursor: null,
        previousCompanyRetired: false,
      });
    } catch (error) {
      await ctx.runMutation(internal.workfeedSync.failSync, {
        organizationId: args.organizationId,
        runToken: args.runToken,
        message: workfeedErrorMessage(error),
      });
    }
    return null;
  },
});

export const upsertShiftBatch = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    syncToken: v.string(),
    shifts: v.array(
      v.object({
        id: v.string(),
        employeeId: v.id("employees"),
        locationId: v.id("locations"),
        externalDepartmentId: v.string(),
        startsAt: v.number(),
        endsAt: v.number(),
        roleName: v.union(v.string(), v.null()),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (status?.runToken !== args.syncToken) return null;
    const now = Date.now();
    const summaryTimeZone = await dashboardSummaryTimeZone(
      ctx,
      args.organizationId,
    );
    const previousSummaryContributions = [] as ReturnType<
      typeof scheduledShiftSummaryContribution
    >;
    const nextSummaryContributions = [] as ReturnType<
      typeof scheduledShiftSummaryContribution
    >;
    for (const source of args.shifts) {
      const mapping = await ctx.db
        .query("workfeedShiftMappings")
        .withIndex(
          "by_organizationId_and_companyId_and_externalShiftId",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("companyId", args.companyId)
              .eq("externalShiftId", source.id),
        )
        .unique();
      const value = {
        employeeId: source.employeeId,
        locationId: source.locationId,
        startsAt: source.startsAt,
        endsAt: source.endsAt,
        roleName: source.roleName,
        dashboardSummaryTimeZone: summaryTimeZone,
        updatedAt: now,
      };
      let shiftId: Id<"scheduledShifts">;
      let nextShift: Pick<
        Doc<"scheduledShifts">,
        "organizationId" | "locationId" | "startsAt" | "endsAt"
      >;
      const currentShift = mapping
        ? await ctx.db.get("scheduledShifts", mapping.shiftId)
        : null;
      if (currentShift?.organizationId === args.organizationId) {
        shiftId = currentShift._id;
        nextShift = { ...currentShift, ...value };
        if (currentShift.dashboardSummaryTimeZone) {
          previousSummaryContributions.push(
            ...scheduledShiftSummaryContribution(
              currentShift,
              currentShift.dashboardSummaryTimeZone,
            ),
          );
        }
        if (
          currentShift.employeeId !== value.employeeId ||
          currentShift.locationId !== value.locationId ||
          currentShift.startsAt !== value.startsAt ||
          currentShift.endsAt !== value.endsAt ||
          currentShift.roleName !== value.roleName ||
          currentShift.dashboardSummaryTimeZone !==
            value.dashboardSummaryTimeZone
        ) {
          await ctx.db.patch(shiftId, value);
        }
      } else {
        shiftId = await ctx.db.insert("scheduledShifts", {
          organizationId: args.organizationId,
          ...value,
        });
        nextShift = {
          organizationId: args.organizationId,
          ...value,
        };
      }
      nextSummaryContributions.push(
        ...scheduledShiftSummaryContribution(nextShift, summaryTimeZone),
      );
      if (mapping) {
        await ctx.db.patch(mapping._id, {
          shiftId,
          externalDepartmentId: source.externalDepartmentId,
          startsAt: source.startsAt,
          syncToken: args.syncToken,
          lastSeenAt: now,
        });
      } else {
        await ctx.db.insert("workfeedShiftMappings", {
          organizationId: args.organizationId,
          companyId: args.companyId,
          externalShiftId: source.id,
          shiftId,
          externalDepartmentId: source.externalDepartmentId,
          startsAt: source.startsAt,
          syncToken: args.syncToken,
          lastSeenAt: now,
        });
      }
    }
    await reconcileDashboardSummaryContributions(
      ctx,
      previousSummaryContributions,
      nextSummaryContributions,
    );
    return null;
  },
});

function plannedPayDays(
  payload: unknown,
  locationByDepartment: ReadonlyMap<string, Id<"locations">>,
  timeZone: string,
) {
  const days = new Map<string, Infer<typeof plannedPayDayValidator>>();
  for (const shift of parseShiftPay(payload)) {
    const date = dateKey(shift.start, timeZone);
    const locationId = locationByDepartment.get(shift.departmentId) ?? null;
    const key = `${date}:${locationId}`;
    const day = days.get(key) ?? { date, locationId, payMinor: 0, openShifts: 0, unpaidShifts: 0 };
    day.payMinor += shift.payMinor;
    if (shift.open) day.openShifts += 1;
    else if (shift.payMinor === 0) day.unpaidShifts += 1;
    days.set(key, day);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, day]) => day);
}

// Pay periods reach back about three months.
const PLANNED_PAY_RETENTION_MS = 120 * DAY_MS;

export const storePlannedPay = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    runToken: v.string(),
    weekStart: v.number(),
    days: v.array(plannedPayDayValidator),
  },
  returns: v.null(),
  handler: async (ctx, { runToken, ...args }) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", args.organizationId))
      .unique();
    if (status?.runToken !== runToken) return null;
    const current = await ctx.db.query("workfeedPlannedPay")
      .withIndex("by_organizationId_and_companyId_and_weekStart", (q) =>
        q.eq("organizationId", args.organizationId).eq("companyId", args.companyId).eq("weekStart", args.weekStart))
      .unique();
    if (!current) await ctx.db.insert("workfeedPlannedPay", { ...args, updatedAt: Date.now() });
    else if (JSON.stringify(current.days) !== JSON.stringify(args.days)) {
      await ctx.db.patch("workfeedPlannedPay", current._id, { days: args.days, updatedAt: Date.now() });
    }
    const expired = await ctx.db.query("workfeedPlannedPay")
      .withIndex("by_organizationId_and_companyId_and_weekStart", (q) =>
        q.eq("organizationId", args.organizationId).eq("companyId", args.companyId).lt("weekStart", Date.now() - PLANNED_PAY_RETENTION_MS))
      .take(10);
    for (const row of expired) await ctx.db.delete("workfeedPlannedPay", row._id);
    return null;
  },
});

export const syncShiftChunk = internalAction({
  args: {
    organizationId: v.string(),
    runToken: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    from: v.number(),
    to: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (args.from === args.windowStart) {
      await ctx.runMutation(internal.workfeedSync.markRunning, {
        organizationId: args.organizationId,
        runToken: args.runToken,
      });
    }
    try {
      const [settings, runState]: [
        WorkfeedSettings | null,
        ShiftRunState | null,
      ] = await Promise.all([
          ctx.runQuery(internal.workfeedSync.getShiftRequestSettings, {
            organizationId: args.organizationId,
          }),
          ctx.runQuery(internal.workfeedSync.getShiftRunState, {
            organizationId: args.organizationId,
          }),
        ]);
      if (
        !settings ||
        !runState ||
        runState.runToken !== args.runToken ||
        runState.lastEmployeeCompanyId !== settings.companyId
      ) {
        throw new Error("Medarbejderdata skal synkroniseres først");
      }
      const payload = await requestWorkfeed("/shifts", settings, {
        startFrom: new Date(args.from).toISOString(),
        startTo: new Date(args.to).toISOString(),
        released: "true",
      });
      const sourceShifts = parseShifts(payload);
      const existingMappingCount = await ctx.runQuery(
        internal.workfeedSync.getShiftMappingCount,
        {
          organizationId: args.organizationId,
          companyId: settings.companyId,
          from: args.from,
          to: args.to,
        },
      );
      if (sourceShifts.length === 0 && existingMappingCount > 0) {
        throw new Error("Workfeed returnerede et tomt vagtudsnit");
      }
      const providerHash = await shiftProviderHash(
        sourceShifts,
        settings.companyId,
        runState.summaryTimeZone,
      );
      if (sourceShifts.length < existingMappingCount) {
        const confirmationPayload = await requestWorkfeed("/shifts", settings, {
          startFrom: new Date(args.from).toISOString(),
          startTo: new Date(args.to).toISOString(),
          released: "true",
        });
        const confirmationHash = await shiftProviderHash(
          parseShifts(confirmationPayload),
          settings.companyId,
          runState.summaryTimeZone,
        );
        if (confirmationHash !== providerHash) {
          throw new Error("Workfeed-vagtudsnittet ændrede sig mellem to kald");
        }
      }
      if (args.from < args.windowStart || args.from >= args.windowEnd) {
        throw new Error("Ugyldigt interval i vagtsynkroniseringen");
      }
      // Run-token changes during the fetch are caught by the mutations below.
      const context: ShiftSyncContext | null = await ctx.runQuery(
        internal.workfeedSync.getShiftSyncContext,
        {
          organizationId: args.organizationId,
          companyId: settings.companyId,
        },
      );
      if (
        !context ||
        runState.lastEmployeeCompanyId !== context.settings.companyId
      ) {
        throw new Error("Medarbejderdata skal synkroniseres først");
      }
      const locationByDepartment = new Map(
        context.locations.map((location) => [
          location.departmentId,
          location.locationId,
        ]),
      );
      await ctx.runMutation(internal.workfeedSync.storePlannedPay, {
        organizationId: args.organizationId,
        companyId: context.settings.companyId,
        runToken: args.runToken,
        weekStart: args.from,
        days: plannedPayDays(payload, locationByDepartment, runState.summaryTimeZone),
      });
      const linkedShifts = sourceShifts.filter((shift) =>
        locationByDepartment.has(shift.departmentId),
      );
      const externalEmployeeIds = [
        ...new Set(linkedShifts.map((shift) => shift.employeeId)),
      ];
      const resolvedEmployees: Array<{
        externalEmployeeId: string;
        employeeId: Id<"employees">;
      }> = [];
      for (let index = 0; index < externalEmployeeIds.length; index += 100) {
        resolvedEmployees.push(
          ...(await ctx.runQuery(
            internal.workfeedSync.resolveEmployeeMappings,
            {
              organizationId: args.organizationId,
              companyId: context.settings.companyId,
              externalEmployeeIds: externalEmployeeIds.slice(
                index,
                index + 100,
              ),
            },
          )),
        );
      }
      const employeeByExternalId = new Map(
        resolvedEmployees.map((employee) => [
          employee.externalEmployeeId,
          employee.employeeId,
        ]),
      );
      const roleByExternalId = new Map(
        context.roles
          .filter((role) => role.active)
          .map((role) => [
            `${role.externalDepartmentId}:${role.externalRoleId}`,
            role.name,
          ]),
      );
      const shifts = linkedShifts.map((shift) => {
        const employeeId = employeeByExternalId.get(shift.employeeId);
        const locationId = locationByDepartment.get(shift.departmentId);
        if (!employeeId || !locationId) {
          throw new Error("Workfeed-vagt kan ikke knyttes til lokale data");
        }
        return {
          id: shift.id,
          employeeId,
          locationId,
          externalDepartmentId: shift.departmentId,
          startsAt: shift.start,
          endsAt: shift.end,
          roleName: shift.roleId
            ? (roleByExternalId.get(`${shift.departmentId}:${shift.roleId}`) ??
              null)
            : null,
        };
      });
      const sourceHash = await shiftSourceHash(
        shifts,
        context.settings.companyId,
        runState.summaryTimeZone,
      );
      if (
        runState.shiftChunkHashes.includes(
          shiftChunkHashEntry(args.from, sourceHash),
        )
      ) {
        await ctx.runMutation(internal.workfeedSync.skipUnchangedShiftChunk, {
          ...args,
          companyId: context.settings.companyId,
          sourceHash,
        });
        return null;
      }
      for (let index = 0; index < shifts.length; index += SHIFT_BATCH_SIZE) {
        await ctx.runMutation(internal.workfeedSync.upsertShiftBatch, {
          organizationId: args.organizationId,
          companyId: context.settings.companyId,
          syncToken: args.runToken,
          shifts: shifts.slice(index, index + SHIFT_BATCH_SIZE),
        });
      }
      await ctx.runMutation(internal.workfeedSync.cleanupShiftChunk, {
        organizationId: args.organizationId,
        companyId: context.settings.companyId,
        runToken: args.runToken,
        windowStart: args.windowStart,
        windowEnd: args.windowEnd,
        from: args.from,
        to: args.to,
        cursor: null,
        sourceHash,
      });
    } catch (error) {
      await ctx.runMutation(internal.workfeedSync.failSync, {
        organizationId: args.organizationId,
        runToken: args.runToken,
        message: workfeedErrorMessage(error),
      });
    }
    return null;
  },
});

export const skipUnchangedShiftChunk = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    runToken: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    from: v.number(),
    to: v.number(),
    sourceHash: v.string(),
    // Accepted for jobs queued before chunk hashes were keyed by start.
    chunkIndex: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (status?.runToken !== args.runToken) return null;
    if (
      !status.shiftChunkHashes?.includes(
        shiftChunkHashEntry(args.from, args.sourceHash),
      )
    ) {
      throw new Error("Vagtdata ændrede sig under synkroniseringen");
    }
    // The stored hash is already current, so skip the hash write.
    await finishShiftChunk(ctx, status, { ...args, sourceHash: undefined });
    return null;
  },
});

export const cleanupShiftChunk = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    runToken: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    from: v.number(),
    to: v.number(),
    cursor: v.union(v.string(), v.null()),
    sourceHash: v.optional(v.string()),
    chunkIndex: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (status?.runToken !== args.runToken) return null;
    const result = await ctx.db
      .query("workfeedShiftMappings")
      .withIndex("by_organizationId_and_companyId_and_startsAt", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("companyId", args.companyId)
          .gte("startsAt", args.from)
          .lt("startsAt", args.to),
      )
      .paginate({
        numItems: 200,
        cursor: args.cursor,
        maximumRowsRead: 200,
      });
    const previousSummaryContributions = [] as ReturnType<
      typeof scheduledShiftSummaryContribution
    >;
    for (const mapping of result.page) {
      if (mapping.syncToken === args.runToken) continue;
      const shift = await ctx.db.get("scheduledShifts", mapping.shiftId);
      if (shift?.organizationId === args.organizationId) {
        if (shift.dashboardSummaryTimeZone) {
          previousSummaryContributions.push(
            ...scheduledShiftSummaryContribution(
              shift,
              shift.dashboardSummaryTimeZone,
            ),
          );
        }
        await ctx.db.delete(shift._id);
      }
      await ctx.db.delete(mapping._id);
    }
    await reconcileDashboardSummaryContributions(
      ctx,
      previousSummaryContributions,
      [],
    );
    if (!result.isDone) {
      await ctx.scheduler.runAfter(0, internal.workfeedSync.cleanupShiftChunk, {
        ...args,
        cursor: result.continueCursor,
      });
      return null;
    }

    await finishShiftChunk(ctx, status, args);
    return null;
  },
});

export const pruneShifts = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    windowStart: v.number(),
    windowEnd: v.number(),
    phase: v.union(v.literal("before"), v.literal("after")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    const base = ctx.db
      .query("workfeedShiftMappings")
      .withIndex("by_organizationId_and_companyId_and_startsAt", (q) => {
        const company = q
          .eq("organizationId", args.organizationId)
          .eq("companyId", args.companyId);
        return args.phase === "before"
          ? company.lt("startsAt", args.windowStart)
          : company.gte("startsAt", args.windowEnd);
      });
    const mappings = await base.take(100);
    const previousSummaryContributions = [] as ReturnType<
      typeof scheduledShiftSummaryContribution
    >;
    for (const mapping of mappings) {
      const shift = await ctx.db.get("scheduledShifts", mapping.shiftId);
      if (shift?.organizationId === args.organizationId) {
        if (args.phase === "after" && shift.dashboardSummaryTimeZone) {
          previousSummaryContributions.push(
            ...scheduledShiftSummaryContribution(
              shift,
              shift.dashboardSummaryTimeZone,
            ),
          );
        }
        await ctx.db.delete(shift._id);
      }
      await ctx.db.delete(mapping._id);
    }
    await reconcileDashboardSummaryContributions(
      ctx,
      previousSummaryContributions,
      [],
    );
    if (mappings.length === 100) {
      await ctx.scheduler.runAfter(0, internal.workfeedSync.pruneShifts, args);
    } else if (args.phase === "before") {
      await ctx.scheduler.runAfter(0, internal.workfeedSync.pruneShifts, {
        ...args,
        phase: "after",
      });
    }
    return null;
  },
});

export const failSync = internalMutation({
  args: {
    organizationId: v.string(),
    runToken: v.string(),
    message: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const status = await ctx.db
      .query("workfeedSyncStatus")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (status?.runToken === args.runToken) {
      await ctx.db.patch(status._id, {
        state: "error",
        lastError: args.message.slice(0, 300),
        updatedAt: Date.now(),
      });
    }
    return null;
  },
});

export const retireCompanyData = internalMutation({
  args: {
    organizationId: v.string(),
    companyId: v.string(),
    phase: v.union(
      v.literal("shifts"),
      v.literal("employees"),
      v.literal("roles"),
    ),
    resumeShiftRun: v.optional(
      v.object({
        organizationId: v.string(),
        runToken: v.string(),
        windowStart: v.number(),
        windowEnd: v.number(),
        from: v.number(),
        to: v.number(),
      }),
    ),
    resumeEmployeeCompletion: v.optional(
      v.object({
        organizationId: v.string(),
        companyId: v.string(),
        runToken: v.string(),
        phase: v.union(v.literal("employees"), v.literal("roles")),
        cursor: v.union(v.string(), v.null()),
        previousCompanyRetired: v.boolean(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!await isIntegrationEnabled(ctx, args.organizationId, "workfeed")) return null;
    if (args.phase === "shifts") {
      const mappings = await ctx.db
        .query("workfeedShiftMappings")
        .withIndex("by_organizationId_and_companyId_and_startsAt", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("companyId", args.companyId),
        )
        .take(100);
      const previousSummaryContributions = [] as ReturnType<
        typeof scheduledShiftSummaryContribution
      >;
      for (const mapping of mappings) {
        const shift = await ctx.db.get("scheduledShifts", mapping.shiftId);
        if (shift?.organizationId === args.organizationId) {
          if (shift.dashboardSummaryTimeZone) {
            previousSummaryContributions.push(
              ...scheduledShiftSummaryContribution(
                shift,
                shift.dashboardSummaryTimeZone,
              ),
            );
          }
          await ctx.db.delete(shift._id);
        }
        await ctx.db.delete(mapping._id);
      }
      await reconcileDashboardSummaryContributions(
        ctx,
        previousSummaryContributions,
        [],
      );
      await ctx.scheduler.runAfter(0, internal.workfeedSync.retireCompanyData, {
        ...args,
        phase: mappings.length === 100 ? "shifts" : "employees",
      });
      return null;
    }

    if (args.phase === "employees") {
      const mappings = await ctx.db
        .query("workfeedEmployeeMappings")
        .withIndex(
          "by_organizationId_and_companyId_and_externalEmployeeId",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("companyId", args.companyId),
        )
        .take(50);
      for (const mapping of mappings) {
        const employee = await ctx.db.get("employees", mapping.employeeId);
        if (employee?.organizationId === args.organizationId) {
          await ctx.db.patch(employee._id, {
            active: false,
            updatedAt: Date.now(),
          });
          const assignments = await ctx.db
            .query("employeeLocationAssignments")
            .withIndex("by_organizationId_and_employeeId", (q) =>
              q
                .eq("organizationId", args.organizationId)
                .eq("employeeId", employee._id),
            )
            .take(MAX_LOCATIONS + 1);
          for (const assignment of assignments) {
            await ctx.db.delete(assignment._id);
          }
        }
        await ctx.db.delete(mapping._id);
      }
      await ctx.scheduler.runAfter(0, internal.workfeedSync.retireCompanyData, {
        ...args,
        phase: mappings.length === 50 ? "employees" : "roles",
      });
      return null;
    }

    const roles = await ctx.db
      .query("workfeedRoles")
      .withIndex(
        "by_organizationId_and_companyId_and_externalRoleId",
        (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("companyId", args.companyId),
      )
      .take(100);
    for (const role of roles) await ctx.db.delete(role._id);
    if (roles.length === 100) {
      await ctx.scheduler.runAfter(
        0,
        internal.workfeedSync.retireCompanyData,
        args,
      );
    } else if (args.resumeEmployeeCompletion) {
      await ctx.scheduler.runAfter(
        0,
        internal.workfeedSync.completeEmployeeSnapshot,
        args.resumeEmployeeCompletion,
      );
    } else if (args.resumeShiftRun) {
      await ctx.scheduler.runAfter(
        0,
        internal.workfeedSync.syncShiftChunk,
        args.resumeShiftRun,
      );
    }
    return null;
  },
});
