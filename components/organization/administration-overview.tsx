"use client";

import {
  ArrowRightLeftIcon,
  BookOpenTextIcon,
  Building2Icon,
  CalendarClockIcon,
  ChartNoAxesCombinedIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  BriefcaseBusinessIcon,
  ListChecksIcon,
  ListOrderedIcon,
  MessageSquarePlusIcon,
  MonitorCogIcon,
  MonitorPlayIcon,
  PackageIcon,
  PackageCheckIcon,
  PlugIcon,
  PrinterIcon,
  ReceiptTextIcon,
  ScanTextIcon,
  WalletIcon,
  ShoppingBagIcon,
  ChevronRightIcon,
  SearchIcon,
  ShoppingCartIcon,
  StoreIcon,
  Trash2Icon,
  UsersIcon,
  UtensilsIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useAccess, usePermission } from "@/components/app-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useState } from "react";
import type { PermissionId } from "@/lib/auth-permissions";
import type { FeatureId } from "@/lib/features";
import { OnlinePosSalesAlerts } from "@/integrations/onlinepos/client";

type AdministrationPermission = Extract<
  PermissionId,
  | "apiKeys.manage"
    | "catalog.manage"
    | "count.settings"
    | "count.manage"
    | "dashboard.manage"
    | "dateLabels.print"
    | "expenses.settings"
    | "goodsReceipts.settings"
    | "integrations.manage"
    | "kiosk.dayTasks.manage"
    | "locations.manage"
    | "members.manage"
    | "organization.settings"
    | "foodSafety.manage"
    | "roles.manage"
    | "screens.manage"
    | "staffFood.manage"
    | "waste.settings"
>;

type AdministrationSection = {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
  permissions: AdministrationPermission[];
  feature?: FeatureId;
};

type AdministrationCategory = {
  id: string;
  title: string;
  description: string;
  sections: AdministrationSection[];
};

