"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { CheckIcon, ChevronDownIcon, PlayIcon } from "lucide-react";
import type { FunctionReturnType } from "convex/server";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Duration, JourneyProgress, FamilyTitle, StageTag } from "@/components/family/brand";
import { LinkButton } from "@/components/family/link-button";
import { PageSpinner, useFamily } from "@/components/family/family-shell";
import { ModuleRow } from "@/components/family/module-row";
import { OptionSelect } from "@/components/family/option-select";
import { planHref, usePlanLink } from "@/components/family/plan-link";
import { Field, FieldLabel } from "@/components/ui/field";
import { api } from "@/convex/_generated/api";
import { dateKey } from "@/lib/date";
import { dayText, deadlineText, minutesText } from "@/lib/family/format";
import { isOverdue } from "@/lib/family/journey";
import { cn } from "@/lib/utils";

type JourneyModule = Stage["modules"][number];
type Stage = FunctionReturnType<typeof api.family.journey.forEmployee>["stages"][number];

export function FamilyJourney() {
  const family = useFamily();
  const router = useRouter();
  const { planId } = usePlanLink();
  const journey = useQuery(api.family.journey.mine, { programId: planId });
  if (journey === undefined) return <PageSpinner />;
  const choice =
    journey.programs.length > 1 ? (
      <Field className="max-w-sm">
        <FieldLabel htmlFor="journey-plan">Onboardingplan</FieldLabel>
        <OptionSelect
          id="journey-plan"
          options={journey.programs.map(({ id, name }) => ({ value: id, label: name }))}
          value={journey.programId ?? ""}
          onChange={(id) => router.replace(planHref("/onboarding", id))}
        />
      </Field>
    ) : null;

  if (!journey.stages.length) {
    return (
      <>
        <FamilyTitle sub="Timeline">Onboarding</FamilyTitle>
        {choice}
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          {!journey.preview
            ? "Din onboarding er ikke klar endnu. Den kommer her."
            : family.permissions.content
              ? journey.programId
                ? "Der er ingen moduler i planen endnu."
                : "Der er ikke lavet en onboardingplan endnu. Lav den under Onboardingplaner."
              : "Der er ingen lektioner endnu. De kommer her."}
        </p>
      </>
    );
  }

  const remaining = journey.stages
    .flatMap((stage) => stage.modules)
    .filter((item) => item.required && item.approvedAt === null);
  const minutes = remaining.reduce((sum, item) => sum + item.minutes, 0);
  const next = journey.stages
    .flatMap((stage) => stage.modules)
    .find((item) => item.approvedAt === null && item.studiedAt === null);
  const started = journey.waiting > 0 || journey.progress.done > 0;
  const people = [
    journey.onboarderName && `Din onboarder er ${journey.onboarderName}.`,
    journey.storeLeadName && `Din Store Lead er ${journey.storeLeadName}.`,
  ].filter(Boolean);

  return (
    <>
      <FamilyTitle sub="Timeline">Onboarding</FamilyTitle>
      {choice}
      {journey.preview ? (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          {family.permissions.content
            ? "Sådan ser onboardingen ud for nye medarbejdere. Kladder vises ikke. Åbn en lektion for at prøve den. Der bliver ikke gemt noget."
            : "Åbn en lektion for at gå i gang. Din fremgang bliver ikke gemt."}
        </p>
      ) : (
        <section className="grid items-center gap-6 rounded-xl bg-card p-4 ring-1 ring-foreground/10 md:grid-cols-2">
          <JourneyProgress
            progress={journey.progress}
            waiting={journey.waiting}
            avatar={family.avatar}
          />
          <div className="flex flex-col items-start gap-3">
            <div className="flex flex-col gap-1">
              <p className="text-lg font-semibold">
                {remaining.length
                  ? `${remaining.length} ${remaining.length === 1 ? "lektion" : "lektioner"} tilbage, cirka ${minutesText(minutes)}`
                  : "Alle lektioner er gennemført"}
              </p>
              <p className="text-sm text-muted-foreground">
                {people.join(" ")} Læs lektionerne før vagten. Så er du klar, når din onboarder
                gennemgår dem med dig.
              </p>
            </div>
            {next ? <NextModule module={next} started={started} /> : null}
          </div>
        </section>
      )}
      <Timeline
        stages={journey.stages}
        moduleHref={(item) =>
          planHref(ownModuleHref(item), journey.preview ? journey.programId : null)
        }
        currentLabel={journey.preview ? undefined : "Du er her"}
      />
    </>
  );
}

/** New modules open straight in the player. The rest open as an overview. */
export function ownModuleHref(item: Pick<JourneyModule, "id" | "studiedAt" | "approvedAt">) {
  const path = `/modules/${item.id}`;
  return item.studiedAt === null && item.approvedAt === null ? `${path}/start` : path;
}

export function NextModule({
  module,
  started,
}: {
  module: Pick<JourneyModule, "id" | "title" | "studiedAt" | "approvedAt">;
  started: boolean;
}) {
  return (
    <LinkButton
      href={ownModuleHref(module)}
      size="lg"
      className="h-auto min-h-12 max-w-full whitespace-normal"
    >
      <PlayIcon data-icon="inline-start" />
      {started ? "Fortsæt" : "Start"}: {module.title}
    </LinkButton>
  );
}

