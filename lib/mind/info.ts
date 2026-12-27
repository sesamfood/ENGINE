// The employment form. Health and trade union membership are left out on purpose: they are
// special categories of personal data, and payroll does not need them.
export type PayrollInfo = {
  birthDate: string;
  // null until someone new to Denmark has received a CPR number.
  cpr: string | null;
  address: string;
  postalCode: string;
  city: string;
  citizenship: string;
  taxCard: "main" | "secondary" | "free" | "none";
  bankName: string;
  bankRegistration: string;
  bankAccount: string;
  signedName: string;
  signedAt: number;
};

export type Guardian = {
  name: string;
  address: string;
  phone: string;
  email: string;
  signedName: string;
  signedAt: number;
};

export type ContactInfo = {
  phone: string;
  emergencyName: string;
  emergencyRelation: string;
  emergencyPhone: string;
  guardian: Guardian | null;
};

export type PayrollInput = Omit<PayrollInfo, "signedAt">;
export type ContactInput = Omit<ContactInfo, "guardian"> & {
  guardian: Omit<Guardian, "signedAt"> | null;
};

export const taxCardLabels: Record<PayrollInfo["taxCard"], string> = {
  main: "Hovedkort",
  secondary: "Bikort",
  free: "Frikort",
  none: "Jeg har ikke et skattekort endnu",
};

export function ageOn(birthDate: string, today: string) {
  const age = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return today.slice(5) < birthDate.slice(5) ? age - 1 : age;
}

/** The first six digits are the birth date. Temporary numbers add 60 to the day. */
export function cprMatchesBirthDate(cpr: string, birthDate: string) {
  const [year, month, day] = birthDate.split("-");
  const rest = `${month}${year.slice(2)}`;
  return cpr.slice(0, 6) === `${day}${rest}` || cpr.slice(0, 6) === `${Number(day) + 60}${rest}`;
}

export const phonePattern = /^\+?[\d ]{8,20}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export type InfoErrors = Record<string, string>;

function requireFilled(
  errors: InfoErrors,
  values: Record<string, unknown>,
  labels: Record<string, string>,
  prefix = "",
) {
  for (const [key, label] of Object.entries(labels)) {
    const value = values[key];
    if (typeof value !== "string" || !value.trim()) {
      errors[prefix + key] = `${label} skal udfyldes`;
    } else if (value.length > 200) {
      errors[prefix + key] = `${label} må højst være 200 tegn`;
    }
  }
}

/** Used by the form and again on the server. */
export function payrollErrors(input: PayrollInput, today: string): InfoErrors {
  const errors: InfoErrors = {};
  requireFilled(errors, input, {
    address: "Adresse",
    postalCode: "Postnummer",
    city: "By",
    citizenship: "Statsborgerskab",
    bankName: "Bank",
    signedName: "Dit navn",
  });
  if (!isDate(input.birthDate)) errors.birthDate = "Angiv din fødselsdato";
  else {
    const age = ageOn(input.birthDate, today);
    if (age < 13 || age > 100) errors.birthDate = "Kontrollér fødselsdatoen";
  }
  if (input.cpr !== null) {
    if (!/^\d{10}$/.test(input.cpr)) errors.cpr = "CPR-nummeret skal have 10 cifre";
    else if (!errors.birthDate && !cprMatchesBirthDate(input.cpr, input.birthDate)) {
      errors.cpr = "CPR-nummeret passer ikke til fødselsdatoen";
    }
  }
  if (!/^\d{4}$/.test(input.bankRegistration)) {
    errors.bankRegistration = "Registreringsnummeret skal have 4 cifre";
  }
  if (!/^\d{4,10}$/.test(input.bankAccount)) {
    errors.bankAccount = "Kontonummeret skal have mellem 4 og 10 cifre";
  }
  return errors;
}

export function contactErrors(input: ContactInput, isMinor: boolean): InfoErrors {
  const errors: InfoErrors = {};
  requireFilled(errors, input, {
    emergencyName: "Navn på pårørende",
    emergencyRelation: "Relation",
  });
  if (!phonePattern.test(input.phone)) errors.phone = "Angiv et gyldigt telefonnummer";
  if (!phonePattern.test(input.emergencyPhone)) {
    errors.emergencyPhone = "Angiv et gyldigt telefonnummer";
  }
  if (!isMinor) return errors;
  const guardian = input.guardian;
  if (!guardian) return { ...errors, "guardian.name": "Udfyld din værges oplysninger" };
  requireFilled(
    errors,
    guardian,
    { name: "Værgens navn", address: "Værgens adresse", signedName: "Værgens fulde navn" },
    "guardian.",
  );
  if (!phonePattern.test(guardian.phone)) {
    errors["guardian.phone"] = "Angiv et gyldigt telefonnummer";
  }
  if (!emailPattern.test(guardian.email)) {
    errors["guardian.email"] = "Angiv en gyldig e-mailadresse";
  }
  return errors;
}
