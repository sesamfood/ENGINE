import { AuthCard } from "@/components/auth/auth-card";
import { OAuthConsentForm } from "@/components/auth/oauth-consent-form";

export default async function OAuthConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ client_id?: string; redirect_uri?: string }>;
}) {
  const { client_id: clientId, redirect_uri: redirectUri } = await searchParams;
  // Part of the signed query, so the app cannot fake it like its name.
  let redirectHost: string | null = null;
  try {
    redirectHost = redirectUri ? new URL(redirectUri).host : null;
  } catch {}

  return (
    <AuthCard
      title="Forbind AI-assistent"
      description="En AI-assistent vil have adgang til din organisation via MCP."
    >
      <OAuthConsentForm clientId={clientId ?? ""} redirectHost={redirectHost} />
    </AuthCard>
  );
}
