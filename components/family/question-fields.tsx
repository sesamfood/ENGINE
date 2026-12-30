"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { QuestionHelp, QuestionInput } from "@/components/family/question-screen";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { dateTimeFormatter } from "@/lib/date";

type FieldProps = {
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
};

const monthName = dateTimeFormatter("da-DK", { timeZone: "UTC", month: "long" });
const months = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1).padStart(2, "0"),
  label: monthName.format(Date.UTC(2000, index)),
}));

/** A whole date that was pasted, as day, month and year. */
function pastedDate(text: string) {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return [iso[3], iso[2], iso[1]];
  const danish = /^(\d{1,2})\D(\d{1,2})\D(\d{4})$/.exec(text) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(text);
  return danish ? danish.slice(1) : null;
}

/** Day, month and year. A full day opens the months, and a month moves on to the year. */
export function BirthDateInput({ value, onChange, error }: Omit<FieldProps, "hint">) {
  const [parts, setParts] = useState(() => (value ? value.split("-").reverse() : ["", "", ""]));
  const [day, month, year] = parts;
  // Blur and autofill can come before the next render, so changes build on this.
  const latest = useRef(parts);
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  const monthRef = useRef<HTMLButtonElement>(null);
  const yearRef = useRef<HTMLInputElement>(null);

  function save(index: number, part: string) {
    saveAll(latest.current.map((old, at) => (at === index ? part : old)));
  }

  function saveAll(next: string[]) {
    latest.current = next;
    setParts(next);
    const [d, m, y] = next;
    onChange(d && m && y.length === 4 ? `${y}-${m}-${d.padStart(2, "0")}` : "");
  }

  function openMonths() {
    picked.current = false;
    setOpen(true);
  }

  /** True if the text was a whole date. */
  function paste(text: string) {
    const date = pastedDate(text.trim());
    if (!date) return false;
    // Rendered first, so the focus selects the new year.
    flushSync(() => saveAll(date.map((part) => part.padStart(2, "0"))));
    yearRef.current?.focus();
    return true;
  }

  function changeDay(typed: string, deleting: boolean) {
    if (paste(typed)) return;
    const digits = typed.replace(/\D/g, "").slice(0, 2);
    // No day starts with 4, and a dot or space ends it.
    const complete =
      !deleting &&
      digits !== "" &&
      (digits.length === 2 || Number(digits) > 3 || /\D$/.test(typed));
    save(0, complete ? digits.padStart(2, "0") : digits);
    if (complete && !latest.current[1]) openMonths();
  }

  const shared = {
    appearance: "question",
    inputMode: "numeric",
    enterKeyHint: "next",
    "aria-describedby": "question-help",
    "aria-invalid": Boolean(error),
    onFocus: (event: React.FocusEvent<HTMLInputElement>) => event.target.select(),
  } as const;

  return (
    <Field data-invalid={Boolean(error)} aria-labelledby="question-title">
      <div className="flex gap-2">
        <div className="min-w-0 flex-2">
          <Input
            {...shared}
            data-question-input
            autoFocus
            autoComplete="bday-day"
            placeholder="DD"
            aria-label="Dag"
            value={day}
            onChange={(event) =>
              changeDay(
                event.target.value,
                (event.nativeEvent as InputEvent).inputType?.startsWith("delete") ?? false,
              )
            }
            // Leaving with one digit, like 3, is the 3rd.
            onBlur={() => latest.current[0].length === 1 && save(0, `0${latest.current[0]}`)}
          />
        </div>
        <div className="min-w-0 flex-5">
          <Select
            items={months}
            value={month || null}
            open={open}
            onOpenChange={(next) => (next ? openMonths() : setOpen(false))}
            onValueChange={(next, { reason }) => {
              if (!next) return;
              save(1, next);
              picked.current = reason === "item-press";
            }}
          >
            <SelectTrigger
              ref={monthRef}
              appearance="question"
              aria-label="Måned"
              aria-describedby="question-help"
              aria-invalid={Boolean(error)}
            >
              <SelectValue placeholder="Måned" />
            </SelectTrigger>
            <SelectContent
              alignItemWithTrigger={false}
              // During the tap, because iPhones only open the keyboard then. The month has just
              // taken the focus itself.
              onClick={() => {
                if (picked.current) yearRef.current?.focus();
              }}
              finalFocus={() => (picked.current ? yearRef.current : monthRef.current)}
            >
              <SelectGroup>
                {months.map(({ value: number, label }) => (
                  <SelectItem key={number} value={number}>
                    {label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 flex-3">
          <Input
            {...shared}
            ref={yearRef}
            autoComplete="bday-year"
            placeholder="ÅÅÅÅ"
            aria-label="År"
            value={year}
            onChange={(event) => {
              const typed = event.target.value;
              if (!paste(typed)) save(2, typed.replace(/\D/g, "").slice(0, 4));
            }}
            onKeyDown={(event) => {
              if (event.key !== "Backspace" || year) return;
              event.preventDefault();
              monthRef.current?.focus();
            }}
          />
        </div>
      </div>
      <QuestionHelp error={error} />
    </Field>
  );
}

const inPairs = (digits: string) => digits.replace(/(\d{2})(?=\d)/g, "$1 ");

/** Danish numbers by default, with +45 already there. Saved as "+45 12 34 56 78". */
export function PhoneInput({
  value,
  onChange,
  hint,
  error,
  autoComplete,
}: FieldProps & { autoComplete: string }) {
  const [foreign, setForeign] = useState(value.startsWith("+") && !value.startsWith("+45"));

  function change(raw: string, input: HTMLInputElement) {
    const typed = raw.trimStart().replace(/^00/, "+");
    const danish = typed.startsWith("+45");
    if (!danish && (foreign || typed.startsWith("+"))) {
      setForeign(true);
      const number = typed.replace(/[^\d ]/g, "");
      onChange(number || typed.startsWith("+") ? `+${number}` : "");
      return;
    }
    setForeign(false);
    let digits = (danish ? typed.slice(3) : typed).replace(/\D/g, "");
    if (digits.length === 10 && digits.startsWith("45")) digits = digits.slice(2);
    digits = digits.slice(0, 8);
    const position = input.selectionStart ?? raw.length;
    flushSync(() => onChange(digits && `+45 ${inPairs(digits)}`));
    // The spaces move the text, so a correction in the middle keeps its place.
    if (position === raw.length) return;
    const caret = inPairs(digits.slice(0, raw.slice(0, position).replace(/\D/g, "").length)).length;
    input.setSelectionRange(caret, caret);
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <QuestionInput
        type="tel"
        autoComplete={autoComplete}
        prefix={foreign ? undefined : "+45"}
        placeholder={foreign ? "+46 70 123 45 67" : "12 34 56 78"}
        value={foreign ? value : inPairs(value.replace(/^\+45/, "").replace(/\D/g, ""))}
        onChange={change}
        hint={foreign ? "Start med landekoden." : hint}
        error={error}
      />
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setForeign(!foreign);
          onChange("");
          document.querySelector<HTMLElement>("[data-question-input]")?.focus();
        }}
      >
        {foreign ? "Dansk nummer" : "Udenlandsk nummer"}
      </Button>
    </div>
  );
}
