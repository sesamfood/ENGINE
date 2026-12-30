"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Field, FieldDescription, FieldError } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

/** The account questions on the invitation page. The bar carries on from them on /welcome. */
export const signupQuestions = 2;

/**
 * One question in full screen, in the same style as the quizzes. Keep the title of a question short
 * enough for one line on a phone, so the fields stay in the same place.
 */
export function QuestionScreen({
  step,
  progress,
  exit,
  title,
  cover = false,
  footer,
  onSubmit,
  children,
}: {
  /** Changes with the question, so the next one slides in. */
  step: string;
  /** Percent. The bar is hidden without it. */
  progress?: number;
  exit?: ReactNode;
  title: ReactNode;
  /** The first screen, with a title like the cover of a lesson. */
  cover?: boolean;
  /** The buttons. A submit button answers the question. */
  footer: ReactNode;
  onSubmit?: () => void;
  children?: ReactNode;
}) {
  const root = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);

  // Phones lay the keyboard over the page. This keeps the buttons above it.
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const fit = () => {
      if (!root.current) return;
      const zoomed = Math.abs(view.scale - 1) > 0.01;
      root.current.style.height = zoomed ? "" : `${view.height}px`;
      // iPhones also move the visible part of the page down.
      root.current.style.transform =
        zoomed || view.offsetTop < 1 ? "" : `translateY(${view.offsetTop}px)`;
    };
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, []);

  // A question with a field focuses the field instead.
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    if (!root.current?.querySelector("[data-question-input]")) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [step]);

  return (
    <form
      ref={root}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
      className="flex h-dvh flex-col overflow-hidden bg-background"
    >
      <div className="flex min-h-14 shrink-0 items-center gap-3 px-4 pt-2 sm:px-6">
        {exit}
        {progress === undefined ? null : (
          <Progress value={progress} size="lg" className="flex-1" aria-label="Fremgang" />
        )}
      </div>
      <div key={step} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div
          className={cn(
            "mx-auto flex w-full max-w-2xl animate-in flex-col gap-6 px-5 py-6 duration-200 fade-in-0 slide-in-from-right-4 motion-reduce:animate-none sm:px-6",
            cover ? "my-auto text-center" : "sm:pt-16",
          )}
        >
          <h1
            ref={heading}
            id="question-title"
            tabIndex={-1}
            className={cn(
              "wrap-break-word outline-none",
              cover
                ? "text-4xl leading-none font-extrabold tracking-tight text-primary uppercase sm:text-5xl"
                : "text-2xl leading-tight font-semibold sm:text-3xl",
            )}
          >
            {title}
          </h1>
          {children}
        </div>
      </div>
      <div className="shrink-0 border-t px-4 pt-3 pb-(--spacing-safe-inset) sm:px-6">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2">{footer}</div>
      </div>
    </form>
  );
}

export function QuestionHelp({ hint, error }: { hint?: string; error?: string }) {
  return (
    <div id="question-help" className="flex flex-col gap-1">
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      <FieldError>{error}</FieldError>
    </div>
  );
}

/** The title is the field's label. */
export function QuestionInput({
  prefix,
  action,
  hint,
  error,
  onChange,
  ...input
}: {
  /** Fixed text before the answer. */
  prefix?: string;
  /** A button inside the field. */
  action?: ReactNode;
  hint?: string;
  error?: string;
  value: string;
  onChange: (value: string, input: HTMLInputElement) => void;
} & Pick<
  React.ComponentProps<typeof InputGroupInput>,
  "type" | "name" | "autoComplete" | "placeholder" | "maxLength"
>) {
  return (
    <Field data-invalid={Boolean(error)}>
      <InputGroup appearance="question">
        {prefix ? (
          <InputGroupAddon>
            <InputGroupText appearance="question">{prefix}</InputGroupText>
          </InputGroupAddon>
        ) : null}
        <InputGroupInput
          appearance="question"
          data-question-input
          autoFocus
          enterKeyHint="next"
          maxLength={200}
          aria-labelledby="question-title"
          aria-describedby="question-help"
          aria-invalid={Boolean(error)}
          onChange={(event) => onChange(event.target.value, event.target)}
          {...input}
        />
        {action ? <InputGroupAddon align="inline-end">{action}</InputGroupAddon> : null}
      </InputGroup>
      <QuestionHelp hint={hint} error={error} />
    </Field>
  );
}
