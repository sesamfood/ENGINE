import { defaultStatements } from "better-auth/plugins/organization/access";
import { createAccessControl } from "better-auth/plugins/access";

const apiKeyActions = ["create", "read", "update", "delete"] as const;

export const organizationAccessControl = createAccessControl({
  ...defaultStatements,
  apiKey: apiKeyActions,
});

// Better Auth still needs to know which built-in roles may call its member
// endpoints. The Convex permission checks are the source of truth for whether
// the current member may actually use those endpoints.
const adminAc = organizationAccessControl.newRole({
  organization: ["update"],
  member: ["create", "update", "delete"],
  invitation: ["create", "cancel"],
  team: ["create", "update", "delete"],
  ac: ["create", "read", "update", "delete"],
  apiKey: apiKeyActions,
});

const managerAc = organizationAccessControl.newRole({
  organization: [],
  member: ["create", "update", "delete"],
  invitation: ["create", "cancel"],
  team: [],
  ac: ["read"],
  apiKey: apiKeyActions,
});

export const organizationRoles = {
  admin: adminAc,
  manager: managerAc,
  member: managerAc,
};

export const systemRoleKeys = ["admin", "manager", "member"] as const;
export type SystemOrganizationRole = (typeof systemRoleKeys)[number];
export type OrganizationRole = string;
export const systemRoleNames: Record<SystemOrganizationRole, string> = {
  admin: "Administrator",
  manager: "Manager",
  member: "Medlem",
};

export const dataGranularities = ["detail", "aggregate", "anonymous"] as const;
export type DataGranularity = (typeof dataGranularities)[number];

export const permissionCatalog = [
  {
    group: "Datomærkning",
    permissions: [
      { id: "dateLabels.print", label: "Printe datoetiketter" },
    ],
  },
  {
    group: "Bestilling",
    permissions: [
      { id: "ordering.plan", label: "Planlægge bestillinger og se produktforbrug" },
      { id: "ordering.place", label: "Afgive bestillinger" },
      { id: "ordering.export", label: "Eksportere bestillinger" },
    ],
  },
  {
    group: "Count",
    permissions: [
      { id: "count.register", label: "Registrere Counts" },
      { id: "count.viewStock", label: "Se lagerbeholdning" },
      { id: "count.export", label: "Eksportere Count-data" },
      { id: "count.shrinkage", label: "Se svind" },
      {
        id: "count.manage",
        label: "Åbne ekstra Counts, tilføje glemte produkter og udligne lager med ingredienser",
      },
    ],
  },
  {
    group: "Waste",
    permissions: [
      { id: "waste.register", label: "Registrere Waste" },
      { id: "waste.report", label: "Se Waste-rapporter" },
      { id: "waste.export", label: "Eksportere Waste" },
    ],
  },
  {
    group: "Food safety",
    permissions: [
      { id: "foodSafety.perform", label: "Udføre kontroller" },
      { id: "foodSafety.correct", label: "Registrere korrigerende handlinger" },
      { id: "foodSafety.view", label: "Se tidligere kontroller" },
      { id: "foodSafety.approve", label: "Godkende kontroller" },
      { id: "foodSafety.edit", label: "Rette indsendte kontroller" },
      { id: "foodSafety.export", label: "Eksportere kontroldokumentation" },
      { id: "foodSafety.clearBacklog", label: "Rydde manglende kontroller fra tidligere dage" },
    ],
  },
  {
    group: "Prepplan",
    permissions: [
      { id: "prepplan.use", label: "Se Prepplan og markere produkter som færdige" },
    ],
  },
  {
    group: "Opskrifter",
    permissions: [{ id: "recipes.view", label: "Se opskrifter" }],
  },
  {
    group: "Transfer",
    permissions: [
      { id: "transfers.view", label: "Se transfers" },
      { id: "transfers.manage", label: "Administrere transfers" },
      { id: "transfers.export", label: "Eksportere transfers" },
    ],
  },
  {
    group: "Salg",
    permissions: [
      { id: "invoices.view", label: "Se registrerede salg" },
      { id: "invoices.manage", label: "Registrere salg" },
    ],
  },
  {
    group: "Udgift",
    permissions: [
      { id: "expenses.create", label: "Registrere udgifter" },
      { id: "expenses.view", label: "Se udgifter" },
      { id: "expenses.settings", label: "Administrere udgiftsindstillinger" },
    ],
  },
  {
    group: "Varemodtagelse",
    permissions: [
      {
        id: "goodsReceipts.register",
        label: "Registrere varemodtagelser",
      },
      {
        id: "goodsReceipts.approve",
        label: "Godkende modtagne transfers og varemodtagelser",
      },
      {
        id: "goodsReceipts.settings",
        label: "Administrere indstillinger for varemodtagelse",
      },
    ],
  },
  {
    group: "Staff food",
    permissions: [
      { id: "staffFood.register", label: "Registrere Staff food" },
      { id: "staffFood.report", label: "Se Staff food-rapporter" },
      { id: "staffFood.manage", label: "Administrere Staff food" },
    ],
  },
  {
    group: "Dashboard",
    permissions: [
      { id: "dashboard.view", label: "Se dashboard" },
      { id: "dashboard.manage", label: "Administrere dashboards" },
      { id: "dashboard.share", label: "Dele dashboard" },
      { id: "dashboard.viewSales", label: "Se salgstal" },
      { id: "dashboard.viewFinancials", label: "Se månedsrapport og lønestimater" },
      { id: "dashboard.manageBudgets", label: "Redigere månedsbudgetter" },
      { id: "dashboard.manageTargets", label: "Redigere lokationsmål" },
      { id: "dashboard.syncData", label: "Opdatere dashboarddata fra integrationer" },
      { id: "sales.viewAggregate", label: "Se aggregerede salgstal" },
      { id: "sales.viewDetail", label: "Se detaljerede salgstal" },
    ],
  },
  {
    group: "Økonomi",
    permissions: [
      { id: "finance.view", label: "Se Økonomi" },
      { id: "finance.editBankBalance", label: "Redigere banksaldo" },
      { id: "finance.settings", label: "Administrere likviditetsindstillinger" },
    ],
  },
  {
    group: "Medarbejdere",
    permissions: [
      { id: "employees.schedule", label: "Se vagtplan" },
      { id: "employees.directory", label: "Se medarbejderkartotek" },
    ],
  },
  {
    group: "SESAM FAMILY",
    permissions: [
      { id: "family.use", label: "Bruge SESAM FAMILY" },
      { id: "family.announce", label: "Skrive nyheder" },
      { id: "family.content", label: "Redigere onboardingplaner, lektioner, kurser og opskrifter" },
      { id: "family.people", label: "Invitere medarbejdere og følge deres onboarding" },
      {
        id: "family.contactData",
        label: "Se telefon, nærmeste pårørende og værge",
      },
      {
        id: "family.payrollData",
        label: "Se CPR-nummer, adresse, skattekort og bankkonto",
      },
      {
        id: "family.settings",
        label: "Administrere databeskyttelse og slette medarbejderdata",
      },
    ],
  },
  {
    group: "SESAM HQ",
    permissions: [{ id: "hq.use", label: "Bruge SESAM HQ" }],
  },
  {
    group: "Administration",
    permissions: [
      { id: "catalog.manage", label: "Administrere katalog" },
      { id: "locations.manage", label: "Administrere lokationer" },
      { id: "count.settings", label: "Administrere Count-indstillinger" },
      { id: "waste.settings", label: "Administrere Waste-indstillinger" },
      { id: "foodSafety.manage", label: "Administrere kontroller" },
      { id: "kiosk.dayTasks.manage", label: "Administrere dagsopgaver" },
      { id: "screens.manage", label: "Administrere skærme" },
      {
        id: "organization.settings",
        label: "Administrere organisationsindstillinger",
      },
      { id: "integrations.manage", label: "Administrere integrationer" },
      { id: "apiKeys.manage", label: "Administrere API-nøgler" },
    ],
  },
  {
    group: "Brugere",
    permissions: [
      { id: "members.manage", label: "Administrere brugere" },
      { id: "roles.manage", label: "Administrere roller og adgang" },
    ],
  },
] as const;

