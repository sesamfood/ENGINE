import { ConvexError, v } from "convex/values";
import { internal } from "../../_generated/api";
import {
  env,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
} from "../../_generated/server";
import {
  requireAllLocationAccess,
  requireHumanPrincipal,
  requireIntegrationManager,
} from "../../lib/auth";
import { recordAudit } from "../../lib/audit";
import { isIntegrationEnabled, requireIntegrationEnabled } from "../state";
import {
  ensureOrganizationCredentialKey,
  organizationCredentialKey,
} from "../credentials";
import {
  decryptWoltSecret,
  encryptWoltSecret,
  type WoltCredentials,
  woltOAuthRedirectUri,
  woltWioRedirectUris,
} from "./lib/crypto";
import {
  woltCredentialsValidator,
  woltEnvironmentValidator,
} from "./lib/credentialValidators";

export const getSettings = query({
  args: {},
  returns: v.object({
    configured: v.boolean(),
    canManage: v.boolean(),
    hasActiveConnections: v.boolean(),
    environment: woltEnvironmentValidator,
    clientId: v.string(),
    hasClientSecret: v.boolean(),
    hasWebhookSecret: v.boolean(),
    hasWioApiKey: v.boolean(),
    wioRedirectUris: v.array(v.string()),
    oauthRedirectUri: v.string(),
    webhookUrl: v.string(),
    wioOnboardingUrl: v.string(),
  }),
  handler: async (ctx) => {
    const auth = await requireIntegrationManager(ctx);
    await requireIntegrationEnabled(ctx, auth.organizationId, "wolt");
    const integration = await ctx.db
      .query("woltIntegrations")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .unique();
    const credentials = integration?.credentials;
    const connections = await ctx.db
      .query("woltVenueConnections")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .take(201);
    return {
      configured: Boolean(credentials),
      canManage: auth.principalKind !== "apiKey" && auth.locationScope.all,
      hasActiveConnections: connections.length > 200 ||
        connections.some((connection) => connection.state !== "disabled"),
      environment: credentials?.environment ?? "production",
      clientId: credentials?.clientId ?? "",
      hasClientSecret: Boolean(credentials?.clientSecretCiphertext),
      hasWebhookSecret: Boolean(credentials?.webhookSecretCiphertext),
      hasWioApiKey: Boolean(credentials?.wioApiKeyCiphertext),
      wioRedirectUris: credentials?.wioRedirectUris ?? [],
      oauthRedirectUri: woltOAuthRedirectUri(),
      webhookUrl: new URL("/wolt/webhook", env.CONVEX_SITE_URL).toString(),
      wioOnboardingUrl: new URL("/wolt/onboarding", env.CONVEX_SITE_URL).toString(),
    };
  },
});

function secretInput(value: string | undefined, label: string, minimum: number) {
  const normalized = value?.trim();
  if (!normalized) return undefined;
  if (new TextEncoder().encode(normalized).length < minimum || normalized.length > 8_000) {
    throw new ConvexError(`${label} skal være mellem ${minimum} og 8000 tegn`);
  }
  return normalized;
}

