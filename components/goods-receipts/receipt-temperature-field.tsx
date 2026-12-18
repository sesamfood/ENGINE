import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { formatTemperature, parseTemperature } from "@/lib/temperature";
import { cn } from "@/lib/utils";
import { ThermometerIcon } from "lucide-react";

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
    <Field className="w-36" data-invalid={Boolean(error) || deviation}>
      <FieldLabel htmlFor={id} className="sr-only">
        Modtagetemperatur for {productName}
      </FieldLabel>
      <InputGroup className="h-11">
        <InputGroupAddon>
          <ThermometerIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          type="text"
          inputMode="decimal"
          value={value}
          aria-invalid={Boolean(error) || deviation}
          onChange={(event) => onValueChange(event.target.value)}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>°C</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
      <span
        className={cn(
          "flex flex-col text-sm tabular-nums",
          deviation ? "text-destructive" : "text-muted-foreground",
        )}
      >
        <span>
          {deviation ? "Over maks." : "Maks."} {formatTemperature(maximum)} °C
        </span>
        {sent !== null ? (
          <span>Sendt ved {formatTemperature(sent)} °C</span>
        ) : null}
      </span>
      <FieldError>{error}</FieldError>
    </Field>
  );
}