const categories: AdministrationCategory[] = [
  {
    id: "organisation",
    title: "Organisation",
    description: "Administrér lokationer, brugere og organisationens udtryk.",
    sections: [
      {
        title: "Lokationer",
        description: "Opret og redigér organisationens lokationer.",
        href: "/administration/locations",
        icon: StoreIcon,
        permissions: ["locations.manage"],
      },
      {
        title: "Brugere",
        description: "Invitér brugere, og administrér deres roller.",
        href: "/administration/users",
        icon: UsersIcon,
        permissions: ["members.manage", "roles.manage"],
      },
      {
        title: "Udseende",
        description: "Administrér logoer og organisationens identitet.",
        href: "/administration/appearance",
        icon: Building2Icon,
        permissions: ["organization.settings"],
      },
    ],
  },
  {
    id: "drift",
    title: "Drift",
    description: "Opsæt produkter og reglerne for den daglige drift.",
    sections: [
      {
        title: "Produkter",
        description: "Administrér produkter, kategorier og enheder.",
        href: "/administration/products",
        icon: PackageIcon,
        permissions: ["catalog.manage"],
      },
      {
        title: "Bestilling",
        description: "Vælg, hvilke produkter der kan medtages i bestillinger.",
        href: "/administration/ordering",
        feature: "ordering",
        icon: ShoppingCartIcon,
        permissions: ["organization.settings"],
      },
      {
        title: "Opskrifter",
        description: "Slå Opskrifter til eller fra for organisationen.",
        href: "/administration/recipes",
        feature: "recipes",
        icon: BookOpenTextIcon,
        permissions: ["organization.settings"],
      },
      {
        title: "Transfer",
        description: "Slå Transfer til eller fra for organisationen.",
        href: "/administration/transfers",
        feature: "transfers",
        icon: ArrowRightLeftIcon,
        permissions: ["organization.settings"],
      },
      {
        title: "Salg",
        description: "Slå Salg til eller fra for organisationen.",
        href: "/administration/invoices",
        feature: "invoices",
        icon: ReceiptTextIcon,
        permissions: ["organization.settings"],
      },
      {
        title: "Udgift",
        description: "Vælg e-mailmodtagere og opsæt udgifter.",
        href: "/administration/expenses",
        feature: "expenses",
        icon: WalletIcon,
        permissions: ["expenses.settings", "organization.settings"],
      },
      {
        title: "Wolt-ordrer",
        description: "Slå Wolt-ordrer til eller fra for organisationen.",
        href: "/administration/wolt-orders",
        feature: "woltOrders",
        icon: ShoppingBagIcon,
        permissions: ["organization.settings"],
      },
      {
        title: "Datomærkning",
        description: "Vælg produkter pr. lokation, og opsæt labelprinteren.",
        href: "/administration/date-labels",
        feature: "dateLabels",
        icon: PrinterIcon,
        permissions: ["dateLabels.print", "organization.settings"],
      },
      {
        title: "Count",
        description: "Indstil Count-vinduet, og åbn ekstra Counts.",
        href: "/administration/count",
        feature: "count",
        icon: ClipboardListIcon,
        permissions: ["count.settings", "count.manage", "organization.settings"],
      },
      {
        title: "Varemodtagelse",
        description: "Indstil billeder af følgesedler efter oprindelse.",
        href: "/administration/goods-receipts",
        feature: "goodsReceipts",
        icon: PackageCheckIcon,
        permissions: ["goodsReceipts.settings", "organization.settings"],
      },
      {
        title: "Waste",
        description: "Indstil nulstilling og popularitet for Waste.",
        href: "/administration/waste",
        feature: "waste",
        icon: Trash2Icon,
        permissions: ["waste.settings", "organization.settings"],
      },
      {
        title: "Food safety",
        description: "Opret kontroller, tidsplaner og regler for dokumentation.",
        href: "/administration/food-safety",
        feature: "foodSafety",
        icon: ClipboardCheckIcon,
        permissions: ["foodSafety.manage", "organization.settings"],
      },
      {
        title: "Staff food",
        description: "Indstil vagtlængder, kategorier og tilladte produkter.",
        href: "/administration/staff-food",
        feature: "staffFood",
        icon: UtensilsIcon,
        permissions: ["staffFood.manage", "organization.settings"],
      },
      {
        title: "Medarbejdere",
        description: "Slå medarbejdersider til eller fra, og indstil vagtplanens tidszone.",
        href: "/administration/schedule",
        feature: "employees",
        icon: CalendarClockIcon,
        permissions: ["organization.settings"],
      },
    ],
  },
  {
    id: "app",
    title: "Appopsætning",
    description: "Tilpas kiosk, skærme, navigation og feedback.",
    sections: [
      {
        title: "Kiosk",
        description: "Vælg kiosksider, og administrér lokationsbundne konti.",
        href: "/administration/kiosk",
        icon: MonitorCogIcon,
        permissions: ["organization.settings", "members.manage"],
      },
      {
        title: "Dagsopgaver",
        description: "Opgaver til lukning og åbning på hver lokations kiosk.",
        href: "/administration/day-tasks",
        icon: ListChecksIcon,
        permissions: ["kiosk.dayTasks.manage"],
      },
      {
        title: "Skærme",
        description: "Vis billeder og videoer på skærmene på lokationerne.",
        href: "/administration/screens",
        icon: MonitorPlayIcon,
        permissions: ["screens.manage"],
      },
      {
        title: "Sidemenu",
        description: "Sortér og skjul organisationens menupunkter.",
        href: "/administration/sidebar",
        icon: ListOrderedIcon,
        permissions: ["organization.settings"],
      },
      {
        title: "Feedback",
        description: "Vælg om brugerne kan sende feedback, og hvor den lander.",
        href: "/administration/feedback",
        icon: MessageSquarePlusIcon,
        permissions: ["organization.settings"],
      },
    ],
  },
  {
    id: "data-og-integrationer",
    title: "Data og integrationer",
    description: "Forbind eksterne systemer, målinger og API-adgang.",
    sections: [
      {
        title: "Dashboard",
        description: "Slå Dashboard til eller fra for organisationen.",
        href: "/administration/dashboard",
        feature: "dashboard",
        icon: LayoutDashboardIcon,
        permissions: ["organization.settings"],
      },
      {
        title: "Manager",
        description: "Vælg de målinger, managere kan sætte mål for.",
        href: "/administration/manager",
        feature: "dashboard",
        icon: BriefcaseBusinessIcon,
        permissions: ["dashboard.manage"],
      },
      {
        title: "Integrationer",
        description: "Forbind eksterne systemer, og administrér dataudveksling.",
        href: "/administration/integrations",
        icon: PlugIcon,
        permissions: ["integrations.manage"],
      },
      {
        title: "Målinger",
        description: "Opret og administrér organisationens dashboardmålinger.",
        href: "/administration/metrics",
        icon: ChartNoAxesCombinedIcon,
        permissions: ["dashboard.manage"],
      },
      {
        title: "MCP og API",
        description:
          "Administrér API-nøgler til MCP-opsætning og organisationens REST API.",
        href: "/administration/api",
        icon: KeyRoundIcon,
        permissions: ["apiKeys.manage"],
      },
      {
        title: "Scan kasserapport",
        description: "Test aflæsning af kasserapporter med kameraet på enheden.",
        href: "/administration/receipt-scan",
        icon: ScanTextIcon,
        permissions: ["organization.settings"],
      },
    ],
  },
];

