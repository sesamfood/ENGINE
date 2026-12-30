"use client";

import { useMutation } from "convex/react";
import { ArrowLeftIcon, ArrowRightIcon, LockIcon, PencilIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AvatarBuilder } from "@/components/family/avatar-builder";
import { useFamily } from "@/components/family/family-shell";
import { Celebration } from "@/components/family/module-finish";
import { PrivacyNotice } from "@/components/family/privacy-notice";
import {
  QuestionInput,
  QuestionScreen,
  signupQuestions,
} from "@/components/family/question-screen";
import { useSave } from "@/components/family/use-save";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { dateKey } from "@/lib/date";
import { avatarFrom, type AvatarConfig } from "@/lib/family/avatar";
import { longDayText } from "@/lib/family/format";
import {
  infoErrors,
  isMinor,
  relations,
  type InfoField,
  type StaffInfo,
} from "@/lib/family/info";
import { cn } from "@/lib/utils";

type Answers = Record<InfoField, string>;
type StepId = InfoField | "notice" | "avatar" | "review";

const firstName = (name: string) => name.trim().split(" ")[0];
const isQuestion = (step: StepId): step is InfoField =>
  step !== "notice" && step !== "avatar" && step !== "review";

const labels: Record<InfoField, string> = {
  birthDate: "Fødselsdato",
  phone: "Telefon",
  emergencyName: "Pårørende",
  emergencyRelation: "Relation",
  emergencyPhone: "Pårørendes telefon",
  guardianName: "Forælder eller værge",
  guardianPhone: "Værges telefon",
};

