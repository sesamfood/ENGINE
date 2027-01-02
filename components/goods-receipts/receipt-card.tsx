import type { FunctionReturnType } from "convex/server";
import { ChevronDownIcon } from "lucide-react";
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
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
  traceability = false,
}: {
  receipt: Receipt;
  action?: ReactNode;
  /** Sporbarhed: starts closed and always shows both temperatures. */
  traceability?: boolean;
}) {
  const title = (
    <span className="flex flex-wrap items-center gap-2">
      <span className="wrap-anywhere">
        {receipt.kind === "transfer"
          ? `${receipt.fromName} → ${receipt.toLocationName}`
          : (receipt.fromName ?? "Manuel varemodtagelse")}
      </span>
      <Badge variant="secondary">
        {receipt.kind === "transfer" ? "Transfer" : "Varemodtagelse"}
      </Badge>
      {receipt.quantityChanged ? <QuantityChangedBadge /> : null}
      {/* The Godkend page lists only pending receipts and passes an action. */}
      {!receipt.approved && !action ? (
        <Badge variant="outline">Afventer godkendelse</Badge>
      ) : null}
    </span>
  );
  const details = (
    <>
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
          <Detail label="Kommentar fra afsender">{receipt.sentComment}</Detail>
        ) : null}
        {receipt.receiptComment ? (
          <Detail label="Kommentar fra modtager">
            {receipt.receiptComment}
          </Detail>
        ) : null}
      </dl>
      <div className="border-t">
        <ReceiptLines lines={receipt.lines} showTemperatures={traceability} />
      </div>
    </>
  );

  if (traceability) {
    return (
      <Collapsible render={<Card appearance="product" />}>
        <CardTitle>
          <h3>
            <CollapsibleTrigger appearance="card">
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                {title}
                <span className="text-sm font-normal text-muted-foreground">
                  Modtaget {dateTimeFormatter.format(receipt.receivedAt)}
                </span>
              </span>
              <ChevronDownIcon
                aria-hidden="true"
                className="size-5 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180"
              />
            </CollapsibleTrigger>
          </h3>
        </CardTitle>
        <CollapsibleContent appearance="card">
          <CardContent>{details}</CardContent>
        </CollapsibleContent>
      </Collapsible>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{title}</h3>
        </CardTitle>
      </CardHeader>
      <CardContent>{details}</CardContent>
      {action ? (
        <CardFooter className="justify-end">{action}</CardFooter>
      ) : null}
    </Card>
  );
}
