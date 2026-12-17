import { handler } from "@/lib/auth-server";

// RFC 8414 puts the metadata for issuer /api/auth at the site root.
// Better Auth serves it under its own base path.
export function GET(request: Request) {
  const url = new URL("/api/auth/.well-known/oauth-authorization-server", request.url);
  return handler.GET(new Request(url, { headers: request.headers }));
}
