import { publicPaths } from "@/lib/public-paths";

// Answered by proxy.ts, which runs close to the user.
export const BOOT_TOKEN_PATH = "/api/session-token";

declare global {
  interface Window {
    __bootToken?: Promise<string | null>;
  }
}

/**
 * The remembered sidebar state. Without one, tablets start collapsed.
 * Serialized into the boot script, so it must stay self-contained.
 */
export function sidebarStartsOpen() {
  const stored = /(?:^|; )sidebar_state=(\w+)/.exec(document.cookie);
  if (stored) return stored[1] !== "false";
  return window.innerWidth < 768 || window.innerWidth >= 1024;
}

function boot(paths: string[], tokenPath: string, startsOpen: () => boolean) {
  const path = window.location.pathname;
  if (paths.some((item) => path === item || path.indexOf(`${item}/`) === 0)) {
    return;
  }
  if (!startsOpen()) document.documentElement.dataset.sidebar = "collapsed";
  window.__bootToken = fetch(tokenPath, {
    cache: "no-store",
    signal: AbortSignal.timeout ? AbortSignal.timeout(10_000) : undefined,
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((data: { token?: string | null } | null) => data?.token ?? null)
    .catch(() => null);
}

// Runs from the document head, so the token arrives while the scripts load and
// the shell skeleton paints with the right sidebar width.
export const bootScript = `(${boot.toString()})(${JSON.stringify(
  publicPaths,
)},${JSON.stringify(BOOT_TOKEN_PATH)},${sidebarStartsOpen.toString()})`;
