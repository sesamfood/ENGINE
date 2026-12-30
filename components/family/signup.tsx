"use client";

import { ArrowLeftIcon, ArrowRightIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { InvitationCard } from "@/components/auth/invitation-card";
import { useSignup } from "@/components/auth/use-signup";
import { FamilyLogo } from "@/components/family/brand";
import {
  QuestionInput,
  QuestionScreen,
  signupQuestions,
} from "@/components/family/question-screen";
import { FullPage } from "@/components/site-shell";
import { Button } from "@/components/ui/button";
import { InputGroupButton } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { authClient } from "@/lib/auth-client";

const steps = ["start", "name", "password"] as const;

/** Creates the account of someone invited, one question at a time. /welcome asks the rest. */
export function FamilySignup({
  invitationId,
  invitationKey,
  email,
  invitedName,
  organization,
  redirectTo,
}: {
  invitationId: string;
  /** Proves that the link comes from the invitation e-mail. */
  invitationKey?: string;
  email: string;
  /** What the manager wrote. The employee can correct it. */
  invitedName: string;
  organization?: { name: string; wideLogoUrl: string | null };
  redirectTo: string;
}) {
  const { data: session, isPending } = authClient.useSession();
  // Later checks run when the person comes back from another app, and must not hide the question.
  const [checked, setChecked] = useState(false);
  if (!isPending && !checked) setChecked(true);
  const { error, pending, signUp } = useSignup({
    redirectTo: `/invitation/${invitationId}`,
    invitation: invitationKey ? { id: invitationId, key: invitationKey } : undefined,
  });
  const [index, setIndex] = useState(0);
  const [name, setName] = useState(invitedName);
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const step = steps[index];

  if (session || !checked) {
    return (
      <FullPage>
        <div className="w-full max-w-md">
          <InvitationCard
            invitationId={invitationId}
            email={email}
            hasAccount={false}
            redirectTo={redirectTo}
          />
        </div>
      </FullPage>
    );
  }

  const problem =
    step === "name" && name.trim().length < 2
      ? "Skriv dit navn"
      : step === "password" && password.length < 12
        ? "Brug mindst 12 tegn"
        : undefined;
  const shown = attempted ? problem : undefined;

  const welcome = organization?.wideLogoUrl ? (
    <>
      Velkommen til{" "}
      <Image
        src={organization.wideLogoUrl}
        unoptimized
        preload
        alt={organization.name}
        width={320}
        height={80}
        className="mx-auto mt-2 h-20 w-auto max-w-full object-contain"
      />
    </>
  ) : (
    `Velkommen til ${organization?.name ?? "SESAM FAMILY"}`
  );

  function go(to: number) {
    setAttempted(false);
    setIndex(to);
  }

  function next() {
    if (problem) {
      setAttempted(true);
      document.querySelector<HTMLElement>("[data-question-input]")?.focus();
    } else if (step === "password") void signUp({ name: name.trim(), email, password });
    else go(index + 1);
  }

  return (
    <QuestionScreen
      step={step}
      // The same scale as on /welcome, which has two questions and an overview.
      progress={step === "start" ? undefined : (index / (signupQuestions + 3)) * 100}
      exit={step === "start" ? <FamilyLogo /> : undefined}
      cover={step === "start"}
      title={
        step === "start"
          ? welcome
          : step === "name"
            ? invitedName
              ? "Staver vi rigtigt?"
              : "Hvad hedder du?"
            : "Vælg en adgangskode"
      }
      onSubmit={next}
      footer={
        <>
          {index > 0 ? (
            <Button
              type="button"
              size="icon-lg"
              variant="outline"
              appearance="raised"
              aria-label="Tilbage"
              disabled={pending}
              onClick={() => go(index - 1)}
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
            {step === "start" ? "Kom i gang" : step === "name" ? "Næste" : "Opret konto"}
            {pending ? null : <ArrowRightIcon data-icon="inline-end" />}
          </Button>
        </>
      }
    >
      {step === "start" ? (
        <p className="text-lg">
          Bare et par hurtige spørgsmål, så er du i gang. Vi opretter din konto med{" "}
          <strong className="wrap-anywhere">{email}</strong>.
        </p>
      ) : null}
      {step === "name" ? (
        <QuestionInput
          key={step}
          value={name}
          onChange={setName}
          error={shown}
          hint={
            invitedName ? "Brug dit fulde navn. Ret det, hvis vi har ramt forkert." : "Dit fulde navn."
          }
          autoComplete="name"
        />
      ) : null}
      {step === "password" ? (
        <>
          <QuestionInput
            key={step}
            name="password"
            type={visible ? "text" : "password"}
            value={password}
            onChange={setPassword}
            error={shown ?? error?.message}
            hint="Mindst 12 tegn. Brug gerne et par ord, du nemt kan huske."
            autoComplete="new-password"
            maxLength={256}
            action={
              <InputGroupButton
                size="icon-sm"
                aria-label={visible ? "Skjul adgangskode" : "Vis adgangskode"}
                aria-pressed={visible}
                onClick={() => setVisible(!visible)}
              >
                {visible ? <EyeOffIcon /> : <EyeIcon />}
              </InputGroupButton>
            }
          />
          {/* Tells password managers which account the password belongs to. */}
          <input
            type="email"
            name="username"
            autoComplete="username"
            value={email}
            readOnly
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
          />
        </>
      ) : null}
    </QuestionScreen>
  );
}
