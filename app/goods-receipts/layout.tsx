import { OrganizationAuthGate } from "@/components/catalog/organization-auth-gate";
import { GoodsReceiptHeader } from "@/components/goods-receipts/goods-receipt-header";
import { GoodsReceiptNavigation } from "@/components/goods-receipts/goods-receipt-navigation";

export default function GoodsReceiptsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6 pb-20">
      <OrganizationAuthGate>
        <GoodsReceiptHeader>
          {children}
          <GoodsReceiptNavigation />
        </GoodsReceiptHeader>
      </OrganizationAuthGate>
    </section>
  );
}
