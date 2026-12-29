"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeftIcon, EyeIcon, EyeOffIcon, MailIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DatePicker } from "@/components/date-picker";
import { PixelAvatar } from "@/components/family/avatar";
import { JourneyProgress, FamilyPanel, FamilyTitle } from "@/components/family/brand";
import { CourseLessons } from "@/components/family/courses";
import { ConfirmButton } from "@/components/family/confirm-button";
import { EmploymentForm } from "@/components/family/employment-form";
import { ContactFacts, Facts, PayrollFacts } from "@/components/family/info-wizard";
import { Timeline } from "@/components/family/journey";
import { PageSpinner, useFamily } from "@/components/family/family-shell";
import { ModuleRow } from "@/components/family/module-row";
import { ExportButton } from "@/components/family/profile";
import { StatusBadges } from "@/components/family/team";
import { useSave } from "@/components/family/use-save";
import { LinkButton } from "@/components/family/link-button";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { longDayText, timestampDayText } from "@/lib/family/format";

type Employee = FunctionReturnType<typeof api.family.people.get>;

export function FamilyEmployee({ employeeId }: { employeeId: string }) {
  const id = employeeId as Id<"familyEmployees">;
  // Erasing the person removes the page's data before the browser has moved on.
  const [erased, setErased] = useState(false);
  const employee = useQuery(api.family.people.get, erased ? "skip" : { employeeId: id });
  if (!employee) return <PageSpinner />;
  const manages = employee.employment !== null;
  const canViewData = employee.canViewContact || employee.canViewPayroll;

  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <LinkButton href="/team" variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          Medarbejdere
        </LinkButton>
        <div className="flex items-center gap-4">
          <PixelAvatar config={employee.avatar} className="size-24 sm:size-36" />
          <div className="flex min-w-0 flex-col items-start gap-2">
            <FamilyTitle sub={employee.title}>{employee.name}</FamilyTitle>
            <StatusBadges
              employee={{
                status: employee.status,
                infoSubmitted: employee.infoSubmittedAt !== null,
              }}
            />
          </div>
        </div>
      </div>
      {employee.status === "invited" ? <Invited employee={employee} onErase={setErased} /> : null}
      {manages ? (
        <Tabs defaultValue="plan" appearance="spaced">
          <TabsList className="w-full sm:w-fit">
            <TabsTrigger value="plan">Onboarding</TabsTrigger>
            <TabsTrigger value="employment">Ansættelse</TabsTrigger>
            {canViewData ? <TabsTrigger value="data">Oplysninger</TabsTrigger> : null}
          </TabsList>
          <TabsContent value="plan">
            <Plan employee={employee} />
          </TabsContent>
          <TabsContent value="employment">
            <Employment employee={employee} onErase={setErased} />
          </TabsContent>
          {canViewData ? (
            <TabsContent value="data">
              <PersonalData employee={employee} />
            </TabsContent>
          ) : null}
        </Tabs>
      ) : (
        <Plan employee={employee} />
      )}
    </>
  );
}

function Invited({
  employee,
  onErase,
}: {
  employee: Employee;
  onErase: (erased: boolean) => void;
}) {
  const resend = useMutation(api.family.people.resendInvitation);
  const { pending, run } = useSave();
  if (!employee.employment) return null;
  return (
    <section className="flex flex-col items-start gap-4 rounded-xl bg-card ring-1 ring-foreground/10 p-4 sm:p-6">
      <p>
        Invitationen er sendt til <strong>{employee.employment.email}</strong>. Medarbejderen har
        ikke oprettet sin konto endnu.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="lg"
          disabled={pending}
          onClick={() =>
            void run(() => resend({ employeeId: employee.id }), {
              success: "Invitationen er sendt igen",
              failure: "Invitationen kunne ikke sendes. Prøv igen.",
            })
          }
        >
          {pending ? <Spinner data-icon="inline-start" /> : <MailIcon data-icon="inline-start" />}
          Send igen
        </Button>
        <EraseButton
          employee={employee}
          onErase={onErase}
          title="Vil du annullere invitationen?"
          description="Linket holder op med at virke, og det, du har skrevet om medarbejderen, bliver slettet."
          confirm="Annullér invitation"
          success="Invitationen er annulleret"
        />
      </div>
    </section>
  );
}

function EraseButton({
  employee,
  onErase,
  title,
  description,
  confirm,
  success,
}: {
  employee: Employee;
  onErase: (erased: boolean) => void;
  title: string;
  description: string;
  confirm: string;
  success: string;
}) {
  const router = useRouter();
  const erase = useMutation(api.family.people.erase);
  const { run } = useSave();
  return (
    <ConfirmButton
      size="lg"
      className="self-start"
      title={title}
      description={description}
      confirm={confirm}
      onConfirm={async () => {
        onErase(true);
        const done = await run(() => erase({ employeeId: employee.id }), {
          success,
          failure: "Medarbejderen kunne ikke slettes. Prøv igen.",
        });
        if (done) router.replace("/team");
        else onErase(false);
        return done;
      }}
    >
      {confirm}
    </ConfirmButton>
  );
}

