"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import {
  HistoryIcon,
  PencilIcon,
  TruckIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dateTimeFormatter } from "@/lib/date";
import { formatStockQuantity } from "@/lib/unit-system";
import {
  formatCompactQuantity,
  formatDaysOfCover,
  formatDkkWhole,
  LOW_COVER_DAYS_THRESHOLD,
  MOVEMENT_KIND_LABEL,
  type StockMovementKind,
} from "./stock-formatting";

type IncomingBreakdown = {
  transferQuantity: number;
  orderQuantity: number;
  totalQuantity: number;
};

function movementBadgeVariant(kind: StockMovementKind, quantity: number) {
  if (kind === "count") return "default" as const;
  if (kind === "waste" || kind === "badDelivery") return "destructive" as const;
  if (kind === "goodsReceipt" || kind === "purchase") return "secondary" as const;
  if (kind === "correction") return "outline" as const;
  if (quantity > 0) return "secondary" as const;
  return "outline" as const;
}

export function StockMovementsSheet({
  open,
  onOpenChange,
  locationId,
  locationName,
  productId,
  timeZone,
  incoming,
  averageDailyUsage,
  canManage,
  canDeduct,
  onEdit,
  onDeduct,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locationId: Id<"locations"> | null;
  locationName?: string;
  productId: Id<"products"> | null;
  timeZone: string;
  incoming?: IncomingBreakdown | null;
  averageDailyUsage?: number | null;
  canManage?: boolean;
  canDeduct?: boolean;
  onEdit?: () => void;
  onDeduct?: () => void;
}) {
  const data = useQuery(
    api.count.listProductStockMovements,
    open && locationId && productId
      ? { locationId, productId, limit: 60 }
      : "skip",
  );

  const formatter = dateTimeFormatter("da-DK", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  });

  const daysOfCover =
    data &&
    data.quantity > 0 &&
    averageDailyUsage &&
    averageDailyUsage > 0
      ? data.quantity / averageDailyUsage
      : null;
  const daysOfCoverLabel =
    daysOfCover !== null ? formatDaysOfCover(daysOfCover) : null;
  const estimatedValueMinor =
    data && data.costPrice !== null && data.quantity > 0
      ? Math.round(data.quantity * data.costPrice)
      : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-lg">
        <SheetHeader appearance="separated">
          <SheetTitle>{data?.productName ?? "Lagerbevægelser"}</SheetTitle>
          <SheetDescription>
            {data
              ? [
                  data.categoryName ?? "Uden kategori",
                  locationName,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "Henter bevægelser for produktet"}
          </SheetDescription>
        </SheetHeader>

        {!data ? (
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4">
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1 rounded-lg border p-3">
                <span className="text-xs text-muted-foreground">
                  Aktuel beholdning
                </span>
                <span
                  className={
                    data.quantity < 0
                      ? "text-lg font-semibold tabular-nums text-destructive"
                      : "text-lg font-semibold tabular-nums"
                  }
                >
                  {formatStockQuantity(
                    data.quantity,
                    data.defaultUnitName,
                    data.units,
                  )}
                </span>
                {estimatedValueMinor !== null ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Anslået værdi: {formatDkkWhole(estimatedValueMinor)}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-col gap-1 rounded-lg border p-3">
                <span className="text-xs text-muted-foreground">
                  Seneste Count
                </span>
                <span className="text-sm font-medium">
                  {data.lastCountedAt
                    ? formatter.format(data.lastCountedAt)
                    : "Ikke talt endnu"}
                </span>
                {daysOfCoverLabel ? (
                  <span
                    className={
                      daysOfCover !== null &&
                      daysOfCover <= LOW_COVER_DAYS_THRESHOLD
                        ? "text-xs font-medium text-warning tabular-nums"
                        : "text-xs text-muted-foreground tabular-nums"
                    }
                  >
                    Dækning: {daysOfCoverLabel}
                  </span>
                ) : averageDailyUsage && averageDailyUsage > 0 ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Forbrug: ~
                    {formatCompactQuantity(
                      averageDailyUsage,
                      data.defaultUnitName,
                    )}
                    /dag
                  </span>
                ) : null}
              </div>
            </div>

            {incoming && incoming.totalQuantity > 0 ? (
              <div className="flex items-start gap-2.5 rounded-lg border bg-muted/40 p-3">
                <TruckIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium tabular-nums">
                    +
                    {formatStockQuantity(
                      incoming.totalQuantity,
                      data.defaultUnitName,
                      data.units,
                    )}{" "}
                    på vej ind
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {[
                      incoming.transferQuantity > 0
                        ? `Transfers: ${formatStockQuantity(incoming.transferQuantity, data.defaultUnitName, data.units)}`
                        : null,
                      incoming.orderQuantity > 0
                        ? `Bestillinger: ${formatStockQuantity(incoming.orderQuantity, data.defaultUnitName, data.units)}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              </div>
            ) : null}

            <Separator />

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Seneste bevægelser</h3>
                {data.hasMore ? (
                  <span className="text-xs text-muted-foreground">
                    Viser seneste {data.movements.length}
                  </span>
                ) : null}
              </div>

              {data.movements.length === 0 ? (
                <Empty appearance="outlined" className="min-h-44">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <HistoryIcon />
                    </EmptyMedia>
                    <EmptyTitle>Ingen bevægelser endnu</EmptyTitle>
                    <EmptyDescription>
                      Ændringer fra Count, salg, Transfers, varemodtagelse og
                      Waste vises her.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <ul className="flex flex-col divide-y rounded-lg border">
                  {data.movements.map((movement) => {
                    const formattedAmount = movement.inDefaultUnit
                      ? formatStockQuantity(
                          Math.abs(movement.quantity),
                          data.defaultUnitName,
                          data.units,
                        )
                      : `${Math.abs(movement.quantity)} ${movement.unitName}`.trim();

                    const signedDisplay =
                      movement.kind === "count"
                        ? `= ${
                            movement.inDefaultUnit
                              ? formatStockQuantity(
                                  movement.quantity,
                                  data.defaultUnitName,
                                  data.units,
                                )
                              : `${movement.quantity} ${movement.unitName}`.trim()
                          }`
                        : `${movement.quantity > 0 ? "+" : "-"}${formattedAmount}`;

                    return (
                      <li
                        key={movement.id}
                        className="flex items-start justify-between gap-3 px-3 py-2.5"
                      >
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={movementBadgeVariant(
                                movement.kind,
                                movement.quantity,
                              )}
                            >
                              {MOVEMENT_KIND_LABEL[movement.kind]}
                            </Badge>
                            {movement.beforeLastCount ? (
                              <span className="text-xs text-muted-foreground">
                                Før seneste Count
                              </span>
                            ) : null}
                          </div>
                          <span className="text-xs text-muted-foreground">
                            {formatter.format(movement.occurredAt)}
                          </span>
                          {movement.kind === "count" &&
                          movement.previousCountQuantity !== null ? (
                            <span className="text-xs text-muted-foreground tabular-nums">
                              Forrige Count:{" "}
                              {formatStockQuantity(
                                movement.previousCountQuantity,
                                data.defaultUnitName,
                                data.units,
                              )}
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={
                            movement.kind === "count"
                              ? "shrink-0 text-sm font-semibold tabular-nums"
                              : movement.quantity < 0
                                ? "shrink-0 text-sm font-medium tabular-nums text-destructive"
                                : "shrink-0 text-sm font-medium tabular-nums text-success"
                          }
                        >
                          {signedDisplay}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {data && (canManage || canDeduct) ? (
          <>
            <Separator />
            <SheetFooter className="sm:flex-row sm:justify-end">
              {canDeduct && onDeduct ? (
                <Button type="button" variant="outline" onClick={onDeduct}>
                  Træk ingredienser
                </Button>
              ) : null}
              {canManage && onEdit ? (
                <Button type="button" onClick={onEdit}>
                  <PencilIcon data-icon="inline-start" />
                  Redigér lager
                </Button>
              ) : null}
            </SheetFooter>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
