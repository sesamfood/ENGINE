"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { ArrowRightIcon, CalendarClockIcon, MapPinIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AnnouncementCard } from "@/components/mind/announcement-card";
import { JourneyProgress, MindPanel, MindTitle } from "@/components/mind/brand";
import { PageSpinner, useMind } from "@/components/mind/mind-shell";
import { DeadlineLine, NextModule, ownModuleHref } from "@/components/mind/journey";
import { ModuleRow } from "@/components/mind/module-row";
import { PixelAvatar } from "@/components/mind/avatar";
import { RecipesPanel } from "@/components/mind/recipes";
import { LinkButton } from "@/components/mind/link-button";
import { api } from "@/convex/_generated/api";
import { dateKey, dateTimeFormatter, daysBetween } from "@/lib/date";
import { dayText, deadlineText } from "@/lib/mind/format";
import { isOverdue } from "@/lib/mind/journey";
import { useLastDefined } from "@/lib/use-last-defined";

const REFRESH_MS = 5 * 60_000;

export function MindHome() {
  const mind = useMind();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => window.clearInterval(interval);
  }, []);
  const home = useLastDefined(useQuery(api.mind.journey.home, { now }), "home");
  const firstName = (mind.employee?.name ?? mind.userName).split(" ")[0];

  if (!home) return <PageSpinner />;
  const waiting = (item: (typeof home.announcements)[number]) =>
    item.requireAck && item.readAt === null;
  // What still needs a confirmation comes first. The rest keeps the newest on top.
  const announcements = [
    ...home.announcements.filter(waiting),
    ...home.announcements.filter((item) => !waiting(item)),
  ];
  const [next, ...later] = home.journey?.next ?? [];
  const needsInfo = mind.employee !== null && !mind.employee.infoSubmitted;

  return (
    <>
      <MindTitle>Great to have you here, {firstName}.</MindTitle>

      {needsInfo ? (
        <section className="flex flex-col items-start gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">Vi mangler dine oplysninger</h2>
            <p className="text-muted-foreground">Udfyld dem, så du kan få løn. Det tager cirka 10 minutter.</p>
          </div>
          <LinkButton href="/mind/welcome" size="lg">
            Udfyld oplysninger
            <ArrowRightIcon data-icon="inline-end" />
          </LinkButton>
        </section>
      ) : null}

      <div className="grid items-start gap-8 lg:grid-cols-(--grid-cols-mind-home)">
        <div className="flex min-w-0 flex-col gap-8 lg:col-start-2 lg:row-start-1">
          {mind.employee ? (
            <NextShift shift={home.shift} linked={home.shiftLinked} now={now} />
          ) : null}
          {home.journey ? (
            <MindPanel title="Mind Camp">
              {home.journey.progress.total ? (
                <>
                  <JourneyProgress
                    progress={home.journey.progress}
                    waiting={home.journey.waiting}
                    avatar={mind.avatar}
                  />
                  {next ? (
                    <div className="flex flex-col items-start gap-2">
                      <NextModule
                        module={next}
                        started={home.journey.waiting > 0 || home.journey.progress.done > 0}
                      />
                      {next.required ? (
                        <DeadlineLine deadline={next.deadline} today={home.today} />
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-1">
                    {later.length ? <h3 className="text-sm font-semibold">Derefter</h3> : null}
                    {later.map((item) => (
                      <ModuleRow
                        key={item.id}
                        module={item}
                        href={ownModuleHref(item)}
                        detail={[
                          item.date ? `${item.stageLabel}, ${dayText(item.date)}` : item.stageLabel,
                          item.deadline &&
                            item.required &&
                            deadlineText(item.deadline, isOverdue(item.deadline, home.today)),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      />
                    ))}
                    {next ? null : (
                      <p className="text-sm">
                        {home.journey.waiting
                          ? "Du er igennem alle lektioner. Nu mangler din onboarder bare at godkende de sidste."
                          : "Du er igennem alle lektioner. Godt gået."}
                      </p>
                    )}
                  </div>
                  <LinkButton href="/mind/journey" variant="outline">
                    Se hele din onboarding
                    <ArrowRightIcon data-icon="inline-end" />
                  </LinkButton>
                </>
              ) : (
                <p className="text-sm">Din onboarding er ikke klar endnu. Den kommer her.</p>
              )}
            </MindPanel>
          ) : null}
          <RecipesPanel />
          {mind.showTeam ? <TeamPanel /> : null}
        </div>

        <section className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <h2 className="text-xl font-semibold">What matters</h2>
          {announcements.map((item) => (
            <AnnouncementCard key={item.id} announcement={item} />
          ))}
          {announcements.length ? null : (
            <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
              Der er ingen nyheder lige nu. Beskeder fra din leder kommer her.
            </p>
          )}
        </section>
      </div>
    </>
  );
}

const SHOWN_WAITING = 5;

/** The people who have done their part and now need their onboarder. */
function TeamPanel() {
  const mind = useMind();
  const team = useQuery(api.mind.people.list);
  if (!team) return null;
  const waiting = team.employees.filter((employee) => employee.waiting > 0);
  if (!waiting.length && mind.employee) return null;
  return (
    <MindPanel title={waiting.length ? "Klar til godkendelse" : "Medarbejdere"}>
      {waiting.length ? (
        <ul className="flex flex-col">
          {waiting.slice(0, SHOWN_WAITING).map((employee) => (
            <li key={employee.id}>
              <Link
                href={`/mind/team/${employee.id}`}
                className="flex min-h-14 items-center gap-3 rounded-lg p-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
              >
                <PixelAvatar config={employee.avatar} className="size-12" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium wrap-break-word">{employee.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {employee.waiting} til godkendelse · {employee.locationName}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>Følg onboardingen, godkend lektioner, og invitér nye medarbejdere.</p>
      )}
      <LinkButton href="/mind/team" variant={waiting.length ? "outline" : "default"}>
        Se medarbejdere
        <ArrowRightIcon data-icon="inline-end" />
      </LinkButton>
    </MindPanel>
  );
}

type Shift = {
  startsAt: number;
  endsAt: number;
  timeZone: string;
  locationName: string;
  roleName: string | null;
};

function NextShift({ shift, linked, now }: { shift: Shift | null; linked: boolean; now: number }) {
  if (!shift) {
    return (
      <MindPanel title="Næste vagt">
        <p>
          {linked
            ? "Du har ingen kommende vagter i vagtplanen."
            : "Dine vagter vises her, når din leder har koblet dig til vagtplanen."}
        </p>
      </MindPanel>
    );
  }
  const days = daysBetween(dateKey(now, shift.timeZone), dateKey(shift.startsAt, shift.timeZone));
  const time = dateTimeFormatter("da-DK", {
    timeZone: shift.timeZone,
    hour: "2-digit",
    minute: "2-digit",
  });
  const day = dateTimeFormatter("da-DK", {
    timeZone: shift.timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(shift.startsAt);
  return (
    <MindPanel title="Næste vagt">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-muted-foreground">
          {shift.startsAt <= now
            ? "Nu"
            : days <= 0
              ? "I dag"
              : days === 1
                ? "I morgen"
                : `Om ${days} dage`}
        </p>
        <p className="text-2xl font-semibold first-letter:uppercase">
          {day}
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        <li className="flex items-center gap-2">
          <CalendarClockIcon className="size-5 text-muted-foreground" aria-hidden="true" />
          kl. {time.format(shift.startsAt)} til {time.format(shift.endsAt)}
        </li>
        {shift.locationName || shift.roleName ? (
          <li className="flex items-center gap-2">
            <MapPinIcon className="size-5 text-muted-foreground" aria-hidden="true" />
            {[shift.locationName, shift.roleName].filter(Boolean).join(", ")}
          </li>
        ) : null}
      </ul>
    </MindPanel>
  );
}
