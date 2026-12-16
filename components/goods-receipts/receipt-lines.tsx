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
export function ReceiptLines({ lines }: { lines: ReceiptLine[] }) {
  const ordered = lines.some((line) => line.orderedQuantity !== null);
  const sent = lines.some((line) => line.sentQuantity !== null);
  return (
    <ul className="flex flex-col divide-y">
      {lines.map((line) => {
        const maximum = line.maxTemperatureCelsius;
        const tooWarm = (value: number | null) =>
          value !== null && maximum !== null && value > maximum;
        const temperature = (value: number | null) =>
          value === null ? null : formatTemperature(value);
        const quantity = (value: number | null) =>
          value === null ? null : quantityFormatter.format(value);
        return (
          <li key={line.key} className="flex flex-col gap-2 py-3 text-sm">
            <span className="font-medium break-words">{line.productName}</span>
            <dl className="grid grid-cols-3 gap-x-3 gap-y-2 sm:grid-cols-6">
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
              {line.sentTemperatureCelsius !== null ? (
                <Value
                  label="Temp. sendt"
                  value={temperature(line.sentTemperatureCelsius)}
                  unit="°C"
                  alert={tooWarm(line.sentTemperatureCelsius)}
                />
              ) : null}
              {line.receivedTemperatureCelsius !== null ? (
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
