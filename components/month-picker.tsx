"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import {
  PickerPopover,
  formatIsoMonth,
  parseIsoDate,
  type PickerProps,
} from "@/components/picker-popover";
import { Button } from "@/components/ui/button";

const monthFormatter = new Intl.DateTimeFormat("da-DK", {
  month: "long",
  year: "numeric",
});
const shortMonthFormatter = new Intl.DateTimeFormat("da-DK", {
  month: "short",
});
const now = new Date();
const currentMonth = formatIsoMonth(now.getFullYear(), now.getMonth());
const monthIndexes = Array.from({ length: 12 }, (_, index) => index);

// Values are the strings native month inputs used: yyyy-MM.
export function MonthPicker({
  value,
  onValueChange,
  min,
  max,
  placeholder = "Vælg måned",
  className,
  ...buttonProps
}: Omit<PickerProps, "required">) {
  const selected = parseIsoDate(value);
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => Number(value.slice(0, 4)));
  const shownYear = year || Number(currentMonth.slice(0, 4));
  const monthKey = (month: number) => formatIsoMonth(shownYear, month);

  return (
    <PickerPopover
      open={open}
      onOpenChange={(next) => {
        if (next) setYear(Number(value.slice(0, 4)));
        setOpen(next);
      }}
      label={selected ? monthFormatter.format(selected) : undefined}
      placeholder={placeholder}
      className={className}
      buttonProps={buttonProps}
    >
      <div className="flex w-68 items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Forrige år"
          disabled={Boolean(min && String(shownYear) <= min.slice(0, 4))}
          onClick={() => setYear(shownYear - 1)}
        >
          <ChevronLeftIcon />
        </Button>
        <span aria-live="polite" className="font-medium tabular-nums">
          {shownYear}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Næste år"
          disabled={Boolean(max && String(shownYear) >= max.slice(0, 4))}
          onClick={() => setYear(shownYear + 1)}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      <div className="grid w-68 grid-cols-3 gap-1">
        {monthIndexes.map((month) => {
          const key = monthKey(month);
          return (
            <Button
              key={key}
              type="button"
              variant={
                key === value
                  ? "default"
                  : key === currentMonth
                    ? "secondary"
                    : "ghost"
              }
              aria-label={monthFormatter.format(new Date(shownYear, month, 1))}
              aria-pressed={key === value}
              disabled={Boolean((min && key < min) || (max && key > max))}
              onClick={() => {
                onValueChange(key);
                setOpen(false);
              }}
            >
              {shortMonthFormatter.format(new Date(shownYear, month, 1))}
            </Button>
          );
        })}
      </div>
    </PickerPopover>
  );
}
