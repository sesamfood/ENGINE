"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { LayoutGridIcon, PackageMinusIcon, TargetIcon, UtensilsIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { AppBottomBar } from "@/components/app-bottom-bar";
import { usePermission } from "@/components/app-shell";
import { SectionNav } from "@/components/section-nav";
import { api } from "@/convex/_generated/api";

export function ManagerNavigation() {
  const pathname = usePathname();
  const canTargets = usePermission("dashboard.manageTargets");
  const canView = usePermission("dashboard.view");
  const scopeOptions = useQuery(api.dashboard.listScopeOptions, canTargets && canView ? {} : "skip");
  const canStaffFood = usePermission("staffFood.report");
  const canShrinkage = usePermission("count.shrinkage");
  const items = [
    // With one location there is nothing to compare.
    ...(scopeOptions && scopeOptions.locations.length > 1
      ? [{ href: "/manager/overview", label: "Overblik", icon: LayoutGridIcon, active: pathname.startsWith("/manager/overview") }]
      : []),
    ...(canTargets
      ? [{ href: "/manager/targets", label: "Mål", icon: TargetIcon, active: pathname.startsWith("/manager/targets") }]
      : []),
    ...(canStaffFood
      ? [{ href: "/manager/staff-food", label: "Staff food", icon: UtensilsIcon, active: pathname.startsWith("/manager/staff-food") }]
      : []),
    ...(canShrinkage
      ? [{ href: "/manager/shrinkage", label: "Svind", icon: PackageMinusIcon, active: pathname.startsWith("/manager/shrinkage") }]
      : []),
  ];
  if (!items.length) return null;
  return (
    <AppBottomBar>
      <div className="mx-auto flex w-full max-w-(--container-page)">
        <SectionNav label="Manager-sektioner" items={items} />
      </div>
    </AppBottomBar>
  );
}
