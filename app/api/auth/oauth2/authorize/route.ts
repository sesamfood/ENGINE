import { handler } from "@/lib/auth-server";

// The proxy to Convex uses fetch, so Better Auth answers a browser navigation
// with a JSON redirect. Turn it back into a real one for the OAuth flow.
export async function GET(request: Request) {
  const response = await handler.GET(request);
  if (!response.headers.get("content-type")?.includes("application/json")) {
    return response;
  }
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  if (
    body &&
    typeof body === "object" &&
    "redirect" in body &&
    body.redirect === true &&
    "url" in body &&
    typeof body.url === "string"
  ) {
    const headers = new Headers({
      Location: new URL(body.url, request.url).toString(),
      // The location can carry an authorization code.
      "Cache-Control": "no-store",
    });
    for (const cookie of response.headers.getSetCookie()) {
      headers.append("Set-Cookie", cookie);
    }
    return new Response(null, { status: 302, headers });
  }
  return response;
}
