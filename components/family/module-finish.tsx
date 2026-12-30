"use client";

import type { FunctionReturnType } from "convex/server";
import { ArrowRightIcon, CheckIcon, TrophyIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PixelAvatar } from "@/components/family/avatar";
import { LinkButton } from "@/components/family/link-button";
import { useFamily } from "@/components/family/family-shell";
import { Button } from "@/components/ui/button";
import type { api } from "@/convex/_generated/api";
import { usePlanLink } from "@/components/family/plan-link";
import { quizItems, signoffItems } from "@/lib/family/journey";
import { cn } from "@/lib/utils";

type Training = NonNullable<FunctionReturnType<typeof api.family.journey.getModule>>;
type Stage = NonNullable<FunctionReturnType<typeof api.family.journey.mine>>["stages"][number];
type Course = NonNullable<FunctionReturnType<typeof api.family.courses.get>>;
type Row = Stage["modules"][number];

const SHOWN_POINTS = 5;

const isGone = (item: Row) => item.studiedAt !== null || item.approvedAt !== null;
const isWaiting = (item: Row) => item.studiedAt !== null && item.approvedAt === null;
/** Only required modules count, as in the employee's progress. */
const requiredIn = (stage: Stage) => stage.modules.filter((item) => item.required);
const isDone = (stage: Stage) => requiredIn(stage).every(isGone);

/**
 * The end of a module. The last required one in a stage or course leads on to a celebration
 * of the whole.
 */