export type PermissionId =
  (typeof permissionCatalog)[number]["permissions"][number]["id"];

export const permissionIds = permissionCatalog.flatMap((group) =>
  group.permissions.map((permission) => permission.id),
) as PermissionId[];

const permissionIdSet = new Set<string>(permissionIds);

export const defaultRolePermissions: Record<
  SystemOrganizationRole,
  readonly PermissionId[]
> = {
  admin: permissionIds,
  manager: permissionIds.filter(
    (id) =>
      !id.endsWith(".settings") &&
      !id.startsWith("finance.") &&
      !id.startsWith("hq.") &&
      id !== "family.content" &&
      id !== "family.payrollData" &&
      id !== "integrations.manage" &&
      id !== "apiKeys.manage" &&
      id !== "locations.manage" &&
      id !== "screens.manage" &&
      id !== "members.manage" &&
      id !== "roles.manage" &&
      id !== "staffFood.manage" &&
      id !== "dashboard.share" &&
      id !== "dashboard.manage" &&
      id !== "dashboard.viewFinancials" &&
      id !== "dashboard.manageBudgets" &&
      id !== "dashboard.syncData" &&
      id !== "sales.viewAggregate" &&
      id !== "sales.viewDetail",
  ),
  member: [
    "count.register",
    "count.viewStock",
    "waste.register",
    "goodsReceipts.register",
    "foodSafety.perform",
    "staffFood.register",
    "employees.schedule",
    "employees.directory",
    "recipes.view",
    "family.use",
  ],
};

/**
 * SESAM FAMILY permissions were called mind.* until family/rename:run renames them. Dropping
 * them instead would leave staff without permissions, and that counts as access to ENGINE.
 */
export function currentPermissionId(id: string) {
  return id.replace(/^mind\./, "family.");
}

export function permissionsForRole(
  role: string,
  configured?: readonly string[],
): readonly string[] {
  // Saved roles can still hold permissions that have since been removed.
  return (
    configured?.map(currentPermissionId).filter(isPermissionId) ?? defaultRolePermissions[role as SystemOrganizationRole] ?? []
  );
}

/**
 * People with access to SESAM FAMILY or SESAM HQ and nothing else. They must never reach
 * ENGINE. A role without permissions is not one of them, because shared kiosk accounts can
 * have that.
 */
export function isOutsideEngine(permissions: Iterable<string>) {
  const ids = [...permissions];
  return ids.length > 0 && ids.every((id) => id.startsWith("family.") || id.startsWith("hq."));
}

export function isPermissionId(value: string): value is PermissionId {
  return permissionIdSet.has(value);
}

// Integration managers keep sync access, so saved custom roles do not lose it.
export function canSyncDashboardData(
  permissions: ReadonlySet<string> | readonly string[] | undefined,
) {
  return (
    hasPermission(null, permissions, "dashboard.syncData") ||
    hasPermission(null, permissions, "integrations.manage")
  );
}

export function hasPermission(
  _role: string | null | undefined,
  permissions: ReadonlySet<string> | readonly string[] | undefined,
  permission: PermissionId | string,
) {
  if (!permissions) return false;
  return "has" in permissions
    ? permissions.has(permission)
    : permissions.includes(permission);
}
