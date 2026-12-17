"use client";

import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { authClient } from "@/lib/auth-client";

export function OAuthConsentForm({
  clientId,
  redirectHost,
}: {
  clientId: string;
  redirectHost: string | null;
}) {
  const [clientName, setClientName] = useState<string | null>(null);
  const [pending, setPending] = useState<"accept" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!clientId) return;
    void authClient.oauth2
      .publicClient({ query: { client_id: clientId } })
      .then(({ data }) => setClientName(data?.client_name?.trim() || null));
  }, [clientId]);

  async function respond(accept: boolean) {
    setPending(accept ? "accept" : "deny");
    setError(null);
    // The client plugin adds the signed OAuth query, and Better Auth
    // redirects back to the assistant.
    const { error } = await authClient.oauth2.consent({ accept });
    if (error) {
      setPending(null);
      setError(
        error.status === 403 && error.message
          ? error.message
          : "Forbindelsen kunne ikke gennemføres. Start forbindelsen forfra i din AI-assistent.",
      );
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 text-sm">
        <p>
          <span className="font-medium">{clientName ?? "Ukendt app"}</span> får
          adgang til de samme data og handlinger, som du har i appen, med din
          rolle og dine lokationer.
        </p>
        {redirectHost ? (
          <p>
            Du sendes derefter tilbage til{" "}
            <span className="font-medium break-all">{redirectHost}</span>.
          </p>
        ) : null}
        <p className="text-muted-foreground">
          Godkend kun, hvis du selv har startet forbindelsen.
        </p>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button
          variant="outline"
          size="lg"
          disabled={pending !== null}
          onClick={() => respond(false)}
        >
          {pending === "deny" ? <Spinner /> : null}
          Afvis
        </Button>
        <Button
          size="lg"
          disabled={pending !== null}
          onClick={() => respond(true)}
        >
          {pending === "accept" ? <Spinner /> : null}
          Tillad adgang
        </Button>
      </div>
    </div>
  );
}
