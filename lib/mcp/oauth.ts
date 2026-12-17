// Shared by the Better Auth OAuth provider in Convex and the Next.js MCP route.
export const MCP_OAUTH_SCOPES = ["mcp", "offline_access"] as const;
export const MCP_OAUTH_ACCESS_TOKEN_PREFIX = "mcp_at_";

// The issuer and token audience come from the site URL, so advertise that
// origin even when a request arrives on another host.
export function mcpSiteOrigin(request: Request) {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  return new URL(siteUrl || request.url).origin;
}
