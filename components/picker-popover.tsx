"use client";

import { CalendarIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH_RE = /^(\d{4})-(\d{2})$/;

export function parseIsoDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;

  const dateMatch = ISO_DATE_RE.exec(value);
  if (dateMatch) {
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
    const date = new Date(year, month - 1, day);
    date.setFullYear(year, month - 1, day);
    return date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
      ? date
      : undefined;
  }

  const monthMatch = ISO_MONTH_RE.exec(value);
  if (monthMatch) {
    const year = Number(monthMatch[1]);
    const month = Number(monthMatch[2]);
    if (month < 1 || month > 12) return undefined;
    const date = new Date(year, month - 1, 1);
    date.setFullYear(year, month - 1, 1);
    return date.getFullYear() === year && date.getMonth() === month - 1
      ? date
      : undefined;
  }

  return undefined;
}

export function formatIsoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatIsoMonth(year: number, monthIndex: number): string {
  return `${String(year).padStart(4, "0")}-${String(monthIndex + 1).padStart(2, "0")}`;
}

export type PickerButtonProps = Pick<
  ComponentProps<"button">,
  "id" | "disabled" | "aria-label" | "aria-invalid" | "aria-describedby"
>;

export type PickerProps = PickerButtonProps & {
  value: string;
  onValueChange: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  placeholder?: string;
  className?: string;
};

export function PickerPopover({
  open,
  onOpenChange,
  onPrefetch,
  label,
  placeholder,
  className,
  buttonProps,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPrefetch?: () => void;
  label: string | undefined;
  placeholder: string;
  className?: string;
  buttonProps: PickerButtonProps;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="outline"
              appearance="field"
              className="w-full justify-between"
              onMouseEnter={onPrefetch}
              onFocus={onPrefetch}
              onPointerDown={onPrefetch}
              {...buttonProps}
            />
          }
        >
          {label ? (
            <span className="truncate">{label}</span>
          ) : (
            <span className="truncate text-muted-foreground">{placeholder}</span>
          )}
          <CalendarIcon data-icon="inline-end" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto">
          {children}
        </PopoverContent>
      </Popover>
    </div>
  );
}
