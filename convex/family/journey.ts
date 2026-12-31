import { ConvexError, v } from "convex/values";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { loadBranding, organizationBrandingValidator } from "../organization";
import { getOrganizationFromDatabase } from "../lib/auth";
import { getTestOrganization } from "../lib/testOrganizations";
import {
  isOpenAt,
  isOpenFor,
  isTrainingOpen,
  loadLessons,
  loadSignoffs,
} from "../lib/courses";
import {
  employeeProgram,
  isProgramOpenFor,
  loadModules,
  loadPrograms,
  programName,
} from "../lib/programs";
import { resolveTimeZone } from "../lib/timeZone";
import { isOutsideEngine } from "../../lib/auth-permissions";
import { dateKey, zonedStart } from "../../lib/date";
import { isAvatar } from "../../lib/family/avatar";
import {
  journeyProgress,
  numberedShiftDays,
  planDates,
  quizItems,
  signoffItems,
  stageLabels,
  waitingModules,
} from "../../lib/family/journey";
import {
  getEmployeeForUser,
  getMembers,
  getSettings,
  isSignedInPerson,
  loadAvatar,
  requireFamily,
  requireOwnEmployee,
  requireTrainee,
  setUserAvatar,
  type FamilyAuth,
} from "./access";
import { hasSeenReadIntro, visibleAnnouncements } from "./announcements";
import {
  avatarValidator,
  deadlineValidator,
  moduleBlockValidator,
  moduleStatusValidator,
  stageKindValidator,
} from "./schema";

type Ctx = QueryCtx | MutationCtx;
const SHIFT_LOOKBACK_MS = 16 * 60 * 60 * 1_000;

const familyPermissionsValidator = v.object({
  announce: v.boolean(),
  content: v.boolean(),
  people: v.boolean(),
  settings: v.boolean(),
});

/** What the SESAM FAMILY frame needs. Never throws, so the page can explain itself. */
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
      permissions: familyPermissionsValidator,
      showTeam: v.boolean(),
      timeZone: v.string(),
      employee: v.union(
        v.object({
          id: v.id("familyEmployees"),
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
    let auth: FamilyAuth;
    try {
      auth = await requireFamily(ctx);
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
      auth.permissions.has("family.people")
        ? null
        : ctx.db
            .query("familyEmployees")
            .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
            .take(1_000),
    ]);
    return {
      status: "ready" as const,
      userId: auth.userId,
      organizationName: organization?.name ?? "",
      branding,
      isTestOrganization: test !== null,
      hasEngine: !isOutsideEngine(auth.permissions),
      permissions: {
        announce: auth.permissions.has("family.announce"),
        content: auth.permissions.has("family.content"),
        people: auth.permissions.has("family.people"),
        settings: auth.permissions.has("family.settings"),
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

export const journeyModuleValidator = v.object({
  id: v.id("familyModules"),
  title: v.string(),
  summary: v.string(),
  minutes: v.number(),
  required: v.boolean(),
  approvedAt: v.union(v.number(), v.null()),
  // Points ticked off so far, out of all points.
  ticked: v.number(),
  items: v.number(),
  // Set once the employee has gone through the module.
  studiedAt: v.union(v.number(), v.null()),
  // Quiz answers that were right the first time.
  quiz: v.union(v.object({ correct: v.number(), total: v.number() }), v.null()),
});

const journeyDeadlineValidator = v.union(
  // The date is missing while the shift is not in the shift plan yet.
  deadlineValidator.extend({ date: v.union(v.string(), v.null()) }),
  v.null(),
);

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
      deadline: journeyDeadlineValidator,
      minutes: v.number(),
      completed: v.boolean(),
      modules: v.array(journeyModuleValidator),
    }),
  ),
  progress: v.object({ done: v.number(), total: v.number(), percent: v.number() }),
  // Gone through by the employee, but not approved by the onboarder yet.
  waiting: v.number(),
});

