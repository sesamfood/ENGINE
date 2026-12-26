import { ConvexError, v } from "convex/values";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { loadBranding, organizationBrandingValidator } from "../organization";
import { getOrganizationFromDatabase } from "../lib/auth";
import { getTestOrganization } from "../lib/testOrganizations";
import { resolveTimeZone } from "../lib/timeZone";
import { isMindOnly } from "../../lib/auth-permissions";
import { dateKey } from "../../lib/date";
import { isAvatar } from "../../lib/mind/avatar";
import {
  journeyProgress,
  signoffItems,
  stageDate,
  stageLabels,
} from "../../lib/mind/journey";
import {
  getEmployeeForUser,
  getMembers,
  getSettings,
  isSignedInPerson,
  loadAvatar,
  requireMind,
  requireTrainee,
  setUserAvatar,
  type MindAuth,
} from "./access";
import { visibleAnnouncements } from "./announcements";
import {
  avatarValidator,
  moduleBlockValidator,
  moduleStatusValidator,
  stageKindValidator,
} from "./schema";

type Ctx = QueryCtx | MutationCtx;
const MAX_MODULES = 300;
const SHIFT_LOOKBACK_MS = 16 * 60 * 60 * 1_000;

export async function loadProgram(ctx: Ctx, organizationId: string) {
  const [program, modules] = await Promise.all([
    ctx.db
      .query("mindPrograms")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique(),
    ctx.db
      .query("mindModules")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .take(MAX_MODULES),
  ]);
  return {
    stages: program?.stages ?? [],
    modules: new Map(modules.map((row) => [row._id, row])),
  };
}

const mindPermissionsValidator = v.object({
  announce: v.boolean(),
  content: v.boolean(),
  people: v.boolean(),
  settings: v.boolean(),
});

/** What the SESAM MIND frame needs. Never throws, so the page can explain itself. */
export const getContext = query({
  args: {},
  returns: v.union(
    v.object({ status: v.literal("noAccess"), message: v.string() }),
    v.object({
      status: v.literal("ready"),
      userId: v.string(),
      organizationName: v.string(),
      branding: organizationBrandingValidator,
      isTestOrganization: v.boolean(),
      hasEngine: v.boolean(),
      permissions: mindPermissionsValidator,
      showTeam: v.boolean(),
      timeZone: v.string(),
      employee: v.union(
        v.object({
          id: v.id("mindEmployees"),
          name: v.string(),
          title: v.string(),
          infoSubmitted: v.boolean(),
        }),
        v.null(),
      ),
      userName: v.string(),
      avatar: v.union(avatarValidator, v.null()),
    }),
  ),
  handler: async (ctx) => {
    let auth: MindAuth;
    try {
      auth = await requireMind(ctx);
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      return {
        status: "noAccess" as const,
        message: typeof error.data === "string" ? error.data : "Du har ikke adgang",
      };
    }
    const { organizationId } = auth;
    const [organization, branding, test, timeZone, employee, staff] = await Promise.all([
      ctx.runQuery(components.betterAuth.lookup.organization, { organizationId }),
      loadBranding(ctx, organizationId),
      getTestOrganization(ctx, organizationId),
      resolveTimeZone(ctx, organizationId),
      getEmployeeForUser(ctx, organizationId, auth.userId),
      auth.permissions.has("mind.people")
        ? null
        : ctx.db
            .query("mindEmployees")
            .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
            .take(1_000),
    ]);
    return {
      status: "ready" as const,
      userId: auth.userId,
      organizationName: organization?.name ?? "",
      branding,
      isTestOrganization: test !== null,
      hasEngine: !isMindOnly(auth.permissions),
      permissions: {
        announce: auth.permissions.has("mind.announce"),
        content: auth.permissions.has("mind.content"),
        people: auth.permissions.has("mind.people"),
        settings: auth.permissions.has("mind.settings"),
      },
      showTeam:
        staff === null ||
        staff.some(
          (row) =>
            row.status === "active" &&
            row.userId !== auth.userId &&
            (row.onboarderUserId === auth.userId || row.storeLeadUserId === auth.userId),
        ),
      timeZone,
      employee: employee && {
        id: employee._id,
        name: employee.name,
        title: employee.title,
        infoSubmitted: employee.infoSubmittedAt !== undefined,
      },
      userName: auth.userName,
      avatar: await loadAvatar(ctx, organizationId, auth.userId, employee),
    };
  },
});

