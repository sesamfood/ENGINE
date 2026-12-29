"use client";

import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, XIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { PixelAvatar } from "@/components/family/avatar";
import { Duration, StageTag } from "@/components/family/brand";
import { useFamily } from "@/components/family/family-shell";
import {
  ModuleBlockView,
  type Ingredient,
  type ModuleBlock,
  type ModuleFiles,
} from "@/components/family/module-blocks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { quizItems, signoffItems } from "@/lib/family/journey";
import { answerStreak, missedQuestions, playerSteps, type PlayerState } from "@/lib/family/player";
import { cn } from "@/lib/utils";

export type PlayerModule = {
  title: string;
  summary: string;
  minutes: number;
  stageLabel: string | null;
  /** Shown on the first screen. */
  coverUrl?: string | null;
  blocks: ModuleBlock[];
  images: ModuleFiles;
  /** Recipes only. */
  ingredients?: Ingredient[];
};
/** The choices land one after the other. */
const entryDelays = ["", "delay-75", "delay-150", "delay-200", "delay-250", "delay-300"];
/** A recipe is read from a distance in the kitchen, so it grows with the screen. */
const recipeWidth = "@5xl:max-w-4xl @page:max-w-6xl";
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
  finishLabel = "Afslut lektion",
  recipe = false,
  exit,
  children,
}: {
  module: PlayerModule;
  state: PlayerState;
  onChange: (state: PlayerState) => void;
  onFinish: (missedIds: string[]) => void;
  finishing?: boolean;
  finishLabel?: string;
  /** Shows the text beside pictures in full size and plays videos right away. */
  recipe?: boolean;
  exit?: ReactNode;
  children: ReactNode;
}) {
  const content = useRef<HTMLDivElement>(null);
  const { answers } = state;
  const steps = playerSteps(training.blocks, answers);
  const index = Math.min(state.index, steps.length);
  const step = steps[index];
  const item = step?.kind === "question" ? step.item : undefined;
  // Kept with its step, so the choice is gone on the next question.
  const [picked, setPicked] = useState<{ index: number; id: string }>();
  // In the editor's preview, a picked choice can be deleted.
  const pickedId =
    picked?.index === index && item?.choices.some(({ id }) => id === picked.id)
      ? picked.id
      : undefined;
  const choice = answers[index] ?? pickedId;
  const answered = answers[index] !== undefined;
  const checking = step?.kind === "question" && !answered;
  // The question answered just now. Going back to an old answer shows it without animation.
  const [checked, setChecked] = useState<number>();
  const fresh = checked === index;
  const right = answered && choice === item?.correctId;
  const last = index === steps.length - 1;
  const streak = right ? answerStreak(steps, answers, index) : 0;
  // Every question right the first time, and this was the last one.
  const perfect =
    streak > 1 &&
    streak === quizItems(training.blocks).length &&
    !missedQuestions(steps, answers).length;

  function go(to: number) {
    setChecked(undefined);
    onChange({ ...state, index: to });
    // Only after a tap here, so the editor's preview never takes the focus.
    requestAnimationFrame(() => {
      content.current?.scrollTo({ top: 0 });
      content.current?.focus({ preventScroll: true });
    });
  }

  function next() {
    if (checking) {
      if (!choice) return;
      setChecked(index);
      setPicked(undefined);
      onChange({ ...state, answers: { ...answers, [index]: choice } });
      // The explanation takes room from the answers, so keep the chosen one in view.
      requestAnimationFrame(() =>
        content.current
          ?.querySelector("[data-picked]")
          ?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
      );
    } else if (last) onFinish(missedQuestions(steps, answers));
    else go(index + 1);
  }

  return (
    <div className="@container relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div
        className={cn(
          "flex min-h-14 shrink-0 items-center gap-3 px-4 pt-2 sm:px-6",
          !step && "absolute top-0 left-0 z-20",
        )}
      >
        {exit}
        {step ? (
          <>
            <div
              className={cn(
                "relative flex flex-1",
                fresh && right && "bar-pulse motion-reduce:animate-none",
              )}
            >
              <Progress
                // An answer counts right away, so the bar moves forward even when a question is added.
                value={((index + (answered ? 1 : 0)) / steps.length) * 100}
                size="lg"
                tone={right ? "success" : "default"}
                className="w-full"
                aria-label="Fremgang"
              />
            </div>
            <span className="text-sm text-muted-foreground tabular-nums">
              {index + 1}/{steps.length}
            </span>
          </>
        ) : null}
      </div>
      {!step ? (
        children
      ) : (
        <>
      <div
        ref={content}
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto outline-none"
      >
        <div
          key={index}
          className={cn(
            "mx-auto flex w-full max-w-2xl animate-in flex-col gap-6 px-5 py-6 duration-200 fade-in-0 slide-in-from-right-4 motion-reduce:animate-none sm:px-6",
            // Questions stay put when the explanation takes room below them.
            step.kind === "question" ? "sm:pt-16" : "my-auto",
            recipe && recipeWidth,
          )}
        >
          {step.kind === "cover" ? (
            <Cover training={training} recipe={recipe} />
          ) : step.kind === "block" ? (
            <>
              <ModuleBlockView
                block={step.block}
                files={training.images}
                ingredients={training.ingredients}
                recipe={recipe}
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
              animate={fresh}
              onPick={(id) => setPicked({ index, id })}
            />
          )}
        </div>
      </div>
          {fresh && (perfect || streak > 1) ? (
            <p
              key={index}
              aria-hidden="true"
              className="word-pop pointer-events-none absolute inset-x-0 top-1/3 z-10 text-center font-pixel text-3xl text-primary uppercase motion-reduce:hidden"
            >
              {perfect ? "Perfekt" : `${streak} i træk`}
            </p>
          ) : null}
          <div
            className={cn(
              "shrink-0 border-t px-4 pt-3 pb-(--spacing-safe-inset) transition-selection duration-200 sm:px-6",
              !answered ? "bg-background" : right ? "border-success/20 bg-success/15" : "bg-muted",
            )}
          >
            <div className={cn("mx-auto w-full max-w-2xl", recipe && recipeWidth)}>
              <div role="status">
                {answered ? (
                  <Feedback
                    right={right}
                    title={perfect ? "Perfekt!" : right ? "Rigtigt!" : "Ikke helt"}
                    streak={streak}
                    explanation={item?.explanation ?? ""}
                    animate={fresh}
                  />
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {index > 0 ? (
                  <Button
                    type="button"
                    size="icon-lg"
                    variant="outline"
                    appearance="raised"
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
                  variant={right ? "success" : "default"}
                  appearance="raised"
                  className="flex-1"
                  disabled={finishing || (checking && !choice)}
                  onClick={next}
                >
                  {finishing ? <Spinner data-icon="inline-start" /> : null}
                  {index === 0
                    ? "Start"
                    : checking
                      ? "Tjek svar"
                      : last
                        ? finishLabel
                        : "Næste"}
                  {finishing || checking ? null : <ArrowRightIcon data-icon="inline-end" />}
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Fills the bottom sheet after an answer. The employee's own avatar reacts along with it. */
function Feedback({
  right,
  title,
  streak,
  explanation,
  animate,
}: {
  right: boolean;
  title: string;
  streak: number;
  explanation: string;
  animate: boolean;
}) {
  const family = useFamily();
  return (
    <div
      className={cn(
        "flex items-end gap-3",
        animate &&
          "animate-in duration-300 fade-in-0 slide-in-from-bottom-8 motion-reduce:animate-none",
      )}
    >
      <span className="shrink-0 overflow-hidden">
        <span
          className={cn(
            "flex",
            animate && "motion-reduce:animate-none",
            animate && (right ? "peek-up" : "head-shake"),
          )}
        >
          <PixelAvatar config={family.avatar} cutout className="size-20" />
        </span>
      </span>
      <div className="max-h-48 min-w-0 flex-1 self-center overflow-y-auto pb-3">
        <p className="flex flex-wrap items-center gap-2">
          <span className={cn("text-lg font-bold", right && "text-success")}>{title}</span>
          {streak > 1 ? <Badge variant="success">{streak} i træk</Badge> : null}
        </p>
        {explanation ? <p className="wrap-break-word">{explanation}</p> : null}
        {right ? null : (
          <p className="text-sm text-muted-foreground">Spørgsmålet kommer igen til sidst.</p>
        )}
      </div>
    </div>
  );
}

function Cover({ training, recipe }: { training: PlayerModule; recipe: boolean }) {
  const questions = quizItems(training.blocks).length;
  const points = signoffItems(training.blocks).length;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {training.stageLabel ? <StageTag>{training.stageLabel}</StageTag> : null}
        {training.minutes ? <Duration minutes={training.minutes} /> : null}
      </div>
      <h1
        className={cn(
          "text-4xl leading-none font-extrabold tracking-tight wrap-break-word hyphens-auto text-primary uppercase",
          recipe && "@5xl:text-6xl",
        )}
      >
        {training.title}
      </h1>
      {training.coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
        <img
          src={training.coverUrl}
          alt=""
          className="aspect-4/3 max-h-(--spacing-product-picker) w-full rounded-2xl object-cover"
        />
      ) : null}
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
  animate,
  onPick,
}: {
  item: Question;
  retry: boolean;
  choice?: string;
  answered: boolean;
  animate: boolean;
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
        {item.choices.map((option, position) => {
          const picked = choice === option.id;
          const correct = answered && option.id === item.correctId;
          const wrong = answered && picked && !correct;
          return (
            <label
              key={option.id}
              data-picked={picked || undefined}
              className={cn(
                "flex min-h-14 items-center gap-3 rounded-xl border-2 border-b-4 p-4 text-base transition-selection",
                !answered &&
                  "animate-in cursor-pointer fill-mode-backwards duration-300 fade-in-0 slide-in-from-bottom-4 hover:bg-muted active:translate-y-0.5 motion-reduce:animate-none",
                !answered && entryDelays[position],
                !answered && picked && "border-primary bg-primary/5",
                correct && "border-success bg-success/10",
                wrong && "border-destructive bg-destructive/10",
                answered && !correct && !wrong && "text-muted-foreground",
                animate && correct && "answer-pop motion-reduce:animate-none",
                // The right answer follows once the wrong one has shaken.
                animate && correct && !right && "delay-300",
                animate && wrong && "answer-shake motion-reduce:animate-none",
              )}
            >
              {correct ? (
                <span className="relative flex shrink-0">
                  {animate && right ? (
                    <span
                      aria-hidden="true"
                      className="pixel-burst absolute top-1/2 left-1/2 size-1.5 motion-reduce:hidden"
                    />
                  ) : null}
                  <CheckIcon
                    className={cn(
                      "size-5 text-success",
                      animate && "animate-in duration-300 zoom-in-0 motion-reduce:animate-none",
                    )}
                    aria-hidden="true"
                  />
                  <span className="sr-only">Rigtigt svar:</span>
                </span>
              ) : wrong ? (
                <>
                  <XIcon className="size-5 shrink-0 text-destructive" aria-hidden="true" />
                  <span className="sr-only">Dit svar, forkert:</span>
                </>
              ) : (
                <RadioGroupItem value={option.id} className="size-5" />
              )}
              <span className="min-w-0 wrap-break-word">{option.text}</span>
            </label>
          );
        })}
      </RadioGroup>
    </>
  );
}
