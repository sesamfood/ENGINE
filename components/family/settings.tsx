"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState } from "react";
import { FamilyPanel, FamilyTitle } from "@/components/family/brand";
import { PageSpinner, useFamily } from "@/components/family/family-shell";
import { useSave } from "@/components/family/use-save";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { defaultRetention, privacyNotice } from "@/lib/family/privacy";

export function FamilySettings() {
  const data = useQuery(api.family.people.getDataSettings);
  if (!data) return <PageSpinner />;
  return (
    <>
      <FamilyTitle>Databeskyttelse</FamilyTitle>
      {data.encryptionReady ? null : (
        <Alert variant="destructive">
          <AlertTitle>Kryptering mangler</AlertTitle>
          <AlertDescription>
            Du kan ikke invitere medarbejdere, før krypteringsnøglen er sat op på serveren. Kontakt
            supporten.
          </AlertDescription>
        </Alert>
      )}
      <SettingsForm
        initial={data.settings ?? { controllerName: "", privacyContact: "", ...defaultRetention }}
      />
    </>
  );
}

function SettingsForm({ initial }: { initial: Parameters<typeof privacyNotice>[0] }) {
  const family = useFamily();
  const save = useMutation(api.family.people.saveDataSettings);
  const { pending, run } = useSave();
  const [controllerName, setControllerName] = useState(initial.controllerName);
  const [privacyContact, setPrivacyContact] = useState(initial.privacyContact);
  const [payroll, setPayroll] = useState(String(initial.payrollRetentionMonths));
  const [record, setRecord] = useState(String(initial.recordRetentionMonths));
  const values = {
    controllerName: controllerName.trim(),
    privacyContact: privacyContact.trim(),
    payrollRetentionMonths: Number(payroll),
    recordRetentionMonths: Number(record),
  };
  const isMonths = (value: number) => Number.isInteger(value) && value >= 1 && value <= 120;
  const problem = !values.controllerName
    ? "Skriv navnet på den dataansvarlige."
    : !values.privacyContact
      ? "Skriv, hvem medarbejderne kan kontakte."
      : !isMonths(values.payrollRetentionMonths) || !isMonths(values.recordRetentionMonths)
        ? "Skriv et antal måneder mellem 1 og 120."
        : values.payrollRetentionMonths > values.recordRetentionMonths
          ? "Løn og CPR kan ikke gemmes længere end resten."
          : null;

  return (
    <div className="grid items-start gap-8 lg:grid-cols-2">
      <FamilyPanel title="Oplysninger">
        <p>
          Medarbejderne ser teksten, før de giver jer deres data. Udfyld den, før du inviterer den
          første.
        </p>
        <form
          className="flex flex-col items-start gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => save(values), {
              success: "Databeskyttelse er gemt",
              failure: "Ændringerne kunne ikke gemmes. Prøv igen.",
            });
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="settings-controller">Dataansvarlig</FieldLabel>
              <Input
                id="settings-controller"
                value={controllerName}
                maxLength={200}
                onChange={(event) => setControllerName(event.target.value)}
              />
              <FieldDescription>
                Virksomhedens juridiske navn og CVR-nummer, for eksempel {family.organizationName}{" "}
                ApS, CVR 12345678.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-contact">Kontakt om persondata</FieldLabel>
              <Input
                id="settings-contact"
                value={privacyContact}
                maxLength={200}
                onChange={(event) => setPrivacyContact(event.target.value)}
              />
              <FieldDescription>En e-mail, der bliver læst.</FieldDescription>
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="settings-payroll">Slet løn og CPR efter</FieldLabel>
                <Input
                  id="settings-payroll"
                  inputMode="numeric"
                  value={payroll}
                  maxLength={3}
                  onChange={(event) => setPayroll(event.target.value)}
                />
                <FieldDescription>Måneder efter ansættelsen er slut.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="settings-record">Slet resten efter</FieldLabel>
                <Input
                  id="settings-record"
                  inputMode="numeric"
                  value={record}
                  maxLength={3}
                  onChange={(event) => setRecord(event.target.value)}
                />
                <FieldDescription>Måneder efter ansættelsen er slut.</FieldDescription>
              </Field>
            </div>
          </FieldGroup>
          <Button
            type="submit"
            size="lg"
            disabled={pending || problem !== null}
            aria-describedby="settings-problem"
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Gem
          </Button>
          <p id="settings-problem" className="text-sm text-muted-foreground">
            {problem ?? "Få en jurist til at godkende tekst og frister, før I bruger dem."}
          </p>
        </form>
      </FamilyPanel>
      <FamilyPanel title="Det medarbejderne læser">
        {privacyNotice({
          ...values,
          controllerName: values.controllerName || "[Dataansvarlig]",
          privacyContact: values.privacyContact || "[kontakt]",
          ...(isMonths(values.payrollRetentionMonths) && isMonths(values.recordRetentionMonths)
            ? {}
            : defaultRetention),
        }).map((section) => (
          <section key={section.title} className="flex flex-col gap-1">
            <h3 className="font-semibold">{section.title}</h3>
            <p className="leading-relaxed wrap-break-word">{section.body}</p>
          </section>
        ))}
      </FamilyPanel>
    </div>
  );
}
