import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import { QuantityChangedBadge } from "@/components/quantity-changed-badge";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { api } from "@/convex/_generated/api";
import { dateTimeFormatter as sharedDateTimeFormatter } from "@/lib/date";
import { ReceiptLines } from "./receipt-lines";

export type Receipt = FunctionReturnType<
  typeof api.receiptApprovals.listPending
>["receipts"][number];

const dateTimeFormatter = sharedDateTimeFormatter("da-DK", {
  dateStyle: "medium",
  timeStyle: "short",
});

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="wrap-anywhere whitespace-pre-line">{children}</dd>
    </div>
  );
}

function event(at: number, name: string | null) {
  return `${dateTimeFormatter.format(at)}${name ? ` af ${name}` : ""}`;
}

/** A received Transfer or manual goods receipt with everything registered on it. */
export function ReceiptCard({
  receipt,
  action,
}: {
  receipt: Receipt;
  action?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="wrap-anywhere">
              {receipt.kind === "transfer"
                ? `${receipt.fromName} → ${receipt.toLocationName}`
                : (receipt.fromName ?? "Manuel varemodtagelse")}
            </h3>
            <Badge variant="secondary">
              {receipt.kind === "transfer" ? "Transfer" : "Varemodtagelse"}
            </Badge>
            {receipt.quantityChanged ? <QuantityChangedBadge /> : null}
            {/* The Godkend page lists only pending receipts and passes an action. */}
            {!receipt.approved && !action ? (
              <Badge variant="outline">Afventer godkendelse</Badge>
            ) : null}
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="mb-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {receipt.sentAt !== null ? (
            <Detail label="Sendt">
              {event(receipt.sentAt, receipt.sentByName)}
            </Detail>
          ) : null}
          <Detail label="Modtaget">
            {event(receipt.receivedAt, receipt.receivedByName)}
          </Detail>
          {receipt.approvedAt !== null ? (
            <Detail label="Godkendt">
              {event(receipt.approvedAt, receipt.approvedByName)}
            </Detail>
          ) : null}
          {receipt.sentComment ? (
            <Detail label="Kommentar fra afsender">
              {receipt.sentComment}
            </Detail>
          ) : null}
          {receipt.receiptComment ? (
            <Detail label="Kommentar fra modtager">
              {receipt.receiptComment}
            </Detail>
          ) : null}
        </dl>
        <div className="border-t">
          <ReceiptLines lines={receipt.lines} />
        </div>
      </CardContent>
      {action ? (
        <CardFooter className="justify-end">{action}</CardFooter>
      ) : null}
    </Card>
  );
}
