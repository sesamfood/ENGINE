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

type Stage<ModuleId extends string> = {
  id: string;
  kind: "introduction" | "shift" | "checkin";
  day: number | null;
  moduleIds: readonly ModuleId[];
};

/** "SHIFT 2" for the second shift, and so on. */
export function stageLabels(stages: readonly Pick<Stage<string>, "id" | "kind" | "day">[]) {
  let shift = 0;
  return new Map(
    stages.map((stage) => [
      stage.id,
      stage.kind === "shift"
        ? `SHIFT ${(shift += 1)}`
        : stage.kind === "checkin"
          ? `DAY ${stage.day ?? "?"}`
          : "DAY ONE",
    ]),
  );
}

/** Check-ins follow the start date, which is day 1. Shifts use the planned date. */
export function stageDate(
  stage: Pick<Stage<string>, "id" | "kind" | "day">,
  startDate: string,
  planned: readonly { stageId: string; date: string }[],
) {
  const own = planned.find((item) => item.stageId === stage.id)?.date;
  if (own) return own;
  if (stage.kind === "checkin" && stage.day) return addDays(startDate, stage.day - 1);
  return stage.kind === "introduction" ? startDate : null;
}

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
