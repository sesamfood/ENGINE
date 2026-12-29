"use client";

import { useMutation } from "convex/react";
import { ArrowLeftIcon, ArrowRightIcon, LockIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DatePicker } from "@/components/date-picker";
import { AvatarBuilder } from "@/components/family/avatar-builder";
import { FamilyTitle } from "@/components/family/brand";
import { useFamily } from "@/components/family/family-shell";
import { PrivacyNotice } from "@/components/family/privacy-notice";
import { useSave } from "@/components/family/use-save";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { dateKey } from "@/lib/date";
import { avatarFrom, type AvatarConfig } from "@/lib/family/avatar";
import { longDayText } from "@/lib/family/format";
import {
  ageOn,
  contactErrors,
  payrollErrors,
  taxCardLabels,
  type ContactInput,
  type PayrollInput,
} from "@/lib/family/info";

type Guardian = NonNullable<ContactInput["guardian"]>;
type Values = {
  payroll: PayrollInput;
  contact: Omit<ContactInput, "guardian">;
  guardian: Guardian;
};

const emptyGuardian: Guardian = { name: "", address: "", phone: "", email: "", signedName: "" };

export const emptyInfo: Values = {
  payroll: {
    birthDate: "",
    cpr: "",
    address: "",
    postalCode: "",
    city: "",
    citizenship: "Dansk",
    taxCard: "main",
    bankName: "",
    bankRegistration: "",
    bankAccount: "",
    signedName: "",
  },
  contact: { phone: "", emergencyName: "", emergencyRelation: "", emergencyPhone: "" },
  guardian: emptyGuardian,
};

/** Fills the form with what the employee sent earlier. They sign again each time. */
export function infoValues(payroll: PayrollInput, contact: ContactInput): Values {
  const pick = <T extends object>(shape: T, source: T) =>
    Object.fromEntries(Object.keys(shape).map((key) => [key, source[key as keyof T]])) as T;
  return {
    payroll: { ...pick(emptyInfo.payroll, payroll), signedName: "" },
    contact: pick(emptyInfo.contact, contact),
    guardian: contact.guardian
      ? { ...pick(emptyGuardian, contact.guardian), signedName: "" }
      : emptyGuardian,
  };
}

type StepId = "notice" | "person" | "pay" | "contact" | "avatar" | "sign";
const stepTitles: Record<StepId, string> = {
  notice: "Dine oplysninger",
  person: "Om dig",
  pay: "Løn og skat",
  contact: "Hvis der sker noget",
  avatar: "Byg din avatar",
  sign: "Se det igennem",
};

const stepFields: Partial<Record<StepId, string[]>> = {
  person: ["birthDate", "cpr", "address", "postalCode", "city", "citizenship", "phone"],
  pay: ["taxCard", "bankName", "bankRegistration", "bankAccount"],
  contact: [
    "emergencyName",
    "emergencyRelation",
    "emergencyPhone",
    "guardian.name",
    "guardian.address",
    "guardian.phone",
    "guardian.email",
  ],
  sign: ["signedName", "guardian.signedName"],
};

const digits = (value: string) => value.replace(/\D/g, "");

