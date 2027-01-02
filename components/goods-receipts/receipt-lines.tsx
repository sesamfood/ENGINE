import { PackageOpenIcon } from "lucide-react";
import Image from "next/image";
import type { ReceiptLine } from "@/convex/lib/receiptLines";
import { formatTemperature } from "@/lib/temperature";
import { cn } from "@/lib/utils";

const quantityFormatter = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 6,
});

function Value({
  label,
  value,
  unit,
  alert = false,
}: {
  label: string;
  value: string | null;
  unit: string;
  alert?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "break-words tabular-nums",
          alert && "font-medium text-destructive",
        )}
      >
        {value === null ? "–" : `${value} ${unit}`}
      </dd>
    </div>
  );
}

/** Ordered, sent and received quantities with temperatures. Changes are red. */
export function ReceiptLines({
  lines,
  showTemperatures = false,
}: {
  lines: ReceiptLine[];
  /** Shows sent and received temperatures even when they weren't recorded. */
  showTemperatures?: boolean;
}) {
  const ordered = lines.some((line) => line.orderedQuantity !== null);
  const sent = lines.some((line) => line.sentQuantity !== null);
  return (
    <ul className="@container flex flex-col divide-y">
      {lines.map((line) => {
        const maximum = line.maxTemperatureCelsius;
        const tooWarm = (value: number | null) =>
          value !== null && maximum !== null && value > maximum;
        const temperature = (value: number | null) =>
          value === null ? null : formatTemperature(value);
        const quantity = (value: number | null) =>
          value === null ? null : quantityFormatter.format(value);
        return (
          <li
            key={line.key}
            className="flex flex-col gap-2 py-3 text-sm @xl:flex-row @xl:items-center @xl:gap-4"
          >
            <div className="flex min-w-0 items-center gap-2 @xl:w-56 @xl:shrink-0 @4xl:w-72">
              <div className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
                {line.imageUrl ? (
                  <Image
                    src={line.imageUrl}
                    alt={`Produktbillede af ${line.productName}`}
                    fill
                    sizes="2.25rem"
                    className="object-cover"
                  />
                ) : (
                  <PackageOpenIcon className="size-4" aria-hidden="true" />
                )}
              </div>
              <span className="min-w-0 font-medium break-words">
                {line.productName}
              </span>
            </div>
            <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-3 gap-y-2 @md:grid-cols-4 @4xl:grid-cols-6">
              {ordered ? (
                <Value
                  label="Bestilt"
                  value={quantity(line.orderedQuantity)}
                  unit={line.unitName}
                />
              ) : null}
              {sent ? (
                <Value
                  label="Sendt"
                  value={quantity(line.sentQuantity)}
                  unit={line.unitName}
                  alert={
                    line.orderedQuantity !== null &&
                    line.sentQuantity !== line.orderedQuantity
                  }
                />
              ) : null}
              <Value
                label="Modtaget"
                value={quantity(line.receivedQuantity)}
                unit={line.receivedUnitName}
                alert={
                  line.receivedQuantity !== null &&
                  (line.receivedUnitName === line.unitName
                    ? line.receivedQuantity !==
                      (line.sentQuantity ??
                        line.orderedQuantity ??
                        line.receivedQuantity)
                    : line.quantityChanged)
                }
              />
              {showTemperatures || line.sentTemperatureCelsius !== null ? (
                <Value
                  label="Temp. sendt"
                  value={temperature(line.sentTemperatureCelsius)}
                  unit="°C"
                  alert={tooWarm(line.sentTemperatureCelsius)}
                />
              ) : null}
              {showTemperatures || line.receivedTemperatureCelsius !== null ? (
                <Value
                  label="Temp. modtaget"
                  value={temperature(line.receivedTemperatureCelsius)}
                  unit="°C"
                  alert={tooWarm(line.receivedTemperatureCelsius)}
                />
              ) : null}
              {maximum !== null ? (
                <Value
                  label="Maks. temp."
                  value={temperature(maximum)}
                  unit="°C"
                />
              ) : null}
            </dl>
          </li>
        );
      })}
    </ul>
  );
}
