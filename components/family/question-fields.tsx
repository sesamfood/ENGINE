"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { QuestionHelp, QuestionInput } from "@/components/family/question-screen";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

type FieldProps = {
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
};

const dateParts = [
  { label: "Dag", placeholder: "DD", length: 2, autoComplete: "bday-day" },
  { label: "Måned", placeholder: "MM", length: 2, autoComplete: "bday-month" },
  { label: "År", placeholder: "ÅÅÅÅ", length: 4, autoComplete: "bday-year" },
] as const;

/** A whole date that was pasted, as day, month and year. */
function pastedDate(text: string) {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return [iso[3], iso[2], iso[1]];
  const danish = /^(\d{1,2})\D(\d{1,2})\D(\d{4})$/.exec(text) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(text);
  return danish ? danish.slice(1) : null;
}

/** Three boxes for the number keypad. The next one takes over when a box is full. */
export function BirthDateInput({ value, onChange, hint, error }: FieldProps) {
  const [parts, setParts] = useState(() => (value ? value.split("-").reverse() : ["", "", ""]));
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  function save(next: string[]) {
    setParts(next);
    const [day, month, year] = next;
    onChange(
      day && month && year.length === 4
        ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
        : "",
    );
  }

  function change(index: number, typed: string, deleting: boolean) {
    const pasted = pastedDate(typed.trim());
    if (pasted) {
      save(pasted.map((part, at) => part.padStart(dateParts[at].length, "0")));
      inputs.current[2]?.focus();
      return;
    }
    const { length } = dateParts[index];
    const digits = typed.replace(/\D/g, "").slice(0, length);
    // No day starts with 4 and no month with 2, and a dot or space ends the part.
    const complete =
      digits.length === length ||
      (index < 2 && digits !== "" && (Number(digits) > (index ? 1 : 3) || /\D$/.test(typed)));
    const leaves = complete && index < 2 && !deleting;
    save(parts.map((part, at) => (at !== index ? part : leaves ? digits.padStart(2, "0") : digits)));
    if (leaves) inputs.current[index + 1]?.focus();
  }

  return (
    <Field data-invalid={Boolean(error)}>
      <div className="flex gap-2">
        {dateParts.map(({ label, placeholder, length, autoComplete }, index) => (
          <div key={label} className={length === 4 ? "min-w-0 flex-3" : "min-w-0 flex-2"}>
            <Input
              ref={(input) => {
                inputs.current[index] = input;
              }}
              appearance="question"
              data-question-input
              autoFocus={index === 0}
              inputMode="numeric"
              enterKeyHint="next"
              autoComplete={autoComplete}
              placeholder={placeholder}
              aria-label={label}
              aria-describedby="question-help"
              aria-invalid={Boolean(error)}
              value={parts[index]}
              onFocus={(event) => event.target.select()}
              onChange={(event) =>
                change(
                  index,
                  event.target.value,
                  (event.nativeEvent as InputEvent).inputType?.startsWith("delete") ?? false,
                )
              }
              onKeyDown={(event) => {
                if (event.key !== "Backspace" || parts[index] || !index) return;
                event.preventDefault();
                inputs.current[index - 1]?.focus();
              }}
            />
          </div>
        ))}
      </div>
      <QuestionHelp hint={hint} error={error} />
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
