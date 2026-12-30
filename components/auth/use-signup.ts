"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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

/** Creates the account and sends the person on. */
export function useSignup({
  redirectTo,
  invitation,
}: {
  redirectTo: string;
  /** From the link in an invitation. With a valid key, the e-mail needs no confirmation. */
  invitation?: { id: string; key: string };
}) {
  const router = useRouter();
  const [error, setError] = useState<SignupError>();
  const [pending, setPending] = useState(false);
  const running = useRef(false);

  async function signUp({
    name,
    email,
    password,
  }: {
    name: string;
    email: string;
    password: string;
  }) {
    // A second signup for the same address would look like one that needs confirmation.
    if (running.current) return;
    running.current = true;
    setError(undefined);
    setPending(true);
    let handedOver = false;

    try {
      const loginPath = `/login?verified=1&redirect=${encodeURIComponent(redirectTo)}`;
      const result = await authClient.signUp.email({
        name,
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
        const session =
          login && !login.error ? await authClient.getSession().catch(() => null) : null;
        if (!session?.data) {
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
      if (!handedOver) {
        running.current = false;
        setPending(false);
      }
    }
  }

  return { error, pending, signUp };
}
