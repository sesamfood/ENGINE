"use client";

import { useMutation } from "convex/react";
import { ArrowLeftIcon, ArrowRightIcon, LockIcon, PencilIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFamily } from "@/components/family/family-shell";
import { Celebration } from "@/components/family/module-finish";
import { PrivacyLink } from "@/components/family/privacy-notice";
import { BirthDateInput, PhoneInput } from "@/components/family/question-fields";
import {
  QuestionInput,
  QuestionScreen,
  signupQuestions,
} from "@/components/family/question-screen";
import { useSave } from "@/components/family/use-save";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { dateKey } from "@/lib/date";
import { longDayText } from "@/lib/family/format";
import {
  infoErrors,
  isMinor,
  type InfoField,
  type StaffInfo,
} from "@/lib/family/info";

type Answers = Record<InfoField, string>;
type StepId = InfoField | "review";


const labels: Record<InfoField, string> = {
  birthDate: "Fødselsdato",
  phone: "Telefon",
  guardianName: "Forælder eller værge",
  guardianPhone: "Værges telefon",
};

function toAnswers(info?: StaffInfo): Answers {
  return {
    birthDate: info?.birthDate ?? "",
    phone: info?.phone ?? "",
    guardianName: info?.guardian?.name ?? "",
    guardianPhone: info?.guardian?.phone ?? "",
  };
}

function toInfo(answers: Answers, minor: boolean): StaffInfo {
  const { guardianName, guardianPhone, ...rest } = answers;
  return { ...rest, guardian: minor ? { name: guardianName, phone: guardianPhone } : null };
}

/**
 * Asks one question at a time and ends with all the answers. With `initial` it starts there, to
 * correct them. Everything stays in memory. Nothing is stored in the browser or sent before the
 * last step.
 */