function toAnswers(info?: StaffInfo): Answers {
  return {
    birthDate: info?.birthDate ?? "",
    phone: info?.phone ?? "",
    emergencyName: info?.emergencyName ?? "",
    emergencyRelation: info?.emergencyRelation ?? "",
    emergencyPhone: info?.emergencyPhone ?? "",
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
  const saveAvatar = useMutation(api.family.journey.saveAvatar);
  const { pending, run } = useSave();
  const [answers, setAnswers] = useState(() => toAnswers(initial));
  const [avatar, setAvatar] = useState<AvatarConfig>(avatarFrom(family.avatar));
  const [step, setStep] = useState<StepId>(initial ? "review" : "notice");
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
    "emergencyName",
    "emergencyRelation",
    "emergencyPhone",
    ...(minor ? (["guardianName", "guardianPhone"] as const) : []),
  ];
  const steps: StepId[] = initial
    ? [...questions, "review"]
    : ["notice", ...questions, "avatar", "review"];
  const index = steps.indexOf(step);
  const invalid = questions.find((field) => errors[field]);
  const error = attempted && isQuestion(step) ? errors[step] : undefined;
  const helper = firstName(answers.emergencyName);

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
    if (isQuestion(step) && errors[step]) {
      setAttempted(true);
      document.querySelector<HTMLElement>("[data-question-input]")?.focus();
      return;
    }
    if (step !== "review") {
      // A parent is often both, so the answers are ready to confirm.
      if (
        step === "emergencyPhone" &&
        answers.emergencyRelation === "Forælder" &&
        !answers.guardianName &&
        !answers.guardianPhone
      ) {
        setAnswers({
          ...answers,
          guardianName: answers.emergencyName,
          guardianPhone: answers.emergencyPhone,
        });
      }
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
      async () => {
        if (!initial) await saveAvatar({ avatar });
        await saveInfo({ info: toInfo(answers, minor), noticeRead: !initial });
      },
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
    notice: `Hej ${firstName(family.employee?.name ?? family.userName)}. Sådan passer vi på dine oplysninger`,
    birthDate: "Hvornår er du født?",
    phone: "Hvad er dit telefonnummer?",
    emergencyName: "Hvem skal vi ringe til, hvis der sker dig noget?",
    emergencyRelation: `Hvem er ${helper} for dig?`,
    emergencyPhone: `Hvilket nummer har ${helper}?`,
    guardianName: "Hvad hedder din forælder eller værge?",
    guardianPhone: `Hvilket nummer har ${firstName(answers.guardianName)}?`,
    avatar: "Byg din avatar",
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
      label={
        // The pixel font does not reach the dialog under Profil.
        initial
          ? undefined
          : step === "birthDate" || step === "phone"
            ? "Om dig"
            : step.startsWith("emergency")
              ? "Pårørende"
              : step.startsWith("guardian")
                ? "Under 18 år"
                : undefined
      }
      title={titles[step]}
      wide={step === "avatar"}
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
            {step === "notice"
              ? "Jeg har læst det"
              : step === "review"
                ? initial
                  ? "Gem"
                  : "Send"
                : "Næste"}
            {step === "review" ? null : <ArrowRightIcon data-icon="inline-end" />}
          </Button>
        </>
      }
    >
      {step === "notice" ? <PrivacyNotice /> : null}
      {step === "birthDate" ? <BirthDateInput {...field("birthDate")} /> : null}
      {step === "phone" ? (
        <QuestionInput key={step} {...field("phone")} type="tel" autoComplete="tel" />
      ) : null}
      {step === "emergencyName" ? (
        <QuestionInput
          key={step}
          {...field("emergencyName")}
          hint="For eksempel en forælder, din kæreste eller en ven. Skriv personens navn."
          autoComplete="off"
        />
      ) : null}
      {step === "emergencyRelation" ? (
        <RelationChoice {...field("emergencyRelation")} />
      ) : null}
      {step === "emergencyPhone" ? (
        <QuestionInput key={step} {...field("emergencyPhone")} type="tel" autoComplete="off" />
      ) : null}
      {step === "guardianName" ? (
        <QuestionInput
          key={step}
          {...field("guardianName")}
          hint="Du er under 18 år, så vi skal også kunne få fat i en voksen med ansvar for dig."
          autoComplete="off"
        />
      ) : null}
      {step === "guardianPhone" ? (
        <QuestionInput key={step} {...field("guardianPhone")} type="tel" autoComplete="off" />
      ) : null}
      {step === "avatar" ? (
        <>
          <p>Sådan ser dine kolleger dig. Du kan ændre den under Profil.</p>
          <AvatarBuilder value={avatar} onChange={setAvatar} fullScreen />
        </>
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
    </QuestionScreen>
  );
}

function parseBirthDate(text: string) {
  const match = /^(\d{1,2})\D(\d{1,2})\D(\d{4})$/.exec(text);
  if (!match) return "";
  const [, day, month, year] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Adds the dots while typing, because number keypads do not have one. */
function withDots(typed: string) {
  const digits = typed
    // "4.5.1995" means "04.05.1995".
    .replace(/(^|\D)(\d)(?=\D)/g, (_, start: string, digit: string) => `${start}0${digit}`)
    .replace(/\D/g, "")
    .slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join(".");
}

function BirthDateInput({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const [text, setText] = useState(() => value.split("-").reverse().join("."));
  return (
    <QuestionInput
      value={text}
      onChange={(typed) => {
        const iso = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(typed);
        const next = iso
          ? `${iso[3]}.${iso[2]}.${iso[1]}`
          : typed.startsWith(text)
            ? withDots(typed)
            : // A correction inside the date stays as typed.
              typed.replace(/[^\d./-]/g, "");
        setText(next);
        onChange(parseBirthDate(next));
      }}
      error={error}
      hint="Dag, måned og år."
      placeholder="DD.MM.ÅÅÅÅ"
      inputMode="numeric"
      autoComplete="off"
    />
  );
}

function RelationChoice({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <>
      <RadioGroup
        appearance="spaced"
        aria-labelledby="question-title"
        value={value || null}
        onValueChange={(next) => onChange(next as string)}
      >
        {relations.map((relation) => (
          <label
            key={relation}
            className={cn(
              "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-2 border-b-4 p-4 text-base transition-selection hover:bg-muted active:translate-y-0.5",
              value === relation && "border-primary bg-primary/5",
            )}
          >
            <RadioGroupItem value={relation} className="size-5" />
            {relation}
          </label>
        ))}
      </RadioGroup>
      <FieldError>{error}</FieldError>
    </>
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
        [
          "Nærmeste pårørende",
          `${info.emergencyName} (${info.emergencyRelation}), ${info.emergencyPhone}`,
        ],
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
