import { addDays } from "../date";

type Block = {
  id: string;
  type: string;
  items?: readonly { id: string; term?: string; text?: string }[];
  title?: string;
};

export type SignoffItem = { id: string; label: string };

/** The points in a module that the onboarder signs off, in order. */
export function signoffItems(blocks: readonly Block[]): SignoffItem[] {
  return blocks.flatMap((block) => {
    if (block.type === "checklist" || block.type === "questions") {
      return (block.items ?? []).map((item) => ({
        id: item.id,
        label: item.term ?? item.text ?? "",
      }));
    }
    if (block.type === "exercise") {
      return [{ id: block.id, label: block.title ?? "" }];
    }
    return [];
  });
}

type QuizItem = {
  id: string;
  text: string;
  choices: readonly { id: string; text: string }[];
  correctId: string;
  explanation: string;
};

export function quizItems<Item extends QuizItem>(
  blocks: readonly ({ type: "quiz"; items: Item[] } | { type: string })[],
): Item[] {
  return blocks.flatMap((block) =>
    block.type === "quiz" && "items" in block ? block.items : [],
  );
}

/** The last shift or day in the employment to finish a stage on. */
type Deadline = { unit: "shift" | "day"; count: number };

type Stage<ModuleId extends string> = {
  id: string;
  kind: "introduction" | "shift" | "checkin";
  shift?: number | null;
  day: number | null;
  moduleIds: readonly ModuleId[];
};

export const MAX_SHIFT = 200;
export const MAX_DAY = 730;

/** The shift number of each shift stage. Those without one follow the stage before. */
export function stageShifts(stages: readonly Pick<Stage<string>, "id" | "kind" | "shift">[]) {
  let last = 0;
  return new Map(
    stages.flatMap((stage) =>
      stage.kind === "shift" ? [[stage.id, (last = stage.shift ?? last + 1)] as const] : [],
    ),
  );
}

const inRange = (value: number | null, max: number) =>
  value !== null && Number.isInteger(value) && value >= 1 && value <= max;

/** What is wrong with the numbers on a stage, and in which field. */
export function stageProblem(
  stage: Pick<Stage<string>, "kind" | "shift" | "day"> & { deadline?: Deadline | null },
) {
  const { kind, shift = null, day, deadline } = stage;
  if (kind === "shift" && shift !== null && !inRange(shift, MAX_SHIFT)) {
    return { field: "start", message: `Skriv et vagtnummer fra 1 til ${MAX_SHIFT}` };
  }
  if (kind === "checkin" && !inRange(day, MAX_DAY)) {
    return { field: "start", message: `Skriv en dag fra 1 til ${MAX_DAY}` };
  }
  if (!deadline) return null;
  const max = deadline.unit === "shift" ? MAX_SHIFT : MAX_DAY;
  if (!inRange(deadline.count, max)) {
    return { field: "deadline", message: `Skriv en frist fra 1 til ${max}` };
  }
  const start =
    kind === "shift" && deadline.unit === "shift"
      ? shift
      : kind === "checkin" && deadline.unit === "day"
        ? day
        : null;
  return start !== null && deadline.count < start
    ? {
        field: "deadline",
        message: `Fristen kan ikke ligge før ${kind === "shift" ? "vagt" : "dag"} ${start}, hvor modulet er planlagt`,
      }
    : null;
}

/** "SHIFT 2" for the second shift, and so on. */
export function stageLabels(
  stages: readonly Pick<Stage<string>, "id" | "kind" | "shift" | "day">[],
) {
  const shifts = stageShifts(stages);
  return new Map(
    stages.map((stage) => [
      stage.id,
      stage.kind === "shift"
        ? `SHIFT ${shifts.get(stage.id)}`
        : stage.kind === "checkin"
          ? `DAY ${stage.day ?? "?"}`
          : "DAY ONE",
    ]),
  );
}

type Planned = readonly { stageId: string; date: string }[];

/** Days with a shift in the shift plan. The introduction is not one of the numbered shifts. */
export function numberedShiftDays(
  days: readonly string[],
  stages: readonly Pick<Stage<string>, "id" | "kind">[],
  startDate: string,
  planned: Planned,
) {
  const introductions = new Set(
    stages
      .filter((stage) => stage.kind === "introduction")
      .map((stage) => planned.find((item) => item.stageId === stage.id)?.date ?? startDate),
  );
  return [...new Set(days)].filter((day) => !introductions.has(day)).sort();
}

/**
 * Dates for the stages and deadlines of one employee. The start date is day 1. A date set by
 * the onboarder comes before the one from the shift plan.
 */
export function planDates(
  stages: readonly Pick<Stage<string>, "id" | "kind" | "shift" | "day">[],
  startDate: string,
  planned: Planned,
  shiftDays: readonly string[],
) {
  const shifts = stageShifts(stages);
  const own = new Map(planned.map((item) => [item.stageId, item.date]));
  const shiftDate = (shift: number) => {
    const set = stages.find((stage) => shifts.get(stage.id) === shift && own.has(stage.id));
    return (set && own.get(set.id)) ?? shiftDays[shift - 1] ?? null;
  };
  const dayDate = (day: number) => addDays(startDate, day - 1);
  return {
    stage(stage: Pick<Stage<string>, "id" | "kind" | "day">) {
      const date = own.get(stage.id);
      if (date) return date;
      if (stage.kind === "checkin") return stage.day ? dayDate(stage.day) : null;
      return stage.kind === "introduction" ? startDate : shiftDate(shifts.get(stage.id) ?? 0);
    },
    deadline: ({ unit, count }: Deadline) => (unit === "day" ? dayDate(count) : shiftDate(count)),
  };
}

/** The deadline day itself is still in time. */
export const isOverdue = (deadline: { date: string | null }, today: string) =>
  deadline.date !== null && deadline.date < today;

/** Modules the employee has gone through that wait for the onboarder, in the plan's order. */
export function waitingModules<ModuleId extends string>(
  stages: readonly Stage<ModuleId>[],
  modules: ReadonlyMap<ModuleId, { status: string }>,
  employee: { approvedModuleIds: readonly ModuleId[]; studiedModuleIds?: readonly ModuleId[] },
) {
  const approved = new Set(employee.approvedModuleIds);
  const studied = new Set(employee.studiedModuleIds);
  return stages
    .flatMap((stage) => stage.moduleIds)
    .filter(
      (id) => studied.has(id) && !approved.has(id) && modules.get(id)?.status === "published",
    );
}

/** Share of the required, published modules that are approved. */
export function journeyProgress<ModuleId extends string>(
  stages: readonly Stage<ModuleId>[],
  modules: ReadonlyMap<ModuleId, { required: boolean; status: string }>,
  approved: ReadonlySet<ModuleId>,
) {
  const required = [...new Set(stages.flatMap((stage) => stage.moduleIds))].filter((id) => {
    const training = modules.get(id);
    return training?.status === "published" && training.required;
  });
  const done = required.filter((id) => approved.has(id)).length;
  return {
    done,
    total: required.length,
    percent: required.length ? Math.round((done / required.length) * 100) : 0,
  };
}
