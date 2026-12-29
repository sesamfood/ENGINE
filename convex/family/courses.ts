import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import {
  isOpenAt,
  isOpenFor,
  loadCourses,
  loadLessons,
  loadSignoffs,
  MAX_COURSES,
  requireRoomForLesson,
} from "../lib/courses";
import { listScopedLocationOptions } from "../locations";
import { quizItems, signoffItems } from "../../lib/family/journey";
import { getEmployeeForUser, requireFamily, requireText, requireTrainee } from "./access";
import { deleteModule, insertModule, readLocationIds, requireEditor } from "./content";
import { journeyModuleValidator, moduleRow } from "./journey";
import { courseFields, moduleStatusValidator } from "./schema";

const courseValidator = v.object({
  id: v.id("familyCourses"),
  title: v.string(),
  summary: v.string(),
  status: moduleStatusValidator,
  // The published lessons, which are the ones staff see.
  lessons: v.array(journeyModuleValidator),
});

async function withLessons(
  ctx: QueryCtx,
  course: Doc<"familyCourses">,
  signoffs: Awaited<ReturnType<typeof loadSignoffs>>,
) {
  const lessons = await loadLessons(ctx, course);
  return {
    id: course._id,
    title: course.title,
    summary: course.summary,
    status: course.status,
    lessons: lessons
      .filter((lesson) => lesson.status === "published")
      .map((lesson) => moduleRow(lesson, signoffs.get(lesson._id))),
  };
}

const byTitle = (a: { title: string }, b: { title: string }) =>
  a.title.localeCompare(b.title, "da");

/** The courses the user can take. Those who write content see all of them, drafts included. */
export const list = query({
  args: {},
  returns: v.object({ courses: v.array(courseValidator), canEdit: v.boolean() }),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx);
    const seesAll = auth.permissions.has("family.content");
    const [employee, courses] = await Promise.all([
      getEmployeeForUser(ctx, auth.organizationId, auth.userId),
      loadCourses(ctx, auth.organizationId),
    ]);
    const signoffs = await loadSignoffs(ctx, employee);
    const open = courses.filter(
      (course) =>
        seesAll ||
        (employee ? isOpenAt(course, employee.locationId) : isOpenFor(auth, course)),
    );
    const rows = await Promise.all(open.map((course) => withLessons(ctx, course, signoffs)));
    return {
      courses: rows.filter((course) => seesAll || course.lessons.length).sort(byTitle),
      canEdit: seesAll && auth.locationScope.all,
    };
  },
});

export const get = query({
  args: { courseId: v.string() },
  returns: v.union(
    courseValidator.extend({
      canEdit: v.boolean(),
      // The user looks at the course without taking it, so nothing is saved.
      preview: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx);
    const course = await findCourse(ctx, auth.organizationId, args.courseId);
    if (!course) return null;
    const seesAll = auth.permissions.has("family.content");
    const employee = await getEmployeeForUser(ctx, auth.organizationId, auth.userId);
    const open = employee ? isOpenAt(course, employee.locationId) : isOpenFor(auth, course);
    if (!open && !seesAll) return null;
    return {
      ...(await withLessons(ctx, course, await loadSignoffs(ctx, employee))),
      canEdit: seesAll && auth.locationScope.all,
      preview: !employee || !open,
    };
  },
});

/** The trainee's courses, for the onboarder. */
export const forEmployee = query({
  args: { employeeId: v.id("familyEmployees") },
  returns: v.array(courseValidator),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireTrainee(ctx, args.employeeId);
    const [courses, signoffs] = await Promise.all([
      loadCourses(ctx, auth.organizationId),
      loadSignoffs(ctx, employee),
    ]);
    const rows = await Promise.all(
      courses
        .filter((course) => isOpenAt(course, employee.locationId))
        .map((course) => withLessons(ctx, course, signoffs)),
    );
    return rows.filter((course) => course.lessons.length).sort(byTitle);
  },
});

