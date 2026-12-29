"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Spinner } from "@/components/ui/spinner";
import { captureEvent, identifyUser } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";

function loginError(
  error: { code?: string; status?: number; message?: string },
  isEmail: boolean,
) {
  if (error.code === "EMAIL_NOT_VERIFIED") {
    return "Bekræft din e-mail, før du logger ind. Vi har sendt et nyt link.";
  }
  // An MCP login (signed OAuth query) can be refused with a Danish reason,
  // for example for a kiosk account.
  const oauthLogin = new URLSearchParams(window.location.search).has("sig");
  if (oauthLogin && error.status === 403 && error.message) return error.message;
  if (error.status === 429 || error.code?.includes("TOO_MANY_REQUESTS")) {
    return "For mange forsøg. Vent lidt og prøv igen.";
  }
  if (
    error.code?.includes("INVALID_EMAIL_OR_PASSWORD") ||
    error.code?.includes("INVALID_USERNAME_OR_PASSWORD") ||
    error.code?.includes("USER_NOT_FOUND") ||
    error.code?.includes("INVALID_PASSWORD")
  ) {
    return isEmail
      ? "E-mail eller adgangskode er forkert."
      : "Brugernavn eller adgangskode er forkert. Har du glemt adgangskoden, skal du kontakte en bruger med rollen Administrator.";
  }
  return "Log ind mislykkedes. Prøv igen om lidt.";
}

export function LoginForm({
  redirectTo,
  verified,
  reset,
  deleted,
  email,
  canSignUp = true,
}: {
  redirectTo: string;
  verified: boolean;
  reset: boolean;
  deleted: boolean;
  /** Locks the form to this e-mail, e.g. for an invitation. */
  email?: string;
  canSignUp?: boolean;
}) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState(email ?? "");
  const [password, setPassword] = useState("");
  const [error, formAction, pending] = useActionState(submit, undefined);

  async function submit(
    _previousError: string | undefined,
    form: FormData,
  ): Promise<string | undefined> {
    try {
      const enteredIdentifier = String(form.get("identifier"));
      const password = String(form.get("password"));
      // Preserve autofill and submissions captured before hydration on failure.
      setIdentifier(enteredIdentifier);
      setPassword(password);
      const identifier = enteredIdentifier.trim();
      const destination = redirectTo;
      const credentials = {
        password,
        callbackURL: `${window.location.origin}${destination}`,
      };
      const result = identifier.includes("@")
        ? await authClient.signIn.email({ email: identifier, ...credentials })
        : await authClient.signIn.username({ username: identifier, ...credentials });

      if (result.error) {
        return loginError(result.error, identifier.includes("@"));
      }
      // An OAuth login (MCP) answers with only a redirect to its consent page,
      // which Better Auth follows. A normal login also includes the user.
      if (result.data?.redirect && !result.data.user) return;

      const userId = result.data?.user?.id;
      if (userId) {
        identifyUser(userId);
        captureEvent("user_logged_in", {
          login_method: identifier.includes("@") ? "email" : "username",
        });
      }

      router.replace(destination);
      router.refresh();
    } catch {
      return "Login kunne ikke gennemføres. Kontrollér forbindelsen og prøv igen.";
    }
  }

  const showError = Boolean(error) && !pending;
  // Only credential errors point at the fields; rate limits and network errors do not.
  const credentialsInvalid =
    showError && Boolean(error?.includes("adgangskode er forkert"));

  return (
    <form action={formAction} className="flex flex-col gap-5">
      {verified ? (
        <Alert>
          <AlertDescription>
            Din e-mail er bekræftet. Du kan nu logge ind.
          </AlertDescription>
        </Alert>
      ) : null}
      {reset ? (
        <Alert>
          <AlertDescription>
            Din adgangskode er ændret. Du kan nu logge ind.
          </AlertDescription>
        </Alert>
      ) : null}
      {deleted ? (
        <Alert>
          <AlertDescription>Din konto er slettet.</AlertDescription>
        </Alert>
      ) : null}
      {showError ? (
        <Alert id="login-error" variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="identifier">
            {email ? "E-mail" : "E-mail eller brugernavn"}
          </FieldLabel>
          <Input
            id="identifier"
            name="identifier"
            type="text"
            autoComplete="username"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            readOnly={Boolean(email)}
            required
            aria-invalid={credentialsInvalid || undefined}
            aria-describedby={showError ? "login-error" : undefined}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Adgangskode</FieldLabel>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            aria-invalid={credentialsInvalid || undefined}
            aria-describedby={showError ? "login-error" : undefined}
          />
        </Field>
      </FieldGroup>
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? <Spinner data-icon="inline-start" /> : null}
        Log ind
      </Button>
      <Link
        href="/forgot-password"
        className="text-center text-sm font-medium text-foreground underline underline-offset-4"
      >
        Glemt adgangskode?
      </Link>
      {email || !canSignUp ? null : (
        <p className="text-center text-sm text-muted-foreground">
          Har du ikke en konto?{" "}
          <Link
            href={`/signup?redirect=${encodeURIComponent(redirectTo)}`}
            className="font-medium text-foreground underline underline-offset-4"
          >
            Opret konto
          </Link>
        </p>
      )}
    </form>
  );
}
