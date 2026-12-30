"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeftIcon, MailPlusIcon, SearchIcon, UserPlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PixelAvatar } from "@/components/family/avatar";
import { FamilyTitle } from "@/components/family/brand";
import { EmploymentForm } from "@/components/family/employment-form";
import { PageSpinner } from "@/components/family/family-shell";
import { OptionSelect } from "@/components/family/option-select";
import { useSave } from "@/components/family/use-save";
import { LinkButton } from "@/components/family/link-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { api } from "@/convex/_generated/api";
import { longDayText } from "@/lib/family/format";

type Employee = FunctionReturnType<typeof api.family.people.list>["employees"][number];

const filters = [
  { value: "current", label: "Nuværende og inviterede" },
  { value: "waiting", label: "Klar til godkendelse" },
  { value: "onboarding", label: "I gang med onboarding" },
  { value: "invited", label: "Inviteret" },
  { value: "ended", label: "Stoppet" },
];

function matches(employee: Employee, filter: string) {
  if (filter === "current") return employee.status !== "ended";
  if (filter === "waiting") return employee.waiting > 0;
  if (filter === "onboarding") {
    return employee.status === "active" && employee.progress.percent < 100;
  }
  return employee.status === filter;
}

export function StatusBadges({
  employee,
}: {
  employee: { status: Employee["status"]; infoSubmitted: boolean };
}) {
  if (employee.status === "invited") return <Badge variant="outline">Inviteret</Badge>;
  if (employee.status === "ended") return <Badge variant="secondary">Stoppet</Badge>;
  return employee.infoSubmitted ? null : <Badge variant="paused">Mangler oplysninger</Badge>;
}

export function FamilyTeam() {
  const data = useQuery(api.family.people.list);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("current");
  if (!data) return <PageSpinner />;
  const term = search.trim().toLocaleLowerCase("da");
  const employees = data.employees.filter(
    (employee) =>
      matches(employee, filter) &&
      `${employee.name} ${employee.locationName} ${employee.title}`
        .toLocaleLowerCase("da")
        .includes(term),
  );

  return (
    <>
      <FamilyTitle
        actions={
          data.canInvite ? (
            <LinkButton href="/team/new" size="lg">
              <UserPlusIcon data-icon="inline-start" />
              Invitér medarbejder
            </LinkButton>
          ) : null
        }
      >
        Medarbejdere
      </FamilyTitle>
      {data.employees.length ? (
        <div className="grid gap-3 rounded-xl bg-card ring-1 ring-foreground/10 p-4 sm:grid-cols-2">
          <div className="relative">
            <SearchIcon
              className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              appearance="search"
              aria-label="Søg efter navn, lokation eller titel"
              placeholder="Søg"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="team-filter" className="sr-only">
              Vis
            </label>
            <OptionSelect id="team-filter" options={filters} value={filter} onChange={setFilter} />
          </div>
        </div>
      ) : null}
      {data.truncated ? (
        <p className="text-sm text-muted-foreground">Kun de nyeste 1.000 medarbejdere vises.</p>
      ) : null}
      {employees.length ? (
        <ul className="grid gap-4 md:grid-cols-2">
          {employees.map((employee) => (
            <li key={employee.id}>
              <Link
                href={`/team/${employee.id}`}
                className="flex h-full items-center gap-4 rounded-xl bg-card ring-1 ring-foreground/10 p-4 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring"
              >
                <PixelAvatar config={employee.avatar} className="size-16 sm:size-24" />
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-lg leading-tight font-semibold wrap-break-word">
                      {employee.name}
                    </span>
                    <StatusBadges employee={employee} />
                    {employee.waiting ? (
                      <Badge>
                        {employee.waiting} klar til godkendelse
                      </Badge>
                    ) : null}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {employee.title}, {employee.locationName}. Start{" "}
                    {longDayText(employee.startDate)}
                  </span>
                  {employee.status === "active" && employee.progress.total ? (
                    <span className="flex items-center gap-3">
                      <Progress
                        value={employee.progress.percent}
                        size="lg"
                        className="flex-1"
                        aria-label="Fremgang i onboarding"
                      />
                      <span className="text-sm font-semibold tabular-nums">
                        {employee.progress.done}/{employee.progress.total}
                      </span>
                    </span>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          {data.employees.length
            ? "Ingen medarbejdere passer til søgningen."
            : data.canInvite
              ? "Her er ingen medarbejdere endnu. Når du inviterer en, får personen en e-mail med et link."
              : "Du er ikke onboarder for nogen lige nu."}
        </p>
      )}
    </>
  );
}

export function SetupNeeded({ canSetUp }: { canSetUp: boolean }) {
  return (
    <Alert>
      <AlertTitle>Databeskyttelse er ikke sat op</AlertTitle>
      <AlertDescription appearance="spaced" className="flex flex-col items-start">
        {canSetUp
          ? "Udfyld siden Databeskyttelse, før du inviterer medarbejdere. Så ved de, hvem der har ansvaret for deres oplysninger."
          : "En bruger med adgang til Databeskyttelse skal udfylde siden, før du kan invitere medarbejdere."}
        {canSetUp ? <LinkButton href="/settings">Åbn Databeskyttelse</LinkButton> : null}
      </AlertDescription>
    </Alert>
  );
}

export function FamilyInvite() {
  const router = useRouter();
  const options = useQuery(api.family.people.formOptions);
  const invite = useMutation(api.family.people.invite);
  const { pending, run } = useSave();
  if (!options) return <PageSpinner />;
  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <LinkButton href="/team" variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          Medarbejdere
        </LinkButton>
        <FamilyTitle>Ny medarbejder</FamilyTitle>
      </div>
      {options.ready ? (
        <section className="flex max-w-3xl flex-col gap-6 rounded-xl bg-card ring-1 ring-foreground/10 p-4 sm:p-6">
          <p className="max-w-2xl">
            Medarbejderen får en e-mail med et link. Her opretter de deres konto og svarer selv
            på spørgsmål om fødselsdato, telefon og nærmeste pårørende.
          </p>
          <EmploymentForm
            options={options}
            submitLabel="Send invitation"
            submitIcon={<MailPlusIcon data-icon="inline-start" />}
            pending={pending}
            onSubmit={({ employment, email }) => {
              let id: string | undefined;
              void run(
                async () => {
                  id = await invite({ ...employment, email });
                },
                {
                  success: "Invitationen er sendt",
                  failure: "Medarbejderen kunne ikke inviteres. Prøv igen.",
                },
              ).then((done) => {
                if (done) router.replace(`/team/${id}`);
              });
            }}
          />
        </section>
      ) : (
        <SetupNeeded canSetUp={options.canSetUp} />
      )}
    </>
  );
}
