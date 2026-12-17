import { defaultKeyHasher } from "@better-auth/api-key";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { getDatabaseAdapter } from "./auth";
import { requireGatewayIdentity } from "./apiKeys";
import { MCP_OAUTH_ACCESS_TOKEN_PREFIX } from "../lib/mcp/oauth";

type StoredAccessToken = {
  id: string;
  clientId: string;
  userId?: string | null;
  expiresAt?: Date | number | null;
  scopes: string[];
};

const invalid = { valid: false as const };

// Called by the MCP route for every request with an OAuth access token.
export const verifyForMcpGateway = query({
  args: { token: v.string() },
  returns: v.union(
    v.object({ valid: v.literal(false) }),
    v.object({
      valid: v.literal(true),
      tokenId: v.string(),
      userId: v.string(),
      organizationId: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    requireGatewayIdentity(await ctx.auth.getUserIdentity());
    if (
      !args.token.startsWith(MCP_OAUTH_ACCESS_TOKEN_PREFIX) ||
      args.token.length > 256
    ) {
      return invalid;
    }
    const adapter = getDatabaseAdapter(ctx);
    const token = await adapter.findOne<StoredAccessToken>({
      model: "oauthAccessToken",
      where: [
        {
          field: "token",
          value: await defaultKeyHasher(
            args.token.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length),
          ),
        },
      ],
    });
    const expiresAt = token?.expiresAt ? new Date(token.expiresAt).getTime() : 0;
    if (!token?.userId || expiresAt <= Date.now() || !token.scopes.includes("mcp")) {
      return invalid;
    }
    const userId = token.userId;
    const [client, member] = await Promise.all([
      adapter.findOne<{ disabled?: boolean | null }>({
        model: "oauthClient",
        where: [{ field: "clientId", value: token.clientId }],
      }),
      // A user belongs to at most one organization.
      adapter.findOne<{ organizationId: string; kioskLocationId?: string | null }>({
        model: "member",
        where: [{ field: "userId", value: userId }],
      }),
    ]);
    if (!client || client.disabled || !member || member.kioskLocationId) {
      return invalid;
    }
    return {
      valid: true as const,
      tokenId: token.id,
      userId,
      organizationId: member.organizationId,
    };
  },
});
