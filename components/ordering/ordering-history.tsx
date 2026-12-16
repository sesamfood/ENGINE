"use client";

import { useConvex, useMutation } from "convex/react";
import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  BanIcon,
  DownloadIcon,
  ExternalLinkIcon,
  HistoryIcon,
  PencilIcon,
  RotateCcwIcon,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useLocationAccess, usePermission } from "@/components/app-shell";
import { ReceiptLines } from "@/components/goods-receipts/receipt-lines";
import { QuantityChangedBadge } from "@/components/quantity-changed-badge";
import { LocationField } from "@/components/location-field";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TableSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/convex/_generated/api";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { authClient } from "@/lib/auth-client";
import { dateKey, DEFAULT_TIME_ZONE, inclusiveDateRangeDays } from "@/lib/date";
import { downloadCsv } from "@/lib/download-csv";
import { formatExpenseAmount } from "@/lib/expenses";
import { selectedLocationId } from "@/lib/location-preference";
import { downloadOrderCsv } from "@/lib/ordering-csv";
import { setOrderingLocation, useOrderingLocation } from "@/lib/ordering-prefs";
import { getUserErrorMessage } from "@/lib/user-errors";
import { useActiveOrganization } from "@/lib/active-organization";

const PAGE_SIZE = 25;
const dateFormatter = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "short",
  timeZone: "UTC",
});
const timestampFormatter = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: DEFAULT_TIME_ZONE,
});
const numberFormatter = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 6,
});

type PeriodExport = {
  filename: string;
  rows: string[][];
  orderCount: number;
};

function formatPeriod(fromDate: string, toDate: string) {
  return `${dateFormatter.format(new Date(`${fromDate}T00:00:00Z`))} til ${dateFormatter.format(new Date(`${toDate}T00:00:00Z`))}`;
}