const journeyModuleValidator = v.object({
  id: v.id("mindModules"),
  title: v.string(),
  summary: v.string(),
  minutes: v.number(),
  required: v.boolean(),
  approvedAt: v.union(v.number(), v.null()),
  // Points ticked off so far, out of all points.
  ticked: v.number(),
  items: v.number(),
});

const journeyValidator = v.object({
  stages: v.array(
    v.object({
      id: v.string(),
      kind: stageKindValidator,
      label: v.string(),
      title: v.string(),
      goal: v.string(),
      verify: v.string(),
      date: v.union(v.string(), v.null()),
      minutes: v.number(),
      completed: v.boolean(),
      modules: v.array(journeyModuleValidator),
    }),
  ),
  progress: v.object({ done: v.number(), total: v.number(), percent: v.number() }),
});

async function buildJourney(
  ctx: Ctx,
  organizationId: string,
  employee: Doc<"mindEmployees"> | null,
) {
  const [{ stages, modules }, signoffs] = await Promise.all([
    loadProgram(ctx, organizationId),
    employee
      ? ctx.db
          .query("mindSignoffs")
          .withIndex("by_organizationId_and_employeeId_and_moduleId", (q) =>
            q.eq("organizationId", organizationId).eq("employeeId", employee._id),
          )
          .take(MAX_MODULES)
      : [],
  ]);
  const signoffByModule = new Map(signoffs.map((row) => [row.moduleId, row]));
  const approved = new Set(employee?.approvedModuleIds);
  const labels = stageLabels(stages);
  return {
    stages: stages.map((stage) => {
      const list = stage.moduleIds.flatMap((id) => {
        const training = modules.get(id);
        if (training?.status !== "published") return [];
        const signoff = signoffByModule.get(id);
        const items = signoffItems(training.blocks);
        const ticked = new Set(signoff?.ticks.map((tick) => tick.itemId));
        return [
          {
            id,
            title: training.title,
            summary: training.summary,
            minutes: training.minutes,
            required: training.required,
            approvedAt: signoff?.approvedAt ?? null,
            ticked: items.filter((item) => ticked.has(item.id)).length,
            items: items.length,
          },
        ];
      });
      const required = list.filter((item) => item.required);
      return {
        id: stage.id,
        kind: stage.kind,
        label: labels.get(stage.id) ?? "",
        title: stage.title,
        goal: stage.goal,
        verify: stage.verify,
        date: employee
          ? stageDate(stage, employee.startDate, employee.stageDates)
          : null,
        minutes: list.reduce((sum, item) => sum + item.minutes, 0),
        completed:
          required.length > 0 && required.every((item) => item.approvedAt !== null),
        modules: list,
      };
    }),
    progress: journeyProgress(stages, modules, approved),
  };
}

