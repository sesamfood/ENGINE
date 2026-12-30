/** What we ask new staff for. Name and e-mail are known from the invitation. */
export type StaffInfo = {
  birthDate: string;
  phone: string;
};

function ageOn(birthDate: string, today: string) {
  const age = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return today.slice(5) < birthDate.slice(5) ? age - 1 : age;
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

export type InfoField = keyof StaffInfo;

/** Used by the form and again on the server. */
export function infoErrors(info: StaffInfo, today: string) {
  const errors: Partial<Record<InfoField, string>> = {};
  if (!isDate(info.birthDate)) {
    errors.birthDate = info.birthDate ? "Den dato findes ikke" : "Skriv hele datoen";
  } else {
    const age = ageOn(info.birthDate, today);
    if (age < 13 || age > 100) errors.birthDate = "Tjek lige fødselsdatoen";
  }
  const { phone } = info;
  const digits = phone.replace(/\D/g, "").length;
  if (!phone || phone.startsWith("+45")) {
    if (digits !== 10 || !phonePattern.test(phone)) errors.phone = "Skriv et nummer på 8 cifre";
  } else if (!phone.startsWith("+") || !phonePattern.test(phone) || digits < 8) {
    errors.phone = "Skriv hele nummeret med landekode";
  }
  return errors;
}
