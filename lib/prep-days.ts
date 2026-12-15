import { addDays, parseDateKey, zonedTimestamp } from "./date";

// Weekdays (0 = Sunday) a supplier preps and delivers on, unless it sets them.
const DEFAULT_PREP_WEEKDAYS = [1, 4];
export const DEFAULT_DELIVERY_WEEKDAYS = [2, 5];

export function planWeekdays(
  supplier?: {
    prepWeekdays?: number[];
    deliveryWeekdays?: number[];
  } | null,
) {
  return {
    prepWeekdays: supplier?.prepWeekdays ?? DEFAULT_PREP_WEEKDAYS,
    deliveryWeekdays: supplier?.deliveryWeekdays ?? DEFAULT_DELIVERY_WEEKDAYS,
  };
}

// The nearest date on one of `weekdays` before or after `date`.
export function stepWeekday(
  date: string,
  weekdays: readonly number[],
  step: 1 | -1,
) {
  for (let offset = 1; offset <= 7; offset += 1) {
    const next = addDays(date, offset * step);
    if (weekdays.includes(parseDateKey(next).getUTCDay())) return next;
  }
  return date;
}

export function weekdayOnOrAfter(date: string, weekdays: readonly number[]) {
  return stepWeekday(addDays(date, -1), weekdays, 1);
}

// How many upcoming order days an internal order can be placed for, unless the supplier sets it.
export const PREP_DAY_CHOICES = 3;
export const MAX_PREP_DAY_CHOICES = 8;

export function validPrepDayChoices(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_PREP_DAY_CHOICES;
}

// An order day is the day after an order window (0 = Sunday).
function isOrderDay(date: string, orderWindows: readonly number[]) {
  return orderWindows.includes(parseDateKey(addDays(date, -1)).getUTCDay());
}

export function orderDaysAfter(
  after: string,
  orderWindows: readonly number[],
  count = PREP_DAY_CHOICES,
) {
  const days: string[] = [];
  for (let offset = 1; offset <= 7 * count && days.length < count; offset++) {
    const date = addDays(after, offset);
    if (isOrderDay(date, orderWindows)) days.push(date);
  }
  return days;
}

// When orders close on the day of an order window, the night before the order day, unless the supplier sets it.
export const DEFAULT_ORDER_DEADLINE_MINUTE = 21 * 60 + 30;

// The order days that can still be ordered for at `now`.
export function openOrderDays({
  now,
  today,
  timeZone,
  orderWindows,
  deadlineMinute,
  count,
}: {
  now: number;
  today: string;
  timeZone: string;
  orderWindows: readonly number[];
  deadlineMinute: number;
  count?: number;
}) {
  const closed = now >= zonedTimestamp(today, deadlineMinute, timeZone);
  return orderDaysAfter(closed ? addDays(today, 1) : today, orderWindows, count);
}

// Days from today until the delivery of the first order day after `after`, so the order lasts until then.
export function windowCoverageDays(
  today: string,
  after: string,
  orderWindows: readonly number[],
  deliveryWeekdays: readonly number[],
) {
  const [next] = orderDaysAfter(after, orderWindows, 1);
  if (!next) return null;
  const days =
    (parseDateKey(weekdayOnOrAfter(next, deliveryWeekdays)).getTime() -
      parseDateKey(today).getTime()) /
    86_400_000;
  return Math.min(Math.max(days, 1), 28);
}