/** The module as a row in a list, with how far the employee is. */
export function moduleRow(training: Doc<"familyModules">, signoff?: Doc<"familySignoffs">) {
  const items = signoffItems(training.blocks);
  const ticked = new Set(signoff?.ticks.map((tick) => tick.itemId));
  return {
    id: training._id,
    title: training.title,
    summary: training.summary,
    minutes: training.minutes,
    required: training.required,
    approvedAt: signoff?.approvedAt ?? null,
    ticked: items.filter((item) => ticked.has(item.id)).length,
    items: items.length,
    studiedAt: signoff?.studiedAt ?? null,
    quiz: signoff?.quiz
      ? {
          correct: signoff.quiz.total - signoff.quiz.missed.length,
          total: signoff.quiz.total,
        }
      : null,
  };
}

/** The plans a person can read without following one. Editors also see templates. */
function readablePrograms(auth: FamilyAuth, programs: Doc<"familyPrograms">[]) {
  return auth.permissions.has("family.content")
    ? programs
    : programs.filter((row) => row.stages.length && isProgramOpenFor(auth, row));
}

/** Enough for the shifts a plan can number, also with more than one on some days. */
const MAX_PLANNED_SHIFTS = 400;

/** The days the employee has been or is going to be at work, from the shift plan. */
async function loadShiftDays(ctx: Ctx, employee: Doc<"familyEmployees">) {
  const { scheduleEmployeeId, organizationId, startDate } = employee;
  if (!scheduleEmployeeId) return [];
  const location =
    employee.locationId && (await ctx.db.get("locations", employee.locationId));
  const timeZone = await resolveTimeZone(ctx, organizationId, location ?? undefined);
  const shifts = await ctx.db
    .query("scheduledShifts")
    .withIndex("by_organizationId_and_employeeId_and_startsAt", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("employeeId", scheduleEmployeeId)
        .gte("startsAt", zonedStart(startDate, timeZone)),
    )
    .take(MAX_PLANNED_SHIFTS);
  return shifts.map((shift) => dateKey(shift.startsAt, timeZone));
}

async function buildJourney(
  ctx: Ctx,
  organizationId: string,
  program: Doc<"familyPrograms"> | null,
  employee: Doc<"familyEmployees"> | null,
) {
  const stages = program?.stages ?? [];
  const usesShifts = stages.some(
    (stage) => stage.kind === "shift" || stage.deadline?.unit === "shift",
  );
  const [modules, signoffs, shiftDays] = await Promise.all([
    loadModules(ctx, organizationId),
    loadSignoffs(ctx, employee),
    employee && usesShifts ? loadShiftDays(ctx, employee) : [],
  ]);
  const dates =
    employee &&
    planDates(
      stages,
      employee.startDate,
      employee.stageDates,
      numberedShiftDays(shiftDays, stages, employee.startDate, employee.stageDates),
    );
  const approved = new Set(employee?.approvedModuleIds);
  const labels = stageLabels(stages);
  return {
    stages: stages.map((stage) => {
      const list = stage.moduleIds.flatMap((id) => {
        const training = modules.get(id);
        if (training?.status !== "published") return [];
        return [moduleRow(training, signoffs.get(id))];
      });
      const required = list.filter((item) => item.required);
      return {
        id: stage.id,
        kind: stage.kind,
        label: labels.get(stage.id) ?? "",
        title: stage.title,
        goal: stage.goal,
        verify: stage.verify,
        date: dates?.stage(stage) ?? null,
        deadline: stage.deadline
          ? { ...stage.deadline, date: dates?.deadline(stage.deadline) ?? null }
          : null,
        minutes: list.reduce((sum, item) => sum + item.minutes, 0),
        completed:
          required.length > 0 && required.every((item) => item.approvedAt !== null),
        modules: list,
      };
    }),
    progress: journeyProgress(stages, modules, approved),
    waiting: employee ? waitingModules(stages, modules, employee).length : 0,
  };
}

