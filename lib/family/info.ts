/** What we ask new staff for. Name and e-mail are known from the invitation. */
export type StaffInfo = {
  birthDate: string;
  phone: string;
  // Only for staff under 18.
  guardian: { name: string; phone: string } | null;
};

export function ageOn(birthDate: string, today: string) {
  const age = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return today.slice(5) < birthDate.slice(5) ? age - 1 : age;
}

export function isMinor(birthDate: string, today: string) {
  return birthDate !== "" && ageOn(birthDate, today) < 18;
}

export const phonePattern = /^\+?[\d ]{8,20}$/;

function isDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export type InfoField =
  | Exclude<keyof StaffInfo, "guardian">
  | "guardianName"
  | "guardianPhone";

/** Used by the form and again on the server. */
export function infoErrors(info: StaffInfo, today: string) {
  const errors: Partial<Record<InfoField, string>> = {};
  const checkName = (field: InfoField, value: string) => {
    if (!value.trim()) errors[field] = "Skriv et navn";
    else if (value.length > 200) errors[field] = "Navnet må højst være 200 tegn";
  };
  const checkPhone = (field: InfoField, value: string) => {
    const digits = value.replace(/\D/g, "").length;
    if (!value || value.startsWith("+45")) {
      if (digits !== 10) errors[field] = "Skriv et nummer på 8 cifre";
    } else if (!value.startsWith("+") || !phonePattern.test(value) || digits < 8) {
      errors[field] = "Skriv hele nummeret med landekode";
    }
  };
  if (!isDate(info.birthDate)) {
    errors.birthDate = info.birthDate ? "Den dato findes ikke" : "Skriv hele datoen";
  } else {
    const age = ageOn(info.birthDate, today);
    if (age < 13 || age > 100) errors.birthDate = "Tjek lige fødselsdatoen";
  }
  checkPhone("phone", info.phone);
  if (!errors.birthDate && isMinor(info.birthDate, today)) {
    checkName("guardianName", info.guardian?.name ?? "");
    checkPhone("guardianPhone", info.guardian?.phone ?? "");
  }
  return errors;
}