function Plan({ employee }: { employee: Employee }) {
  const journey = useQuery(api.family.journey.forEmployee, { employeeId: employee.id });
  const courses = useQuery(api.family.courses.forEmployee, { employeeId: employee.id });
  const setStageDate = useMutation(api.family.people.setStageDate);
  const { run } = useSave();
  if (!journey || !courses) return <PageSpinner />;
  const moduleHref = (item: { id: string }) => `/team/${employee.id}/modules/${item.id}`;
  const ready =
    employee.status === "active"
      ? [
          ...journey.stages.map((stage) => ({ label: stage.label, items: stage.modules })),
          ...courses.map((course) => ({ label: course.title, items: course.lessons })),
        ].flatMap(({ label, items }) =>
          items
            .filter((item) => item.approvedAt === null && item.studiedAt !== null)
            .map((item) => ({ ...item, stageLabel: label })),
        )
      : [];
  return (
    <div className="flex flex-col gap-8">
      <section className="grid items-center gap-6 rounded-xl bg-card ring-1 ring-foreground/10 p-4 sm:p-6 md:grid-cols-2">
        <JourneyProgress
          progress={journey.progress}
          waiting={journey.waiting}
          avatar={employee.avatar}
        />
        <Facts
          rows={[
            ["Start", longDayText(employee.startDate)],
            ["Lokation", employee.locationName],
            ["Onboardingplan", employee.programName],
            ["Onboarder", employee.onboarderName],
            ["Store Lead", employee.storeLeadName],
          ]}
        />
      </section>
      {ready.length ? (
        <FamilyPanel title="Klar til godkendelse">
          <p>
            {employee.name.split(" ")[0]} har gennemgået det her. Tag det på næste vagt, kryds
            punkterne af, og godkend.
          </p>
          <ul>
            {ready.map((item) => (
              <li key={item.id}>
                <ModuleRow
                  module={item}
                  href={moduleHref(item)}
                  detail={item.stageLabel}
                  showQuiz
                  waitingLabel=""
                />
              </li>
            ))}
          </ul>
        </FamilyPanel>
      ) : null}
      {courses.length ? (
        <FamilyPanel title="Kurser">
          {courses.map((course) => (
            <CourseLessons key={course.id} course={course} moduleHref={moduleHref} />
          ))}
        </FamilyPanel>
      ) : null}
      {!journey.stages.length ? (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          Medarbejderen har ingen onboardingplan med moduler endnu.
        </p>
      ) : employee.status === "active" ? (
        <p>
          Datoerne på vagterne kommer fra vagtplanen, når medarbejderen er koblet til den. Du kan
          også selv sætte dem. Åbn en lektion for at krydse af og godkende den sammen med
          medarbejderen.
        </p>
      ) : null}
      {journey.stages.length ? (
        <Timeline
          stages={journey.stages}
          forOnboarder
          moduleHref={moduleHref}
          currentLabel={employee.status === "active" ? "Næste modul" : undefined}
          renderDate={
            employee.status === "ended"
              ? undefined
              : (stage) => (
                  <DatePicker
                    value={stage.date ?? ""}
                    placeholder="Sæt dato"
                    className="w-fit"
                    aria-label={`Dato for ${stage.title}`}
                    onValueChange={(date) =>
                      void run(
                        () =>
                          setStageDate({
                            employeeId: employee.id,
                            stageId: stage.id,
                            date: date || null,
                          }),
                        { failure: "Datoen kunne ikke gemmes. Prøv igen." },
                      )
                    }
                  />
                )
          }
        />
      ) : null}
    </div>
  );
}