export function InfoWizard({
  initial,
  exit,
  onDone,
}: {
  initial?: StaffInfo;
  exit: ReactNode;
  onDone: () => void;
}) {
  const family = useFamily();
  const saveInfo = useMutation(api.family.records.saveInfo);
  const { pending, run } = useSave();
  const [answers, setAnswers] = useState(() => toAnswers(initial));
  const [step, setStep] = useState<StepId>(initial ? "review" : "birthDate");
  // Set while correcting an answer from the overview. Going back undoes the correction.
  const [before, setBefore] = useState<Answers>();
  const [attempted, setAttempted] = useState(false);
  const [saved, setSaved] = useState(false);
  const done = useRef(false);
  const [today] = useState(() => dateKey(Date.now(), family.timeZone));

  const minor = isMinor(answers.birthDate, today);
  const errors = infoErrors(toInfo(answers, minor), today);
  const questions: InfoField[] = [
    "birthDate",
    "phone",
    ...(minor ? (["guardianName", "guardianPhone"] as const) : []),
  ];
  const steps: StepId[] = [...questions, "review"];
  const index = steps.indexOf(step);
  const invalid = questions.find((field) => errors[field]);
  const error = attempted && step !== "review" ? errors[step] : undefined;

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!done.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  function go(to: StepId) {
    setAttempted(false);
    setStep(to);
  }

  function correct(field: InfoField) {
    setBefore(answers);
    go(field);
  }

  function back() {
    if (before) {
      setAnswers(before);
      setBefore(undefined);
      go("review");
    } else go(steps[index - 1]);
  }

  async function next() {
    if (step !== "review" && errors[step]) {
      setAttempted(true);
      document.querySelector<HTMLElement>("[data-question-input]")?.focus();
      return;
    }
    if (step !== "review") {
      if (!before) go(steps[index + 1]);
      // A new birth date can add questions.
      else if (invalid) go(invalid);
      else {
        setBefore(undefined);
        go("review");
      }
      return;
    }
    if (invalid) {
      correct(invalid);
      return;
    }
    const ok = await run(
      () => saveInfo({ info: toInfo(answers, minor) }),
      {
        success: initial && "Dine oplysninger er gemt",
        failure: "Dine oplysninger kunne ikke gemmes. Prøv igen.",
      },
    );
    if (!ok) return;
    done.current = true;
    if (initial) onDone();
    else setSaved(true);
  }

  if (saved) {
    return (
      <div className="relative flex h-dvh flex-col overflow-hidden bg-background">
        <Celebration
          title="Godt gået"
          actions={
            <Button
              type="button"
              size="lg"
              appearance="raised"
              className="w-full"
              onClick={onDone}
            >
              Videre
              <ArrowRightIcon data-icon="inline-end" />
            </Button>
          }
        >
          <p className="text-lg">Tak for dine svar. Vi glæder os til at se dig.</p>
        </Celebration>
      </div>
    );
  }

  const titles: Record<StepId, string> = {
    birthDate: "Hvornår er du født?",
    phone: "Hvad er dit nummer?",
    guardianName: "Hvem er din værge?",
    guardianPhone: "Din værges nummer?",
    review: initial ? "Hvad vil du rette?" : "Passer det hele?",
  };
  const canGoBack = before !== undefined || (!initial && index > 0);
  const field = (key: InfoField) => ({
    value: answers[key],
    onChange: (value: string) => setAnswers({ ...answers, [key]: value }),
    error,
  });

  return (
    <QuestionScreen
      step={step}
      progress={
        initial
          ? undefined
          : ((signupQuestions + index + 1) / (signupQuestions + steps.length)) * 100
      }
      exit={exit}
      title={titles[step]}
      onSubmit={() => void next()}
      footer={
        <>
          {canGoBack ? (
            <Button
              type="button"
              size="icon-lg"
              variant="outline"
              appearance="raised"
              aria-label="Tilbage"
              disabled={pending}
              onClick={back}
            >
              <ArrowLeftIcon />
            </Button>
          ) : null}
          <Button
            type="submit"
            size="lg"
            appearance="raised"
            className="flex-1"
            disabled={pending}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {step !== "review" ? "Næste" : initial ? "Gem" : "Send"}
            {step === "review" ? null : <ArrowRightIcon data-icon="inline-end" />}
          </Button>
        </>
      }
    >
      {step === "birthDate" ? (
        <BirthDateInput
          {...field("birthDate")}
          hint={errors.birthDate ? "Dag, måned og år." : longDayText(answers.birthDate)}
        />
      ) : null}
      {step === "phone" ? (
        <PhoneInput
          key={step}
          {...field("phone")}
          hint="Så vi kan kontakte dig om arbejdet."
          autoComplete="tel"
        />
      ) : null}
      {step === "guardianName" ? (
        <QuestionInput
          key={step}
          {...field("guardianName")}
          hint="Navnet på din forælder eller værge. Vi spørger, fordi du er under 18 år."
          autoComplete="off"
        />
      ) : null}
      {step === "guardianPhone" ? (
        <PhoneInput key={step} {...field("guardianPhone")} autoComplete="off" />
      ) : null}
      {step === "review" ? (
        <>
          <ul className="flex flex-col divide-y rounded-xl border-2">
            {questions.map((key) => (
              <li key={key}>
                <button
                  type="button"
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl px-4 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
                  onClick={() => correct(key)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm text-muted-foreground">{labels[key]}</span>
                    <span className="block font-medium wrap-break-word">
                      {key === "birthDate" ? longDayText(answers[key]) : answers[key]}
                    </span>
                  </span>
                  <PencilIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="sr-only">Ret</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Dine oplysninger bliver krypteret og først sendt, når du trykker{" "}
            {initial ? "Gem" : "Send"}.
          </p>
        </>
      ) : null}
      <PrivacyLink />
    </QuestionScreen>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="font-medium wrap-break-word">{value || "Ikke angivet"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function InfoFacts({ info }: { info: StaffInfo }) {
  return (
    <Facts
      rows={[
        ["Fødselsdato", longDayText(info.birthDate)],
        ["Telefon", info.phone],
        ...(info.guardian
          ? ([["Forælder eller værge", `${info.guardian.name}, ${info.guardian.phone}`]] as [
              string,
              string,
            ][])
          : []),
      ]}
    />
  );
}
