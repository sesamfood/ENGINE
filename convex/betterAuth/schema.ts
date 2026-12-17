import { defineSchema } from "convex/server";
import { tables } from "./generatedSchema";

const schema = defineSchema({
  ...tables,
  rateLimit: tables.rateLimit.index("by_lastRequest", ["lastRequest"]),
  organizationRole: tables.organizationRole.index("organizationId_role", [
    "organizationId",
    "role",
  ]),
  session: tables.session.index("userId_expiresAt", ["userId", "expiresAt"]),
  member: tables.member
    .index("organizationId_userId", ["organizationId", "userId"])
    .index("organizationId_role", ["organizationId", "role"]),
  // Refresh token reuse revokes the client's whole token family for the user.
  oauthRefreshToken: tables.oauthRefreshToken.index("clientId_userId", [
    "clientId",
    "userId",
  ]),
  // Consent lookups match clientId, referenceId and userId (sorted by the adapter).
  oauthConsent: tables.oauthConsent.index("clientId_referenceId_userId", [
    "clientId",
    "referenceId",
    "userId",
  ]),
  apikey: tables.apikey
    .index("configId", ["configId"])
    .index("referenceId", ["referenceId"])
    .index("key", ["key"]),
});

export default schema;
