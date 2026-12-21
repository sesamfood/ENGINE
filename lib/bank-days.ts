import { addDays } from "./date";

const easterByYear = new Map<number, string>();

// Anonymous Gregorian algorithm.
function easterSunday(year: number) {
  const cached = easterByYear.get(year);
  if (cached) return cached;
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const value = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  easterByYear.set(year, value);
  return value;
}

// Fixed days Danish banks are closed: New Year's Day, 5 June, 24-26 and 31 December.
const FIXED_CLOSING_DAYS = new Set(["01-01", "06-05", "12-24", "12-25", "12-26", "12-31"]);
// Days from Easter Sunday: Maundy Thursday, Good Friday, Easter Monday, Ascension Day and the Friday after it, Whit Monday.
const EASTER_CLOSING_OFFSETS = [-3, -2, 1, 39, 40, 50];

export function weekdayOf(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function isBankingDay(date: string) {
  const weekday = weekdayOf(date);
  if (weekday === 0 || weekday === 6 || FIXED_CLOSING_DAYS.has(date.slice(5))) return false;
  const easter = easterSunday(Number(date.slice(0, 4)));
  return !EASTER_CLOSING_OFFSETS.some((offset) => addDays(easter, offset) === date);
}

/** The date itself when banks are open, otherwise the next banking day. */
export function nextBankingDay(date: string) {
  while (!isBankingDay(date)) date = addDays(date, 1);
  return date;
}

/** The date itself when banks are open, otherwise the banking day before it. */
export function previousBankingDay(date: string) {
  while (!isBankingDay(date)) date = addDays(date, -1);
  return date;
}

export function addBankingDays(date: string, days: number) {
  for (let left = days; left > 0; left -= 1) date = nextBankingDay(addDays(date, 1));
  return date;
}
