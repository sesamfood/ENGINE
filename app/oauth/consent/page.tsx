import { AuthCard } from "@/components/auth/auth-card";
import { OAuthConsentForm } from "@/components/auth/oauth-consent-form";

export default async function OAuthConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ client_id?: string }>;
}) {
  const { client_id: clientId } = await searchParams;

  return (
    <AuthCard
      title="Forbind AI-assistent"
      description="En AI-assistent vil have adgang til din organisation via MCP."
    >
      <OAuthConsentForm clientId={clientId ?? ""} />
    </AuthCard>
  );
}
