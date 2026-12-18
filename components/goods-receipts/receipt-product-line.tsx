import {
  ProductUnitLine,
  type ProductLineUnit,
} from "@/components/product-unit-line";
import { Badge } from "@/components/ui/badge";
import type { Id } from "@/convex/_generated/dataModel";
import { PackageIcon } from "lucide-react";
import Image from "next/image";
import type { ComponentProps, ReactNode } from "react";

export type ReceiptLine = {
  key: string;
  productId: Id<"products">;
  productName: string;
  imageUrl: string | null;
  unitId: Id<"units">;
  units: ProductLineUnit[];
  quantity: string;
};

export function ReceiptProductLine({
  line,
  children,
  ...controls
}: { line: ReceiptLine; children?: ReactNode } & Omit<
  ComponentProps<typeof ProductUnitLine>,
  "lineKey" | "productName" | "units" | "unitId" | "quantity"
>) {
  return (
    <li className="flex flex-col gap-3 py-4 2xl:flex-row 2xl:items-start 2xl:gap-6">
      <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
        {line.imageUrl ? (
          <Image
            src={line.imageUrl}
            alt=""
            width={48}
            height={48}
            className="size-12 rounded-lg object-cover"
          />
        ) : (
          <div className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <PackageIcon className="size-5" aria-hidden="true" />
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <span className="truncate font-medium">{line.productName}</span>
          <Badge variant="secondary" className="w-fit">
            Tilføjet
          </Badge>
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        {children}
        <ProductUnitLine
          lineKey={line.key}
          productName={line.productName}
          units={line.units}
          unitId={line.unitId}
          quantity={line.quantity}
          className="w-full sm:w-auto"
          {...controls}
        />
      </div>
    </li>
  );
}