export const save = mutation({
  args: {
    environment: woltEnvironmentValidator,
    clientId: v.string(),
    clientSecret: v.optional(v.string()),
    webhookSecret: v.optional(v.string()),
    wioApiKey: v.optional(v.string()),
    wioRedirectUris: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = requireHumanPrincipal(await requireIntegrationManager(ctx));
    requireAllLocationAccess(auth);
    const { organizationId } = auth;
    await requireIntegrationEnabled(ctx, organizationId, "wolt");
    const clientId = args.clientId.trim();
    if (!clientId || clientId.length > 200) {
      throw new ConvexError("Client-id skal være mellem 1 og 200 tegn");
    }
    const clientSecret = secretInput(args.clientSecret, "Client secret", 1);
    const webhookSecret = secretInput(args.webhookSecret, "Webhook-nøglen", 16);
    const wioApiKey = secretInput(args.wioApiKey, "WIO-nøglen", 32);
    const current = await ctx.db
      .query("woltIntegrations")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique();
    const previous = current?.credentials;
    if ((!clientSecret || !webhookSecret) && !previous) {
      throw new ConvexError("Udfyld organisationens client secret og webhook-nøgle");
    }
    let wioRedirectUris: string[];
    try {
      wioRedirectUris = [...woltWioRedirectUris(args.wioRedirectUris)];
    } catch {
      throw new ConvexError("WIO kræver gyldige HTTPS-redirect-URL'er, højst 10");
    }
    if ((wioApiKey || previous?.wioApiKeyCiphertext) && wioRedirectUris.length === 0) {
      throw new ConvexError("Angiv mindst én redirect-URL til WIO-nøglen");
    }
    const connections = await ctx.db
      .query("woltVenueConnections")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .take(201);
    if (connections.length > 200) {
      throw new ConvexError("Organisationen har for mange Wolt-forbindelser til at ændre nøglerne her");
    }
    if (previous && (previous.clientId !== clientId || previous.environment !== args.environment)) {
      if (connections.some((connection) => connection.state !== "disabled")) {
        throw new ConvexError("Afbryd Wolt-forbindelserne, før du ændrer client-id eller miljø");
      }
      const [pending, processing, oauthStates] = await Promise.all([
        ctx.db.query("woltOnboardingEvents")
          .withIndex("by_organizationId_and_state", (q) => q.eq("organizationId", organizationId).eq("state", "pending"))
          .first(),
        ctx.db.query("woltOnboardingEvents")
          .withIndex("by_organizationId_and_state", (q) => q.eq("organizationId", organizationId).eq("state", "processing"))
          .first(),
        ctx.db.query("woltOAuthStates")
          .withIndex("by_organizationId_and_locationId", (q) => q.eq("organizationId", organizationId))
          .take(201),
      ]);
      if (pending || processing || oauthStates.length > 200 ||
        oauthStates.some((state) => state.consumedAt === undefined && state.expiresAt > Date.now())) {
        throw new ConvexError("Vent på, at den igangværende Wolt-opsætning afsluttes eller udløber, før du ændrer client-id eller miljø");
      }
    }
    const key = await ensureOrganizationCredentialKey(ctx, organizationId);
    const clientSecretCiphertext = clientSecret
      ? await encryptWoltSecret(clientSecret, organizationId, key)
      : previous?.clientSecretCiphertext;
    const webhookSecretCiphertext = webhookSecret
      ? await encryptWoltSecret(webhookSecret, organizationId, key)
      : previous?.webhookSecretCiphertext;
    if (!clientSecretCiphertext || !webhookSecretCiphertext) {
      throw new ConvexError("Organisationens Wolt-nøgler mangler");
    }
    const credentials = {
      environment: args.environment,
      clientId,
      clientSecretCiphertext,
      webhookSecretCiphertext,
      wioApiKeyCiphertext: wioApiKey
        ? await encryptWoltSecret(wioApiKey, organizationId, key)
        : previous?.wioApiKeyCiphertext,
      wioRedirectUris,
    };
    const updatedAt = Date.now();
    const integrationId = current?._id ?? await ctx.db.insert("woltIntegrations", {
      organizationId,
      credentials,
      enabled: true,
      updatedAt,
    });
    if (current) await ctx.db.patch("woltIntegrations", integrationId, { credentials, updatedAt });
    for (const connection of connections) {
      if (
        connection.state !== "disabled" && connection.state !== "reauthorizationRequired" &&
        (!/^v[23]\./.test(connection.accessTokenCiphertext) ||
          !/^v[23]\./.test(connection.refreshTokenCiphertext))
      ) {
        await ctx.db.patch("woltVenueConnections", connection._id, {
          state: "reauthorizationRequired",
          lastError: "Forbind Wolt igen med organisationens egne nøgler",
          updatedAt,
        });
      }
    }
    await recordAudit(ctx, auth, {
      action: "wolt.credentials.updated",
      entityTable: "woltIntegrations",
      entityId: integrationId,
      summary: "Opdaterede organisationens Wolt-nøgler",
    });
    return null;
  },
});

export type WoltCredentialsLookupResult = {
  credentials: WoltCredentials | null;
  key: string | null;
  needsUpgrade: boolean;
};

