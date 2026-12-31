"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { ArrowRightIcon, CalendarClockIcon, MapPinIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AnnouncementCard } from "@/components/family/announcement-card";
import { AnnouncementReadIntroDialog } from "@/components/family/announcement-intro";
import { JourneyProgress, FamilyPanel, FamilyTitle } from "@/components/family/brand";
import { InstallCard, useDeviceSetupOffer } from "@/components/family/device-setup";
import { PageSpinner, Redirect, useFamily } from "@/components/family/family-shell";
import { DeadlineLine, NextModule, ownModuleHref } from "@/components/family/journey";
import { ModuleRow } from "@/components/family/module-row";
import { PixelAvatar } from "@/components/family/avatar";
import { RecipesPanel } from "@/components/family/recipes";
import { LinkButton } from "@/components/family/link-button";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dateKey, dateTimeFormatter, daysBetween } from "@/lib/date";
import { dayText } from "@/lib/family/format";
import { useLastDefined } from "@/lib/use-last-defined";

const REFRESH_MS = 5 * 60_000;

export function FamilyHome() {
  const family = useFamily();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => window.clearInterval(interval);
  }, []);
  const home = useLastDefined(useQuery(api.family.journey.home, { now }), "home");
  const [justReadIds, setJustReadIds] = useState<Set<Id<"familyAnnouncements">>>(() => new Set());
  const setup = useDeviceSetupOffer();
  const firstName = (family.employee?.name ?? family.userName).split(" ")[0];

  if (!home) return <PageSpinner />;
  // Keep cards marked as read during this visit in place so the confirmation animation stays visible.
  const waiting = (item: (typeof home.announcements)[number]) =>
    item.readAt === null || justReadIds.has(item.id);
  const announcements = [
    ...home.announcements.filter(waiting),
    ...home.announcements.filter((item) => !waiting(item)),
  ];
  const [next, ...later] = home.journey?.next ?? [];
  const needsInfo = family.employee !== null && !family.employee.infoSubmitted;
  // The app was just opened from the home screen for the first time.
  if (setup === "push" && !needsInfo) return <Redirect to="/welcome" />;

  return (
    <>
      <AnnouncementReadIntroDialog
        open={home.showAnnouncementIntro && announcements.length > 0 && !needsInfo}
      />
      <FamilyTitle>Great to have you here, {firstName}.</FamilyTitle>

      {needsInfo ? (
        <section className="flex flex-col items-start gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">Vi mangler dine oplysninger</h2>
            <p className="text-muted-foreground">Svar på nogle få spørgsmål. Det tager kun et øjeblik.</p>
          </div>
          <LinkButton href="/welcome" size="lg">
            Kom i gang
            <ArrowRightIcon data-icon="inline-end" />
          </LinkButton>
        </section>
      ) : setup === "install" ? (
        <InstallCard />
      ) : null}

      <div className="grid items-start gap-8 lg:grid-cols-(--grid-cols-family-home)">
        <div className="flex min-w-0 flex-col gap-8 lg:col-start-2 lg:row-start-1">
          {family.employee ? (
            <NextShift shift={home.shift} linked={home.shiftLinked} now={now} />
          ) : null}
          {home.journey ? (
            <FamilyPanel title="Onboarding">
              {home.journey.progress.total ? (
                <>
                  <JourneyProgress
                    progress={home.journey.progress}
                    waiting={home.journey.waiting}
                    avatar={family.avatar}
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
                        detail={
                          item.date ? `${item.stageLabel}, ${dayText(item.date)}` : item.stageLabel
                        }
                        deadline={
                          item.required ? (
                            <DeadlineLine deadline={item.deadline} today={home.today} />
                          ) : null
                        }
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
                  <LinkButton href="/onboarding" variant="outline">
                    Se hele din onboarding
                    <ArrowRightIcon data-icon="inline-end" />
                  </LinkButton>
                </>
              ) : (
                <p className="text-sm">Din onboarding er ikke klar endnu. Den kommer her.</p>
              )}
            </FamilyPanel>
          ) : null}
          <RecipesPanel />
          {family.showTeam ? <TeamPanel /> : null}
        </div>

        <section className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <h2 className="text-xl font-semibold">What matters</h2>
          {announcements.map((item) => (
            <AnnouncementCard
              key={item.id}
              announcement={item}
              onMarkedRead={(id) =>
                setJustReadIds((current) => {
                  const nextIds = new Set(current);
                  nextIds.add(id);
                  return nextIds;
                })
              }
            />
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
  const family = useFamily();
  const team = useQuery(api.family.people.list);
  if (!team) return null;
  const waiting = team.employees.filter((employee) => employee.waiting > 0);
  if (!waiting.length && family.employee) return null;
  return (
    <FamilyPanel title={waiting.length ? "Klar til godkendelse" : "Medarbejdere"}>
      {waiting.length ? (
        <ul className="flex flex-col">
          {waiting.slice(0, SHOWN_WAITING).map((employee) => (
            <li key={employee.id}>
              <Link
                href={`/team/${employee.id}`}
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
      <LinkButton href="/team" variant={waiting.length ? "outline" : "default"}>
        Se medarbejdere
        <ArrowRightIcon data-icon="inline-end" />
      </LinkButton>
    </FamilyPanel>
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
      <FamilyPanel title="Næste vagt">
        <p>
          {linked
            ? "Du har ingen kommende vagter i vagtplanen."
            : "Dine vagter vises her, når din leder har koblet dig til vagtplanen."}
        </p>
      </FamilyPanel>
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
    <FamilyPanel title="Næste vagt">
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
    </FamilyPanel>
  );
}
