import { defaultKeyHasher } from "@better-auth/api-key";
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getDatabaseAdapter } from "./auth";
import { requireGatewayIdentity } from "./apiKeys";
import { getTestOrganization } from "./lib/testOrganizations";
import { rateLimiter } from "./lib/rateLimits";
import { MCP_OAUTH_ACCESS_TOKEN_PREFIX } from "../lib/mcp/oauth";

type StoredAccessToken = {
  id: string;
  clientId: string;
  userId?: string | null;
  referenceId?: string | null;
  expiresAt?: Date | number | null;
  scopes: string[];
};

type Membership = {
  organizationId: string;
  userId: string;
  kioskLocationId?: string | null;
};

// The organization an MCP connection acts in: the user's own, never a test
// organization or a kiosk account.
async function mcpMembership(
  ctx: QueryCtx | MutationCtx,
  userId: string,
  organizationId?: string,
) {
  const memberships = await getDatabaseAdapter(ctx).findMany<Membership>({
    model: "member",
    where: [
      { field: "userId", value: userId },
      ...(organizationId ? [{ field: "organizationId", value: organizationId }] : []),
    ],
    limit: 10,
  });
  const eligible: Membership[] = [];
  for (const membership of memberships) {
    if (membership.kioskLocationId) continue;
    if (await getTestOrganization(ctx, membership.organizationId)) continue;
    eligible.push(membership);
  }
  return eligible.length === 1 ? eligible[0] : null;
}

// Stored on the consent and its tokens, so a grant only works in this organization.
export const consentOrganizationId = internalQuery({
  args: { userId: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) =>
    (await mcpMembership(ctx, args.userId))?.organizationId ?? null,
});

const invalid = { valid: false as const, retryAfterMs: null };

// Called by the MCP route for every request with an OAuth access token.
// A mutation so it can consume the per-user rate limit.
export const verifyForMcpGateway = mutation({
  args: { token: v.string() },
  returns: v.union(
    v.object({
      valid: v.literal(false),
      retryAfterMs: v.union(v.number(), v.null()),
    }),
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
    if (
      !token?.userId ||
      !token.referenceId ||
      expiresAt <= Date.now() ||
      !token.scopes.includes("mcp")
    ) {
      return invalid;
    }
    const userId = token.userId;
    const [client, member] = await Promise.all([
      adapter.findOne<{ disabled?: boolean | null }>({
        model: "oauthClient",
        where: [{ field: "clientId", value: token.clientId }],
      }),
      mcpMembership(ctx, userId, token.referenceId),
    ]);
    if (!client || client.disabled || !member) return invalid;
    const limit = await rateLimiter.limit(ctx, "mcpOAuthUser", { key: userId });
    if (!limit.ok) return { valid: false as const, retryAfterMs: limit.retryAfter };
    return {
      valid: true as const,
      tokenId: token.id,
      userId,
      organizationId: member.organizationId,
    };
  },
});

// Ends every MCP connection a user has approved.
export async function revokeOAuthGrants(ctx: MutationCtx, userId: string) {
  const adapter = getDatabaseAdapter(ctx);
  await Promise.all(
    ["oauthAccessToken", "oauthRefreshToken", "oauthConsent"].map((model) =>
      adapter.deleteMany({ model, where: [{ field: "userId", value: userId }] }),
    ),
  );
}

export const revokeUserGrants = internalMutation({
  args: { userId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await revokeOAuthGrants(ctx, args.userId);
    return null;
  },
});
