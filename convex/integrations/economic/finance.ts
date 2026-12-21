import { ConvexError, v, type Infer } from "convex/values";
import { hasPermission, type PermissionId } from "../../../lib/auth-permissions";
import { dateKey, inclusiveDateRangeDays } from "../../../lib/date";
import { internal } from "../../_generated/api";
import { action, internalMutation, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from "../../_generated/server";
import { ensureOrganizationCredentialKey } from "../credentials";
import { requireIntegrationEnabled } from "../state";
import { recordAudit } from "../../lib/audit";
import { requireAllLocationAccess, requireHumanPrincipal, requirePermission } from "../../lib/auth";
import { resolveTimeZone } from "../../lib/timeZone";
import { decryptEconomicCredentials, economicSettingsFor } from "./api";
import { getEconomicFinanceData, listEconomicBookedEntries, listEconomicJournalEntries } from "./lib/api";

// Økonomi shows organization-wide bank data, so it needs access to every location.
// API keys may read entries; the Økonomi page itself needs a user.
type FinancePermission = Extract<PermissionId, `finance.${string}`>;

export async function requireFinanceReader(ctx: QueryCtx | MutationCtx | ActionCtx, permission: FinancePermission = "finance.view") {
  const auth = await requirePermission(ctx, permission);
  if (auth.kioskModeEnabled) throw new ConvexError("Du har ikke adgang");
  requireAllLocationAccess(auth);
  if (auth.granularity !== "detail") throw new ConvexError("Økonomi kræver adgang til detaljerede data");
  await requireIntegrationEnabled(ctx, auth.organizationId, "economic");
  return auth;
}

export async function requireFinance(ctx: QueryCtx | MutationCtx | ActionCtx, permission: FinancePermission = "finance.view") {
  return requireHumanPrincipal(await requireFinanceReader(ctx, permission));
}

const paymentValidator = v.object({
  entryNumber: v.number(), supplierName: v.string(), date: v.string(), dueDate: v.union(v.string(), v.null()),
  text: v.string(), voucherNumber: v.union(v.number(), v.null()), amount: v.number(),
});
const journalEntryValidator = v.object({
  key: v.string(), date: v.string(), dueDate: v.union(v.string(), v.null()), text: v.string(),
  voucherNumber: v.union(v.number(), v.null()), accountNumber: v.union(v.number(), v.null()),
  supplierName: v.union(v.string(), v.null()), amount: v.number(),
});

export const getOverview = query({
  args: {},
  returns: v.object({
    organizationId: v.string(),
    connection: v.union(v.null(), v.object({
      agreementNumber: v.union(v.number(), v.null()), companyName: v.string(), currency: v.string(), connectedAt: v.number(),
      journalNumber: v.union(v.number(), v.null()), bankAccountNumber: v.number(),
      manualBankBalance: v.union(v.null(), v.object({
        amount: v.number(), enteredAt: v.number(), enteredByName: v.string(),
        // The day it was entered in the organization's time zone.
        enteredOn: v.string(),
      })),
    })),
    canEditBankBalance: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireFinance(ctx);
    const settings = await economicSettingsFor(ctx, auth.organizationId);
    const manual = settings?.manualBankBalance;
    return {
      organizationId: auth.organizationId,
      connection: settings && {
        agreementNumber: settings.agreementNumber, companyName: settings.companyName, currency: settings.currency, connectedAt: settings.connectedAt,
        journalNumber: settings.journalNumber, bankAccountNumber: settings.bankAccountNumber,
        manualBankBalance: manual ? { ...manual, enteredOn: dateKey(manual.enteredAt, await resolveTimeZone(ctx, auth.organizationId)) } : null,
      },
      canEditBankBalance: hasPermission(auth.role, auth.permissions, "finance.editBankBalance"),
    };
  },
});

const readContextValidator = v.object({
  credentials: v.object({ appSecretToken: v.string(), agreementGrantToken: v.string() }),
  today: v.string(), journalNumber: v.union(v.number(), v.null()), bankAccountNumber: v.number(),
});

export const getReadContext = internalMutation({
  args: {},
  returns: readContextValidator,
  handler: async (ctx) => {
    const auth = await requireFinance(ctx);
    const settings = await economicSettingsFor(ctx, auth.organizationId);
    if (!settings) throw new ConvexError("e-conomic er ikke forbundet. En Administrator kan forbinde den under Integrationer.");
    return {
      credentials: await decryptEconomicCredentials(settings, await ensureOrganizationCredentialKey(ctx, auth.organizationId)),
      today: dateKey(Date.now(), await resolveTimeZone(ctx, auth.organizationId)),
      journalNumber: settings.journalNumber, bankAccountNumber: settings.bankAccountNumber,
    };
  },
});

// Reads e-conomic on each request. Provider data is not stored.
const financeDataValidator = v.object({
  fetchedAt: v.number(),
  today: v.string(),
  payments: v.array(paymentValidator),
  journalEntries: v.union(v.null(), v.array(journalEntryValidator)),
  journalError: v.union(v.string(), v.null()),
  bankBalance: v.union(v.number(), v.null()),
  bankAccountError: v.union(v.string(), v.null()),
});

export const fetchData = action({
  args: {},
  returns: financeDataValidator,
  handler: async (ctx): Promise<Infer<typeof financeDataValidator>> => {
    const { credentials, ...options }: Infer<typeof readContextValidator> = await ctx.runMutation(internal.economicFinance.getReadContext, {});
    const data = await getEconomicFinanceData(credentials, options);
    return { fetchedAt: Date.now(), today: options.today, ...data };
  },
});

export const setManualBankBalance = mutation({
  args: { expectedOrganizationId: v.string(), expectedBankAccountNumber: v.number(), expectedConnectedAt: v.number(), amount: v.union(v.number(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireFinance(ctx, "finance.editBankBalance");
    if (auth.organizationId !== args.expectedOrganizationId) throw new ConvexError("Organisationen er ændret. Indlæs siden igen");
    const settings = await economicSettingsFor(ctx, auth.organizationId);
    if (!settings) throw new ConvexError("Forbind e-conomic først");
    if (settings.bankAccountNumber !== args.expectedBankAccountNumber || settings.connectedAt !== args.expectedConnectedAt) throw new ConvexError("Forbindelsen eller bankkontoen er ændret. Indlæs siden igen");
    if (args.amount !== null && (!Number.isSafeInteger(args.amount) || Math.abs(args.amount) > 100_000_000_000_00)) {
      throw new ConvexError("Angiv en gyldig banksaldo");
    }
    await ctx.db.patch("economicSettings", settings._id, {
      manualBankBalance: args.amount === null ? undefined : { amount: args.amount, enteredAt: Date.now(), enteredByName: auth.userName },
      updatedAt: Date.now(),
    });
    await recordAudit(ctx, auth, {
      action: "economic.bankBalanceSet", entityTable: "economicSettings", entityId: settings._id,
      summary: args.amount === null ? "Den indtastede banksaldo er fjernet" : "Banksaldoen er indtastet",
    });
    return null;
  },
});

const entriesContextValidator = readContextValidator.pick("credentials", "journalNumber");

export const getEntriesContext = internalMutation({
  args: {},
  returns: entriesContextValidator,
  handler: async (ctx) => {
    const auth = await requireFinanceReader(ctx);
    const settings = await economicSettingsFor(ctx, auth.organizationId);
    if (!settings) throw new ConvexError("e-conomic er ikke forbundet. En Administrator kan forbinde den under Integrationer.");
    return {
      credentials: await decryptEconomicCredentials(settings, await ensureOrganizationCredentialKey(ctx, auth.organizationId)),
      journalNumber: settings.journalNumber,
    };
  },
});

const journalEntryRowValidator = v.object({
  journalEntryNumber: v.union(v.number(), v.null()), entryType: v.string(), date: v.string(), dueDate: v.union(v.string(), v.null()),
  text: v.string(), voucherNumber: v.union(v.number(), v.null()), accountNumber: v.union(v.number(), v.null()),
  contraAccountNumber: v.union(v.number(), v.null()), supplierName: v.union(v.string(), v.null()),
  customerNumber: v.union(v.number(), v.null()), currency: v.union(v.string(), v.null()), amount: v.number(), amountInBaseCurrency: v.number(),
});

// Draft entries in a journal. Defaults to the journal chosen for Økonomi.
export const listJournalEntries = action({
  args: { journalNumber: v.optional(v.number()) },
  returns: v.object({ journalNumber: v.number(), entries: v.array(journalEntryRowValidator) }),
  handler: async (ctx, args): Promise<{ journalNumber: number; entries: Array<Infer<typeof journalEntryRowValidator>> }> => {
    const context: Infer<typeof entriesContextValidator> = await ctx.runMutation(internal.economicFinance.getEntriesContext, {});
    const journalNumber = args.journalNumber ?? context.journalNumber;
    if (journalNumber === null) throw new ConvexError("Angiv en kassekladde. Der er ikke valgt en kassekladde for Økonomi.");
    if (!Number.isSafeInteger(journalNumber) || journalNumber <= 0 || journalNumber > 2_147_483_647) throw new ConvexError("Kassekladden skal være et positivt heltal");
    return { journalNumber, entries: await listEconomicJournalEntries(context.credentials, journalNumber) };
  },
});

const bookedEntryRowValidator = v.object({
  entryNumber: v.number(), entryType: v.string(), date: v.string(), dueDate: v.union(v.string(), v.null()), text: v.string(),
  voucherNumber: v.union(v.number(), v.null()), accountNumber: v.union(v.number(), v.null()), vatCode: v.union(v.string(), v.null()),
  supplierName: v.union(v.string(), v.null()), customerNumber: v.union(v.number(), v.null()), currency: v.union(v.string(), v.null()),
  amount: v.number(), amountInBaseCurrency: v.number(),
});

const MAX_BOOKED_ENTRY_DAYS = 92;

export const listBookedEntries = action({
  args: { fromDate: v.string(), toDate: v.string() },
  returns: v.array(bookedEntryRowValidator),
  handler: async (ctx, args): Promise<Array<Infer<typeof bookedEntryRowValidator>>> => {
    const days = inclusiveDateRangeDays(args.fromDate, args.toDate);
    if (Number.isNaN(days)) throw new ConvexError("Datoer skal have formatet ÅÅÅÅ-MM-DD");
    if (days < 1 || days > MAX_BOOKED_ENTRY_DAYS) throw new ConvexError(`Perioden skal være mellem 1 og ${MAX_BOOKED_ENTRY_DAYS} dage`);
    const context: Infer<typeof entriesContextValidator> = await ctx.runMutation(internal.economicFinance.getEntriesContext, {});
    return listEconomicBookedEntries(context.credentials, args.fromDate, args.toDate);
  },
});