export function AdministrationOverview() {
  const [search, setSearch] = useState("");
  const access = useAccess();
  const canCatalog = usePermission("catalog.manage");
  const canLocations = usePermission("locations.manage");
  const canMembers = usePermission("members.manage");
  const canRoles = usePermission("roles.manage");
  const canApiKeys = usePermission("apiKeys.manage");
  const canOrganizationSettings = usePermission("organization.settings");
  const canCountSettings = usePermission("count.settings");
  const canCountManage = usePermission("count.manage");
  const canWasteSettings = usePermission("waste.settings");
  const canExpenseSettings = usePermission("expenses.settings");
  const canGoodsReceiptSettings = usePermission("goodsReceipts.settings");
  const canFoodSafetyManage = usePermission("foodSafety.manage");
  const canStaffFood = usePermission("staffFood.manage");
  const canDayTasks = usePermission("kiosk.dayTasks.manage");
  const canScreens = usePermission("screens.manage");
  const canIntegrations = usePermission("integrations.manage");
  const canDashboardManage = usePermission("dashboard.manage");
  const canDateLabels = usePermission("dateLabels.print");
  const allowedPermissions: Record<AdministrationPermission, boolean> = {
    "apiKeys.manage": canApiKeys,
    "catalog.manage": canCatalog,
    "count.settings": canCountSettings,
    "count.manage": canCountManage,
    "dashboard.manage": canDashboardManage,
    "dateLabels.print": canDateLabels,
    "expenses.settings": canExpenseSettings,
    "goodsReceipts.settings": canGoodsReceiptSettings,
    "integrations.manage": canIntegrations,
    "kiosk.dayTasks.manage": canDayTasks,
    "locations.manage": canLocations,
    "members.manage": canMembers,
    "organization.settings": canOrganizationSettings,
    "foodSafety.manage": canFoodSafetyManage,
    "roles.manage": canRoles,
    "screens.manage": canScreens,
    "staffFood.manage": canStaffFood,
    "waste.settings": canWasteSettings,
  };

  if (!access) {
    return (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-32 w-full" />
        ))}
      </div>
    );
  }

  if (!Object.values(allowedPermissions).some(Boolean)) {
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Du har ikke adgang til organisationens administration.
        </AlertDescription>
      </Alert>
    );
  }

  const query = search.trim().toLocaleLowerCase("da");
  const availableCategories = categories
    .map((category) => ({
      ...category,
      sections: category.sections.filter((section) =>
        (!query ||
          section.title.toLocaleLowerCase("da").includes(query) ||
          section.description.toLocaleLowerCase("da").includes(query)) &&
        (section.href !== "/administration/wolt-orders" || access.woltEnabled === true) &&
        !(
          access.hideUnavailable &&
          section.feature &&
          access.nonEntitledFeatures.includes(section.feature)
        ) &&
        section.permissions.some((permission) => allowedPermissions[permission]),
      ),
    }))
    .map((category) => ({
      ...category,
      sections: [...category.sections].sort((left, right) =>
        left.title.localeCompare(right.title, "da"),
      ),
    }))
    .filter((category) => category.sections.length > 0);

  return (
    <div className="flex flex-col gap-10 pb-10">
      <OnlinePosSalesAlerts />
      <InputGroup className="h-12 max-w-xl">
        <InputGroupAddon>
          <SearchIcon />
          <span className="sr-only">Søg</span>
        </InputGroupAddon>
        <InputGroupInput
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Søg i administration"
          aria-label="Søg i administration"
          type="search"
        />
      </InputGroup>
      {availableCategories.length === 0 ? (
        <Empty appearance="outlined">
          <EmptyHeader>
            <EmptyTitle>Ingen resultater</EmptyTitle>
            <EmptyDescription>
              Prøv en anden søgning.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {availableCategories.map((category) => (
        <section
          key={category.id}
          aria-labelledby={`administration-${category.id}`}
          className="flex flex-col gap-4"
        >
          <div className="flex max-w-2xl flex-col gap-1">
            <h2
              id={`administration-${category.id}`}
              className="text-xl font-semibold tracking-tight"
            >
              {category.title}
            </h2>
            <p className="text-sm text-muted-foreground">
              {category.description}
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {category.sections.map((section) => {
              const Icon = section.icon;
              if (
                section.feature &&
                access.nonEntitledFeatures.includes(section.feature)
              ) {
                return (
                  <Card
                    key={section.href}
                    size="sm"
                    unavailable
                    aria-disabled="true"
                    className="h-full"
                  >
                    <CardHeader>
                      <CardTitle>
                        <span className="flex items-center gap-2">
                          <Icon aria-hidden="true" className="text-muted-foreground" />
                          {section.title}
                        </span>
                      </CardTitle>
                      <CardDescription>
                        Ikke en del af jeres abonnement.
                      </CardDescription>
                    </CardHeader>
                  </Card>
                );
              }
              const href =
                section.title === "Brugere" && !canMembers && canRoles
                  ? "/administration/users/roles"
                  : section.href;

              return (
                <Link
                  key={section.href}
                  href={href}
                  aria-label={`Åbn ${section.title.toLocaleLowerCase("da")}`}
                  className="group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring"
                >
                  <Card size="sm" appearance="link" className="h-full"
                  >
                    <CardHeader>
                      <CardTitle>
                        <span className="flex items-center gap-2">
                          <Icon aria-hidden="true" className="text-muted-foreground" />
                          {section.title}
                        </span>
                      </CardTitle>
                      <CardDescription>{section.description}</CardDescription>
                      <CardAction>
                        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground" />
                      </CardAction>
                    </CardHeader>
                  </Card>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