export const mine = query({
  // A plan to read instead of one's own. Employees only have their own, unless they write plans.
  args: { programId: v.optional(v.string()) },
  returns: journeyValidator.extend({
    // Without an onboarding of their own, people can read the plan, but nothing is saved.
    preview: v.boolean(),
    programId: v.union(v.id("familyPrograms"), v.null()),
    // The plans to choose between in a preview.
    programs: v.array(v.object({ id: v.id("familyPrograms"), name: v.string() })),
    onboarderName: v.union(v.string(), v.null()),
    storeLeadName: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx);
    const [own, programs] = await Promise.all([
      getEmployeeForUser(ctx, auth.organizationId, auth.userId),
      loadPrograms(ctx, auth.organizationId),
    ]);
    const readable = readablePrograms(auth, programs);
    const asked =
      !own || auth.permissions.has("family.content")
        ? readable.find((row) => row._id === args.programId)
        : undefined;
    const employee = asked ? null : own;
    const program =
      asked ??
      (employee
        ? employeeProgram(programs, employee)
        : (readable.find((row) => !row.template) ?? null));
    const [journey, members] = await Promise.all([
      buildJourney(ctx, auth.organizationId, program, employee),
      employee ? getMembers(ctx, auth.organizationId) : null,
    ]);
    const name = (id: string | undefined) => (id && members?.get(id)?.name) || null;
    return {
      ...journey,
      preview: !employee,
      programId: program?._id ?? null,
      programs: employee
        ? []
        : readable
            .filter((row) => !row.template || row === program)
            .map((row) => ({ id: row._id, name: programName(row) })),
      onboarderName: name(employee?.onboarderUserId),
      storeLeadName: name(employee?.storeLeadUserId),
    };
  },
});

export const forEmployee = query({
  args: { employeeId: v.id("familyEmployees") },
  returns: journeyValidator,
  handler: async (ctx, args) => {
    const { auth, employee } = await requireTrainee(ctx, args.employeeId);
    const programs = await loadPrograms(ctx, auth.organizationId);
    return await buildJourney(
      ctx,
      auth.organizationId,
      employeeProgram(programs, employee),
      employee,
    );
  },
});

const fileUrlsValidator = v.array(
  v.object({ storageId: v.id("_storage"), url: v.string() }),
);