export const readForOrganization = internalQuery({
  args: { organizationId: v.string() },
  returns: v.union(
    v.object({
      credentials: v.union(woltCredentialsValidator, v.null()),
      key: v.union(v.string(), v.null()),
      needsUpgrade: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, { organizationId }): Promise<WoltCredentialsLookupResult | null> => {
    if (!await isIntegrationEnabled(ctx, organizationId, "wolt")) return null;
    const [integration, key] = await Promise.all([
      ctx.db
        .query("woltIntegrations")
        .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
        .unique(),
      organizationCredentialKey(ctx, organizationId),
    ]);
    const credentials = integration?.credentials;
    if (!credentials) return { credentials: null, key, needsUpgrade: false };
    const needsUpgrade =
      !key ||
      !credentials.clientSecretCiphertext.startsWith("v3.") ||
      !credentials.webhookSecretCiphertext.startsWith("v3.") ||
      Boolean(
        credentials.wioApiKeyCiphertext &&
          !credentials.wioApiKeyCiphertext.startsWith("v3."),
      );
    if (needsUpgrade) {
      return { credentials: null, key, needsUpgrade: true };
    }
    return {
      credentials: {
        environment: credentials.environment,
        clientId: credentials.clientId,
        clientSecret: await decryptWoltSecret(credentials.clientSecretCiphertext, organizationId, key),
        webhookSecret: await decryptWoltSecret(credentials.webhookSecretCiphertext, organizationId, key),
        wioApiKey: credentials.wioApiKeyCiphertext
          ? await decryptWoltSecret(credentials.wioApiKeyCiphertext, organizationId, key)
          : null,
        wioRedirectUris: credentials.wioRedirectUris,
      },
      key,
      needsUpgrade: false,
    };
  },
});

export async function loadWoltCredentialsAndKey(
  ctx: ActionCtx,
  organizationId: string,
): Promise<{ credentials: WoltCredentials; key: string } | null> {
  const result: WoltCredentialsLookupResult | null = await ctx.runQuery(
    internal.woltCredentials.readForOrganization,
    { organizationId },
  );
  if (!result) return null;
  if (!result.needsUpgrade) {
    if (!result.credentials || !result.key) return null;
    return { credentials: result.credentials, key: result.key };
  }
  const credentials: WoltCredentials | null = await ctx.runMutation(
    internal.woltCredentials.getForOrganization,
    { organizationId },
  );
  if (!credentials) return null;
  const key: string =
    result.key ??
    (await ctx.runMutation(internal.integrations.credentials.ensureKey, {
      organizationId,
    }));
  return { credentials, key };
}

export const getForOrganization = internalMutation({
  args: { organizationId: v.string() },
  returns: v.union(woltCredentialsValidator, v.null()),
  handler: async (ctx, { organizationId }) => {
    if (!await isIntegrationEnabled(ctx, organizationId, "wolt")) return null;
    const integration = await ctx.db
      .query("woltIntegrations")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique();
    const credentials = integration?.credentials;
    if (!credentials) return null;
    const key = await ensureOrganizationCredentialKey(ctx, organizationId);
    const decrypted = {
      environment: credentials.environment,
      clientId: credentials.clientId,
      clientSecret: await decryptWoltSecret(credentials.clientSecretCiphertext, organizationId, key),
      webhookSecret: await decryptWoltSecret(credentials.webhookSecretCiphertext, organizationId, key),
      wioApiKey: credentials.wioApiKeyCiphertext
        ? await decryptWoltSecret(credentials.wioApiKeyCiphertext, organizationId, key)
        : null,
      wioRedirectUris: credentials.wioRedirectUris,
    };
    if (!credentials.clientSecretCiphertext.startsWith("v3.") ||
      !credentials.webhookSecretCiphertext.startsWith("v3.") ||
      (credentials.wioApiKeyCiphertext && !credentials.wioApiKeyCiphertext.startsWith("v3."))) {
      await ctx.db.patch(integration._id, { credentials: {
        ...credentials,
        clientSecretCiphertext: await encryptWoltSecret(decrypted.clientSecret, organizationId, key),
        webhookSecretCiphertext: await encryptWoltSecret(decrypted.webhookSecret, organizationId, key),
        wioApiKeyCiphertext: decrypted.wioApiKey ? await encryptWoltSecret(decrypted.wioApiKey, organizationId, key) : undefined,
      } });
    }
    return decrypted;
  },
});
