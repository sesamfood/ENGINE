"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { ClipboardCheckIcon, PackageIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { AppBottomBar } from "@/components/app-bottom-bar";
import { useKioskPage, usePermission } from "@/components/app-shell";
import { SectionNav } from "@/components/section-nav";
import { api } from "@/convex/_generated/api";
import { useGoodsReceiptContext } from "./goods-receipt-header";

const RECEIVE_HREF = "/goods-receipts";
const APPROVE_HREF = "/goods-receipts/approvals";

export function GoodsReceiptNavigation() {
  const pathname = usePathname();
  const canRegister = usePermission("goodsReceipts.register");
  const canApprove = usePermission("goodsReceipts.approve");
  const pageEnabled = useKioskPage("goodsReceipts.register");
  const { locationId } = useGoodsReceiptContext();
  // The forms below these pages have their own bottom bar.
  const visible =
    canRegister &&
    canApprove &&
    pageEnabled &&
    (pathname === RECEIVE_HREF || pathname === APPROVE_HREF);
  const summary = useQuery(
    api.receiptApprovals.getSummary,
    visible ? {} : "skip",
  );
  if (!visible) return null;

  return (
    <AppBottomBar>
      <div className="mx-auto w-full max-w-(--container-page)">
        <SectionNav
          label="Varemodtagelsessektioner"
          items={[
            {
              href: RECEIVE_HREF,
              label: "Modtag",
              icon: PackageIcon,
              active: pathname === RECEIVE_HREF,
            },
            {
              href: APPROVE_HREF,
              label: "Godkend",
              icon: ClipboardCheckIcon,
              active: pathname === APPROVE_HREF,
              badge: summary?.find((row) => row.locationId === locationId)
                ?.count,
              badgeLabel: "afventer godkendelse",
            },
          ]}
        />
      </div>
    </AppBottomBar>
  );
}
