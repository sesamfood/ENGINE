import { Suspense } from "react";
import { ManualGoodsReceipt } from "@/components/goods-receipts/manual-goods-receipt";

export default function ManualGoodsReceiptPage() {
  return (
    <Suspense fallback={null}>
      <ManualGoodsReceipt />
    </Suspense>
  );
}
