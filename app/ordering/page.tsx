"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AppBottomBar } from "@/components/app-bottom-bar";
import { SectionNav } from "@/components/section-nav";
import { useAccess, useKioskPage, usePermission } from "@/components/app-shell";
import { OrderingPlanner } from "@/components/ordering/ordering-planner";
import { OrganizationAuthGate } from "@/components/catalog/organization-auth-gate";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { BottomBarSkeleton, FieldSkeleton, LocationHeaderSkeleton, OrderingChoiceSkeleton, TableSkeleton } from "@/components/page-skeletons";
import { HistoryIcon, ShoppingCartIcon } from "lucide-react";

const tabSkeletons = {
  new: (
    <>
      <LocationHeaderSkeleton title="Bestilling" />
      <OrderingChoiceSkeleton />
      <BottomBarSkeleton />
    </>
  ),
  history: (
    <>
      <LocationHeaderSkeleton title="Bestillingshistorik" />
      <div className="flex flex-col gap-5 sm:flex-row">
        <FieldSkeleton className="sm:max-w-60" />
        <FieldSkeleton className="sm:max-w-60" />
      </div>
      <TableSkeleton />
      <BottomBarSkeleton />
    </>
  ),
};

const OrderingHistory = dynamic(
  () =>
    import("@/components/ordering/ordering-history").then(
      (module) => module.OrderingHistory,
    ),
  { loading: () => tabSkeletons.history },
);

function OrderingContent() {
  // Ready before the other tabs are opened.
  useEffect(() => {
    void import("@/components/ordering/ordering-history");
  }, []);

  const pathname = usePathname();
  const access = useAccess();
  const router = useRouter();
  const showNew = usePermission("ordering.plan", "ordering.new");
  const canPlan = usePermission("ordering.plan");
  const historyEnabled = useKioskPage("ordering.history");
  const showHistory = canPlan && historyEnabled;
  const activeTab = pathname === "/ordering/history" ? "history" : "new";
  // A kiosk can order without access to the history, where the planner sends it afterwards.
  const returnToNew = activeTab === "history" && !canPlan && showNew;

  useEffect(() => {
    if (returnToNew) router.replace("/ordering");
  }, [returnToNew, router]);

  if (!access || returnToNew) return tabSkeletons[activeTab];

  if (activeTab === "new" ? !showNew : !canPlan) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Du har ikke adgang til at planlægge eller se bestillinger.
        </AlertDescription>
      </Alert>
    );
  }

  const navItems = [
    ...(showNew
      ? [{ href: "/ordering", label: "Ny bestilling", shortLabel: "Ny", icon: ShoppingCartIcon, active: activeTab === "new" }]
      : []),
    ...(showHistory
      ? [{ href: "/ordering/history", label: "Bestillingshistorik", shortLabel: "Historik", icon: HistoryIcon, active: activeTab === "history" }]
      : []),
  ];
  const navigation = <SectionNav label="Bestillingssektioner" items={navItems} />;
  return activeTab === "new" ? (
    <OrderingPlanner navigation={navigation} />
  ) : (
    <>
      <OrderingHistory />
      <AppBottomBar>
        <div className="mx-auto w-full max-w-(--container-page)">{navigation}</div>
      </AppBottomBar>
    </>
  );
}

export default function OrderingPage() {
  return (
    <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6">
      <OrganizationAuthGate>
        <OrderingContent />
      </OrganizationAuthGate>
    </section>
  );
}
