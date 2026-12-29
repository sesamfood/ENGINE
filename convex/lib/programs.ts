import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { MindAuth } from "../mind/access";

type Ctx = QueryCtx | MutationCtx;
type Program = Doc<"mindPrograms">;

/** Onboarding plans and templates together. */
export const MAX_PROGRAMS = 50;

/** Oldest first. */
export async function loadPrograms(ctx: Ctx, organizationId: string) {
  return await ctx.db
    .query("mindPrograms")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .take(MAX_PROGRAMS);
}

/** Modules are shared by all plans. Lessons belong to a course and are never in a plan. */
export async function loadModules(ctx: Ctx, organizationId: string) {
  const rows = await ctx.db
    .query("mindModules")
    .withIndex("by_organizationId_and_courseId", (q) =>
      q.eq("organizationId", organizationId).eq("courseId", undefined),
    )
    .take(300);
  return new Map(rows.map((row) => [row._id, row]));
}

/** The plan from before there could be more than one has no name. */
export const programName = (program: Program) => program.name ?? "Onboardingplan";

export function isProgramOpenAt(program: Program, locationId: Id<"locations">) {
  return !program.template && (program.locationIds?.includes(locationId) ?? true);
}

/** The same for users without an employment, who go by the locations they have access to. */
export function isProgramOpenFor(auth: MindAuth, program: Program) {
  return (
    !program.template &&
    (auth.locationScope.all ||
      (program.locationIds?.some((id) => auth.locationScope.ids.has(id)) ?? true))
  );
}

/** The chosen plan, or the oldest one at the location when none was chosen. */
export function employeeProgram(
  programs: Program[],
  employee: Pick<Doc<"mindEmployees">, "programId" | "locationId">,
) {
  return (
    programs.find((row) =>
      employee.programId
        ? row._id === employee.programId
        : isProgramOpenAt(row, employee.locationId),
    ) ?? null
  );
}
