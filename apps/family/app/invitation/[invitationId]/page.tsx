import { fetchAction } from "convex/nextjs";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { InvitationCard } from "@/components/auth/invitation-card";
import { FamilyLogo } from "@/components/family/brand";
import { FamilySignup } from "@/components/family/signup";
import { buttonVariants } from "@/components/ui/button";
import { api } from "@/convex/_generated/api";
import { siteUrls } from "@/lib/sites";

export const metadata: Metadata = { title: "Invitation" };

export default async function InvitationPage({
  params,
  searchParams,
}: PageProps<"/invitation/[invitationId]">) {
  const { invitationId } = await params;
  const { key: keyParam } = await searchParams;
  const key = typeof keyParam === "string" ? keyParam : undefined;
  const linkStatus = await fetchAction(api.invitations.getLinkStatus, {
    invitationId,
    key,
  });

  if (linkStatus.status === "unavailable") redirect("/login");
  if (!linkStatus.isFamily) redirect(`${siteUrls.engine}/invitation/${invitationId}`);

  if (linkStatus.status === "expired") {
    return (
      <AuthCard
        logo={<FamilyLogo />}
        title="Invitationen er udløbet"
        description="Bed din leder om at sende en ny invitation."
      >
        <Link href="/login" className={buttonVariants({ size: "lg" })}>
          Gå til login
        </Link>
      </AuthCard>
    );
  }

  if (!linkStatus.hasAccount) {
    return (
      <FamilySignup
        invitationId={invitationId}
        invitationKey={key}
        email={linkStatus.email}
        invitedName={linkStatus.name ?? ""}
        organization={linkStatus.organization}
        redirectTo="/welcome"
      />
    );
  }

  return (
    <AuthCard
      logo={<FamilyLogo />}
      title="Velkommen til SESAM FAMILY"
      description={`Log ind med ${linkStatus.email} for at komme i gang med din onboarding.`}
    >
      <InvitationCard
        invitationId={invitationId}
        email={linkStatus.email}
        hasAccount
        redirectTo="/welcome"
      />
    </AuthCard>
  );
}