/** When a stage must be finished, in red once it is too late. */
export function DeadlineLine({
  deadline,
  today,
}: {
  deadline: Stage["deadline"];
  today: string;
}) {
  if (!deadline) return null;
  const overdue = isOverdue(deadline, today);
  return (
    <span
      className={cn("text-sm", overdue ? "font-medium text-destructive" : "text-muted-foreground")}
    >
      {deadlineText(deadline, overdue)}
    </span>
  );
}

/** The onboarding sheet: one column on phones, alternating sides on larger screens. */
export function Timeline({
  stages,
  moduleHref,
  renderDate,
  currentLabel,
  forOnboarder = false,
}: {
  stages: Stage[];
  moduleHref: (module: JourneyModule) => string;
  renderDate?: (stage: Stage) => ReactNode;
  /** Marks the first unfinished stage. Left out when nobody is going through the plan. */
  currentLabel?: string;
  /** Adds quiz results and what to see before the stage counts as learned. */
  forOnboarder?: boolean;
}) {
  const { timeZone } = useFamily();
  const [today] = useState(() => dateKey(Date.now(), timeZone));
  const current =
    currentLabel && stages.find((stage) => stage.modules.length && !stage.completed)?.id;
  const firstCheckIn = stages.findIndex((stage) => stage.kind === "checkin");
  const numbered = stages.map((stage, index) => ({ stage, number: index + 1 }));
  const parts =
    firstCheckIn > 0 ? [numbered.slice(0, firstCheckIn), numbered.slice(firstCheckIn)] : [numbered];

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      {parts.map((part, partIndex) => (
        <section key={partIndex} className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">
            {partIndex ? "Onboarding done" : "Onboarding timeline"}
          </h2>
          <ol className="flex flex-col gap-4">
            {part.map(({ stage, number }) => (
              <StageItem
                key={stage.id}
                stage={stage}
                today={today}
                number={number}
                currentLabel={stage.id === current ? currentLabel : undefined}
                open={stage.id === (current ?? stages[0].id)}
                forOnboarder={forOnboarder}
                moduleHref={moduleHref}
                date={renderDate?.(stage)}
              />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function StageItem({
  stage,
  today,
  number,
  currentLabel,
  open,
  forOnboarder,
  moduleHref,
  date,
}: {
  stage: Stage;
  today: string;
  number: number;
  currentLabel?: string;
  open: boolean;
  forOnboarder: boolean;
  moduleHref: (module: JourneyModule) => string;
  date?: ReactNode;
}) {
  const verify = forOnboarder ? stage.verify : "";
  const done = stage.modules.filter((item) => item.approvedAt !== null).length;
  // The employee has done their part once the lessons are read. The onboarder must also approve.
  const unfinished = stage.modules.some(
    (item) =>
      item.required && item.approvedAt === null && (forOnboarder || item.studiedAt === null),
  );
  const waiting = stage.modules.filter(
    (item) => item.approvedAt === null && item.studiedAt !== null,
  ).length;
  return (
    <li
      aria-current={currentLabel ? "step" : undefined}
      className={cn(
        "flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10",
        currentLabel && "ring-2 ring-primary",
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
            stage.completed ? "bg-success text-success-foreground" : "bg-muted",
          )}
        >
          {stage.completed ? <CheckIcon className="size-4" /> : number}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold wrap-break-word">{stage.title}</h3>
            <StageTag>{stage.label}</StageTag>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {stage.minutes ? <Duration minutes={stage.minutes} /> : null}
            {date ??
              (stage.date ? (
                <span className="text-sm text-muted-foreground">{dayText(stage.date)}</span>
              ) : null)}
            {unfinished ? <DeadlineLine deadline={stage.deadline} today={today} /> : null}
            {stage.completed ? (
              <span className="text-sm font-medium text-success">Færdig</span>
            ) : currentLabel ? (
              <span className="text-sm font-medium text-primary">{currentLabel}</span>
            ) : null}
          </div>
        </div>
      </div>
      {stage.goal ? <p className="text-sm">{stage.goal}</p> : null}
      {verify ? (
        <p className="border-l-2 border-primary pl-3 text-sm">
          <span className="font-semibold">Det skal du se:</span> {verify}
        </p>
      ) : null}
      {!stage.modules.length ? (
        <p className="text-sm text-muted-foreground">Lektionerne er ikke klar endnu.</p>
      ) : (
        <details open={open} className="group/modules">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <ChevronDownIcon
              className="size-4 -rotate-90 group-open/modules:rotate-0"
              aria-hidden="true"
            />
            {stage.modules.length} {stage.modules.length === 1 ? "lektion" : "lektioner"}
            {done && !stage.completed ? `, ${done} gennemført` : null}
            {waiting ? (
              <span className="text-primary">
                {forOnboarder ? `${waiting} klar til godkendelse` : `${waiting} venter`}
              </span>
            ) : null}
          </summary>
          <ul>
            {stage.modules.map((item) => (
              <li key={item.id}>
                <ModuleRow
                  module={item}
                  href={moduleHref(item)}
                  showQuiz={forOnboarder}
                  waitingLabel={forOnboarder ? "Klar til godkendelse" : undefined}
                />
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
