import { fetchAction } from "convex/nextjs";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { MindLogo } from "@/components/mind/brand";
import { InvitationCard } from "@/components/auth/invitation-card";
import { buttonVariants } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";

export const metadata: Metadata = { title: "Invitation" };

export default async function InvitationPage({
  params,
}: {
  params: Promise<{ invitationId: string }>;
}) {
  const { invitationId } = await params;
  const linkStatus = await fetchAction(api.invitations.getLinkStatus, {
    invitationId,
  });

  if (linkStatus.status === "unavailable") {
    redirect("/login");
  }

  const logo = linkStatus.isMind ? <MindLogo /> : undefined;

  if (linkStatus.status === "expired") {
    return (
      <AuthCard
        logo={logo}
        title="Invitationen er udløbet"
        description={
          linkStatus.isMind
            ? "Bed din leder om at sende en ny invitation."
            : "Bed en bruger med rollen Administrator om at sende en ny invitation."
        }
      >
        <Link href="/login" className={buttonVariants({ size: "lg" })}>
          Gå til login
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      logo={logo}
      title={linkStatus.isMind ? "Velkommen til SESAM MIND" : "Invitation"}
      description={
        linkStatus.isMind
          ? linkStatus.hasAccount
            ? `Log ind med ${linkStatus.email} for at komme i gang med din onboarding.`
            : `Opret en konto med ${linkStatus.email} for at komme i gang med din onboarding.`
          : linkStatus.hasAccount
          ? `Log ind med ${linkStatus.email} for at acceptere invitationen.`
          : `Opret en konto med ${linkStatus.email} for at acceptere invitationen.`
      }
    >
      <InvitationCard
        invitationId={invitationId}
        email={linkStatus.email}
        hasAccount={linkStatus.hasAccount}
        redirectTo={linkStatus.isMind ? "/mind/welcome" : "/"}
      />
    </AuthCard>
  );
}
