import { v } from "convex/values";
import { internalMutation } from "../../_generated/server";
import { ensureOrganizationCredentialKey } from "../credentials";
import { isIntegrationEnabled } from "../state";
import { decryptEconomicCredentials, economicSettingsFor } from "./api";

export const economicAccountingContextValidator = v.object({
  credentials: v.object({ appSecretToken: v.string(), agreementGrantToken: v.string() }),
  journalNumber: v.union(v.number(), v.null()),
  bankAccountNumber: v.number(),
});

// A mutation because it may create the organization's credential key.
export const getContext = internalMutation({
  args: { organizationId: v.string() },
  returns: v.union(economicAccountingContextValidator, v.null()),
  handler: async (ctx, { organizationId }) => {
    if (!await isIntegrationEnabled(ctx, organizationId, "economic")) return null;
    const settings = await economicSettingsFor(ctx, organizationId);
    if (!settings) return null;
    return {
      credentials: await decryptEconomicCredentials(settings, await ensureOrganizationCredentialKey(ctx, organizationId)),
      journalNumber: settings.journalNumber,
      bankAccountNumber: settings.bankAccountNumber,
    };
  },
});
