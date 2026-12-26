"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { CheckIcon } from "lucide-react";
import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import {
  Duration,
  JourneyProgress,
  MindBanner,
  MindTitle,
  StageTag,
} from "@/components/mind/brand";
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
        <p className="rounded-4xl bg-card p-6">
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
        <p className="rounded-4xl bg-card p-6">
          Sådan ser onboardingen ud for nye medarbejdere. Kladder vises ikke.
        </p>
      ) : (
        <section className="grid items-center gap-6 rounded-4xl bg-card p-5 sm:p-6 md:grid-cols-2">
          <JourneyProgress progress={journey.progress} avatar={mind.employee?.avatar ?? null} />
          <div className="flex flex-col gap-1">
            <p className="text-xl font-extrabold tracking-tight">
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
    <div className="flex flex-col">
      <MindBanner className="-mx-4 sm:-mx-6 lg:mx-0">Onboarding timeline</MindBanner>
      {parts.map((part, partIndex) => (
        <div key={partIndex}>
          {partIndex ? (
            <MindBanner className="-mx-4 sm:-mx-6 lg:mx-0">Onboarding done</MindBanner>
          ) : null}
          <ol className="relative flex flex-col gap-10 py-10 lg:gap-0">
            <li
              aria-hidden="true"
              className="absolute inset-y-0 left-3 w-1 bg-primary lg:left-1/2 lg:-translate-x-1/2"
            />
            {part.map(({ stage, number }, index) => (
              <StageItem
                key={stage.id}
                stage={stage}
                number={number}
                right={index % 2 === 1}
                first={index === 0}
                currentLabel={stage.id === current ? currentLabel : undefined}
                verify={showVerify ? stage.verify : ""}
                moduleHref={moduleHref}
                date={renderDate?.(stage)}
              />
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

function StageItem({
  stage,
  number,
  right,
  first,
  currentLabel,
  verify,
  moduleHref,
  date,
}: {
  stage: Stage;
  number: number;
  right: boolean;
  first: boolean;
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
        "relative pl-10 lg:w-1/2 lg:pt-8",
        right ? "lg:ml-auto lg:pr-0 lg:pl-10" : "lg:pr-10 lg:pl-0",
        !first && "lg:-mt-24",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute hidden h-12 border-t-4 border-primary lg:block",
          right
            ? "top-0 left-0 w-36 rounded-tr-2xl border-r-4"
            : "top-0 right-0 left-24 rounded-tl-2xl border-l-4",
        )}
      />
      <span aria-hidden="true" className="absolute top-5 left-3 h-1 w-8 bg-primary lg:hidden" />
      <div className="relative flex min-h-44 flex-col">
        <div className="z-10 flex max-w-full items-stretch self-start pr-4">
          <span className="flex size-11 shrink-0 items-center justify-center border-2 border-background bg-foreground font-pixel text-sm text-background">
            {number}
          </span>
          <h2 className="flex min-w-0 items-center self-center rounded-r-full bg-primary py-2 pr-6 pl-3 text-sm font-bold text-primary-foreground uppercase sm:text-base">
            {stage.title}
          </h2>
        </div>
        <div
          className={cn(
            "-mt-4 ml-3 flex flex-1 flex-col gap-3 rounded-4xl bg-card px-4 pt-8 pb-10 sm:px-5",
            currentLabel && "ring-3 ring-primary",
          )}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2">
            {stage.minutes ? <Duration minutes={stage.minutes} /> : null}
            {date ??
              (stage.date ? (
                <span className="text-sm font-medium">{dayText(stage.date)}</span>
              ) : null)}
            {stage.completed ? (
              <span className="flex items-center gap-1 text-sm font-semibold text-success">
                <CheckIcon className="size-4" aria-hidden="true" />
                Færdig
              </span>
            ) : currentLabel ? (
              <span className="text-sm font-semibold text-primary">{currentLabel}</span>
            ) : null}
          </div>
          {stage.goal ? <p className="px-2 text-sm">{stage.goal}</p> : null}
          {verify ? (
            <p className="mx-2 border-l-4 border-primary pl-3 text-sm">
              <span className="font-semibold">Det skal du se:</span> {verify}
            </p>
          ) : null}
          {!modules.length ? (
            <p className="px-2 text-sm text-muted-foreground">Modulerne er ikke klar endnu.</p>
          ) : stage.completed ? (
            <details>
              <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-lg px-2 text-sm font-semibold underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring">
                Vis {modules.length} {modules.length === 1 ? "modul" : "moduler"}
              </summary>
              <ul>{modules}</ul>
            </details>
          ) : (
            <ul>{modules}</ul>
          )}
        </div>
        <StageTag className="absolute right-0 -bottom-3">{stage.label}</StageTag>
      </div>
    </li>
  );
}
