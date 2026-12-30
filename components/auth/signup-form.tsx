"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { captureEvent, identifyUser } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";

type SignupError = { message: string; field: "email" | "password" };

function signupError(error: { code?: string; message?: string }): SignupError {
  const code = error.code ?? "";
  const message = (error.message ?? "").toLowerCase();
  if (code.includes("USER_ALREADY_EXISTS") || message.includes("already exists")) {
    return { message: "Der findes allerede en konto med denne e-mail. Log ind i stedet.", field: "email" };
  }
  if (code.includes("PASSWORD_TOO_SHORT") || message.includes("password")) {
    return { message: "Adgangskoden er for kort. Brug mindst 12 tegn.", field: "password" };
  }
  if (code.includes("INVALID_EMAIL") || message.includes("email")) {
    return { message: "E-mailen ser ikke gyldig ud. Kontrollér den og prøv igen.", field: "email" };
  }
  return { message: "Kontoen kunne ikke oprettes. Kontrollér oplysningerne og prøv igen.", field: "password" };
}

export function SignupForm({
  redirectTo,
  email: lockedEmail,
  invitation,
}: {
  redirectTo: string;
  /** Locks the form to this e-mail, e.g. for an invitation. */
  email?: string;
  /** From the link in an invitation. With a valid key, the e-mail needs no confirmation. */
  invitation?: { id: string; key: string };
}) {
  const router = useRouter();
  const [error, setError] = useState<SignupError>();
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setPending(true);
    let handedOver = false;

    try {
      const form = new FormData(event.currentTarget);
      const email = String(form.get("email"));
      const password = String(form.get("password"));
      const loginPath = `/login?verified=1&redirect=${encodeURIComponent(redirectTo)}`;
      const result = await authClient.signUp.email({
        name: String(form.get("name")),
        email,
        password,
        callbackURL: `${window.location.origin}${loginPath}`,
        fetchOptions: invitation && {
          headers: { "x-invitation-id": invitation.id, "x-invitation-key": invitation.key },
        },
      });

      if (result.error) {
        setError(signupError(result.error));
        return;
      }

      const userId = result.data?.user?.id;
      if (userId) {
        identifyUser(userId);
        captureEvent("user_signed_up");
      }

      if (result.data?.user?.emailVerified) {
        // The invitation page sees the session and accepts the invitation. The form stays
        // locked meanwhile, because the account exists now.
        handedOver = true;
        const login = await authClient.signIn.email({ email, password }).catch(() => null);
        if (!login || login.error) {
          router.push(`/login?redirect=${encodeURIComponent(redirectTo)}`);
        }
        return;
      }

      router.push(
        `/verify-email?email=${encodeURIComponent(email)}&redirect=${encodeURIComponent(redirectTo)}`,
      );
    } catch {
      setError({
        message: "Kontoen kunne ikke oprettes. Kontrollér forbindelsen og prøv igen.",
        field: "password",
      });
    } finally {
      if (!handedOver) setPending(false);
    }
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
