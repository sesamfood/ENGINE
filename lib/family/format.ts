import { dateTimeFormatter, parseDateKey } from "../date";

/** "45 min", "1 t" or "1 t 30 min". */
export function minutesText(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} t ${rest} min` : `${hours} t`;
}

/** "1 lektion" or "2 lektioner". */
export const countText = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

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

/** "Frist: man. 4. jan.", or "Frist: vagt 5" while the shift has no date. */
export function deadlineText(
  deadline: { unit: "shift" | "day"; count: number; date?: string | null },
  overdue = false,
) {
  if (overdue && deadline.date) return `Fristen var ${dayText(deadline.date)}`;
  return `Frist: ${
    deadline.date
      ? dayText(deadline.date)
      : `${deadline.unit === "shift" ? "vagt" : "dag"} ${deadline.count}`
  }`;
}
