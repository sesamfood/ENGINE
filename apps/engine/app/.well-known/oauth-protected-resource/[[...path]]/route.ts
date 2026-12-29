import { MCP_OAUTH_SCOPES, mcpSiteOrigin } from "@/lib/mcp/oauth";

// OAuth protected resource metadata for /api/mcp (RFC 9728).
export function GET(request: Request) {
  const origin = mcpSiteOrigin(request);
  return Response.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [`${origin}/api/auth`],
      scopes_supported: MCP_OAUTH_SCOPES,
      bearer_methods_supported: ["header"],
    },
    {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=300",
      },
    },
  );
}
