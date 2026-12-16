import { TriangleAlertIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** The red note on an order or Transfer whose quantities were changed. */
export function QuantityChangedBadge() {
  return (
    <Badge variant="destructive">
      <TriangleAlertIcon data-icon="inline-start" aria-hidden="true" />
      Antal ændret
    </Badge>
  );
}
