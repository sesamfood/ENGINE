"use client";

import Link from "next/link";
import { useSignup } from "@/components/auth/use-signup";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Spinner } from "@/components/ui/spinner";

export function SignupForm({
  redirectTo,
  email: lockedEmail,
}: {
  redirectTo: string;
  /** Locks the form to this e-mail, e.g. for an invitation. */
  email?: string;
}) {
  const { error, pending, signUp } = useSignup({ redirectTo });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void signUp({
      name: String(form.get("name")),
      email: String(form.get("email")),
      password: String(form.get("password")),
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      {error ? (
        <Alert id="signup-error" variant="destructive">
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : null}
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="name">Navn</FieldLabel>
          <Input
            id="name"
            name="name"
            autoComplete="name"
            minLength={2}
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="email">E-mail</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={lockedEmail}
            readOnly={Boolean(lockedEmail)}
            required
            aria-invalid={error?.field === "email" || undefined}
            aria-describedby={error?.field === "email" ? "signup-error" : undefined}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Adgangskode</FieldLabel>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={256}
            required
            aria-invalid={error?.field === "password" || undefined}
            aria-describedby={error?.field === "password" ? "password-hint signup-error" : "password-hint"}
          />
          <FieldDescription id="password-hint">Brug mindst 12 tegn.</FieldDescription>
        </Field>
      </FieldGroup>
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? <Spinner data-icon="inline-start" /> : null}
        Opret konto
      </Button>
      {lockedEmail ? null : (
        <p className="text-center text-sm text-muted-foreground">
          Har du allerede en konto?{" "}
          <Link
            href={`/login?redirect=${encodeURIComponent(redirectTo)}`}
            className="font-medium text-foreground underline underline-offset-4"
          >
            Log ind
          </Link>
        </p>
      )}
    </form>
  );
}
