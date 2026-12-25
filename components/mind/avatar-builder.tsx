"use client";

import { PixelAvatar } from "@/components/mind/avatar";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { avatarOptions, type AvatarConfig } from "@/lib/mind/avatar";
import { cn } from "@/lib/utils";

const parts: { key: keyof AvatarConfig; label: string }[] = [
  { key: "skin", label: "Hud" },
  { key: "hair", label: "Hår" },
  { key: "hairColor", label: "Hårfarve" },
  { key: "face", label: "Ansigt" },
  { key: "outfit", label: "Tøj" },
  { key: "accessory", label: "Tilbehør" },
];

export function AvatarBuilder({
  value,
  onChange,
}: {
  value: AvatarConfig;
  onChange: (value: AvatarConfig) => void;
}) {
  return (
    <div className="grid items-start gap-6 md:grid-cols-(--grid-cols-avatar-builder)">
      <PixelAvatar
        config={value}
        className="mx-auto size-40 rounded-4xl md:sticky md:top-4 md:size-64"
      />
      <div className="flex min-w-0 flex-col gap-5">
        {parts.map(({ key, label }) => (
          <FieldSet key={key}>
            <FieldLegend variant="label">{label}</FieldLegend>
            <div className="flex flex-wrap gap-2">
              {avatarOptions[key].map((option) => {
                const selected = value[key] === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onChange({ ...value, [key]: option.id })}
                    className={cn(
                      "flex w-24 flex-col items-center gap-1 rounded-xl border-2 px-0.5 py-1.5 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring",
                      selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted",
                    )}
                  >
                    <PixelAvatar config={{ ...value, [key]: option.id }} className="size-14" />
                    {option.label}
                  </button>
                );
              })}
            </div>
          </FieldSet>
        ))}
      </div>
    </div>
  );
}
