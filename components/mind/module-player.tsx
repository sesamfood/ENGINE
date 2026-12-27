"use client";

import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, XIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Duration, StageTag } from "@/components/mind/brand";
import {
  ModuleBlockView,
  type ModuleBlock,
  type ModuleFiles,
} from "@/components/mind/module-blocks";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { quizItems, signoffItems } from "@/lib/mind/journey";
import { missedQuestions, playerSteps, type PlayerState } from "@/lib/mind/player";
import { cn } from "@/lib/utils";

export type PlayerModule = {
  title: string;
  summary: string;
  minutes: number;
  stageLabel: string | null;
  blocks: ModuleBlock[];
  images: ModuleFiles;
};
type Question = Extract<ModuleBlock, { type: "quiz" }>["items"][number];

/** What the employee does with the block, shown above it. */
const hints: Partial<Record<ModuleBlock["type"], string>> = {
  checklist: "Læs punkterne. Din onboarder gennemgår dem med dig på vagten.",
  questions: "Tænk over dem nu. Du taler med din onboarder om dem på vagten.",
  exercise: "Den laver du på vagten sammen med din onboarder.",
};

/**
 * Takes the employee through a module one screen at a time. The parent holds the state, sets
 * the size and shows its own ending as children.
 */
export function ModulePlayer({
  module: training,
  state,
  onChange,
  onFinish,
  finishing = false,
  exit,
  children,
}: {
  module: PlayerModule;
  state: PlayerState;
  onChange: (state: PlayerState) => void;
  onFinish: (missedIds: string[]) => void;
  finishing?: boolean;
  exit?: ReactNode;
  children: ReactNode;
}) {
  const content = useRef<HTMLDivElement>(null);
  const { answers } = state;
  const steps = playerSteps(training.blocks, answers);
  const index = Math.min(state.index, steps.length);
  const step = steps[index];
  // Kept with its step, so the choice is gone on the next question.
  const [picked, setPicked] = useState<{ index: number; id: string }>();
  const choice = answers[index] ?? (picked?.index === index ? picked.id : undefined);
  const answered = answers[index] !== undefined;
  const checking = step?.kind === "question" && !answered;

  function go(to: number) {
    onChange({ ...state, index: to });
    // Only after a tap here, so the editor's preview never takes the focus.
    requestAnimationFrame(() => {
      content.current?.scrollTo({ top: 0 });
      content.current?.focus({ preventScroll: true });
    });
  }

  function next() {
    if (checking) {
      if (choice) onChange({ ...state, answers: { ...answers, [index]: choice } });
    } else if (index === steps.length - 1) onFinish(missedQuestions(steps, answers));
    else go(index + 1);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex min-h-14 shrink-0 items-center gap-3 px-4 pt-2 sm:px-6">
        {exit}
        <Progress
          value={(index / steps.length) * 100}
          size="lg"
          className="flex-1"
          aria-label="Fremgang i modulet"
        />
        <span className="text-sm text-muted-foreground tabular-nums">
          {Math.min(index + 1, steps.length)}/{steps.length}
        </span>
      </div>
      <div
        ref={content}
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto outline-none"
      >
        <div
          key={index}
          className="m-auto flex w-full max-w-2xl animate-in flex-col gap-6 px-5 py-6 duration-200 fade-in-0 slide-in-from-right-4 motion-reduce:animate-none sm:px-6"
        >
          {!step ? (
            children
          ) : step.kind === "cover" ? (
            <Cover training={training} />
          ) : step.kind === "block" ? (
            <>
              <ModuleBlockView
                block={step.block}
                files={training.images}
                point={(id, text) => (
                  <li key={id} className="flex items-start gap-3 py-2 text-base leading-relaxed">
                    <span className="flex h-7 items-center">
                      <span className="size-2 bg-primary" />
                    </span>
                    <span className="min-w-0 wrap-break-word">{text}</span>
                  </li>
                )}
              />
              {hints[step.block.type] ? (
                <p className="text-sm text-muted-foreground">{hints[step.block.type]}</p>
              ) : null}
            </>
          ) : (
            <QuestionStep
              item={step.item}
              retry={step.retry}
              choice={choice}
              answered={answered}
              onPick={(id) => setPicked({ index, id })}
            />
          )}
        </div>
      </div>
      {step ? (
        <div className="shrink-0 border-t bg-background px-4 pt-3 pb-(--spacing-safe-inset) sm:px-6">
          <div className="mx-auto flex w-full max-w-2xl items-center gap-2">
            {index > 0 ? (
              <Button
                type="button"
                size="icon-lg"
                variant="outline"
                aria-label="Tilbage"
                disabled={finishing}
                onClick={() => go(index - 1)}
              >
                <ArrowLeftIcon />
              </Button>
            ) : null}
            <Button
              type="button"
              size="lg"
              className="flex-1"
              disabled={finishing || (checking && !choice)}
              onClick={next}
            >
              {finishing ? <Spinner data-icon="inline-start" /> : null}
              {index === 0
                ? "Start"
                : checking
                  ? "Tjek svar"
                  : index === steps.length - 1
                    ? "Afslut modul"
                    : "Næste"}
              {finishing || checking ? null : <ArrowRightIcon data-icon="inline-end" />}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Cover({ training }: { training: PlayerModule }) {
  const questions = quizItems(training.blocks).length;
  const points = signoffItems(training.blocks).length;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {training.stageLabel ? <StageTag>{training.stageLabel}</StageTag> : null}
        {training.minutes ? <Duration minutes={training.minutes} /> : null}
      </div>
      <h1 className="text-4xl leading-none font-extrabold tracking-tight wrap-break-word hyphens-auto text-primary uppercase">
        {training.title}
      </h1>
      {training.summary ? <p className="text-lg">{training.summary}</p> : null}
      {questions || points ? (
        <p className="text-muted-foreground">
          {[
            questions && `${questions} quizspørgsmål`,
            points && `${points} ${points === 1 ? "punkt" : "punkter"} med din onboarder`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
    </>
  );
}

function QuestionStep({
  item,
  retry,
  choice,
  answered,
  onPick,
}: {
  item: Question;
  retry: boolean;
  choice?: string;
  answered: boolean;
  onPick: (id: string) => void;
}) {
  const right = choice === item.correctId;
  return (
    <>
      <div className="flex flex-col gap-2">
        <p className="font-pixel text-xs leading-relaxed text-muted-foreground uppercase">
          {retry ? "Prøv igen" : "Quiz"}
        </p>
        <h2 className="text-2xl leading-tight font-semibold wrap-break-word">{item.text}</h2>
      </div>
      <RadioGroup
        appearance="spaced"
        aria-label={item.text}
        value={choice ?? null}
        disabled={answered}
        onValueChange={(value) => onPick(value as string)}
      >
        {item.choices.map((option) => {
          const picked = choice === option.id;
          const correct = answered && option.id === item.correctId;
          const wrong = answered && picked && !correct;
          return (
            <label
              key={option.id}
              className={cn(
                "flex min-h-14 items-center gap-3 rounded-xl border p-4 text-base transition-selection",
                !answered && "cursor-pointer hover:bg-muted",
                !answered && picked && "border-primary bg-primary/5",
                correct && "border-success bg-success/10",
                wrong && "border-destructive bg-destructive/10",
                answered && !correct && !wrong && "text-muted-foreground",
              )}
            >
              {correct ? (
                <CheckIcon className="size-5 shrink-0 text-success" aria-label="Rigtigt svar" />
              ) : wrong ? (
                <XIcon className="size-5 shrink-0 text-destructive" aria-label="Dit svar" />
              ) : (
                <RadioGroupItem value={option.id} className="size-5" />
              )}
              <span className="min-w-0 wrap-break-word">{option.text}</span>
            </label>
          );
        })}
      </RadioGroup>
      <div role="status">
        {answered ? (
          <div
            className={cn(
              "flex flex-col gap-1 rounded-xl p-4",
              right ? "bg-success/10" : "bg-muted",
            )}
          >
            <p className={cn("font-semibold", right && "text-success")}>
              {right ? "Rigtigt" : "Ikke helt"}
            </p>
            {item.explanation ? <p>{item.explanation}</p> : null}
            {right ? null : (
              <p className="text-sm text-muted-foreground">
                Spørgsmålet kommer igen til sidst, så du kan prøve en gang til.
              </p>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}
