"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Spinner } from "@/components/ui/spinner";
import { authClient } from "@/lib/auth-client";

export function PasswordForm() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordPending, setPasswordPending] = useState(false);
  const [passwordError, setPasswordError] = useState<string>();

  async function changePassword() {
    setPasswordPending(true);
    setPasswordError(undefined);
    try {
      const result = await authClient.changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      });
      if (result.error) {
        setPasswordError(
          result.error.code?.includes("INVALID_PASSWORD")
            ? "Den nuværende adgangskode er forkert."
            : result.error.code?.includes("PASSWORD_TOO_SHORT")
              ? "Den nye adgangskode er for kort. Brug mindst 12 tegn."
              : result.error.status === 429
                ? "For mange forsøg. Vent lidt og prøv igen."
                : "Adgangskoden kunne ikke opdateres. Prøv igen.",
        );
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      toast.success("Adgangskoden er opdateret");
    } catch {
      setPasswordError(
        "Adgangskoden kunne ikke opdateres. Kontrollér forbindelsen og prøv igen.",
      );
    } finally {
      setPasswordPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {passwordError ? (
        <Alert variant="destructive" id="profile-password-error">
          <AlertDescription>{passwordError}</AlertDescription>
        </Alert>
      ) : null}
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void changePassword();
        }}
      >
      <Field data-invalid={Boolean(passwordError)}>
        <FieldLabel htmlFor="profile-current-password">
          Nuværende adgangskode
        </FieldLabel>
        <PasswordInput
          id="profile-current-password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
          aria-invalid={Boolean(passwordError)}
          aria-describedby={passwordError ? "profile-password-error" : undefined}
          disabled={passwordPending}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="profile-new-password">
          Ny adgangskode
        </FieldLabel>
        <PasswordInput
          id="profile-new-password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
          minLength={12}
          maxLength={256}
          aria-describedby="profile-new-password-hint"
          disabled={passwordPending}
        />
        <FieldDescription id="profile-new-password-hint">Brug mindst 12 tegn.</FieldDescription>
      </Field>
      <div>
        <Button
          type="submit"
          size="lg"
          disabled={
            passwordPending ||
            currentPassword.length < 1 ||
            newPassword.length < 12
          }
        >
          {passwordPending ? <Spinner data-icon="inline-start" /> : null}
          Opdatér adgangskode
        </Button>
      </div>
      </form>
    </div>
  );
}