/** Links to the images and videos in a module. */
export async function fileUrls(ctx: Ctx, blocks: Doc<"familyModules">["blocks"]) {
  const storageIds: Id<"_storage">[] = blocks.flatMap((block) =>
    block.type === "image" || block.type === "video" ? [block.storageId] : [],
  );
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
    employeeId: v.optional(v.id("familyEmployees")),
    // The plan being read in a preview, which decides the stage and the next module.
    programId: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      id: v.id("familyModules"),
      title: v.string(),
      summary: v.string(),
      minutes: v.number(),
      required: v.boolean(),
      status: moduleStatusValidator,
      blocks: v.array(moduleBlockValidator),
      images: fileUrlsValidator,
      stageLabel: v.union(v.string(), v.null()),
      // Set when the module is a lesson in a course.
      course: v.union(v.object({ id: v.id("familyCourses"), title: v.string() }), v.null()),
      ticks: v.array(
        v.object({ itemId: v.string(), byName: v.string(), at: v.number() }),
      ),
      approvedAt: v.union(v.number(), v.null()),
      approvedByName: v.union(v.string(), v.null()),
      // The employee completed it alone, because there was nothing to sign off.
      selfCompleted: v.boolean(),
      studiedAt: v.union(v.number(), v.null()),
      // Quiz questions that were answered wrong the first time.
      quiz: v.union(
        v.object({ total: v.number(), missed: v.array(v.string()) }),
        v.null(),
      ),
      next: v.union(v.object({ id: v.id("familyModules"), title: v.string() }), v.null()),
      onboarderName: v.union(v.string(), v.null()),
      traineeName: v.union(v.string(), v.null()),
      canSign: v.boolean(),
      // The employee can go through it. Others only read it, and nothing is saved.
      canStudy: v.boolean(),
      updatedAt: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    let auth: FamilyAuth;
    let employee: Doc<"familyEmployees"> | null;
    if (args.employeeId) {
      ({ auth, employee } = await requireTrainee(ctx, args.employeeId));
    } else {
      auth = await requireFamily(ctx);
      employee = await getEmployeeForUser(ctx, auth.organizationId, auth.userId);
    }
    const moduleId = ctx.db.normalizeId("familyModules", args.moduleId);
    const training = moduleId && (await ctx.db.get("familyModules", moduleId));
    if (
      !training ||
      training.organizationId !== auth.organizationId ||
      (training.status === "draft" && !auth.permissions.has("family.content"))
    ) {
      return null;
    }
    const course = training.courseId
      ? await ctx.db.get("familyCourses", training.courseId)
      : null;
    // Modules are not limited to a plan, but a course can be for some locations.
    const open =
      !training.courseId ||
      (course !== null &&
        (employee ? isOpenAt(course, employee.locationId) : isOpenFor(auth, course)));
    if (!open && !auth.permissions.has("family.content")) return null;
    const programs = course ? [] : await loadPrograms(ctx, auth.organizationId);
    const readable = readablePrograms(auth, programs);
    const asked =
      !employee || (!args.employeeId && auth.permissions.has("family.content"))
        ? readable.find((row) => row._id === args.programId)
        : undefined;
    // Reading a plan as in mine, so nothing is saved on the editor's own onboarding.
    if (asked) employee = null;
    const [modules, signoff, images, members] = await Promise.all([
      course
        ? loadLessons(ctx, course).then(
            (lessons) => new Map(lessons.map((row) => [row._id, row])),
          )
        : loadModules(ctx, auth.organizationId),
      employee
        ? ctx.db
            .query("familySignoffs")
            .withIndex("by_organizationId_and_employeeId_and_moduleId", (q) =>
              q
                .eq("organizationId", auth.organizationId)
                .eq("employeeId", employee._id)
                .eq("moduleId", training._id),
            )
            .unique()
        : null,
      fileUrls(ctx, training.blocks),
      employee?.onboarderUserId ? getMembers(ctx, auth.organizationId) : null,
    ]);
    const program =
      asked ??
      (employee
        ? employeeProgram(programs, employee)
        : readable.find((row) =>
            row.stages.some((item) => item.moduleIds.includes(training._id)),
          ));
    const stages = program?.stages ?? [];
    const finished = new Set([
      ...(employee?.approvedModuleIds ?? []),
      ...(employee?.studiedModuleIds ?? []),
    ]);
    const plan = course ? course.lessonIds : stages.flatMap((item) => item.moduleIds);
    const position = plan.indexOf(training._id);
    // The one after this, or else the first one that was skipped.
    const next = [...plan.slice(position + 1), ...plan.slice(0, Math.max(position, 0))]
      .filter((id) => !finished.has(id))
      .map((id) => modules.get(id))
      .find((row) => row?.status === "published");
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
      stageLabel: course
        ? `Lektion ${position + 1}`
        : stage
          ? (stageLabels(stages).get(stage.id) ?? null)
          : null,
      course: course && { id: course._id, title: course.title },
      ticks: (signoff?.ticks ?? []).map(({ itemId, byName, at }) => ({
        itemId,
        byName,
        at,
      })),
      approvedAt: signoff?.approvedAt ?? null,
      approvedByName: signoff?.approvedByName ?? null,
      selfCompleted:
        signoff?.approvedAt !== undefined && signoff.approvedByUserId === employee?.userId,
      studiedAt: signoff?.studiedAt ?? null,
      quiz: signoff?.quiz ?? null,
      next: next ? { id: next._id, title: next.title } : null,
      onboarderName:
        (employee?.onboarderUserId && members?.get(employee.onboarderUserId)?.name) || null,
      traineeName: args.employeeId ? (employee?.name ?? null) : null,
      canSign:
        open &&
        args.employeeId !== undefined &&
        employee?.status === "active" &&
        training.status === "published",
      canStudy:
        open &&
        args.employeeId === undefined &&
        employee !== null &&
        training.status === "published",
      updatedAt: training.updatedAt,
    };
  },
});

