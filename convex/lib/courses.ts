import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { MindAuth } from "../mind/access";

type Ctx = QueryCtx | MutationCtx;
type Course = Doc<"mindCourses">;

export const MAX_COURSES = 50;
export const MAX_LESSONS = 30;
/** Enough for every module and lesson, plus the ones deleted since. */
export const MAX_SIGNOFFS = 2_000;

/** Whether staff at the location can take the course. */
export function isOpenAt(course: Course, locationId: Id<"locations">) {
  return (
    course.status === "published" &&
    (course.locationIds === null || course.locationIds.includes(locationId))
  );
}

/** The same for users without an employment, who go by the locations they have access to. */
export function isOpenFor(auth: MindAuth, course: Course) {
  return (
    course.status === "published" &&
    (course.locationIds === null ||
      auth.locationScope.all ||
      course.locationIds.some((id) => auth.locationScope.ids.has(id)))
  );
}

/** Modules in the plan are for everyone. A lesson follows its course. */
export async function isTrainingOpen(
  ctx: Ctx,
  training: Doc<"mindModules">,
  locationId: Id<"locations">,
) {
  if (!training.courseId) return true;
  const course = await ctx.db.get("mindCourses", training.courseId);
  return course !== null && isOpenAt(course, locationId);
}

export async function loadCourses(ctx: Ctx, organizationId: string) {
  return await ctx.db
    .query("mindCourses")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .take(MAX_COURSES);
}

/** The lessons in the course's order, drafts included. */
export async function loadLessons(ctx: Ctx, course: Course) {
  const rows = await ctx.db
    .query("mindModules")
    .withIndex("by_organizationId_and_courseId", (q) =>
      q.eq("organizationId", course.organizationId).eq("courseId", course._id),
    )
    .take(MAX_LESSONS);
  const byId = new Map(rows.map((row) => [row._id, row]));
  return course.lessonIds.flatMap((id) => byId.get(id) ?? []);
}

/** The employee's sign-offs by module. Empty without an employee. */
export async function loadSignoffs(ctx: Ctx, employee: Doc<"mindEmployees"> | null) {
  const rows = employee
    ? await ctx.db
        .query("mindSignoffs")
        .withIndex("by_organizationId_and_employeeId_and_moduleId", (q) =>
          q.eq("organizationId", employee.organizationId).eq("employeeId", employee._id),
        )
        .take(MAX_SIGNOFFS)
    : [];
  return new Map(rows.map((row) => [row.moduleId, row]));
}

/** Counts the lessons each employee has gone through that wait for the onboarder. */
export async function loadWaitingLessons(
  ctx: Ctx,
  organizationId: string,
  employees: Doc<"mindEmployees">[],
  planModules: ReadonlyMap<Id<"mindModules">, unknown>,
) {
  const waiting = (employee: Doc<"mindEmployees">) => {
    const approved = new Set(employee.approvedModuleIds);
    return (employee.studiedModuleIds ?? []).filter(
      (id) => !approved.has(id) && !planModules.has(id),
    );
  };
  // Only these lessons are read, not every course's content.
  const ids = new Set(employees.flatMap((row) => (row.status === "active" ? waiting(row) : [])));
  if (!ids.size) return () => 0;
  const [courses, lessons] = await Promise.all([
    loadCourses(ctx, organizationId),
    Promise.all([...ids].map((id) => ctx.db.get("mindModules", id))),
  ]);
  const courseById = new Map(courses.map((course) => [course._id, course]));
  const courseByLesson = new Map(
    lessons.flatMap((row) => {
      const course = row?.courseId && courseById.get(row.courseId);
      return course && row.status === "published" ? [[row._id, course] as const] : [];
    }),
  );
  return (employee: Doc<"mindEmployees">) =>
    waiting(employee).filter((id) => {
      const course = courseByLesson.get(id);
      return course !== undefined && isOpenAt(course, employee.locationId);
    }).length;
}

export function requireRoomForLesson(course: Course) {
  if (course.lessonIds.length >= MAX_LESSONS) {
    throw new ConvexError(`Et kursus kan højst have ${MAX_LESSONS} lektioner`);
  }
}
