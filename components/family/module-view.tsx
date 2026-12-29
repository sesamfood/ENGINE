"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import {
  ArrowLeftIcon,
  CheckIcon,
  HourglassIcon,
  PencilIcon,
  PlayIcon,
  RotateCcwIcon,
} from "lucide-react";
import { notFound, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Duration, StageTag } from "@/components/family/brand";
import { ConfirmButton } from "@/components/family/confirm-button";
import { PageSpinner, useFamily } from "@/components/family/family-shell";
import { ModuleBlockView, type ModuleBlock } from "@/components/family/module-blocks";
import { moduleEditHref } from "@/components/family/module-editor";
import { usePlanLink } from "@/components/family/plan-link";
import { useSave } from "@/components/family/use-save";
import { LinkButton } from "@/components/family/link-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { timestampDayText, timestampText } from "@/lib/family/format";
import { signoffItems } from "@/lib/family/journey";
import { updateLoadedQueries } from "@/lib/optimistic";
import { cn } from "@/lib/utils";

type Training = NonNullable<FunctionReturnType<typeof api.family.journey.getModule>>;
type Question = Extract<ModuleBlock, { type: "quiz" }>["items"][number];

/** With employeeId, the onboarder signs the module off for that person. */
export function ModuleView({ moduleId, employeeId }: { moduleId: string; employeeId?: string }) {
  const family = useFamily();
  const { planId, planHref } = usePlanLink();
  const trainee = employeeId as Id<"familyEmployees"> | undefined;
  const training = useQuery(api.family.journey.getModule, {
    moduleId,
    employeeId: trainee,
    programId: planId,
  });
  if (training === undefined) return <PageSpinner />;
  if (training === null) notFound();

  const back = trainee
    ? { href: `/team/${trainee}`, label: training.traineeName ?? "Medarbejder" }
    : training.course
      ? { href: `/courses/${training.course.id}`, label: training.course.title }
      : { href: planHref("/onboarding"), label: "Onboarding" };
  const items = signoffItems(training.blocks);
  // The answers stay hidden from those who meet them in the quiz.
  const showAnswers =
    Boolean(trainee) || (family.permissions.content && !training.canStudy);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LinkButton href={back.href} variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          {back.label}
        </LinkButton>
        {family.permissions.content && !trainee ? (
          <LinkButton href={planHref(moduleEditHref(training.id, training.course?.id))} variant="ghost">
            <PencilIcon data-icon="inline-start" />
            Redigér lektion
          </LinkButton>
        ) : null}
      </div>
      <article className="flex overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
        <div className="flex min-w-0 flex-1 flex-col gap-8 p-4 sm:p-6">
          <header className="flex flex-col items-start gap-4">
            <div className="flex flex-wrap items-center gap-3">
              {training.stageLabel ? <StageTag>{training.stageLabel}</StageTag> : null}
              {training.minutes ? <Duration minutes={training.minutes} /> : null}
              {training.status === "draft" ? <Badge variant="paused">Kladde</Badge> : null}
              {training.required ? null : <Badge variant="outline">Valgfrit</Badge>}
            </div>
            <h1 className="max-w-3xl text-3xl leading-none font-extrabold tracking-tight wrap-break-word text-primary uppercase sm:text-5xl">
              {training.title}
            </h1>
            {training.summary ? <p className="max-w-2xl text-lg">{training.summary}</p> : null}
            {training.approvedAt ? (
              <p className="flex items-center gap-2 rounded-lg bg-success/10 px-3 py-2 text-sm font-semibold text-success">
                <CheckIcon className="size-4 shrink-0" aria-hidden="true" />
                {training.selfCompleted ? "Gennemført" : "Godkendt"}{" "}
                {timestampDayText(training.approvedAt, family.timeZone)}
                {training.selfCompleted ? null : ` af ${training.approvedByName}`}
              </p>
            ) : trainee && items.length ? (
              <p className="text-sm text-muted-foreground">
                Kryds punkterne af sammen med {training.traineeName}. Godkend lektionen, når alt er
                gennemgået.
              </p>
            ) : null}
            {trainee ? <StudyResult training={training} /> : <OwnStatus training={training} />}
          </header>
          {training.blocks.map((block) =>
            block.type !== "quiz" ? (
              <ModuleBlockView
                key={block.id}
                block={block}
                files={training.images}
                point={(itemId, content) => (
                  <SignOffPoint
                    key={itemId}
                    itemId={itemId}
                    training={training}
                    employeeId={trainee}
                  >
                    {content}
                  </SignOffPoint>
                )}
              />
            ) : showAnswers ? (
              <QuizView
                key={block.id}
                items={block.items}
                missed={training.quiz?.missed ?? []}
              />
            ) : null,
          )}
          {trainee ? (
            <SignOff training={training} employeeId={trainee} itemCount={items.length} />
          ) : null}
        </div>
      </article>
    </div>
  );
}