function OrderDetails({
  orderId,
  quantityChanged,
}: {
  orderId: Id<"orders">;
  quantityChanged: boolean;
}) {
  const order = useQuery(api.ordering.getHistory, { orderId });
  const convex = useConvex();
  const canExport = usePermission("ordering.export");
  const canPlace = usePermission("ordering.place");
  const cancelOrder = useMutation(api.ordering.cancelInternalOrder);
  const reopenOrder = useMutation(api.ordering.reopenInternalOrder);
  const [exporting, setExporting] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reopening, setReopening] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function cancel() {
    if (cancelling) return;
    setCancelling(true);
    try {
      await cancelOrder({ orderId });
      toast.success("Bestillingen er annulleret");
      if (mounted.current) setConfirmCancel(false);
    } catch (error) {
      toast.error(
        getUserErrorMessage(error, "Bestillingen kunne ikke annulleres"),
      );
    } finally {
      if (mounted.current) setCancelling(false);
    }
  }

  async function reopen() {
    if (reopening) return;
    setReopening(true);
    try {
      await reopenOrder({ orderId });
      toast.success("Bestillingen er genåbnet");
    } catch (error) {
      toast.error(
        getUserErrorMessage(error, "Bestillingen kunne ikke genåbnes"),
      );
    } finally {
      if (mounted.current) setReopening(false);
    }
  }

  async function exportOrder() {
    if (exporting || !canExport) return;
    setExporting(true);
    try {
      const result = await convex.query(api.ordering.exportHistory, { orderId });
      if (!mounted.current) return;
      downloadOrderCsv(result);
      toast.success("Bestillingen er eksporteret som CSV");
    } catch (error) {
      if (mounted.current)
        toast.error(
          getUserErrorMessage(error, "Bestillingen kunne ikke eksporteres"),
        );
    } finally {
      if (mounted.current) setExporting(false);
    }
  }

  if (order === undefined) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Bestilling</DialogTitle>
          <DialogDescription>Henter bestillingen…</DialogDescription>
        </DialogHeader>
        <Skeleton className="h-64 w-full" />
        <DialogFooter showCloseButton />
      </>
    );
  }

  if (!order) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Bestilling ikke fundet</DialogTitle>
          <DialogDescription>
            Bestillingen findes ikke, eller du har ikke adgang til den.
          </DialogDescription>
        </DialogHeader>
        <div />
        <DialogFooter showCloseButton />
      </>
    );
  }

  const isSupermarket = order.orderType === "supermarket";
  const currency = order.currency ?? "DKK";
  const hasLinePrices = order.rows.some(
    (row) => row.linePriceMinor !== undefined,
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <span className="mr-8 flex flex-wrap items-center gap-2">
            {isSupermarket ? "Supermarkedsindkøb" : "Bestilling"} fra{" "}
            {timestampFormatter.format(order.createdAt)}
            {quantityChanged ? <QuantityChangedBadge /> : null}
          </span>
        </DialogTitle>
        <DialogDescription>{order.locationName}</DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          {isSupermarket ? (
            <>
              <div>
                <dt className="text-muted-foreground">Indkøbsdato</dt>
                <dd>
                  {dateFormatter.format(
                    new Date(`${order.purchasedAt ?? order.fromDate}T00:00:00Z`),
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Registreret af</dt>
                <dd>{order.createdByName}</dd>
              </div>
              {order.storeName ? (
                <div>
                  <dt className="text-muted-foreground">Butik</dt>
                  <dd>{order.storeName}</dd>
                </div>
              ) : null}
              {order.totalPriceMinor !== undefined ? (
                <div>
                  <dt className="text-muted-foreground">Samlet pris</dt>
                  <dd>
                    {formatExpenseAmount(order.totalPriceMinor, currency)}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt className="text-muted-foreground">Produkter</dt>
                <dd>{numberFormatter.format(order.itemCount)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Lagerbeholdning</dt>
                <dd>
                  {order.addedToStock
                    ? "Tilføjet til lagerbeholdning"
                    : "Ikke tilføjet til lagerbeholdning"}
                </dd>
              </div>
            </>
          ) : (
            <>
              <div>
                <dt className="text-muted-foreground">Dækker perioden</dt>
                <dd>{formatPeriod(order.fromDate, order.toDate)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Afgivet af</dt>
                <dd>{order.createdByName}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Buffer</dt>
                <dd>{numberFormatter.format(order.bufferPercent)} %</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Produkter</dt>
                <dd>{numberFormatter.format(order.itemCount)}</dd>
              </div>
              {order.supplierName ? (
                <div>
                  <dt className="text-muted-foreground">Leverandør</dt>
                  <dd>{order.supplierName}</dd>
                </div>
              ) : null}
            </>
          )}
          {order.fulfillmentStatus ? (
            <div>
              <dt className="text-muted-foreground">Intern bestilling</dt>
              <dd>
                {order.fulfillmentStatus === "open"
                  ? "Afventer transfer"
                  : order.fulfillmentStatus === "cancelled"
                    ? "Annulleret"
                    : "Transfer oprettet"}
              </dd>
            </div>
          ) : null}
          {order.delivery?.received ? (
            <div>
              <dt className="text-muted-foreground">Varemodtagelse</dt>
              <dd>
                {order.delivery.approvalStatus === "approved"
                  ? "Modtaget og godkendt"
                  : order.delivery.approvalStatus === "pending"
                    ? "Modtaget, afventer godkendelse"
                    : "Modtaget"}
              </dd>
            </div>
          ) : null}
          {order.comment ? (
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Kommentar</dt>
              <dd className="wrap-anywhere whitespace-pre-line">
                {order.comment}
              </dd>
            </div>
          ) : null}
          {order.email ? (
            <div>
              <dt className="text-muted-foreground">E-mail</dt>
              <dd className={order.email.status === "failed" ? "text-destructive" : undefined}>
                {order.email.status === "sent"
                  ? `Sendt til ${order.email.to}`
                  : order.email.status === "pending"
                    ? `Sendes til ${order.email.to}`
                    : `Kunne ikke sendes til ${order.email.to}${order.email.failureMessage ? `: ${order.email.failureMessage}` : ""}`}
              </dd>
            </div>
          ) : null}
          {order.supplierOrder ? (
            <div>
              <dt className="text-muted-foreground">Sendt til leverandør</dt>
              <dd className={order.supplierOrder.status === "failed" ? "text-destructive" : undefined}>
                {order.supplierOrder.status === "sent"
                  ? `Modtaget af ${order.supplierName}`
                  : order.supplierOrder.status === "pending"
                    ? `Sendes til ${order.supplierName}`
                    : `Kunne ikke sendes til ${order.supplierName}${order.supplierOrder.failureMessage ? `: ${order.supplierOrder.failureMessage}` : ""}`}
              </dd>
            </div>
          ) : null}
          {order.supplierOrder?.deliveryDate ? (
            <div>
              <dt className="text-muted-foreground">Leveringsdato</dt>
              <dd>
                {dateFormatter.format(
                  new Date(`${order.supplierOrder.deliveryDate}T00:00:00Z`),
                )}
              </dd>
            </div>
          ) : null}
          {order.supplierOrder?.orderNumbers?.length ? (
            <div>
              <dt className="text-muted-foreground">
                {order.supplierOrder.orderNumbers.length > 1
                  ? "Ordrenumre hos leverandør"
                  : "Ordrenummer hos leverandør"}
              </dt>
              <dd>{order.supplierOrder.orderNumbers.join(", ")}</dd>
            </div>
          ) : null}
        </dl>
        {order.receiptUrl ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-muted-foreground">Kvittering</span>
              <Button
                variant="outline"
                size="sm"
                render={
                  <a
                    href={order.receiptUrl}
                    target="_blank"
                    rel="noreferrer"
                  />
                }
                nativeButton={false}
              >
                <ExternalLinkIcon data-icon="inline-start" />
                Åbn billede
              </Button>
            </div>
            <div className="overflow-hidden rounded-lg border bg-muted">
              <Image
                src={order.receiptUrl}
                alt="Kvittering for supermarkedsindkøb"
                width={800}
                height={600}
                sizes="(max-width: 640px) 100vw, 624px"
                className="max-h-72 w-full object-contain"
              />
            </div>
          </div>
        ) : null}
        {order.delivery?.quantityChanged ? (
          <section className="flex flex-col gap-1">
            <h3 className="text-sm font-medium text-destructive">
              Ændrede mængder
            </h3>
            <ReceiptLines
              lines={order.delivery.lines.filter(
                (line) => line.quantityChanged,
              )}
            />
          </section>
        ) : null}
        <div className="shrink-0 overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Produkt</TableHead>
                <TableHead className="text-right">Mængde</TableHead>
                <TableHead>Enhed</TableHead>
                {hasLinePrices ? (
                  <TableHead className="text-right">Pris</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {order.rows.map((row) => (
                <TableRow
                  key={`${row.productId ?? row.supplierProductNumber}:${row.unitName}`}
                >
                  <TableCell
                    appearance="label"
                    className="whitespace-normal break-words"
                  >
                    {row.productName}
                    {row.supplierProductNumber ? (
                      <div className="text-xs font-normal text-muted-foreground">
                        Varenummer {row.supplierProductNumber}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell appearance="numeric" className="text-right">
                    {numberFormatter.format(row.quantity)}
                  </TableCell>
                  <TableCell>{row.unitName}</TableCell>
                  {hasLinePrices ? (
                    <TableCell appearance="numeric" className="text-right">
                      {row.linePriceMinor !== undefined
                        ? formatExpenseAmount(row.linePriceMinor, currency)
                        : "–"}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
      <DialogFooter showCloseButton>
        {canPlace && order.fulfillmentStatus === "open" ? (
          <Popover
            open={confirmCancel}
            onOpenChange={(open) => {
              if (!cancelling) setConfirmCancel(open);
            }}
          >
            <PopoverTrigger render={<Button variant="destructive" />}>
              <BanIcon data-icon="inline-start" />
              Annullér bestilling
            </PopoverTrigger>
            <PopoverContent side="top">
              <PopoverHeader>
                <PopoverTitle>Annullér bestillingen?</PopoverTitle>
              </PopoverHeader>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  disabled={cancelling}
                  onClick={() => setConfirmCancel(false)}
                >
                  Behold
                </Button>
                <Button
                  variant="destructive"
                  disabled={cancelling}
                  onClick={() => void cancel()}
                >
                  {cancelling ? <Spinner data-icon="inline-start" /> : null}
                  Annullér bestilling
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        ) : null}
        {canPlace && order.fulfillmentStatus === "cancelled" ? (
          <Button
            variant="outline"
            disabled={reopening}
            onClick={() => void reopen()}
          >
            {reopening ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <RotateCcwIcon data-icon="inline-start" />
            )}
            Genåbn bestilling
          </Button>
        ) : null}
        {canPlace && order.fulfillmentStatus === "open" ? (
          <Button
            variant="outline"
            render={<Link href={`/ordering?order=${order._id}`} />}
            nativeButton={false}
          >
            <PencilIcon data-icon="inline-start" />
            Redigér
          </Button>
        ) : null}
        {canExport ? (
          <Button disabled={exporting} onClick={() => void exportOrder()}>
            {exporting ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <DownloadIcon data-icon="inline-start" />
            )}
            Eksportér CSV
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}

function FulfillmentBadge({
  status,
  orderType,
}: {
  status: Doc<"orders">["fulfillmentStatus"];
  orderType?: Doc<"orders">["orderType"];
}) {
  if (orderType === "supermarket") {
    return <Badge variant="secondary">Supermarked</Badge>;
  }
  if (status === "open") return <Badge variant="outline">Afventer transfer</Badge>;
  if (status === "cancelled") return <Badge variant="destructive">Annulleret</Badge>;
  if (status === "transferred") return <Badge variant="success">Transfer oprettet</Badge>;
  return null;
}

function HistoryList({
  locationId,
  fromDate,
  toDate,
}: {
  locationId: Id<"locations">;
  fromDate: string;
  toDate: string;
}) {
  const [selectedOrderId, setSelectedOrderId] =
    useState<Id<"orders"> | null>(null);
  const { results, status, loadMore } = usePaginatedQuery(
    api.ordering.listHistory,
    { locationId, range: { fromDate, toDate } },
    { initialNumItems: PAGE_SIZE },
  );

  return (
    <div className="flex flex-col gap-5">
      {status === "LoadingFirstPage" ? (
        <TableSkeleton />
      ) : results.length === 0 ? (
        <Empty appearance="outlined" className="min-h-72">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HistoryIcon />
            </EmptyMedia>
            <EmptyTitle>Ingen bestillinger i perioden</EmptyTitle>
            <EmptyDescription>
              Vælg en anden periode, eller afgiv en ny bestilling.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-xl border lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Afgivet</TableHead>
                  <TableHead>Dækker perioden</TableHead>
                  <TableHead>Afgivet af</TableHead>
                  <TableHead>Leverandør</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Produkter</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((order) => (
                  <TableRow
                    key={order._id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Åbn bestilling fra ${timestampFormatter.format(order.createdAt)}${order.quantityChanged ? " med ændret antal" : ""}`}
                    aria-haspopup="dialog"
                    appearance="selectable"
                    className="h-14 cursor-pointer"
                    onClick={() => setSelectedOrderId(order._id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedOrderId(order._id);
                      }
                    }}
                  >
                    <TableCell>
                      <span className="flex flex-wrap items-center gap-2">
                        {timestampFormatter.format(order.createdAt)}
                        {order.quantityChanged ? <QuantityChangedBadge /> : null}
                      </span>
                    </TableCell>
                    <TableCell>
                      {order.orderType === "supermarket"
                        ? dateFormatter.format(
                            new Date(
                              `${order.purchasedAt ?? order.fromDate}T00:00:00Z`,
                            ),
                          )
                        : formatPeriod(order.fromDate, order.toDate)}
                    </TableCell>
                    <TableCell className="max-w-60 whitespace-normal break-words">
                      {order.createdByName}
                    </TableCell>
                    <TableCell className="max-w-60 whitespace-normal break-words">
                      <div>
                        {order.supplierName ?? "Ingen"}
                        {order.fulfillingLocationId ? " (intern)" : ""}
                      </div>
                      {order.totalPriceMinor !== undefined ? (
                        <div className="text-xs text-muted-foreground">
                          {formatExpenseAmount(
                            order.totalPriceMinor,
                            order.currency ?? "DKK",
                          )}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <FulfillmentBadge
                        status={order.fulfillmentStatus}
                        orderType={order.orderType}
                      />
                    </TableCell>
                    <TableCell appearance="numeric" className="text-right">
                      {numberFormatter.format(order.itemCount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="flex flex-col gap-3 lg:hidden">
            {results.map((order) => (
              <li key={order._id}>
                <Card
                  role="button"
                  tabIndex={0}
                  aria-label={`Åbn bestilling fra ${timestampFormatter.format(order.createdAt)}${order.quantityChanged ? " med ændret antal" : ""}`}
                  aria-haspopup="dialog"
                  appearance="menu"
                  className="cursor-pointer"
                  onClick={() => setSelectedOrderId(order._id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setSelectedOrderId(order._id);
                    }
                  }}
                >
                  <CardHeader>
                    <CardTitle>
                      <span className="flex flex-wrap items-center gap-2">
                        {timestampFormatter.format(order.createdAt)}
                        {order.quantityChanged ? <QuantityChangedBadge /> : null}
                      </span>
                    </CardTitle>
                    {order.fulfillmentStatus ||
                    order.orderType === "supermarket" ? (
                      <CardAction>
                        <FulfillmentBadge
                          status={order.fulfillmentStatus}
                          orderType={order.orderType}
                        />
                      </CardAction>
                    ) : null}
                    <CardDescription>
                      {order.orderType === "supermarket"
                        ? `Indkøbsdato ${dateFormatter.format(
                            new Date(
                              `${order.purchasedAt ?? order.fromDate}T00:00:00Z`,
                            ),
                          )}`
                        : `Dækker ${formatPeriod(order.fromDate, order.toDate)}`}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-col gap-1">
                      <p>
                        {numberFormatter.format(order.itemCount)} produkter
                        {order.supplierName ? ` · ${order.supplierName}` : ""}
                        {order.totalPriceMinor !== undefined
                          ? ` · ${formatExpenseAmount(
                              order.totalPriceMinor,
                              order.currency ?? "DKK",
                            )}`
                          : ""}
                      </p>
                      <p className="break-words text-muted-foreground">
                        Afgivet af {order.createdByName}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            className="min-h-11"
            disabled={status === "LoadingMore"}
            onClick={() => loadMore(PAGE_SIZE)}
          >
            {status === "LoadingMore" ? (
              <Spinner data-icon="inline-start" />
            ) : null}
            Vis flere bestillinger
          </Button>
        </div>
      ) : null}
      <Dialog
        open={selectedOrderId !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedOrderId(null);
        }}
      >
        <DialogContent className="max-h-(--spacing-dialog-dynamic) grid-rows-(--grid-rows-panel) sm:max-w-2xl">
          {selectedOrderId ? (
            <OrderDetails
              key={selectedOrderId}
              orderId={selectedOrderId}
              quantityChanged={results.some(
                (order) =>
                  order._id === selectedOrderId && order.quantityChanged,
              )}
            />
          ) : (
            <DialogHeader>
              <DialogTitle>Bestilling</DialogTitle>
            </DialogHeader>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function History({ organizationId }: { organizationId: string }) {
  const { locations, isLocked, lockedId, lockedName } = useLocationAccess();
  const convex = useConvex();
  const canExport = usePermission("ordering.export");
  const [exporting, setExporting] = useState(false);
  const [pendingExport, setPendingExport] = useState<PeriodExport | null>(null);
  const exportBusy = exporting || pendingExport !== null;
  const exportInFlight = useRef(false);
  const mounted = useRef(true);
  const [fromDate, setFromDate] = useState(
    () => `${dateKey(Date.now(), DEFAULT_TIME_ZONE).slice(0, 8)}01`,
  );
  const [toDate, setToDate] = useState(
    () => dateKey(Date.now(), DEFAULT_TIME_ZONE),
  );
  const rangeDays = inclusiveDateRangeDays(fromDate, toDate);
  const rangeError = !Number.isFinite(rangeDays)
    ? "Vælg både fra- og til-dato"
    : rangeDays < 1
      ? "Fra-dato skal være før eller samme dag som til-dato"
      : null;
  const storedLocationId = useOrderingLocation(organizationId);
  const locationId = selectedLocationId({
    locations,
    storedId: storedLocationId,
    lockedId,
    isLocked,
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function downloadPeriodExport(data: PeriodExport) {
    if (!canExport) return;
    try {
      downloadCsv(
        data.filename,
        [
          "Bestilling-id",
          "Afgivet",
          "Afgivet af",
          "Lokation",
          "Leverandør",
          "Fra dato",
          "Til dato",
          "Produkt-id",
          "Varenummer",
          "Produkt",
          "Mængde",
          "Enhed",
        ],
        data.rows,
      );
      setPendingExport(null);
      toast.success("Bestillingerne er eksporteret som CSV");
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Perioden kunne ikke eksporteres"));
    }
  }

  async function exportPeriod() {
    if (
      !canExport ||
      !locationId ||
      rangeError ||
      exportInFlight.current ||
      pendingExport
    ) return;
    exportInFlight.current = true;
    setExporting(true);
    try {
      const rows: string[][] = [];
      let orderCount = 0;
      let cursor: string | null = null;
      let isDone = false;

      while (!isDone) {
        const result: FunctionReturnType<typeof api.ordering.listHistory> =
          await convex.query(api.ordering.listHistory, {
            locationId,
            range: { fromDate, toDate },
            paginationOpts: { numItems: 5, maximumRowsRead: 5, cursor },
          });
        if (!mounted.current) return;
        const orders = await Promise.all(
          result.page.map((order) =>
            convex.query(api.ordering.exportHistory, { orderId: order._id }),
          ),
        );
        if (!mounted.current) return;
        orderCount += orders.length;
        for (const order of orders) {
          rows.push(
            ...order.rows.map((row) => [
              order._id,
              timestampFormatter.format(order.createdAt),
              order.createdByName,
              order.locationName,
              order.supplierName ?? "",
              order.fromDate,
              order.toDate,
              row.productId ?? "",
              row.supplierProductNumber ?? "",
              row.productName,
              String(row.quantity).replace(".", ","),
              row.unitName,
            ]),
          );
        }
        cursor = result.continueCursor;
        isDone = result.isDone;
      }

      if (!rows.length) {
        toast.info("Ingen bestillinger i den valgte periode");
        return;
      }
      const data = {
        filename: `bestillinger-${fromDate}-${toDate}-${locationId}.csv`,
        rows,
        orderCount,
      };
      if (orderCount > 1) {
        setPendingExport(data);
      } else {
        downloadPeriodExport(data);
      }
    } catch (error) {
      if (mounted.current) {
        toast.error(
          getUserErrorMessage(error, "Perioden kunne ikke eksporteres"),
        );
      }
    } finally {
      exportInFlight.current = false;
      if (mounted.current) setExporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <AppPageHeader>
        <div className="grid gap-5 sm:grid-cols-(--grid-cols-page-header) sm:items-center">
          <div className="flex min-w-0 flex-col gap-2">
            <PageTitle>
              Bestillingshistorik
            </PageTitle>
          </div>
          <Field>
            <FieldLabel htmlFor="ordering-history-location" className="sr-only">Lokation</FieldLabel>
            <LocationField
              id="ordering-history-location"
              locations={locations}
              value={locationId}
              onValueChange={(value) => setOrderingLocation(organizationId, value)}
              locked={isLocked}
              lockedName={lockedName}
              disabled={exportBusy || !locations.length}
            />
          </Field>
        </div>
      </AppPageHeader>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <FieldSet className="w-full max-w-lg" disabled={exportBusy}>
          <FieldLegend>Afgivet i perioden</FieldLegend>
          <FieldGroup className="grid sm:grid-cols-2">
            <Field data-invalid={Boolean(rangeError)}>
              <FieldLabel htmlFor="ordering-history-from">Fra dato</FieldLabel>
              <DatePicker
                id="ordering-history-from"
                value={fromDate}
                max={toDate || undefined}
                onValueChange={setFromDate}
                aria-invalid={Boolean(rangeError)}
                aria-describedby={rangeError ? "ordering-history-range-error" : undefined}
                required
              />
            </Field>
            <Field data-invalid={Boolean(rangeError)}>
              <FieldLabel htmlFor="ordering-history-to">Til dato</FieldLabel>
              <DatePicker
                id="ordering-history-to"
                value={toDate}
                min={fromDate || undefined}
                onValueChange={setToDate}
                aria-invalid={Boolean(rangeError)}
                aria-describedby={rangeError ? "ordering-history-range-error" : undefined}
                required
              />
            </Field>
          </FieldGroup>
          {rangeError ? (
            <FieldError id="ordering-history-range-error">{rangeError}</FieldError>
          ) : null}
        </FieldSet>
        {canExport ? (
          <Button
            variant="outline"
            size="lg"
            className="h-11 shrink-0"
            disabled={exportBusy || !locationId || Boolean(rangeError)}
            onClick={() => void exportPeriod()}
          >
            {exporting ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <DownloadIcon data-icon="inline-start" />
            )}
            Eksportér CSV
          </Button>
        ) : null}
      </div>
      {locationId ? (
        !rangeError ? (
          <HistoryList
            key={`${locationId}:${fromDate}:${toDate}`}
            locationId={locationId}
            fromDate={fromDate}
            toDate={toDate}
          />
        ) : null
      ) : (
        <Empty appearance="outlined" className="min-h-72">
          <EmptyHeader>
            <EmptyTitle>Ingen lokationer</EmptyTitle>
            <EmptyDescription>
              Du skal have adgang til en lokation for at se bestillingshistorik.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <AlertDialog
        open={pendingExport !== null}
        onOpenChange={(open) => {
          if (!open) setPendingExport(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eksportér alle bestillinger?</AlertDialogTitle>
            <AlertDialogDescription>
              Dette eksporterer alle {pendingExport?.orderCount} bestillinger i
              den valgte periode for den valgte lokation i én CSV-fil. Du kan
              eksportere en enkelt bestilling ved at vælge den i listen og
              derefter vælge Eksportér CSV.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annullér</AlertDialogCancel>
            <AlertDialogAction
              disabled={!canExport}
              onClick={() => {
                if (pendingExport) downloadPeriodExport(pendingExport);
              }}
            >
              Eksportér alle
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function OrderingHistory() {
  const { data: session } = authClient.useSession();
  const organizationId = useActiveOrganization().data?.id;
  if (!organizationId) return <TableSkeleton />;
  return (
    <History
      key={`${organizationId}:${session?.user.id}`}
      organizationId={organizationId}
    />
  );
}
