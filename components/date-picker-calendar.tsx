"use client";

import { da } from "react-day-picker/locale";
import { formatIsoDate } from "@/components/picker-popover";
import { Calendar } from "@/components/ui/calendar";

const firstMonth = new Date(1950, 0, 1);
const now = new Date();
const lastMonth = new Date(now.getFullYear() + 10, now.getMonth(), 1);

export function DatePickerCalendar({
  required,
  selected,
  minDate,
  maxDate,
  onSelectDate,
}: {
  required: boolean;
  selected: Date | undefined;
  minDate: Date | undefined;
  maxDate: Date | undefined;
  onSelectDate: (value: string) => void;
}) {
  return (
    <Calendar
      mode="single"
      required={required}
      locale={da}
      captionLayout="dropdown"
      selected={selected}
      defaultMonth={selected ?? minDate}
      startMonth={minDate ?? firstMonth}
      endMonth={maxDate ?? lastMonth}
      disabled={[
        ...(minDate ? [{ before: minDate }] : []),
        ...(maxDate ? [{ after: maxDate }] : []),
      ]}
      onSelect={(date: Date | undefined) => {
        onSelectDate(date ? formatIsoDate(date) : "");
      }}
    />
  );
}
