"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import type { Id } from "@/convex/_generated/dataModel";

type LocationId = Id<"locations">;

/** All locations, or some of them. null is all. */
export function LocationChoice({
  id,
  legend,
  locations,
  value,
  onChange,
}: {
  id: string;
  legend: string;
  locations: { id: LocationId; name: string }[];
  value: LocationId[] | null;
  onChange: (value: LocationId[] | null) => void;
}) {
  return (
    <FieldSet>
      <FieldLegend>{legend}</FieldLegend>
      <Field orientation="horizontal" className="min-h-11">
        <Switch
          id={`${id}-everyone`}
          checked={value === null}
          onCheckedChange={(checked) => onChange(checked ? null : [])}
        />
        <FieldLabel htmlFor={`${id}-everyone`}>Alle lokationer</FieldLabel>
      </Field>
      {value ? (
        <div className="grid gap-1 sm:grid-cols-2 xl:grid-cols-1">
          {locations.map((location) => (
            <Field key={location.id} orientation="horizontal" className="min-h-11">
              <Checkbox
                id={`${id}-location-${location.id}`}
                checked={value.includes(location.id)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...value, location.id]
                      : value.filter((item) => item !== location.id),
                  )
                }
              />
              <FieldLabel htmlFor={`${id}-location-${location.id}`} appearance="regular">
                {location.name}
              </FieldLabel>
            </Field>
          ))}
        </div>
      ) : null}
      <FieldError>
        {value?.length === 0 ? "Vælg mindst én lokation, eller vælg alle" : null}
      </FieldError>
    </FieldSet>
  );
}
