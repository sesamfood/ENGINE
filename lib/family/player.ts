type QuizItem = { id: string; correctId: string };
type PlayerBlock = { id: string; type: string };
type QuestionOf<Block> = Block extends { type: "quiz"; items: (infer Item)[] } ? Item : never;

export type PlayerState = {
  index: number;
  /** The chosen answer by step number. */
  answers: Record<number, string>;
};

export const newPlayerState: PlayerState = { index: 0, answers: {} };

/** The part of a block that fills one screen: the block itself, or one quiz question. */
export type PlayerStep<Block extends PlayerBlock> =
  | { kind: "cover" }
  | { kind: "block"; block: Exclude<Block, { type: "quiz" }> }
  | {
      kind: "question";
      blockId: string;
      item: QuestionOf<Block>;
      retry: boolean;
    };

/** One screen at a time. A question answered wrong comes back at the end until it is right. */
export function playerSteps<
  Block extends PlayerBlock | (PlayerBlock & { type: "quiz"; items: QuizItem[] }),
>(blocks: readonly Block[], answers: PlayerState["answers"]) {
  type Step = PlayerStep<Block>;
  const steps: Step[] = [{ kind: "cover" }];
  for (const block of blocks) {
    if (block.type === "quiz" && "items" in block) {
      for (const item of block.items) {
        steps.push({ kind: "question", blockId: block.id, item, retry: false } as Step);
      }
    } else steps.push({ kind: "block", block } as Step);
  }
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (step.kind !== "question" || !answers[index]) continue;
    if (answers[index] !== (step.item as QuizItem).correctId) steps.push({ ...step, retry: true });
  }
  return steps;
}

/** Questions that were answered wrong the first time. */
export function missedQuestions<Block extends PlayerBlock>(
  steps: readonly PlayerStep<Block>[],
  answers: PlayerState["answers"],
) {
  return steps.flatMap((step, index) => {
    if (step.kind !== "question" || step.retry) return [];
    const item = step.item as QuizItem;
    return answers[index] === item.correctId ? [] : [item.id];
  });
}

/** Right answers in a row, up to and including the step. */
export function answerStreak<Block extends PlayerBlock>(
  steps: readonly PlayerStep<Block>[],
  answers: PlayerState["answers"],
  index: number,
) {
  let streak = 0;
  for (let at = index; at >= 0; at -= 1) {
    const step = steps[at];
    if (step?.kind !== "question") continue;
    if (answers[at] !== (step.item as QuizItem).correctId) break;
    streak += 1;
  }
  return streak;
}
