"use client";

import { usePathname } from "next/navigation";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useAccess, useKiosk, usePermission } from "@/components/app-shell";
import { OrganizationAuthGate } from "@/components/catalog/organization-auth-gate";
import { RowsSkeleton } from "@/components/page-skeletons";
import { PrepPlan } from "@/components/prepplan/prep-plan";
import { PrepReports } from "@/components/prepplan/prep-reports";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

type View = "prep" | "delivery" | "reports";

const TITLES: Record<View, string> = {
  prep: "Prepplan",
  delivery: "Levering",
  reports: "Rapporter",
};

function PrepPlanContent({ view }: { view: View }) {
  const access = useAccess();
  const kiosk = useKiosk();
  const canUse = usePermission("prepplan.use");
  const allowed = kiosk?.kioskModeEnabled
    ? Boolean(kiosk.settings?.enabledPages.includes("prepplan.view"))
    : canUse;

  if (!access) return <RowsSkeleton />;
  if (!allowed) {
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>Du har ikke adgang til Prepplan.</AlertDescription>
      </Alert>
    );
  }
  return view === "reports" ? <PrepReports /> : <PrepPlan view={view} />;
}

export default function PrepPlanPage() {
  const pathname = usePathname();
  const view: View =
    pathname === "/prepplan/delivery"
      ? "delivery"
      : pathname === "/prepplan/reports"
        ? "reports"
        : "prep";
  return (
    <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6">
      <AppPageHeader>
        <PageTitle>{TITLES[view]}</PageTitle>
      </AppPageHeader>
      <OrganizationAuthGate>
        <PrepPlanContent view={view} />
      </OrganizationAuthGate>
    </section>
  );
}
