import { TransferReceipt } from "@/components/goods-receipts/transfer-receipt";

// Rendered once per id, then served as a static page.
export function generateStaticParams() {
  return [];
}

export default async function GoodsReceiptTransferPage({
  params,
}: {
  params: Promise<{ transferId: string }>;
}) {
  const { transferId } = await params;
  return <TransferReceipt transferId={transferId} />;
}
