import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { formatTemperature, parseTemperature } from "@/lib/temperature";
import { cn } from "@/lib/utils";

/** The receiver's own measurement of a temperature tracked Produkt. */
export function ReceiptTemperatureField({
  id,
  productName,
  maximum,
  sent,
  value,
  error,
  onValueChange,
}: {
  id: string;
  productName: string;
  maximum: number;
  sent: number | null;
  value: string;
  error?: string;
  onValueChange: (value: string) => void;
}) {
  const deviation = (parseTemperature(value) ?? -Infinity) > maximum;
  return (
    <Field
      className="xl:col-span-full"
      data-invalid={Boolean(error) || deviation}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <FieldLabel htmlFor={id}>Modtagetemperatur</FieldLabel>
        <InputGroup className="h-11 w-32">
          <InputGroupInput
            id={id}
            type="text"
            inputMode="decimal"
            value={value}
            aria-label={`Modtagetemperatur for ${productName}`}
            aria-invalid={Boolean(error) || deviation}
            onChange={(event) => onValueChange(event.target.value)}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>°C</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
        <span
          className={cn(
            "text-sm tabular-nums",
            deviation ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {deviation ? "Over maks." : "Maks."} {formatTemperature(maximum)} °C
          {sent !== null ? ` · sendt ved ${formatTemperature(sent)} °C` : null}
        </span>
      </div>
      <FieldError>{error}</FieldError>
    </Field>
  );
}
