import type { PermissionId } from "./auth-permissions";
import { featureForPath, type FeatureId } from "./features";
import { kioskDestinations } from "./kiosk";
import { mindLimited } from "./mind/release";
import { sidebarItems, type SidebarItemId } from "./sidebar-navigation";

const administrationPermissions: PermissionId[] = [
  "catalog.manage",
  "dateLabels.print",
  "locations.manage",
  "organization.settings",
  "count.settings",
  "count.manage",
  "waste.settings",
  "expenses.settings",
  "goodsReceipts.settings",
  "foodSafety.manage",
  "kiosk.dayTasks.manage",
  "screens.manage",
  "integrations.manage",
  "staffFood.manage",
  "members.manage",
  "roles.manage",
  "apiKeys.manage",
  "dashboard.manage",
];

export function canOpenAdministration(permissions: readonly string[]) {
  return administrationPermissions.some((permission) =>
    permissions.includes(permission),
  );
}

type Route = { href: string; permission: PermissionId };
const routes: Record<SidebarItemId, readonly Route[]> = {
  dateLabels: [{ href: "/date-labels", permission: "dateLabels.print" }],
  dashboard: [{ href: "/dashboard", permission: "dashboard.view" }],
  manager: [
    { href: "/manager/targets", permission: "dashboard.manageTargets" },
    { href: "/manager/staff-food", permission: "staffFood.report" },
    { href: "/manager/shrinkage", permission: "count.shrinkage" },
  ],
  woltOrders: [{ href: "/wolt-orders", permission: "sales.viewDetail" }],
  ordering: [{ href: "/ordering", permission: "ordering.plan" }],
  prepplan: [{ href: "/prepplan", permission: "prepplan.use" }],
  recipes: [{ href: "/recipes", permission: "recipes.view" }],
  transfers: [
    { href: "/transfers", permission: "transfers.manage" },
    { href: "/transfers/history", permission: "transfers.view" },
  ],
  invoices: [
    { href: "/invoices", permission: "invoices.manage" },
    { href: "/invoices/history", permission: "invoices.view" },
  ],
  expenses: [
    { href: "/expenses", permission: "expenses.create" },
    { href: "/expenses/history", permission: "expenses.view" },
  ],
  finance: [{ href: "/finance", permission: "finance.view" }],
  goodsReceipts: [
    { href: "/goods-receipts", permission: "goodsReceipts.register" },
    { href: "/goods-receipts/approvals", permission: "goodsReceipts.approve" },
  ],
  waste: [
    { href: "/waste", permission: "waste.register" },
    { href: "/waste/report", permission: "waste.report" },
  ],
  foodSafety: [
    { href: "/food-safety", permission: "foodSafety.perform" },
    { href: "/food-safety/overview", permission: "foodSafety.view" },
    { href: "/food-safety/documentation", permission: "foodSafety.export" },
  ],
  staffFood: [
    { href: "/staff-food", permission: "staffFood.register" },
    { href: "/staff-food/report", permission: "staffFood.report" },
  ],
  count: [
    { href: "/count", permission: "count.register" },
    { href: "/count/stock", permission: "count.viewStock" },
  ],
  employees: [
    { href: "/employees", permission: "employees.schedule" },
    { href: "/employees/directory", permission: "employees.directory" },
  ],
  mind: [
    mindLimited
      ? { href: "/mind/recipes", permission: "mind.content" }
      : { href: "/mind", permission: "mind.use" },
  ],
  organization: administrationPermissions.map((permission) => ({
    href: "/administration",
    permission,
  })),
};

type KioskNavigation = {
  kioskModeEnabled: boolean;
  settings: { homePage: string | null; enabledPages: string[] } | null;
};

export function kioskHome(
  kiosk: KioskNavigation,
  countLocked: boolean,
  disabledFeatures: readonly FeatureId[] = [],
) {
  if (countLocked && !disabledFeatures.includes("count")) return "/count";
  const destinations = kioskDestinations.filter((destination) => {
    const feature = featureForPath(destination.route);
    return (
      (!feature || !disabledFeatures.includes(feature)) &&
      kiosk.settings?.enabledPages.includes(destination.id)
    );
  });
  return (
    destinations.find(
      (destination) => destination.id === kiosk.settings?.homePage,
    )?.route ??
    destinations[0]?.route ??
    "/profile"
  );
}

export function resolveAppNavigation({
  permissions,
  kiosk,
  countLocked,
  woltEnabled,
  economicEnabled = false,
  disabledFeatures = [],
}: {
  permissions: readonly string[];
  kiosk: KioskNavigation | null;
  countLocked: boolean;
  woltEnabled: boolean;
  economicEnabled?: boolean;
  disabledFeatures?: readonly FeatureId[];
}) {
  const otherFeaturesLocked = countLocked && !disabledFeatures.includes("count");
  return sidebarItems.flatMap((item) => {
    if (item.id === "finance") {
      if (!economicEnabled) return [];
    } else if (item.id !== "organization" && disabledFeatures.includes(item.id === "manager" ? "dashboard" : item.id === "prepplan" ? "ordering" : item.id))
      return [];
    if (item.id === "woltOrders" && !woltEnabled) return [];
    const candidates = routes[item.id];
    if (
      otherFeaturesLocked &&
      !["count", "waste", "organization"].includes(item.id)
    )
      return [];
    if (kiosk?.kioskModeEnabled) {
      if (item.id === "organization") return [];
      if (otherFeaturesLocked)
        return [{ ...item, href: item.id === "count" ? "/count" : "/waste" }];
      const root = candidates[0].href;
      const destination = kioskDestinations.find(
        (page) =>
          (page.route === root || page.route.startsWith(`${root}/`)) &&
          kiosk.settings?.enabledPages.includes(page.id),
      );
      return destination ? [{ ...item, href: destination.route }] : [];
    }
    const route = candidates.find((candidate) =>
      permissions.includes(candidate.permission),
    );
    return route ? [{ ...item, href: route.href }] : [];
  });
}

export function homeDestination(
  navigation: ReturnType<typeof resolveAppNavigation>,
  hiddenItems: readonly SidebarItemId[] = [],
) {
  const order: SidebarItemId[] = [
    "dashboard",
    "manager",
    "dateLabels",
    "woltOrders",
    "transfers",
    "invoices",
    "expenses",
    "finance",
    "goodsReceipts",
    "waste",
    "foodSafety",
    "staffFood",
    "count",
    "employees",
    "ordering",
    "prepplan",
    "recipes",
    "mind",
    "organization",
  ];
  // Hidden pages stay reachable, so they are only the start page as a last resort.
  for (const id of [
    ...order.filter((id) => !hiddenItems.includes(id)),
    ...hiddenItems,
  ]) {
    const item = navigation.find((candidate) => candidate.id === id);
    if (item) return item.href;
  }
  return "/profile";
}
