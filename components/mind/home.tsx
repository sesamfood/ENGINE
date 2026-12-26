"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { ArrowRightIcon, CalendarClockIcon, MapPinIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { AnnouncementCard } from "@/components/mind/announcement-card";
import { JourneyProgress, MindPanel, MindTitle } from "@/components/mind/brand";
import { PageSpinner, useMind } from "@/components/mind/mind-shell";
import { ModuleRow } from "@/components/mind/module-row";
import { LinkButton } from "@/components/mind/link-button";
import { api } from "@/convex/_generated/api";
import { dateKey, dateTimeFormatter, daysBetween } from "@/lib/date";
import { dayText } from "@/lib/mind/format";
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
                    avatar={mind.employee?.avatar ?? null}
                  />
                  <div className="flex flex-col gap-1">
                    <h3 className="text-sm font-semibold">Dine næste moduler</h3>
                    {home.journey.next.map((item) => (
                      <ModuleRow
                        key={item.id}
                        module={item}
                        href={`/mind/modules/${item.id}`}
                        detail={
                          item.date ? `${item.stageLabel}, ${dayText(item.date)}` : item.stageLabel
                        }
                      />
                    ))}
                    {home.journey.next.length ? null : (
                      <p className="text-sm">Du er igennem alle moduler. Godt gået.</p>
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
          {!mind.employee && mind.showTeam ? (
            <MindPanel title="Medarbejdere">
              <p>Følg onboardingen, godkend moduler, og invitér nye medarbejdere.</p>
              <LinkButton href="/mind/team">
                Se medarbejdere
                <ArrowRightIcon data-icon="inline-end" />
              </LinkButton>
            </MindPanel>
          ) : null}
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
