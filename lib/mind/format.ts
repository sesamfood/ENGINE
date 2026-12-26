import { dateTimeFormatter, parseDateKey } from "../date";

/** "45 min", "1 t" or "1 t 30 min". */
export function minutesText(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} t ${rest} min` : `${hours} t`;
}

/** "man. 4. jan." */
export function dayText(date: string) {
  return dateTimeFormatter("da-DK", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(parseDateKey(date));
}

/** "4. januar 2027" */
export function longDayText(date: string) {
  return dateTimeFormatter("da-DK", { timeZone: "UTC", dateStyle: "long" }).format(
    parseDateKey(date),
  );
}

export function timestampText(at: number, timeZone: string) {
  return dateTimeFormatter("da-DK", {
    timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(at);
}

export function timestampDayText(at: number, timeZone: string) {
  return dateTimeFormatter("da-DK", { timeZone, dateStyle: "medium" }).format(at);
}
