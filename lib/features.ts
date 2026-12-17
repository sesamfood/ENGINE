import { sidebarItems, type SidebarItemId } from "./sidebar-navigation";

// Manager is part of the Dashboard feature, not a switch of its own.
// Prepplan is part of Bestilling. Økonomi follows the e-conomic integration.
// Skærme has no sidebar page. Its screens play at their own links.
type SidebarFeatureId = Exclude<
  SidebarItemId,
  "organization" | "manager" | "prepplan" | "finance"
>;
export type FeatureId = SidebarFeatureId | "screens";

export const featureLabels = {
  dashboard: "Dashboard",
  dateLabels: "Datomærkning",
  woltOrders: "Wolt-ordrer",
  ordering: "Bestilling",
  transfers: "Transfer",
  invoices: "Salg",
  expenses: "Udgift",
  goodsReceipts: "Varemodtagelse",
  waste: "Waste",
  foodSafety: "Food safety",
  staffFood: "Staff food",
  count: "Count",
  employees: "Medarbejdere",
  screens: "Skærme",
} satisfies Record<FeatureId, string>;

const featurePaths = {
  dashboard: "/dashboard",
  dateLabels: "/date-labels",
  woltOrders: "/wolt-orders",
  ordering: "/ordering",
  transfers: "/transfers",
  invoices: "/invoices",
  expenses: "/expenses",
  goodsReceipts: "/goods-receipts",
  waste: "/waste",
  foodSafety: "/food-safety",
  staffFood: "/staff-food",
  count: "/count",
  employees: "/employees",
} satisfies Record<SidebarFeatureId, string>;

export function featureForPath(pathname: string): FeatureId | undefined {
  for (const { id } of sidebarItems) {
    if (id === "organization" || id === "finance") continue;
    if (id === "manager") {
      if (pathname.startsWith("/manager/staff-food")) return "staffFood";
      if (pathname.startsWith("/manager/shrinkage")) return "count";
      if (pathname === "/manager" || pathname.startsWith("/manager/")) return "dashboard";
      continue;
    }
    if (id === "prepplan") {
      if (pathname === "/prepplan" || pathname.startsWith("/prepplan/")) return "ordering";
      continue;
    }
    const path = featurePaths[id];
    if (pathname === path || pathname.startsWith(`${path}/`)) return id;
  }
}
