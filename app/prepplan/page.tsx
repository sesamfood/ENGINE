"use client";

import { usePathname } from "next/navigation";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useAccess, useKiosk, usePermission } from "@/components/app-shell";
import { OrganizationAuthGate } from "@/components/catalog/organization-auth-gate";
import { RowsSkeleton } from "@/components/page-skeletons";
import { PrepPlan } from "@/components/prepplan/prep-plan";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

function PrepPlanContent({ view }: { view: "prep" | "delivery" }) {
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
  return <PrepPlan view={view} />;
}

export default function PrepPlanPage() {
  const view =
    usePathname() === "/prepplan/delivery" ? "delivery" : "prep";
  return (
    <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6">
      <AppPageHeader>
        <PageTitle>{view === "delivery" ? "Levering" : "Prepplan"}</PageTitle>
      </AppPageHeader>
      <OrganizationAuthGate>
        <PrepPlanContent view={view} />
      </OrganizationAuthGate>
    </section>
  );
}