/** Everything stays in memory. Nothing is stored in the browser or sent before the last step. */
export function InfoWizard({
  initial,
  withAvatar,
  title,
  onDone,
}: {
  initial: Values;
  withAvatar: boolean;
  title: string;
  onDone: () => void;
}) {
  const family = useFamily();
  const saveInfo = useMutation(api.family.records.saveInfo);
  const saveAvatar = useMutation(api.family.journey.saveAvatar);
  const { pending, run } = useSave();
  const [values, setValues] = useState(initial);
  const [noticeRead, setNoticeRead] = useState(false);
  const [avatar, setAvatar] = useState<AvatarConfig>(avatarFrom(family.avatar));
  const [index, setIndex] = useState(0);
  const [attempted, setAttempted] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const done = useRef(false);

  const steps: StepId[] = [
    "notice",
    "person",
    "pay",
    "contact",
    ...(withAvatar ? (["avatar"] as const) : []),
    "sign",
  ];
  const step = steps[index];
  const [today] = useState(() => dateKey(Date.now(), family.timeZone));
  const { payroll, contact, guardian } = values;
  const isMinor = Boolean(payroll.birthDate) && ageOn(payroll.birthDate, today) < 18;
  const errors: Record<string, string> = {
    ...payrollErrors(payroll, today),
    ...contactErrors({ ...contact, guardian: isMinor ? guardian : null }, isMinor),
  };
  const stepErrors = (stepFields[step] ?? []).filter((key) => errors[key]);
  const blocked = step === "notice" ? !noticeRead : stepErrors.length > 0;

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!done.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  function go(next: number) {
    setAttempted(false);
    setIndex(next);
    window.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) {
      setAttempted(true);
      const first = stepErrors[0];
      if (first) document.getElementById(`info-${first}`)?.focus();
      return;
    }
    if (step !== "sign") {
      go(index + 1);
      return;
    }
    const saved = await run(
      async () => {
        // First, because the page moves on by itself once the information is in.
        if (withAvatar) await saveAvatar({ avatar });
        await saveInfo({
          payroll,
          contact: { ...contact, guardian: isMinor ? guardian : null },
          noticeRead,
        });
      },
      {
        success: "Dine oplysninger er gemt",
        failure: "Dine oplysninger kunne ikke gemmes. Prøv igen.",
      },
    );
    if (saved) {
      done.current = true;
      onDone();
    }
  }

  const setPayroll = (patch: Partial<PayrollInput>) =>
    setValues({ ...values, payroll: { ...payroll, ...patch } });
  const setContact = (patch: Partial<Values["contact"]>) =>
    setValues({ ...values, contact: { ...contact, ...patch } });
  const setGuardian = (patch: Partial<Guardian>) =>
    setValues({ ...values, guardian: { ...guardian, ...patch } });
  const shown = (key: string) => (attempted ? errors[key] : undefined);

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex w-full max-w-3xl flex-col gap-6"
    >
      <FamilyTitle sub={`Trin ${index + 1} af ${steps.length}`}>{title}</FamilyTitle>
      <Progress
        value={((index + 1) / steps.length) * 100}
        size="lg"
        aria-label={`Trin ${index + 1} af ${steps.length}`}
      />
      <section className="flex flex-col gap-6 rounded-xl bg-card ring-1 ring-foreground/10 p-4 sm:p-6">
        <h2
          ref={heading}
          tabIndex={-1}
          className="text-xl font-semibold outline-none"
        >
          {stepTitles[step]}
        </h2>

        {step === "notice" ? (
          <>
            <p className="text-lg">
              Vi skal bruge nogle oplysninger for at ansætte dig og betale din løn. Hav dit
              CPR-nummer og dit kontonummer klar. Læs først, hvad vi bruger det til.
            </p>
            <PrivacyNotice />
            <Field orientation="horizontal" data-invalid={attempted && !noticeRead}>
              <Checkbox
                id="info-notice"
                className="size-6"
                checked={noticeRead}
                onCheckedChange={setNoticeRead}
              />
              <FieldLabel htmlFor="info-notice" appearance="large">
                Jeg har læst, hvordan mine oplysninger bliver brugt
              </FieldLabel>
            </Field>
            {attempted && !noticeRead ? (
              <FieldError>Sæt kryds, når du har læst teksten.</FieldError>
            ) : null}
          </>
        ) : null}

        {step === "person" ? (
          <FieldGroup>
            <Field data-invalid={Boolean(shown("birthDate"))}>
              <FieldLabel htmlFor="info-birthDate">Fødselsdato</FieldLabel>
              <DatePicker
                id="info-birthDate"
                value={payroll.birthDate}
                onValueChange={(birthDate) => setPayroll({ birthDate })}
                min="1930-01-01"
                max={today}
                aria-invalid={Boolean(shown("birthDate"))}
              />
              <FieldError>{shown("birthDate")}</FieldError>
            </Field>
            {payroll.cpr === null ? null : (
              <TextField
                name="cpr"
                label="CPR-nummer"
                help="10 cifre. Vi bruger det til løn og skat."
                value={payroll.cpr}
                onChange={(value) => setPayroll({ cpr: digits(value).slice(0, 10) })}
                error={shown("cpr")}
                inputMode="numeric"
                autoComplete="off"
              />
            )}
            <Field orientation="horizontal">
              <Checkbox
                id="info-no-cpr"
                className="size-6"
                checked={payroll.cpr === null}
                onCheckedChange={(missing) => setPayroll({ cpr: missing ? null : "" })}
              />
              <FieldLabel htmlFor="info-no-cpr" appearance="regular">
                Jeg har ikke fået et CPR-nummer endnu
              </FieldLabel>
            </Field>
            <TextField
              name="address"
              label="Adresse"
              value={payroll.address}
              onChange={(address) => setPayroll({ address })}
              error={shown("address")}
              autoComplete="street-address"
            />
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                name="postalCode"
                label="Postnummer"
                value={payroll.postalCode}
                onChange={(postalCode) => setPayroll({ postalCode })}
                error={shown("postalCode")}
                autoComplete="postal-code"
              />
              <TextField
                name="city"
                label="By"
                value={payroll.city}
                onChange={(city) => setPayroll({ city })}
                error={shown("city")}
                autoComplete="address-level2"
              />
            </div>
            <TextField
              name="citizenship"
              label="Statsborgerskab"
              help="Kommer du fra et land uden for EU og Norden, skal din leder også se din arbejdstilladelse."
              value={payroll.citizenship}
              onChange={(citizenship) => setPayroll({ citizenship })}
              error={shown("citizenship")}
            />
            <TextField
              name="phone"
              label="Telefon"
              value={contact.phone}
              onChange={(phone) => setContact({ phone })}
              error={shown("phone")}
              type="tel"
              autoComplete="tel"
            />
          </FieldGroup>
        ) : null}

        {step === "pay" ? (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="info-taxCard">Skattekort</FieldLabel>
              <Select
                items={taxCardLabels}
                value={payroll.taxCard}
                onValueChange={(taxCard) => taxCard && setPayroll({ taxCard })}
              >
                <SelectTrigger id="info-taxCard" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {Object.entries(taxCardLabels).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>
                Vælg hovedkort, hvis det her er dit eneste job eller det, du tjener mest i.
              </FieldDescription>
            </Field>
            <TextField
              name="bankName"
              label="Bank"
              value={payroll.bankName}
              onChange={(bankName) => setPayroll({ bankName })}
              error={shown("bankName")}
            />
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                name="bankRegistration"
                label="Registreringsnummer"
                value={payroll.bankRegistration}
                onChange={(value) => setPayroll({ bankRegistration: digits(value).slice(0, 4) })}
                error={shown("bankRegistration")}
                inputMode="numeric"
                autoComplete="off"
              />
              <TextField
                name="bankAccount"
                label="Kontonummer"
                value={payroll.bankAccount}
                onChange={(value) => setPayroll({ bankAccount: digits(value).slice(0, 10) })}
                error={shown("bankAccount")}
                inputMode="numeric"
                autoComplete="off"
              />
            </div>
          </FieldGroup>
        ) : null}

        {step === "contact" ? (
          <>
            <p>Hvem skal vi ringe til, hvis du kommer til skade eller bliver syg på arbejdet?</p>
            <FieldGroup>
              <TextField
                name="emergencyName"
                label="Navn"
                value={contact.emergencyName}
                onChange={(emergencyName) => setContact({ emergencyName })}
                error={shown("emergencyName")}
                autoComplete="off"
              />
              <TextField
                name="emergencyRelation"
                label="Relation"
                help="For eksempel mor, kæreste eller ven."
                value={contact.emergencyRelation}
                onChange={(emergencyRelation) => setContact({ emergencyRelation })}
                error={shown("emergencyRelation")}
                autoComplete="off"
              />
              <TextField
                name="emergencyPhone"
                label="Telefon"
                value={contact.emergencyPhone}
                onChange={(emergencyPhone) => setContact({ emergencyPhone })}
                error={shown("emergencyPhone")}
                type="tel"
                autoComplete="off"
              />
            </FieldGroup>
            {isMinor ? (
              <FieldGroup>
                <div className="flex flex-col gap-1 border-t pt-6">
                  <h3 className="text-lg font-semibold">Din værge</h3>
                  <p className="text-sm text-muted-foreground">
                    Du er under 18 år, så en forælder eller værge skal være med. De skal også skrive
                    under på det sidste trin.
                  </p>
                </div>
                <TextField
                  name="guardian.name"
                  label="Værgens navn"
                  value={guardian.name}
                  onChange={(name) => setGuardian({ name })}
                  error={shown("guardian.name")}
                  autoComplete="off"
                />
                <TextField
                  name="guardian.address"
                  label="Værgens adresse"
                  value={guardian.address}
                  onChange={(address) => setGuardian({ address })}
                  error={shown("guardian.address")}
                  autoComplete="off"
                />
                <TextField
                  name="guardian.phone"
                  label="Værgens telefon"
                  value={guardian.phone}
                  onChange={(phone) => setGuardian({ phone })}
                  error={shown("guardian.phone")}
                  type="tel"
                  autoComplete="off"
                />
                <TextField
                  name="guardian.email"
                  label="Værgens e-mail"
                  value={guardian.email}
                  onChange={(email) => setGuardian({ email })}
                  error={shown("guardian.email")}
                  type="email"
                  autoComplete="off"
                />
              </FieldGroup>
            ) : null}
          </>
        ) : null}

        {step === "avatar" ? (
          <>
            <p>Sådan ser dine kolleger dig i SESAM FAMILY. Du kan ændre den under Profil.</p>
            <AvatarBuilder value={avatar} onChange={setAvatar} />
          </>
        ) : null}

        {step === "sign" ? (
          <>
            <PayrollFacts payroll={payroll} />
            <ContactFacts contact={{ ...contact, guardian: isMinor ? guardian : null }} />
            <FieldGroup>
              <TextField
                name="signedName"
                label="Dit fulde navn"
                help="Når du skriver dit navn, bekræfter du, at oplysningerne er rigtige."
                value={payroll.signedName}
                onChange={(signedName) => setPayroll({ signedName })}
                error={shown("signedName")}
                autoComplete="off"
              />
              {isMinor ? (
                <TextField
                  name="guardian.signedName"
                  label="Værgens fulde navn"
                  help="Skrives af din værge, som bekræfter oplysningerne og kender til ansættelsen."
                  value={guardian.signedName}
                  onChange={(signedName) => setGuardian({ signedName })}
                  error={shown("guardian.signedName")}
                  autoComplete="off"
                />
              ) : null}
            </FieldGroup>
          </>
        ) : null}

        {step === "notice" || step === "avatar" ? null : (
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Dine oplysninger bliver krypteret. De bliver først sendt, når du er færdig med sidste
            trin.
          </p>
        )}
        <div className="flex flex-wrap justify-between gap-3">
          {index > 0 ? (
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={pending}
              onClick={() => go(index - 1)}
            >
              <ArrowLeftIcon data-icon="inline-start" />
              Tilbage
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" size="lg" appearance="wide" disabled={pending}>
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {step === "sign" ? "Send oplysninger" : "Næste"}
            {step === "sign" ? null : <ArrowRightIcon data-icon="inline-end" />}
          </Button>
        </div>
      </section>
    </form>
  );
}

function TextField({
  name,
  label,
  help,
  value,
  onChange,
  error,
  ...input
}: {
  name: string;
  label: string;
  help?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
} & Pick<React.ComponentProps<typeof Input>, "type" | "inputMode" | "autoComplete">) {
  const helpId = useId();
  const id = `info-${name}`;
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={200}
        aria-invalid={Boolean(error)}
        aria-describedby={help || error ? helpId : undefined}
        {...input}
      />
      <div id={helpId}>
        {help ? <FieldDescription>{help}</FieldDescription> : null}
        <FieldError>{error}</FieldError>
      </div>
    </Field>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="font-medium wrap-break-word">{value || "Ikke angivet"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PayrollFacts({ payroll }: { payroll: PayrollInput }) {
  return (
    <Facts
      rows={[
        ["Fødselsdato", payroll.birthDate && longDayText(payroll.birthDate)],
        [
          "CPR-nummer",
          payroll.cpr === null
            ? "Ikke modtaget endnu"
            : `${payroll.cpr.slice(0, 6)}-${payroll.cpr.slice(6)}`,
        ],
        ["Adresse", `${payroll.address}, ${payroll.postalCode} ${payroll.city}`],
        ["Statsborgerskab", payroll.citizenship],
        ["Skattekort", taxCardLabels[payroll.taxCard]],
        ["Bank", payroll.bankName],
        ["Konto", `${payroll.bankRegistration} ${payroll.bankAccount}`],
      ]}
    />
  );
}

export function ContactFacts({ contact }: { contact: ContactInput }) {
  return (
    <Facts
      rows={[
        ["Telefon", contact.phone],
        [
          "Nærmeste pårørende",
          `${contact.emergencyName} (${contact.emergencyRelation}), ${contact.emergencyPhone}`,
        ],
        ...(contact.guardian
          ? ([
              ["Værge", `${contact.guardian.name}, ${contact.guardian.address}`],
              ["Kontakt til værge", `${contact.guardian.phone}, ${contact.guardian.email}`],
            ] as [string, string][])
          : []),
      ]}
    />
  );
}
