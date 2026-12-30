"use client";

import type { FunctionReturnType } from "convex/server";
import { useState, type ReactNode } from "react";
import { DatePicker } from "@/components/date-picker";
import { OptionSelect } from "@/components/family/option-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";

export type Employment = {
  name: string;
  email: string;
  title: string;
  /** Null means all locations. */
  locationId: Id<"locations"> | null;
  onboarderUserId: string | null;
  storeLeadUserId: string | null;
  startDate: string;
  hoursPerWeek: number;
  programId?: Id<"familyPrograms">;
  scheduleEmployeeId: Id<"employees"> | null;
};

const NONE = "none";
const ALL_LOCATIONS = "all";

export function EmploymentForm({
  options,
  initial,
  submitLabel,
  submitIcon,
  pending,
  onSubmit,
}: {
  options: FunctionReturnType<typeof api.family.people.formOptions>;
  /** Without it, the form creates a new employee. */
  initial?: Employment;
  submitLabel: string;
  submitIcon?: ReactNode;
  pending: boolean;
  onSubmit: (values: {
    employment: Omit<Employment, "email" | "scheduleEmployeeId">;
    email: string;
    scheduleEmployeeId: Employment["scheduleEmployeeId"];
  }) => void;
}) {
  const [values, setValues] = useState({
    name: initial?.name ?? "",
    email: initial?.email ?? "",
    title: initial?.title ?? "",
    locationId: initial
      ? (initial.locationId ?? ALL_LOCATIONS)
      : options.locations.length === 1
        ? options.locations[0].id
        : "",
    onboarderUserId: initial?.onboarderUserId ?? NONE,
    storeLeadUserId: initial?.storeLeadUserId ?? NONE,
    startDate: initial?.startDate ?? "",
    hoursPerWeek: initial ? String(initial.hoursPerWeek).replace(".", ",") : "",
    programId: initial?.programId ?? "",
    scheduleEmployeeId: initial?.scheduleEmployeeId ?? NONE,
  });
  const [attempted, setAttempted] = useState(false);
  const set = (patch: Partial<typeof values>) => setValues({ ...values, ...patch });
  const hours = Number(values.hoursPerWeek.replace(",", "."));
  // Employees can stay on a plan that is no longer offered at their location.
  const programs = options.programs.filter(
    ({ id, locationIds }) =>
      id === initial?.programId ||
      values.locationId === ALL_LOCATIONS ||
      (values.locationId !== "" &&
        (locationIds?.includes(values.locationId as Id<"locations">) ?? true)),
  );
  const programId =
    programs.length === 1
      ? programs[0].id
      : programs.find(({ id }) => id === values.programId)?.id;
  const errors = {
    name: values.name.trim() ? undefined : "Skriv medarbejderens navn",
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())
      ? undefined
      : "Skriv en gyldig e-mail",
    title: values.title.trim() ? undefined : "Skriv en titel",
    locationId: values.locationId ? undefined : "Vælg en lokation",
    startDate: values.startDate ? undefined : "Vælg en startdato",
    hoursPerWeek:
      values.hoursPerWeek.trim() && hours >= 0 && hours <= 48
        ? undefined
        : "Skriv et tal mellem 0 og 48",
    programId: programs.length && !programId ? "Vælg en onboardingplan" : undefined,
  };
  const shown = (key: keyof typeof errors) => (attempted ? errors[key] : undefined);
  const members = [
    { value: NONE, label: "Ikke valgt" },
    ...options.members.map((member) => ({ value: member.userId, label: member.name })),
  ];

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const missing = Object.entries(errors).find(([, error]) => error);
    if (missing) {
      setAttempted(true);
      document.getElementById(`employment-${missing[0]}`)?.focus();
      return;
    }
    const chosen = (value: string) => (value === NONE ? null : value);
    onSubmit({
      employment: {
        name: values.name.trim(),
        title: values.title.trim(),
        locationId:
          values.locationId === ALL_LOCATIONS ? null : (values.locationId as Id<"locations">),
        onboarderUserId: chosen(values.onboarderUserId),
        storeLeadUserId: chosen(values.storeLeadUserId),
        startDate: values.startDate,
        hoursPerWeek: hours,
        programId,
      },
      email: values.email.trim(),
      scheduleEmployeeId: chosen(values.scheduleEmployeeId) as Id<"employees"> | null,
    });
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col items-start gap-6">
      <FieldGroup>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field data-invalid={Boolean(shown("name"))}>
            <FieldLabel htmlFor="employment-name">Navn</FieldLabel>
            <Input
              id="employment-name"
              value={values.name}
              maxLength={100}
              autoComplete="off"
              aria-invalid={Boolean(shown("name"))}
              onChange={(event) => set({ name: event.target.value })}
            />
            <FieldError>{shown("name")}</FieldError>
          </Field>
          <Field data-invalid={Boolean(shown("email"))}>
            <FieldLabel htmlFor="employment-email">E-mail</FieldLabel>
            <Input
              id="employment-email"
              type="email"
              value={values.email}
              maxLength={254}
              autoComplete="off"
              readOnly={initial !== undefined}
              aria-invalid={Boolean(shown("email"))}
              onChange={(event) => set({ email: event.target.value })}
            />
            <FieldDescription>
              {initial
                ? "E-mailen er medarbejderens login og kan ikke ændres her."
                : "Brug medarbejderens egen e-mail. Den bliver til deres login."}
            </FieldDescription>
            <FieldError>{shown("email")}</FieldError>
          </Field>
          <Field data-invalid={Boolean(shown("title"))}>
            <FieldLabel htmlFor="employment-title">Titel</FieldLabel>
            <Input
              id="employment-title"
              value={values.title}
              maxLength={60}
              placeholder="For eksempel Barista"
              aria-invalid={Boolean(shown("title"))}
              onChange={(event) => set({ title: event.target.value })}
            />
            <FieldError>{shown("title")}</FieldError>
          </Field>
          <Field data-invalid={Boolean(shown("locationId"))}>
            <FieldLabel htmlFor="employment-locationId">Lokation</FieldLabel>
            <OptionSelect
              id="employment-locationId"
              options={[
                ...(options.canChooseAllLocations
                  ? [{ value: ALL_LOCATIONS, label: "Alle lokationer" }]
                  : []),
                ...options.locations.map(({ id, name }) => ({ value: id, label: name })),
              ]}
              value={values.locationId}
              placeholder="Vælg lokation"
              invalid={Boolean(shown("locationId"))}
              onChange={(locationId) => set({ locationId })}
            />
            <FieldError>{shown("locationId")}</FieldError>
          </Field>
          <Field data-invalid={Boolean(shown("startDate"))}>
            <FieldLabel htmlFor="employment-startDate">Startdato</FieldLabel>
            <DatePicker
              id="employment-startDate"
              value={values.startDate}
              onValueChange={(startDate) => set({ startDate })}
              aria-invalid={Boolean(shown("startDate"))}
            />
            <FieldError>{shown("startDate")}</FieldError>
          </Field>
          <Field data-invalid={Boolean(shown("hoursPerWeek"))}>
            <FieldLabel htmlFor="employment-hoursPerWeek">Timer om ugen</FieldLabel>
            <Input
              id="employment-hoursPerWeek"
              inputMode="decimal"
              value={values.hoursPerWeek}
              maxLength={5}
              aria-invalid={Boolean(shown("hoursPerWeek"))}
              onChange={(event) => set({ hoursPerWeek: event.target.value })}
            />
            <FieldError>{shown("hoursPerWeek")}</FieldError>
          </Field>
          {options.programs.length > 1 ? (
            <Field className="sm:col-span-2" data-invalid={Boolean(shown("programId"))}>
              <FieldLabel htmlFor="employment-programId">Onboardingplan</FieldLabel>
              <OptionSelect
                id="employment-programId"
                options={programs.map(({ id, name }) => ({ value: id, label: name }))}
                value={programId ?? ""}
                placeholder={
                  programs.length
                    ? "Vælg onboardingplan"
                    : values.locationId
                      ? "Ingen planer til lokationen"
                      : "Vælg lokation først"
                }
                disabled={!programs.length}
                invalid={Boolean(shown("programId"))}
                onChange={(id) => set({ programId: id })}
              />
              <FieldError>{shown("programId")}</FieldError>
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor="employment-onboarder">Onboarder</FieldLabel>
            <OptionSelect
              id="employment-onboarder"
              options={members}
              value={values.onboarderUserId}
              onChange={(onboarderUserId) => set({ onboarderUserId })}
            />
            <FieldDescription>Kan se onboardingen og godkende lektioner.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="employment-storeLead">Store Lead</FieldLabel>
            <OptionSelect
              id="employment-storeLead"
              options={members}
              value={values.storeLeadUserId}
              onChange={(storeLeadUserId) => set({ storeLeadUserId })}
            />
            <FieldDescription>Kan også se onboardingen og godkende lektioner.</FieldDescription>
          </Field>
          {initial ? (
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="employment-schedule">Navn i vagtplanen</FieldLabel>
              <OptionSelect
                id="employment-schedule"
                options={[
                  { value: NONE, label: "Ikke koblet" },
                  ...options.scheduleEmployees.map(({ id, name }) => ({
                    value: id,
                    label: name,
                  })),
                ]}
                value={values.scheduleEmployeeId}
                onChange={(id) => set({ scheduleEmployeeId: id as Id<"employees"> })}
              />
              <FieldDescription>
                Bruges til at vise næste vagt. Vælges automatisk, når navnet er det samme.
              </FieldDescription>
            </Field>
          ) : null}
        </div>
      </FieldGroup>
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? <Spinner data-icon="inline-start" /> : submitIcon}
        {submitLabel}
      </Button>
    </form>
  );
}