function Employment({
  employee,
  onErase,
}: {
  employee: Employee;
  onErase: (erased: boolean) => void;
}) {
  const family = useFamily();
  const options = useQuery(api.family.people.formOptions);
  const update = useMutation(api.family.people.update);
  const end = useMutation(api.family.people.end);
  const { pending, run } = useSave();
  const { employment } = employee;
  if (!options) return <PageSpinner />;
  if (!employment) return null;
  const own = family.employee?.id === employee.id;

  if (employee.status === "ended" || own) {
    return (
      <FamilyPanel title="Ansættelse">
        <Facts
          rows={[
            ["E-mail", employment.email],
            ["Titel", employment.title],
            ["Lokation", employee.locationName],
            ["Startdato", longDayText(employment.startDate)],
            ["Timer om ugen", String(employment.hoursPerWeek).replace(".", ",")],
            [
              own ? "Ændringer" : "Stoppet",
              own
                ? "Bed en anden leder om at ændre din ansættelse"
                : employment.endedAt && timestampDayText(employment.endedAt, family.timeZone),
            ],
          ]}
        />
        {employee.canErase && employee.status === "ended" ? (
          <>
            <p className="max-w-3xl text-sm text-muted-foreground">
              Oplysningerne bliver slettet automatisk efter fristerne under Databeskyttelse. Slet
              dem kun nu, hvis I ikke længere har pligt til at gemme dem.
            </p>
            <EraseButton
              employee={employee}
              onErase={onErase}
              title={`Vil du slette alt om ${employee.name}?`}
              description="Oplysninger, løn og onboarding bliver slettet for altid. Det kan ikke fortrydes."
              confirm="Slet medarbejder"
              success="Medarbejderen er slettet"
            />
          </>
        ) : null}
      </FamilyPanel>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <FamilyPanel title="Ansættelse">
        <EmploymentForm
          options={options}
          initial={employment}
          submitLabel="Gem ændringer"
          pending={pending}
          onSubmit={({ employment: values, scheduleEmployeeId }) =>
            void run(() => update({ employeeId: employee.id, ...values, scheduleEmployeeId }), {
              success: "Ansættelsen er gemt",
              failure: "Ansættelsen kunne ikke gemmes. Prøv igen.",
            })
          }
        />
      </FamilyPanel>
      {employee.status === "active" ? (
        <FamilyPanel title="Afslut ansættelse">
          <p className="max-w-3xl">
            Afslut ansættelsen, når medarbejderen er stoppet. Telefonnummer, pårørende og værge
            bliver slettet med det samme. Resten bliver slettet efter fristerne under
            Databeskyttelse.{" "}
            {employment.hasEngineAccess
              ? "Medarbejderen beholder sin adgang til ENGINE. Fjern den under Brugere i Administration."
              : "Medarbejderen kan ikke logge ind i SESAM FAMILY bagefter."}
          </p>
          <ConfirmButton
            size="lg"
            className="self-start"
            title={`Vil du afslutte ansættelsen for ${employee.name}?`}
            description="Det kan ikke fortrydes. Kommer medarbejderen tilbage, skal du invitere igen."
            confirm="Afslut ansættelse"
            onConfirm={() =>
              run(() => end({ employeeId: employee.id }), {
                success: "Ansættelsen er afsluttet",
                failure: "Ansættelsen kunne ikke afsluttes. Prøv igen.",
              })
            }
          >
            Afslut ansættelse
          </ConfirmButton>
        </FamilyPanel>
      ) : null}
    </div>
  );
}

type View = FunctionReturnType<typeof api.family.records.view>;

function PersonalData({ employee }: { employee: Employee }) {
  if (!employee.infoSubmittedAt) {
    return (
      <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
        Medarbejderen har ikke udfyldt sine oplysninger endnu.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-8">
      <p>
        Åbn kun det, du skal bruge. Hver visning bliver skrevet i en log, som medarbejderen kan se.
      </p>
      {employee.canViewContact ? (
        <RecordPanel
          employeeId={employee.id}
          group="contact"
          title="Kontakt og pårørende"
          button="Vis kontaktoplysninger"
        />
      ) : null}
      {employee.canViewPayroll ? (
        <RecordPanel
          employeeId={employee.id}
          group="payroll"
          title="CPR og løn"
          button="Vis CPR og løn"
        />
      ) : null}
      {employee.canViewPayroll && (employee.canViewContact || employee.status === "ended") ? (
        <FamilyPanel title="Indsigt">
          <p className="max-w-3xl">
            Beder medarbejderen om at se, hvad I har gemt, kan de selv hente det under Profil. Du
            kan også hente filen her.
          </p>
          <ExportButton employeeId={employee.id} />
        </FamilyPanel>
      ) : null}
    </div>
  );
}

function RecordPanel({
  employeeId,
  group,
  title,
  button,
}: {
  employeeId: Id<"familyEmployees">;
  group: "payroll" | "contact";
  title: string;
  button: string;
}) {
  const view = useMutation(api.family.records.view);
  const { pending, run } = useSave();
  const [data, setData] = useState<View>();
  const empty = data && !data.payroll && !data.contact;
  return (
    <FamilyPanel title={title}>
      {data?.payroll ? <PayrollFacts payroll={data.payroll} /> : null}
      {data?.contact ? <ContactFacts contact={data.contact} /> : null}
      {empty ? <p>Oplysningerne er slettet.</p> : null}
      <Button
        type="button"
        size="lg"
        variant="outline"
        className="self-start"
        disabled={pending}
        onClick={() =>
          data
            ? setData(undefined)
            : void run(async () => setData(await view({ employeeId, group })), {
                failure: "Oplysningerne kunne ikke hentes. Prøv igen.",
              })
        }
      >
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : data ? (
          <EyeOffIcon data-icon="inline-start" />
        ) : (
          <EyeIcon data-icon="inline-start" />
        )}
        {data ? "Skjul" : button}
      </Button>
    </FamilyPanel>
  );
}