/** The employee has gone through the module and hands it over to the onboarder. */
export const completeModule = mutation({
  args: {
    moduleId: v.id("familyModules"),
    // Quiz questions that were answered wrong the first time.
    missedIds: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireOwnEmployee(ctx);
    const training = await ctx.db.get("familyModules", args.moduleId);
    if (
      training?.organizationId !== auth.organizationId ||
      training.status !== "published" ||
      !(await isTrainingOpen(ctx, training, employee.locationId))
    ) {
      throw new ConvexError("Lektionen blev ikke fundet");
    }
    const signoff = await ctx.db
      .query("familySignoffs")
      .withIndex("by_organizationId_and_employeeId_and_moduleId", (q) =>
        q
          .eq("organizationId", auth.organizationId)
          .eq("employeeId", employee._id)
          .eq("moduleId", training._id),
      )
      .unique();
    // Repeating an approved module is practice and changes nothing.
    if (signoff?.approvedAt) return null;
    const now = Date.now();
    const questions = quizItems(training.blocks);
    const missed = new Set(args.missedIds);
    const selfCompleted = signoffItems(training.blocks).length === 0;
    const result = {
      moduleTitle: training.title,
      studiedAt: now,
      quiz: questions.length
        ? {
            total: questions.length,
            missed: questions.filter((item) => missed.has(item.id)).map((item) => item.text),
          }
        : undefined,
      ...(selfCompleted
        ? { approvedAt: now, approvedByUserId: auth.userId, approvedByName: auth.userName }
        : {}),
    };
    if (signoff) await ctx.db.patch("familySignoffs", signoff._id, result);
    else {
      await ctx.db.insert("familySignoffs", {
        organizationId: auth.organizationId,
        employeeId: employee._id,
        moduleId: training._id,
        ticks: [],
        ...result,
      });
    }
    const add = (ids: Id<"familyModules">[] = []) => [
      ...ids.filter((id) => id !== training._id),
      training._id,
    ];
    await ctx.db.patch("familyEmployees", employee._id, {
      studiedModuleIds: add(employee.studiedModuleIds),
      ...(selfCompleted ? { approvedModuleIds: add(employee.approvedModuleIds) } : {}),
    });
    return null;
  },
});

const shiftValidator = v.object({
  startsAt: v.number(),
  endsAt: v.number(),
  timeZone: v.string(),
  locationName: v.string(),
  roleName: v.union(v.string(), v.null()),
});

async function nextShift(ctx: Ctx, employee: Doc<"familyEmployees">, now: number) {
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
        waiting: v.number(),
        next: v.array(
          journeyModuleValidator.extend({
            stageLabel: v.string(),
            date: v.union(v.string(), v.null()),
            deadline: journeyDeadlineValidator,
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
        id: v.id("familyAnnouncements"),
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
        canViewReadStatus: v.boolean(),
      }),
    ),
    showAnnouncementIntro: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx);
    const employee = await getEmployeeForUser(ctx, auth.organizationId, auth.userId);
    const programs = employee ? await loadPrograms(ctx, auth.organizationId) : [];
    const [journey, shift, announcements, timeZone, seenReadIntro] = await Promise.all([
      employee
        ? buildJourney(ctx, auth.organizationId, employeeProgram(programs, employee), employee)
        : null,
      employee ? nextShift(ctx, employee, args.now) : null,
      // The browser sends the time, so a later one must not reveal scheduled news.
      visibleAnnouncements(ctx, auth, Math.min(args.now, Date.now())),
      resolveTimeZone(ctx, auth.organizationId),
      hasSeenReadIntro(ctx, auth),
    ]);
    return {
      journey: journey && {
        progress: journey.progress,
        waiting: journey.waiting,
        next: journey.stages
          .flatMap((stage) =>
            stage.modules
              .filter((item) => item.approvedAt === null && item.studiedAt === null)
              .map((item) => ({
                ...item,
                stageLabel: stage.label,
                date: stage.date,
                deadline: stage.deadline,
              })),
          )
          .slice(0, 3),
      },
      shift,
      shiftLinked: Boolean(employee?.scheduleEmployeeId),
      today: dateKey(args.now, timeZone),
      announcements,
      showAnnouncementIntro: !seenReadIntro,
    };
  },
});

/** The avatar is also used in ENGINE, so it needs no access to SESAM FAMILY. */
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
    if (employee) await ctx.db.patch("familyEmployees", employee._id, { avatar });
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
      recordRetentionMonths: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx);
    const row = await getSettings(ctx, auth.organizationId);
    return (
      row && {
        controllerName: row.controllerName,
        privacyContact: row.privacyContact,
        recordRetentionMonths: row.recordRetentionMonths,
      }
    );
  },
});