/** The questions with the right answers, for those who follow or write the training. */
function QuizView({ items, missed }: { items: Question[]; missed: string[] }) {
  return (
    <section className="flex max-w-3xl flex-col gap-2">
      <h2 className="text-lg font-semibold">Quiz</h2>
      <ul className="flex flex-col gap-4">
        {items.map((item) => (
          <li key={item.id} className="flex flex-col items-start gap-1">
            <span className="font-medium wrap-break-word">{item.text}</span>
            <span className="text-muted-foreground">
              Svar: {item.choices.find((choice) => choice.id === item.correctId)?.text}
            </span>
            {missed.includes(item.text) ? (
              <Badge variant="destructive">Svarede forkert første gang</Badge>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the onboarder should know before signing off. */
function StudyResult({ training }: { training: Training }) {
  const { timeZone } = useFamily();
  if (!training.studiedAt) {
    return training.approvedAt ? null : (
      <p className="text-sm text-muted-foreground">
        {training.traineeName} har ikke gennemgået lektionen i SESAM FAMILY endnu.
      </p>
    );
  }
  const { quiz } = training;
  return (
    <p className="text-sm font-medium">
      {training.traineeName} gennemgik lektionen{" "}
      {timestampDayText(training.studiedAt, timeZone)}
      {quiz
        ? ` og havde ${quiz.total - quiz.missed.length} af ${quiz.total} rigtige i quizzen i første forsøg`
        : null}
      .
    </p>
  );
}

/** Where the employee is with the module, and what to do next. */
function OwnStatus({ training }: { training: Training }) {
  const { timeZone, permissions } = useFamily();
  const { planHref } = usePlanLink();
  const href = planHref(`/modules/${training.id}/start`);
  if (!training.studiedAt && !training.approvedAt) {
    return (
      <LinkButton href={href} size="lg">
        <PlayIcon data-icon="inline-start" />
        {permissions.content && !training.canStudy
          ? "Prøv som medarbejder"
          : "Start lektionen"}
      </LinkButton>
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      {training.studiedAt && !training.approvedAt ? (
        <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm font-semibold">
          <HourglassIcon className="size-4 shrink-0" aria-hidden="true" />
          Gennemgået {timestampDayText(training.studiedAt, timeZone)}. Venter på{" "}
          {training.onboarderName ?? "din onboarder"}
        </p>
      ) : null}
      {training.canStudy ? (
        <LinkButton href={href} size="lg" variant="outline">
          <RotateCcwIcon data-icon="inline-start" />
          Gennemgå igen
        </LinkButton>
      ) : null}
    </div>
  );
}

function showTick(store: OptimisticLocalStore, args: FunctionArgs<typeof api.family.people.setTick>) {
  updateLoadedQueries(store, api.family.journey.getModule, (current) => {
    if (current?.id !== args.moduleId) return current;
    const ticks = current.ticks.filter((row) => row.itemId !== args.itemId);
    return {
      ...current,
      ticks: args.ticked
        ? [...ticks, { itemId: args.itemId, byName: "Dig", at: Date.now() }]
        : ticks,
    };
  });
}

function SignOffPoint({
  itemId,
  training,
  employeeId,
  children,
}: {
  itemId: string;
  training: Training;
  employeeId?: Id<"familyEmployees">;
  children: ReactNode;
}) {
  const { timeZone } = useFamily();
  const setTick = useMutation(api.family.people.setTick).withOptimisticUpdate(showTick);
  const { run } = useSave();
  const tick = training.ticks.find((row) => row.itemId === itemId);
  const note = tick ? `${tick.byName}, ${timestampText(tick.at, timeZone)}` : null;
  const text = (
    <span className="flex min-w-0 flex-col gap-1 text-base leading-relaxed">
      <span>{children}</span>
      {note ? <span className="text-xs text-muted-foreground">Krydset af: {note}</span> : null}
    </span>
  );

  if (employeeId && training.canSign && !training.approvedAt) {
    return (
      <li>
        <label className="flex min-h-14 cursor-pointer items-start gap-4 rounded-xl px-3 py-3 hover:bg-muted">
          <span className="flex h-7 items-center">
            <Checkbox
              className="size-6"
              checked={Boolean(tick)}
              onCheckedChange={(ticked) =>
                void run(() => setTick({ employeeId, moduleId: training.id, itemId, ticked }), {
                  failure: "Punktet kunne ikke gemmes. Prøv igen.",
                })
              }
            />
          </span>
          {text}
        </label>
      </li>
    );
  }
  return (
    <li className="flex items-start gap-4 px-3 py-3">
      <span className="flex h-7 items-center">
        <span
          className={cn(
            "flex items-center justify-center",
            tick
              ? "size-5 rounded-sm bg-success text-success-foreground"
              : "mx-1.5 size-2 bg-primary",
          )}
        >
          {tick ? <CheckIcon className="size-4" aria-hidden="true" /> : null}
        </span>
      </span>
      {text}
    </li>
  );
}

function SignOff({
  training,
  employeeId,
  itemCount,
}: {
  training: Training;
  employeeId: Id<"familyEmployees">;
  itemCount: number;
}) {
  const router = useRouter();
  const approve = useMutation(api.family.people.approveModule);
  const withdraw = useMutation(api.family.people.withdrawApproval);
  const { pending, run } = useSave();
  const args = { employeeId, moduleId: training.id };
  if (!training.canSign) {
    return (
      <p className="text-sm text-muted-foreground">
        Du kan godkende lektionen, når medarbejderen har oprettet sin konto, og lektionen er
        udgivet.
      </p>
    );
  }
  if (training.approvedAt) {
    return (
      <ConfirmButton
        className="self-start"
        title="Vil du trække godkendelsen tilbage?"
        description={
          itemCount
            ? "Lektionen kommer tilbage på listen over det, der mangler. Punkterne er stadig krydset af."
            : "Medarbejderen skal gennemgå lektionen igen."
        }
        confirm="Træk tilbage"
        onConfirm={() =>
          run(() => withdraw(args), {
            success: "Godkendelsen er trukket tilbage",
            failure: "Godkendelsen kunne ikke trækkes tilbage. Prøv igen.",
          })
        }
      >
        Træk godkendelse tilbage
      </ConfirmButton>
    );
  }
  const ids = new Set(signoffItems(training.blocks).map((item) => item.id));
  const missing = itemCount - training.ticks.filter((tick) => ids.has(tick.itemId)).length;
  return (
    <div className="flex flex-col items-start gap-2 border-t pt-6">
      <Button
        type="button"
        size="lg"
        appearance="wide"
        disabled={pending || missing > 0}
        aria-describedby="approve-hint"
        onClick={async () => {
          const done = await run(() => approve(args), {
            success: "Lektionen er godkendt",
            failure: "Lektionen kunne ikke godkendes. Prøv igen.",
          });
          if (done) router.push(`/team/${employeeId}`);
        }}
      >
        {pending ? <Spinner data-icon="inline-start" /> : <CheckIcon data-icon="inline-start" />}
        Godkend lektion
      </Button>
      <p id="approve-hint" className="text-sm text-muted-foreground">
        {missing > 0
          ? `Du mangler at krydse ${missing} ${missing === 1 ? "punkt" : "punkter"} af.`
          : "Alle punkter er gennemgået."}
      </p>
    </div>
  );
}
