"use client";

import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache/provider";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { AppShellSkeleton } from "@/components/app-shell-skeleton";
import { authClient } from "@/lib/auth-client";
import { openPage, PageQueryClient, preparePage } from "@/lib/page-queries";
import { isPublicPath } from "@/lib/public-paths";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

if (!convexUrl) {
  throw new Error("Miljøvariablen NEXT_PUBLIC_CONVEX_URL mangler");
}

// The boot token is new enough to use until it nears expiry. Without this,
// Convex fetches another one at once and re-runs every query with it.
const convex = new PageQueryClient(convexUrl, {
  initialAuthTokenReuse: true,
});

// Rendered from the shell's own chunk, so the static HTML preloads the shell
// while the token below is still on its way.
const ShellSkeleton = dynamic(
  () => import("@/components/app-shell").then((module) => module.AppShellSkeleton),
  { loading: () => <AppShellSkeleton label="Indlæser program" /> },
);

function tokenSessionId(token: string | null) {
  try {
    const payload = token!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { sessionId } = JSON.parse(atob(payload)) as { sessionId?: string };
    return sessionId ?? null;
  } catch {
    return null;
  }
}

/**
 * Reports the token's own session until the session request answers. Otherwise
 * its arrival counts as a new session, and Convex signs out and in again.
 */
function withTokenSession(sessionId: string | null) {
  if (!sessionId) return authClient;
  const data = { session: { id: sessionId } };
  const useSession = () => {
    const session = authClient.useSession();
    return session.isPending && !session.data
      ? { ...session, data, isPending: false }
      : session;
  };
  return new Proxy(authClient, {
    get: (target, key) =>
      key === "useSession" ? useSession : Reflect.get(target, key),
  });
}

const HOVER_MS = 60;

function linkedPath(event: Event) {
  const link = event.target instanceof Element && event.target.closest("a");
  return link && link.origin === window.location.origin
    ? link.pathname
    : null;
}

/**
 * Starts a page's queries when its link is pressed or pointed at, and when the
 * app opens on it. Rendered before the page, so its effect runs first.
 */
function PageQueries({ sessionId }: { sessionId: string | null }) {
  const pathname = usePathname();
  useEffect(() => {
    if (isPublicPath(pathname)) return;
    return openPage(convex, pathname, sessionId);
  }, [pathname, sessionId]);
  useEffect(() => {
    let hover: number | undefined;
    const prepare = (path: string | null, trigger: "hover" | "press") => {
      if (path && path !== window.location.pathname) {
        preparePage(convex, path, { trigger });
      }
    };
    const onPress = (event: Event) => {
      window.clearTimeout(hover);
      prepare(linkedPath(event), "press");
    };
    const onHover = (event: PointerEvent) => {
      window.clearTimeout(hover);
      if (event.pointerType !== "mouse") return;
      const path = linkedPath(event);
      if (path) hover = window.setTimeout(() => prepare(path, "hover"), HOVER_MS);
    };
    document.addEventListener("pointerdown", onPress, { passive: true });
    document.addEventListener("pointerover", onHover, { passive: true });
    return () => {
      window.clearTimeout(hover);
      document.removeEventListener("pointerdown", onPress);
      document.removeEventListener("pointerover", onHover);
    };
  }, []);
  return null;
}

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // The provider only accepts a token on its first render, so signed-in routes
  // wait for the one requested in the document head.
  const [boot, setBoot] = useState(() => ({
    ready: isPublicPath(pathname),
    token: null as string | null,
    sessionId: null as string | null,
    client: authClient,
  }));
  useEffect(() => {
    if (boot.ready) return;
    let active = true;
    void Promise.resolve(window.__bootToken ?? null).then((token) => {
      if (active) {
        const sessionId = tokenSessionId(token);
        setBoot({
          ready: true,
          token,
          sessionId,
          client: withTokenSession(sessionId),
        });
      }
    });
    return () => {
      active = false;
    };
  }, [boot.ready]);

  if (!boot.ready) return <ShellSkeleton label="Indlæser program" />;

  return (
    <ConvexBetterAuthProvider
      client={convex}
      authClient={boot.client}
      initialToken={boot.token}
    >
      {/* Keeps a left page's subscriptions briefly so returning to it is
          instant. Short expiry limits re-runs of queries nobody is viewing. */}
      <ConvexQueryCacheProvider expiration={120_000} maxIdleEntries={100}>
        <PageQueries sessionId={boot.sessionId} />
        {children}
      </ConvexQueryCacheProvider>
    </ConvexBetterAuthProvider>
  );
}
