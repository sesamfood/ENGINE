"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { CheckIcon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAccess, useKioskPage, usePermission } from "@/components/app-shell";
import { CardGridSkeleton } from "@/components/page-skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { getUserErrorMessage } from "@/lib/user-errors";
import { useGoodsReceiptContext } from "./goods-receipt-header";
import { ReceiptCard, type Receipt } from "./receipt-card";

function ApproveButton({ receipt }: { receipt: Receipt }) {
  const approve = useMutation(api.receiptApprovals.approve);
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    try {
      await approve({ approvalId: receipt.id });
      toast.success("Varemodtagelsen er godkendt");
    } catch (error) {
      toast.error(
        getUserErrorMessage(error, "Varemodtagelsen kunne ikke godkendes"),
      );
      setPending(false);
    }
  }

  return (
    <Button
      size="lg"
      className="min-h-11 w-full sm:w-auto"
      disabled={pending}
      onClick={() => void submit()}
    >
      {pending ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <CheckIcon data-icon="inline-start" />
      )}
      Godkend
    </Button>
  );
}

export function ReceiptApprovals() {
  const access = useAccess();
  const canApprove = usePermission("goodsReceipts.approve");
  const pageEnabled = useKioskPage("goodsReceipts.register");
  const { locationId } = useGoodsReceiptContext();
  const result = useQuery(
    api.receiptApprovals.listPending,
    canApprove && pageEnabled && locationId ? { locationId } : "skip",
  );

  if (access && (!canApprove || !pageEnabled)) {
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Du har ikke adgang til at godkende varemodtagelser.
        </AlertDescription>
      </Alert>
    );
  }

  if (access && !locationId) {
    return (
      <Empty appearance="outlined" className="min-h-80">
        <EmptyHeader>
          <EmptyTitle>Ingen lokationer tilgængelige</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  if (!result) return <CardGridSkeleton count={3} />;

  if (result.receipts.length === 0) {
    return (
      <Empty appearance="outlined" className="min-h-80">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <PackageCheckIcon />
          </EmptyMedia>
          <EmptyTitle>Intet afventer godkendelse</EmptyTitle>
          <EmptyDescription>
            Modtagne transfers og varemodtagelser til den valgte lokation vises
            her, indtil de er godkendt.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-xl font-semibold tracking-tight">
        Afventer godkendelse
      </h2>
      {result.truncated ? (
        <Alert>
          <AlertTitle>
            Listen viser de ældste {result.receipts.length} varemodtagelser
          </AlertTitle>
          <AlertDescription>Godkend dem for at se resten.</AlertDescription>
        </Alert>
      ) : null}
      {result.receipts.map((receipt) => (
        <ReceiptCard
          key={receipt.id}
          receipt={receipt}
          action={<ApproveButton receipt={receipt} />}
        />
      ))}
    </div>
  );
}
