import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { getToken, isAuthenticated } from "@/lib/auth-server";
import { BOOT_TOKEN_PATH } from "@/lib/boot-script";
import { isPublicPath } from "@/lib/public-paths";

/** Sends visitors without a session to the site's login, and the others past it to `home`. */
export async function sessionProxy(request: NextRequest, home: string) {
  const { pathname } = request.nextUrl;

  if (
    pathname === "/ingest" ||
    pathname.startsWith("/ingest/") ||
    pathname.startsWith("/api/auth")
  ) {
    return NextResponse.next();
  }

  const publicPath = isPublicPath(pathname);
  const hasSessionCookie = Boolean(getSessionCookie(request));

  // Pages are static, so the browser asks for its Convex token here instead.
  if (pathname === BOOT_TOKEN_PATH) {
    const token = hasSessionCookie
      ? await getToken().catch(() => null)
      : null;
    return NextResponse.json(
      { token: token ?? null },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (!hasSessionCookie && !publicPath) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set(
      "redirect",
      `${pathname}${request.nextUrl.search}`,
    );
    return NextResponse.redirect(loginUrl);
  }

  // A signed OAuth query on /login means the assistant asked for a fresh login.
  const oauthLogin = pathname === "/login" && request.nextUrl.searchParams.has("sig");
  if (
    hasSessionCookie &&
    !oauthLogin &&
    (pathname === "/login" || pathname === "/signup") &&
    (await isAuthenticated())
  ) {
    return NextResponse.redirect(new URL(home, request.url));
  }

  return NextResponse.next();
}
