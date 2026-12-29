import { v, type Infer } from "convex/values";
import type { PermissionId } from "../../lib/auth-permissions";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export const featureIds = [
  "dashboard",
  "dateLabels",
  "woltOrders",
  "ordering",
  "recipes",
  "transfers",
  "invoices",
  "expenses",
  "goodsReceipts",
  "waste",
  "foodSafety",
  "staffFood",
  "count",
  "employees",
  "family",
  "hq",
] as const;

export const featureIdValidator = v.union(
  ...featureIds.map((feature) => v.literal(feature)),
);

export type FeatureId = Infer<typeof featureIdValidator>;

// Rows written before a rename hold the old id until migrations.runFoodSafetyRename and
// family/rename:run have run.
export const storedFeatureIdValidator = v.union(
  featureIdValidator,
  v.literal("ownChecks"),
  v.literal("mind"),
);

const renamedFeatures = { ownChecks: "foodSafety", mind: "family" } as const;

export function storedFeatures(features: readonly Infer<typeof storedFeatureIdValidator>[]): FeatureId[] {
  return [...new Set(features.map((feature) => feature === "ownChecks" || feature === "mind" ? renamedFeatures[feature] : feature))];
}

// A missing row means the organization is active and entitled to everything.
// An assigned plan and its purchased add-ons supply the features and integrations.
// Full access grants every feature here and every integration in isIntegrationEntitled.
export async function getEntitlements(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
) {
  const entitlements = await getStoredEntitlements(ctx, organizationId);
  return entitlements?.fullAccess
    ? { ...entitlements, features: [...featureIds] }
    : entitlements;
}

async function getStoredEntitlements(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
) {
  const row = await ctx.db
    .query("organizationEntitlements")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .unique();
  if (!row) return null;
  if (!row.planId) {
    return { ...row, features: storedFeatures(row.features), planName: null };
  }
  const addOnIds = [...new Set(row.addOnIds ?? [])];
  const [plan, ...addOns] = await Promise.all([
    ctx.db.get("plans", row.planId),
    ...addOnIds.map((id) => ctx.db.get("addOns", id)),
  ]);
  if (!plan) {
    return { ...row, features: storedFeatures(row.features), planName: null };
  }
  const allowedAddOnIds = new Set(plan.addOnIds ?? []);
  const sources = [
    plan,
    ...addOns.filter(
      (addOn): addOn is NonNullable<typeof addOn> =>
        addOn !== null && allowedAddOnIds.has(addOn._id),
    ),
  ];
  return {
    ...row,
    features: storedFeatures(sources.flatMap((source) => source.features)),
    integrations: [...new Set(sources.flatMap((source) => source.integrations))],
    planName: plan.name,
  };
}

// How the app shows features and integrations outside the organization's entitlements.
export const unavailableDisplayValidator = v.union(
  v.literal("disabled"),
  v.literal("hidden"),
);

export type UnavailableDisplay = Infer<typeof unavailableDisplayValidator>;

export async function getDefaultUnavailableDisplay(
  ctx: QueryCtx | MutationCtx,
): Promise<UnavailableDisplay> {
  const settings = await ctx.db.query("platformSettings").first();
  return settings?.unavailableDisplay ?? "disabled";
}

export function nonEntitledFeatures(
  entitlements: { features: readonly FeatureId[] } | null,
): FeatureId[] {
  if (!entitlements) return [];
  return featureIds.filter((feature) => !entitlements.features.includes(feature));
}

export async function getOrganizationDisabledFeatures(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
) {
  const settings = await ctx.db
    .query("featureSettings")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .unique();
  return storedFeatures(settings?.disabledFeatures ?? []);
}

export function combineDisabledFeatures(
  organizationDisabled: readonly FeatureId[],
  entitlements: { features: readonly FeatureId[] } | null,
): FeatureId[] {
  return [...new Set([...organizationDisabled, ...nonEntitledFeatures(entitlements)])];
}

// Effective availability: entitled by the platform and not switched off by the organization.
export async function getDisabledFeatures(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  preloadedEntitlements?: { features: readonly FeatureId[] } | null,
): Promise<FeatureId[]> {
  const [disabled, entitlements] = await Promise.all([
    getOrganizationDisabledFeatures(ctx, organizationId),
    preloadedEntitlements !== undefined
      ? Promise.resolve(preloadedEntitlements)
      : getEntitlements(ctx, organizationId),
  ]);
  return combineDisabledFeatures(disabled, entitlements);
}

// Every permission must name its feature, so new permissions force a decision here.
// Administration and settings permissions stay usable while a feature is off, so admins
// can still configure it and switch it back on.
export const permissionFeatures: Record<PermissionId, FeatureId | null> = {
  "dateLabels.print": "dateLabels",
  "ordering.plan": "ordering",
  "ordering.place": "ordering",
  "ordering.export": "ordering",
  "count.register": "count",
  "count.viewStock": "count",
  "count.export": "count",
  "count.shrinkage": "count",
  "count.manage": "count",
  "waste.register": "waste",
  "waste.report": "waste",
  "waste.export": "waste",
  "foodSafety.perform": "foodSafety",
  "foodSafety.correct": "foodSafety",
  "foodSafety.view": "foodSafety",
  "foodSafety.approve": "foodSafety",
  "foodSafety.edit": "foodSafety",
  "foodSafety.export": "foodSafety",
  "foodSafety.clearBacklog": "foodSafety",
  // Prepplan is built from internal orders under Bestilling.
  "prepplan.use": "ordering",
  "recipes.view": "recipes",
  "transfers.view": "transfers",
  "transfers.manage": "transfers",
  "transfers.export": "transfers",
  "invoices.view": "invoices",
  "invoices.manage": "invoices",
  "expenses.create": "expenses",
  "expenses.view": "expenses",
  "expenses.settings": null,
  "goodsReceipts.register": "goodsReceipts",
  "goodsReceipts.approve": "goodsReceipts",
  "goodsReceipts.settings": null,
  "staffFood.register": "staffFood",
  "staffFood.report": "staffFood",
  "staffFood.manage": null,
  "dashboard.view": "dashboard",
  "dashboard.manage": "dashboard",
  "dashboard.share": "dashboard",
  "dashboard.viewSales": "dashboard",
  "dashboard.viewFinancials": "dashboard",
  "dashboard.manageBudgets": "dashboard",
  "dashboard.manageTargets": "dashboard",
  "dashboard.syncData": "dashboard",
  // Sales data also feeds Count, Waste, and Wolt orders.
  "sales.viewAggregate": null,
  "sales.viewDetail": null,
  // Økonomi follows the e-conomic integration switch instead of a feature switch.
  "finance.view": null,
  "finance.editBankBalance": null,
  "finance.settings": null,
  "employees.schedule": "employees",
  "employees.directory": "employees",
  "family.use": "family",
  "family.announce": "family",
  "family.content": "family",
  "family.people": "family",
  "family.contactData": "family",
  "family.payrollData": "family",
  "family.settings": "family",
  "hq.use": "hq",
  "catalog.manage": null,
  "locations.manage": null,
  "count.settings": null,
  "waste.settings": null,
  "foodSafety.manage": null,
  "kiosk.dayTasks.manage": null,
  "screens.manage": null,
  "organization.settings": null,
  "integrations.manage": null,
  "apiKeys.manage": null,
  "members.manage": null,
  "roles.manage": null,
};
