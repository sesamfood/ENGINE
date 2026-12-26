"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { CheckIcon } from "lucide-react";
import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import { Duration, JourneyProgress, MindTitle, StageTag } from "@/components/mind/brand";
import { PageSpinner, useMind } from "@/components/mind/mind-shell";
import { ModuleRow } from "@/components/mind/module-row";
import { api } from "@/convex/_generated/api";
import { dayText, minutesText } from "@/lib/mind/format";
import { cn } from "@/lib/utils";

type Stage = FunctionReturnType<typeof api.mind.journey.forEmployee>["stages"][number];

export function MindJourney() {
  const mind = useMind();
  const journey = useQuery(api.mind.journey.mine);
  if (journey === undefined) return <PageSpinner />;

  if (!journey || !journey.stages.length) {
    return (
      <>
        <MindTitle sub="Timeline">Mind Camp</MindTitle>
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          {journey?.preview
            ? "Der er ikke lavet en onboardingplan endnu. Lav den under Onboardingplan."
            : journey
              ? "Din onboarding er ikke klar endnu. Den kommer her."
              : "Du har ikke en onboarding i SESAM MIND."}
        </p>
      </>
    );
  }

  const remaining = journey.stages
    .flatMap((stage) => stage.modules)
    .filter((item) => item.required && item.approvedAt === null);
  const minutes = remaining.reduce((sum, item) => sum + item.minutes, 0);
  const people = [
    journey.onboarderName && `Din onboarder er ${journey.onboarderName}.`,
    journey.storeLeadName && `Din Store Lead er ${journey.storeLeadName}.`,
  ].filter(Boolean);

  return (
    <>
      <MindTitle sub="Timeline">Mind Camp</MindTitle>
      {journey.preview ? (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          Sådan ser onboardingen ud for nye medarbejdere. Kladder vises ikke.
        </p>
      ) : (
        <section className="grid items-center gap-6 rounded-xl bg-card p-4 ring-1 ring-foreground/10 md:grid-cols-2">
          <JourneyProgress progress={journey.progress} avatar={mind.employee?.avatar ?? null} />
          <div className="flex flex-col gap-1">
            <p className="text-lg font-semibold">
              {remaining.length
                ? `${remaining.length} ${remaining.length === 1 ? "modul" : "moduler"} tilbage, cirka ${minutesText(minutes)}`
                : "Alle moduler er godkendt"}
            </p>
            <p className="text-sm text-muted-foreground">
              {people.join(" ")} Dine moduler bliver godkendt af din onboarder.
            </p>
          </div>
        </section>
      )}
      <Timeline
        stages={journey.stages}
        moduleHref={(id) => `/mind/modules/${id}`}
        currentLabel={journey.preview ? undefined : "Du er her"}
      />
    </>
  );
}

/** The onboarding sheet: one column on phones, alternating sides on larger screens. */
export function Timeline({
  stages,
  moduleHref,
  renderDate,
  currentLabel,
  showVerify = false,
}: {
  stages: Stage[];
  moduleHref: (id: string) => string;
  renderDate?: (stage: Stage) => ReactNode;
  /** Marks the first unfinished stage. Left out when nobody is going through the plan. */
  currentLabel?: string;
  /** Shows what the onboarder must see before the stage counts as learned. */
  showVerify?: boolean;
}) {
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
                number={number}
                currentLabel={stage.id === current ? currentLabel : undefined}
                verify={showVerify ? stage.verify : ""}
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
  number,
  currentLabel,
  verify,
  moduleHref,
  date,
}: {
  stage: Stage;
  number: number;
  currentLabel?: string;
  verify: string;
  moduleHref: (id: string) => string;
  date?: ReactNode;
}) {
  const modules = stage.modules.map((item) => (
    <li key={item.id}>
      <ModuleRow module={item} href={moduleHref(item.id)} />
    </li>
  ));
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
      {!modules.length ? (
        <p className="text-sm text-muted-foreground">Modulerne er ikke klar endnu.</p>
      ) : stage.completed ? (
        <details>
          <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-lg text-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring">
            Vis {modules.length} {modules.length === 1 ? "modul" : "moduler"}
          </summary>
          <ul>{modules}</ul>
        </details>
      ) : (
        <ul>{modules}</ul>
      )}
    </li>
  );
}