export function ModuleFinish({
  training,
  stages,
  course,
  missed,
  first,
}: {
  training: Training;
  stages: Stage[];
  /** Set when the module is a lesson. */
  course?: Course;
  missed: number;
  /** The employee had not been through the module before. */
  first: boolean;
}) {
  const { permissions } = useFamily();
  const { planHref } = usePlanLink();
  const [milestone, setMilestone] = useState(false);
  const stage = stages.find((item) => item.modules.some(({ id }) => id === training.id));
  const next = training.next ? (
    <LinkButton
      href={planHref(`/modules/${training.next.id}/start`)}
      size="lg"
      appearance="raised"
      className="h-auto min-h-12 w-full whitespace-normal"
    >
      Næste: {training.next.title}
      <ArrowRightIcon data-icon="inline-end" />
    </LinkButton>
  ) : null;
  const leave = (
    <LinkButton
      href={training.course ? `/courses/${training.course.id}` : planHref("/onboarding")}
      size="lg"
      variant={next ? "ghost" : "default"}
      appearance={next ? undefined : "raised"}
      className="w-full"
    >
      {training.course ? "Til kurset" : "Til Onboarding"}
    </LinkButton>
  );

  const lessons = course?.lessons.filter((item) => item.required) ?? [];

  if (milestone && (stage || course)) {
    const actions = (
      <>
        {next}
        {leave}
      </>
    );
    if (stage) return <StageMilestone stage={stage} stages={stages} actions={actions} />;
    return (
      <Milestone
        title={`Du er igennem ${course?.title}`}
        steps={lessons.map((item) => ({
          id: item.id,
          done: isGone(item),
          current: item.id === training.id,
        }))}
        unit={lessons.length === 1 ? "lektion" : "lektioner"}
        waiting={course?.lessons.some(isWaiting) ? "lektionerne" : undefined}
        actions={actions}
      />
    );
  }

  const questions = quizItems(training.blocks).length;
  const points = signoffItems(training.blocks);
  const onboarder = training.onboarderName?.split(" ")[0] ?? "din onboarder";
  const inStage = stage ? requiredIn(stage) : [];
  const modules = stages.flatMap(requiredIn);
  const stats = [
    questions && { label: "Quiz", value: `${questions - missed}/${questions}`, tone: "success" },
    // Without an onboarding nothing is saved, so these would stay at zero.
    training.canStudy &&
      stage &&
      inStage.length && {
        label: stage.label,
        value: `${inStage.filter(isGone).length}/${inStage.length}`,
        tone: "primary",
      },
    lessons.length && {
      label: "Kursus",
      value: `${lessons.filter(isGone).length}/${lessons.length}`,
      tone: "primary",
    },
    training.canStudy &&
      modules.length && {
      label: "Onboarding",
      value: `${modules.filter(isGone).length}/${modules.length}`,
      tone: "paused",
    },
  ].filter((item) => !!item);

  return (
    <Celebration
      title={questions && !missed ? "Fejlfrit" : "Godt gået"}
      actions={
        first &&
        training.required &&
        ((stage && isDone(stage)) || (lessons.length && lessons.every(isGone))) ? (
          <Button
            type="button"
            size="lg"
            appearance="raised"
            className="w-full"
            onClick={() => setMilestone(true)}
          >
            Videre
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        ) : (
          <>
            {next}
            {leave}
          </>
        )
      }
    >
      {stats.length ? (
        <dl className="flex w-full max-w-md justify-center gap-2">
          {stats.map((stat, position) => (
            <div
              key={stat.label}
              className={cn(
                "pop-in flex max-w-40 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border-2 text-center motion-reduce:animate-none",
                ["delay-700", "delay-900", "delay-1100"][position],
                stat.tone === "success" && "border-success bg-success text-success-foreground",
                stat.tone === "primary" && "border-primary bg-primary text-primary-foreground",
                stat.tone === "paused" && "border-paused bg-paused text-paused-foreground",
              )}
            >
              <dt className="truncate px-2 py-1 text-xs font-semibold uppercase">{stat.label}</dt>
              <dd className="rounded-xl bg-background py-3 text-xl font-bold text-foreground tabular-nums">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {!training.canStudy ? (
        <p>
          {permissions.content
            ? "Det her var en prøve. Der er ikke gemt noget."
            : "Din fremgang bliver ikke gemt."}
        </p>
      ) : training.approvedAt ? (
        <p>Lektionen er gennemført.</p>
      ) : (
        <div className="flex w-full max-w-md flex-col gap-3">
          <p>Næste gang I er på vagt sammen, gennemgår {onboarder} det her med dig:</p>
          <ul className="flex flex-col gap-2 rounded-xl bg-muted p-4 text-left">
            {points.slice(0, SHOWN_POINTS).map((item) => (
              <li key={item.id} className="wrap-break-word">
                {item.label}
              </li>
            ))}
            {points.length > SHOWN_POINTS ? (
              <li className="text-muted-foreground">og {points.length - SHOWN_POINTS} mere</li>
            ) : null}
          </ul>
        </div>
      )}
    </Celebration>
  );
}

function StageMilestone({
  stage,
  stages,
  actions,
}: {
  stage: Stage;
  stages: Stage[];
  actions: ReactNode;
}) {
  const counted = stages.filter((item) => requiredIn(item).length);
  const done = counted.filter(isDone).length;
  const all = done === counted.length;
  const waiting = (all ? stages : [stage]).flatMap((item) => item.modules).some(isWaiting);
  return (
    <Milestone
      title={all ? "Du er igennem Onboarding" : `Du er igennem ${stage.title}`}
      number={all ? undefined : counted.indexOf(stage) + 1}
      steps={counted.map((item) => ({
        id: item.id,
        done: isDone(item),
        current: item.id === stage.id,
      }))}
      unit={counted.length === 1 ? "modul" : "moduler"}
      waiting={waiting ? "lektionerne" : undefined}
      actions={actions}
    />
  );
}

function Milestone({
  title,
  number,
  steps,
  unit,
  waiting,
  actions,
}: {
  title: string;
  /** Shown on the medal. Left out when everything is done, which gives a trophy. */
  number?: number;
  steps: { id: string; done: boolean; current: boolean }[];
  unit: string;
  /** What the onboarder still has to approve, if anything. */
  waiting?: string;
  actions: ReactNode;
}) {
  return (
    <Celebration
      key="milestone"
      grand
      title={title}
      medal={
        number === undefined ? (
          <TrophyIcon className="size-8" aria-hidden="true" />
        ) : (
          <span aria-hidden="true">{number}</span>
        )
      }
      actions={actions}
    >
      <ol className="flex max-w-md flex-wrap justify-center gap-2" aria-hidden="true">
        {steps.map((item, position) => (
          <li
            key={item.id}
            className="flex size-9 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground tabular-nums"
          >
            {item.done ? (
              <span
                className={cn(
                  "flex size-9 items-center justify-center rounded-full",
                  item.current
                    ? "pop-in bg-paused text-paused-foreground delay-1100 motion-reduce:animate-none"
                    : "bg-success text-success-foreground",
                )}
              >
                <CheckIcon className="size-5" />
              </span>
            ) : (
              position + 1
            )}
          </li>
        ))}
      </ol>
      <p className="text-lg font-semibold">
        {steps.filter((item) => item.done).length} af {steps.length} {unit}
      </p>
      {waiting ? (
        <p className="max-w-md text-muted-foreground">
          Nu mangler I kun at gennemgå det sammen på vagten. Derefter godkender din onboarder{" "}
          {waiting}.
        </p>
      ) : null}
    </Celebration>
  );
}

/** The avatar lands, the pixels fall, and the rest pops in after it. `plain` leaves out the avatar. */
export function Celebration({
  title,
  medal,
  grand = false,
  plain = false,
  actions,
  children,
}: {
  title: string;
  medal?: ReactNode;
  grand?: boolean;
  plain?: boolean;
  actions: ReactNode;
  children: ReactNode;
}) {
  const family = useFamily();
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that led here is gone, so the focus moves on to the title.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <span
        aria-hidden="true"
        className="pixel-rain pointer-events-none absolute top-0 left-0 z-10 size-2 motion-reduce:hidden"
      />
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto",
          grand && "bg-linear-to-b from-primary/20 to-transparent to-60%",
        )}
      >
        <div className="m-auto flex w-full max-w-2xl flex-col items-center gap-5 px-5 pt-10 pb-6 text-center">
          {plain ? null : (
            <div className="relative flex h-56 w-full shrink-0 items-end justify-center">
              <span
                aria-hidden="true"
                className={cn(
                  "absolute inset-0 flex items-center justify-center",
                  grand ? "text-primary/25" : "text-primary/10",
                )}
              >
                <span className="sunburst size-96 shrink-0 rounded-full" />
              </span>
              <span className="leap-in relative flex">
                <span className="cheer flex">
                  <PixelAvatar config={family.avatar} view="full" cutout className="h-50 w-20" />
                </span>
                {medal ? (
                  <span className="pop-in absolute -right-10 bottom-2 flex size-16 items-center justify-center rounded-full border-4 border-background bg-paused text-2xl font-extrabold text-paused-foreground delay-900">
                    {medal}
                  </span>
                ) : null}
              </span>
              <Sparkles />
            </div>
          )}
          <h1
            ref={heading}
            tabIndex={-1}
            className="pop-in text-4xl leading-none font-extrabold tracking-tight text-balance wrap-break-word text-primary uppercase outline-none delay-500 sm:text-5xl"
          >
            {title}
          </h1>
          {children}
        </div>
      </div>
      <div className="shrink-0 border-t bg-background px-4 pt-3 pb-(--spacing-safe-inset) sm:px-6">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-1">{actions}</div>
      </div>
    </>
  );
}

function Sparkles() {
  return (
    <span
      aria-hidden="true"
      className="absolute inset-y-0 left-1/2 w-72 -translate-x-1/2 motion-reduce:hidden"
    >
      <span className="pixel-star twinkle absolute top-6 left-10 text-paused delay-700" />
      <span className="pixel-star twinkle absolute top-24 left-2 text-success delay-1100" />
      <span className="pixel-star twinkle absolute bottom-8 left-12 text-primary delay-1500" />
      <span className="pixel-star twinkle absolute top-4 right-12 text-success delay-900" />
      <span className="pixel-star twinkle absolute top-20 right-3 text-paused delay-1300" />
      <span className="pixel-star twinkle absolute right-8 bottom-14 text-primary delay-1700" />
    </span>
  );
}
