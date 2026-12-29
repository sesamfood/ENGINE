import type { ReactNode } from "react";
import { AuthCard } from "@/components/auth/auth-card";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { LoginForm } from "@/components/auth/login-form";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { VerifyEmailNotice } from "@/components/auth/verify-email-notice";
import { safeRedirect } from "@/lib/safe-redirect";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type SitePageProps = {
  searchParams: SearchParams;
  /** Where the site sends people who asked for no page in particular. */
  home: string;
  logo?: ReactNode;
};

const text = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined;

export async function LoginPage({
  searchParams,
  home,
  logo,
  canSignUp = true,
}: SitePageProps & { canSignUp?: boolean }) {
  const params = await searchParams;

  return (
    <AuthCard
      logo={logo}
      title="Log ind"
      description="Brug din e-mail eller dit brugernavn og adgangskode for at fortsætte."
    >
      <LoginForm
        redirectTo={safeRedirect(params.redirect, home)}
        verified={params.verified === "1"}
        reset={params.reset === "1"}
        deleted={params.deleted === "1"}
        canSignUp={canSignUp}
      />
    </AuthCard>
  );
}

export function ForgotPasswordPage({ logo }: { logo?: ReactNode }) {
  return (
    <AuthCard
      logo={logo}
      title="Glemt adgangskode"
      description="Indtast din e-mail, så sender vi et link til at vælge en ny adgangskode."
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}

export async function ResetPasswordPage({
  searchParams,
  logo,
}: Omit<SitePageProps, "home">) {
  const params = await searchParams;

  return (
    <AuthCard
      logo={logo}
      title="Vælg ny adgangskode"
      description="Den nye adgangskode logger dig ud af dine øvrige sessioner."
    >
      <ResetPasswordForm
        token={text(params.token)}
        invalid={params.error === "INVALID_TOKEN"}
      />
    </AuthCard>
  );
}

export async function VerifyEmailPage({ searchParams, home, logo }: SitePageProps) {
  const params = await searchParams;
  const email = text(params.email);

  return (
    <AuthCard
      logo={logo}
      title="Tjek din indbakke"
      description={
        email
          ? `Vi har sendt et bekræftelseslink til ${email}.`
          : "Vi har sendt dig et bekræftelseslink."
      }
    >
      <VerifyEmailNotice email={email} redirectTo={safeRedirect(params.redirect, home)} />
    </AuthCard>
  );
}
