import { handler } from "@/lib/auth-server";

// RFC 8414 puts the metadata for issuer /api/auth at the site root.
// Better Auth serves it under its own base path.
export async function GET(request: Request) {
  const url = new URL("/api/auth/.well-known/oauth-authorization-server", request.url);
  const response = await handler.GET(new Request(url, { headers: request.headers }));
  // Browser-based MCP clients read this during discovery.
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  return new Response(response.body, { status: response.status, headers });
}
