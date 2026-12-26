import { ConvexError, type Infer } from "convex/values";
import type { AccountingData } from "../../lib/cash-forecast";
import { internal } from "../_generated/api";
import type { ActionCtx, QueryCtx } from "../_generated/server";
import type { economicAccountingContextValidator } from "../integrations/economic/accounting";
import { economicSettingsFor } from "../integrations/economic/api";
import { getEconomicAccountingData, listEconomicSuppliers } from "../integrations/economic/lib/api";

// The only place the cash forecast meets an accounting system. Another system plugs in here.
async function requireContext(ctx: ActionCtx, organizationId: string) {
  const context: Infer<typeof economicAccountingContextValidator> | null =
    await ctx.runMutation(internal.integrations.economic.accounting.getContext, { organizationId });
  if (!context) throw new ConvexError("e-conomic er ikke forbundet. En Administrator kan forbinde den under Integrationer.");
  return context;
}

export async function readAccountingData(
  ctx: ActionCtx,
  organizationId: string,
  options: { today: string; billsFrom: string; includeReceivables: boolean },
): Promise<AccountingData> {
  const { credentials, ...accounts } = await requireContext(ctx, organizationId);
  return getEconomicAccountingData(credentials, { ...accounts, ...options });
}

export async function listAccountingSuppliers(ctx: ActionCtx, organizationId: string) {
  return listEconomicSuppliers((await requireContext(ctx, organizationId)).credentials);
}

/** Currency and typed bank balance, or null when no accounting system is connected. */
export async function getAccountingConnection(ctx: QueryCtx, organizationId: string) {
  const settings = await economicSettingsFor(ctx, organizationId);
  return settings && { currency: settings.currency, balance: settings.manualBankBalance ?? null };
}