export const getForEdit = query({
  args: { courseId: v.string() },
  returns: v.union(
    v.object({
      ...courseFields,
      id: v.id("familyCourses"),
      status: moduleStatusValidator,
      lessons: v.array(
        v.object({
          id: v.id("familyModules"),
          title: v.string(),
          minutes: v.number(),
          required: v.boolean(),
          status: moduleStatusValidator,
          items: v.number(),
          questions: v.number(),
          blocks: v.number(),
        }),
      ),
      locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx, "family.content");
    const course = await findCourse(ctx, auth.organizationId, args.courseId);
    if (!course || !auth.locationScope.all) return null;
    const [lessons, locations] = await Promise.all([
      loadLessons(ctx, course),
      listScopedLocationOptions(ctx, auth.organizationId, auth.locationScope),
    ]);
    const known = new Set(locations.map(({ id }) => id));
    return {
      id: course._id,
      title: course.title,
      summary: course.summary,
      status: course.status,
      // Leaves out locations that were deleted later.
      locationIds: course.locationIds && course.locationIds.filter((id) => known.has(id)),
      lessons: lessons.map((lesson) => ({
        id: lesson._id,
        title: lesson.title,
        minutes: lesson.minutes,
        required: lesson.required,
        status: lesson.status,
        items: signoffItems(lesson.blocks).length,
        questions: quizItems(lesson.blocks).length,
        blocks: lesson.blocks.length,
      })),
      locations,
    };
  },
});

async function findCourse(ctx: QueryCtx | MutationCtx, organizationId: string, courseId: string) {
  const id = ctx.db.normalizeId("familyCourses", courseId);
  const course = id && (await ctx.db.get("familyCourses", id));
  return course && course.organizationId === organizationId ? course : null;
}

async function requireCourse(ctx: MutationCtx, courseId: Id<"familyCourses">) {
  const auth = await requireEditor(ctx);
  const course = await findCourse(ctx, auth.organizationId, courseId);
  if (!course) throw new ConvexError("Kurset blev ikke fundet");
  return { auth, course };
}

export const create = mutation({
  args: { title: v.string() },
  returns: v.id("familyCourses"),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    if ((await loadCourses(ctx, auth.organizationId)).length >= MAX_COURSES) {
      throw new ConvexError(`Der kan højst være ${MAX_COURSES} kurser`);
    }
    return await ctx.db.insert("familyCourses", {
      organizationId: auth.organizationId,
      title: requireText(args.title, "Titel", 100),
      summary: "",
      locationIds: null,
      status: "draft",
      lessonIds: [],
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
  },
});

/** Publishing a draft course also publishes the lessons in it that have content. */
export const save = mutation({
  args: { courseId: v.id("familyCourses"), ...courseFields, status: moduleStatusValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, course } = await requireCourse(ctx, args.courseId);
    const locationIds = await readLocationIds(ctx, auth.organizationId, args.locationIds);
    const change = { updatedAt: Date.now(), updatedByName: auth.userName };
    if (args.status === "published" && course.status === "draft") {
      const ready = (await loadLessons(ctx, course)).filter((lesson) => lesson.blocks.length);
      if (!ready.length) {
        throw new ConvexError("Lav mindst én lektion med indhold, før du udgiver kurset");
      }
      for (const lesson of ready) {
        if (lesson.status === "published") continue;
        await ctx.db.patch("familyModules", lesson._id, { status: "published", ...change });
      }
    }
    await ctx.db.patch("familyCourses", course._id, {
      title: requireText(args.title, "Titel", 100),
      summary: requireText(args.summary, "Kort beskrivelse", 300, false),
      locationIds,
      status: args.status,
      ...change,
    });
    return null;
  },
});

export const addLesson = mutation({
  args: { courseId: v.id("familyCourses"), title: v.string() },
  returns: v.id("familyModules"),
  handler: async (ctx, args) => {
    const { auth, course } = await requireCourse(ctx, args.courseId);
    requireRoomForLesson(course);
    const lessonId = await insertModule(ctx, auth, args.title, course._id);
    await ctx.db.patch("familyCourses", course._id, {
      lessonIds: [...course.lessonIds, lessonId],
    });
    return lessonId;
  },
});

export const reorderLessons = mutation({
  args: { courseId: v.id("familyCourses"), lessonIds: v.array(v.id("familyModules")) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { course } = await requireCourse(ctx, args.courseId);
    if ([...args.lessonIds].sort().join() !== [...course.lessonIds].sort().join()) {
      throw new ConvexError("Lektionerne er ændret imens. Prøv igen");
    }
    await ctx.db.patch("familyCourses", course._id, { lessonIds: args.lessonIds });
    return null;
  },
});

export const remove = mutation({
  args: { courseId: v.id("familyCourses") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { course } = await requireCourse(ctx, args.courseId);
    for (const lesson of await loadLessons(ctx, course)) await deleteModule(ctx, lesson);
    await ctx.db.delete("familyCourses", course._id);
    return null;
  },
});
