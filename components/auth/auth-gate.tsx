"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useConvexAuth } from "convex/react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { authClient } from "@/lib/auth-client";

export function AuthenticationRecovery() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions: { timeout: 10_000 },
    }).then(({ data, error }) => {
      if (!active) return;
      if (error || data?.session) {
        setFailed(true);
        return;
      }
      const redirect = `${window.location.pathname}${window.location.search}`;
      router.replace(`/login?redirect=${encodeURIComponent(redirect)}`);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [router]);

  return (
    <main className="grid min-h-screen place-items-center p-4" aria-busy={!failed}>
      {failed ? (
        <div className="flex w-full max-w-md flex-col gap-4">
          <Alert>
            <AlertTitle>Forbindelsen kunne ikke oprettes</AlertTitle>
            <AlertDescription>
              Kontrollér forbindelsen, og genindlæs siden for at prøve igen.
            </AlertDescription>
          </Alert>
          <Button type="button" size="lg" className="min-h-11 self-start" onClick={() => window.location.reload()}>
            Genindlæs siden
          </Button>
        </div>
      ) : <Spinner className="size-5" aria-label="Kontrollerer login" />}
    </main>
  );
}

/** Shows its pages to signed-in people only, and sends others to the login. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  return isLoading || isAuthenticated ? children : <AuthenticationRecovery />;
}
