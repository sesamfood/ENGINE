"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import {
  PickerPopover,
  parseIsoDate,
  type PickerProps,
} from "@/components/picker-popover";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export { MonthPicker } from "@/components/month-picker";

const dateFormatter = new Intl.DateTimeFormat("da-DK", { dateStyle: "medium" });
const skeletonDays = Array.from({ length: 35 }, (_, index) => index);

let calendarPrefetched = false;

function prefetchDatePickerCalendar() {
  if (calendarPrefetched) return;
  calendarPrefetched = true;
  void import("./date-picker-calendar").catch(() => {
    calendarPrefetched = false;
  });
}

function DatePickerCalendarSkeleton() {
  return (
    <div
      role="status"
      aria-label="Indlæser kalender"
      className="flex flex-col gap-4 p-2"
    >
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="size-10" />
        <Skeleton className="h-8 w-32" />
        <Skeleton className="size-10" />
      </div>
      <div className="grid grid-cols-7 gap-1">
        {skeletonDays.map((index) => (
          <Skeleton key={index} className="size-9" />
        ))}
      </div>
    </div>
  );
}

const DatePickerCalendar = dynamic(
  () =>
    import("./date-picker-calendar").then(
      (module) => module.DatePickerCalendar,
    ),
  {
    ssr: false,
    loading: () => <DatePickerCalendarSkeleton />,
  },
);

// Values are the strings native date inputs used: yyyy-MM-dd.
export function DatePicker({
  value,
  onValueChange,
  min,
  max,
  required = false,
  placeholder = "Vælg dato",
  className,
  ...buttonProps
}: PickerProps) {
  const [open, setOpen] = useState(false);
  const selected = parseIsoDate(value);
  const minDate = parseIsoDate(min);
  const maxDate = parseIsoDate(max);

  return (
    <PickerPopover
      open={open}
      onOpenChange={setOpen}
      onPrefetch={prefetchDatePickerCalendar}
      label={selected ? dateFormatter.format(selected) : undefined}
      placeholder={placeholder}
      className={className}
      buttonProps={buttonProps}
    >
      {open ? (
        <DatePickerCalendar
          required={required}
          selected={selected}
          minDate={minDate}
          maxDate={maxDate}
          onSelectDate={(next) => {
            onValueChange(next);
            setOpen(false);
          }}
        />
      ) : null}
    </PickerPopover>
  );
}

// Values are the strings native datetime inputs used: yyyy-MM-ddTHH:mm.
export function DateTimePicker({
  value,
  onValueChange,
  min,
  max,
  className,
  ...props
}: PickerProps) {
  const [date = "", time = ""] = value.split("T");

  return (
    <div className={cn("flex min-w-0 gap-2", className)}>
      <DatePicker
        {...props}
        className="min-w-0 flex-1"
        value={date}
        min={min?.slice(0, 10)}
        max={max?.slice(0, 10)}
        onValueChange={(next) =>
          onValueChange(next ? `${next}T${time || "00:00"}` : "")
        }
      />
      <Input
        type="time"
        aria-label="Klokkeslæt"
        className="w-28 shrink-0"
        value={time}
        disabled={props.disabled || !date}
        aria-invalid={props["aria-invalid"]}
        onChange={(event) => {
          if (event.target.value) onValueChange(`${date}T${event.target.value}`);
        }}
      />
    </div>
  );
}