export const mine = query({
  args: {},
  returns: v.union(
    journeyValidator.extend({
      // Editors without an onboarding of their own see the plan as staff do.
      preview: v.boolean(),
      onboarderName: v.union(v.string(), v.null()),
      storeLeadName: v.union(v.string(), v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const auth = await requireMind(ctx);
    const employee = await getEmployeeForUser(ctx, auth.organizationId, auth.userId);
    if (!employee && !auth.permissions.has("mind.content")) return null;
    const [journey, members] = await Promise.all([
      buildJourney(ctx, auth.organizationId, employee),
      employee ? getMembers(ctx, auth.organizationId) : null,
    ]);
    const name = (id: string | undefined) => (id && members?.get(id)?.name) || null;
    return {
      ...journey,
      preview: !employee,
      onboarderName: name(employee?.onboarderUserId),
      storeLeadName: name(employee?.storeLeadUserId),
    };
  },
});

export const forEmployee = query({
  args: { employeeId: v.id("mindEmployees") },
  returns: journeyValidator,
  handler: async (ctx, args) => {
    const { auth, employee } = await requireTrainee(ctx, args.employeeId);
    return await buildJourney(ctx, auth.organizationId, employee);
  },
});

const imageUrlsValidator = v.array(
  v.object({ storageId: v.id("_storage"), url: v.string() }),
);

export async function imageUrls(ctx: Ctx, storageIds: Id<"_storage">[]) {
  const urls = await Promise.all(
    [...new Set(storageIds)].map(async (storageId) => {
      const url = await ctx.storage.getUrl(storageId);
      return url ? [{ storageId, url }] : [];
    }),
  );
  return urls.flat();
}

export const getModule = query({
  args: {
    moduleId: v.string(),
    // Set by the onboarder to see and sign off a trainee's module.
    employeeId: v.optional(v.id("mindEmployees")),
  },
  returns: v.union(
    v.object({
      id: v.id("mindModules"),
      title: v.string(),
      summary: v.string(),
      minutes: v.number(),
      required: v.boolean(),
      status: moduleStatusValidator,
      blocks: v.array(moduleBlockValidator),
      images: imageUrlsValidator,
      stageLabel: v.union(v.string(), v.null()),
      ticks: v.array(
        v.object({ itemId: v.string(), byName: v.string(), at: v.number() }),
      ),
      approvedAt: v.union(v.number(), v.null()),
      approvedByName: v.union(v.string(), v.null()),
      traineeName: v.union(v.string(), v.null()),
      canSign: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    let auth: MindAuth;
    let employee: Doc<"mindEmployees"> | null;
    if (args.employeeId) {
      ({ auth, employee } = await requireTrainee(ctx, args.employeeId));
    } else {
      auth = await requireMind(ctx);
      employee = await getEmployeeForUser(ctx, auth.organizationId, auth.userId);
    }
    const moduleId = ctx.db.normalizeId("mindModules", args.moduleId);
    const training = moduleId && (await ctx.db.get("mindModules", moduleId));
    if (
      !training ||
      training.organizationId !== auth.organizationId ||
      (training.status === "draft" && !auth.permissions.has("mind.content"))
    ) {
      return null;
    }
    const [{ stages }, signoff, images] = await Promise.all([
      loadProgram(ctx, auth.organizationId),
      employee
        ? ctx.db
            .query("mindSignoffs")
            .withIndex("by_organizationId_and_employeeId_and_moduleId", (q) =>
              q
                .eq("organizationId", auth.organizationId)
                .eq("employeeId", employee._id)
                .eq("moduleId", training._id),
            )
            .unique()
        : null,
      imageUrls(
        ctx,
        training.blocks.flatMap((block) =>
          block.type === "image" ? [block.storageId] : [],
        ),
      ),
    ]);
    const stage = stages.find((item) => item.moduleIds.includes(training._id));
    return {
      id: training._id,
      title: training.title,
      summary: training.summary,
      minutes: training.minutes,
      required: training.required,
      status: training.status,
      blocks: training.blocks,
      images,
      stageLabel: stage ? (stageLabels(stages).get(stage.id) ?? null) : null,
      ticks: (signoff?.ticks ?? []).map(({ itemId, byName, at }) => ({
        itemId,
        byName,
        at,
      })),
      approvedAt: signoff?.approvedAt ?? null,
      approvedByName: signoff?.approvedByName ?? null,
      traineeName: args.employeeId ? (employee?.name ?? null) : null,
      canSign:
        args.employeeId !== undefined &&
        employee?.status === "active" &&
        training.status === "published",
    };
  },
});

const shiftValidator = v.object({
  startsAt: v.number(),
  endsAt: v.number(),
  timeZone: v.string(),
  locationName: v.string(),
  roleName: v.union(v.string(), v.null()),
});

async function nextShift(ctx: Ctx, employee: Doc<"mindEmployees">, now: number) {
  const { scheduleEmployeeId, organizationId } = employee;
  if (!scheduleEmployeeId) return null;
  const shifts = await ctx.db
    .query("scheduledShifts")
    .withIndex("by_organizationId_and_employeeId_and_startsAt", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("employeeId", scheduleEmployeeId)
        .gt("startsAt", now - SHIFT_LOOKBACK_MS),
    )
    .take(10);
  const shift = shifts.find((row) => row.endsAt > now);
  if (!shift) return null;
  const location = await ctx.db.get("locations", shift.locationId);
  return {
    startsAt: shift.startsAt,
    endsAt: shift.endsAt,
    timeZone: await resolveTimeZone(ctx, organizationId, location ?? undefined),
    locationName: location?.name ?? "",
    roleName: shift.roleName,
  };
}

export const home = query({
  // The browser passes the time, so the result can be cached.
  args: { now: v.number() },
  returns: v.object({
    journey: v.union(
      v.object({
        progress: v.object({
          done: v.number(),
          total: v.number(),
          percent: v.number(),
        }),
        next: v.array(
          journeyModuleValidator.extend({
            stageLabel: v.string(),
            date: v.union(v.string(), v.null()),
          }),
        ),
      }),
      v.null(),
    ),
    shift: v.union(shiftValidator, v.null()),
    shiftLinked: v.boolean(),
    today: v.string(),
    announcements: v.array(
      v.object({
        id: v.id("mindAnnouncements"),
        title: v.string(),
        category: v.string(),
        slides: v.array(
          v.object({
            text: v.string(),
            alt: v.string(),
            imageUrl: v.union(v.string(), v.null()),
          }),
        ),
        requireAck: v.boolean(),
        publishAt: v.number(),
        authorName: v.string(),
        readAt: v.union(v.number(), v.null()),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const auth = await requireMind(ctx);
    const employee = await getEmployeeForUser(ctx, auth.organizationId, auth.userId);
    const [journey, shift, announcements, timeZone] = await Promise.all([
      employee ? buildJourney(ctx, auth.organizationId, employee) : null,
      employee ? nextShift(ctx, employee, args.now) : null,
      // The browser sends the time, so a later one must not reveal scheduled news.
      visibleAnnouncements(ctx, auth, Math.min(args.now, Date.now())),
      resolveTimeZone(ctx, auth.organizationId),
    ]);
    return {
      journey: journey && {
        progress: journey.progress,
        next: journey.stages
          .flatMap((stage) =>
            stage.modules
              .filter((item) => item.approvedAt === null)
              .map((item) => ({ ...item, stageLabel: stage.label, date: stage.date })),
          )
          .slice(0, 3),
      },
      shift,
      shiftLinked: Boolean(employee?.scheduleEmployeeId),
      today: dateKey(args.now, timeZone),
      announcements,
    };
  },
});

/** The avatar is also used in ENGINE, so it needs no access to SESAM MIND. */
export const saveAvatar = mutation({
  args: { avatar: avatarValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await getOrganizationFromDatabase(ctx);
    if (!isSignedInPerson(auth)) throw new ConvexError("Du har ikke adgang");
    const { organizationId, userId } = auth;
    const { avatar } = args;
    if (!isAvatar(avatar)) throw new ConvexError("Avataren er ugyldig");
    const employee = await getEmployeeForUser(ctx, organizationId, userId);
    if (employee) await ctx.db.patch("mindEmployees", employee._id, { avatar });
    else await setUserAvatar(ctx, organizationId, userId, avatar);
    return null;
  },
});

/** The facts behind the privacy notice. */
export const getPrivacyFacts = query({
  args: {},
  returns: v.union(
    v.object({
      controllerName: v.string(),
      privacyContact: v.string(),
      payrollRetentionMonths: v.number(),
      recordRetentionMonths: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const auth = await requireMind(ctx);
    const row = await getSettings(ctx, auth.organizationId);
    return (
      row && {
        controllerName: row.controllerName,
        privacyContact: row.privacyContact,
        payrollRetentionMonths: row.payrollRetentionMonths,
        recordRetentionMonths: row.recordRetentionMonths,
      }
    );
  },
});
