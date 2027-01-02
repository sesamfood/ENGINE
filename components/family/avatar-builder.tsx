"use client";

import { DicesIcon, RotateCcwIcon } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { PixelAvatar } from "@/components/family/avatar";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  avatarOptions,
  longSleevedTops,
  printableTops,
  randomAvatar,
  withBody,
  type AvatarConfig,
  type AvatarPart,
} from "@/lib/family/avatar";
import type { AvatarView } from "@/lib/family/avatar-canvas";
import { cn } from "@/lib/utils";

type Part = {
  key: AvatarPart;
  label: string;
  /** What the option pictures show. Parts without it are color swatches. */
  view?: AvatarView;
  /** Shows only the options in this group of the part. */
  group?: string;
  /** Hides choices that would change nothing on the avatar. */
  shown?: (avatar: AvatarConfig) => boolean;
};

const groups: { id: string; label: string; parts: Part[] }[] = [
  {
    id: "body",
    label: "Krop",
    parts: [
      { key: "body", label: "Type", view: "full" },
      { key: "skin", label: "Hudfarve" },
      { key: "build", label: "Kropsbygning", view: "full" },
      { key: "face", label: "Ansigtsform", view: "bust" },
      { key: "tattoo", label: "Tatoveringer", view: "arms" },
    ],
  },
  {
    id: "face",
    label: "Ansigt",
    parts: [
      { key: "eyes", label: "Øjne", view: "face" },
      { key: "eyeColor", label: "Øjenfarve" },
      { key: "brows", label: "Øjenbryn", view: "face" },
      { key: "nose", label: "Næse", view: "face" },
      { key: "mouth", label: "Mund", view: "face" },
      { key: "makeup", label: "Makeup", view: "face" },
      { key: "detail", label: "Kendetegn", view: "face" },
    ],
  },
  {
    id: "hair",
    label: "Hår",
    parts: [
      { key: "hairColor", label: "Hårfarve" },
      { key: "hair", label: "Kort hår", view: "head", group: "short" },
      { key: "hair", label: "Mellemlangt hår", view: "head", group: "medium" },
      { key: "hair", label: "Langt og opsat hår", view: "bust", group: "long" },
      { key: "beard", label: "Skæg", view: "ears" },
    ],
  },
  {
    id: "clothes",
    label: "Tøj",
    parts: [
      { key: "top", label: "Overdel", view: "top" },
      { key: "topColor", label: "Farve på overdel", shown: ({ top }) => top !== "woodbird" },
      { key: "woodbirdColor", label: "Farve på overdel", shown: ({ top }) => top === "woodbird" },
      { key: "print", label: "Logo", view: "top", shown: ({ top }) => printableTops.includes(top) },
      { key: "bottom", label: "Underdel", view: "bottom" },
      { key: "bottomColor", label: "Farve på underdel" },
      { key: "shoes", label: "Sko", view: "shoes" },
      { key: "shoeColor", label: "Farve på sko" },
      { key: "apron", label: "Forklæde", view: "full" },
      { key: "apronColor", label: "Farve på forklæde", shown: ({ apron }) => apron !== "none" },
    ],
  },
  {
    id: "extras",
    label: "Tilbehør",
    parts: [
      { key: "headwear", label: "Hovedbeklædning", view: "head" },
      {
        key: "headwearColor",
        label: "Farve på hovedbeklædning",
        shown: ({ headwear }) => headwear !== "none",
      },
      { key: "glasses", label: "Briller", view: "face" },
      { key: "ears", label: "Ører", view: "ears" },
      { key: "neck", label: "Hals", view: "top" },
      // The avatar faces the user, so its right wrist is to the left in the picture.
      { key: "wrist", label: "Højre håndled", view: "arms" },
      { key: "otherWrist", label: "Venstre håndled", view: "arms" },
      { key: "bag", label: "Taske", view: "full" },
      { key: "bagColor", label: "Farve på taske", shown: ({ bag }) => bag !== "none" },
      { key: "background", label: "Baggrund" },
    ],
  },
  {
    id: "hand",
    label: "I hånden",
    parts: [
      { key: "hand", label: "Ting", view: "full", group: "things" },
      { key: "hand", label: "Bowls", view: "hand", group: "bowls" },
      { key: "hand", label: "Sandwiches", view: "hand", group: "sandwiches" },
      { key: "hand", label: "Drikkevarer", view: "hand", group: "drinks" },
    ],
  },
];

export function AvatarBuilder({
  value,
  onChange,
}: {
  value: AvatarConfig;
  onChange: (value: AvatarConfig) => void;
}) {
  const [initial] = useState(value);
  // Redrawing every option picture is slow, so let the big avatar update first.
  const pictured = useDeferredValue(value);
  return (
    <div className="@container">
      <div className="grid items-start gap-4 @xl:grid-cols-(--grid-cols-avatar-builder) @xl:gap-6">
        <div className="sticky top-16 z-10 flex items-center gap-4 bg-card py-2 md:top-18 @xl:flex-col">
          <PixelAvatar config={value} view="full" className="h-45 w-18 @xl:h-135 @xl:w-54" />
          <div className="flex flex-col gap-2 @xl:w-54">
            <Button
              type="button"
              size="lg"
              variant="outline"
              onClick={() => onChange(randomAvatar())}
            >
              <DicesIcon data-icon="inline-start" />
              Overrask mig
            </Button>
            <Button type="button" size="lg" variant="ghost" onClick={() => onChange(initial)}>
              <RotateCcwIcon data-icon="inline-start" />
              Nulstil
            </Button>
          </div>
        </div>
        <Tabs defaultValue={groups[0].id} className="min-w-0">
          <TabsList className="w-full" appearance="scrollFade">
            {groups.map(({ id, label }) => (
              <TabsTrigger key={id} value={id}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          {groups.map(({ id, parts }) => (
            <TabsContent key={id} value={id} appearance="standard">
              <div className="flex flex-col gap-6">
                {parts
                  .filter(({ shown }) => !shown || shown(value))
                  .map((part) => (
                    <PartField
                      key={part.label}
                      part={part}
                      value={value}
                      pictured={pictured}
                      onChange={onChange}
                    />
                  ))}
              </div>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </div>
  );
}

function PartField({
  part: { key, label, view, group },
  value,
  pictured,
  onChange,
}: {
  part: Part;
  value: AvatarConfig;
  pictured: AvatarConfig;
  onChange: (value: AvatarConfig) => void;
}) {
  const all: { id: string; label: string; color?: string; group?: string }[] = avatarOptions[key];
  const options = group ? all.filter((option) => option.group === group) : all;
  const choose = (avatar: AvatarConfig, id: string) =>
    key === "body" ? withBody(avatar, id) : { ...avatar, [key]: id };
  // Take off what would cover the choice in the pictures.
  const model = { ...pictured };
  if (key === "hair" || view === "face") model.headwear = "none";
  if (key === "tattoo") model.top = "tank";
  return (
    <FieldSet>
      <FieldLegend variant="label">{label}</FieldLegend>
      {group === "short" && value.headwear === "hijab" ? (
        <FieldDescription>Tørklædet dækker dit hår.</FieldDescription>
      ) : null}
      {group === "short" && value.headwear === "turban" ? (
        <FieldDescription>Turbanen dækker dit hår.</FieldDescription>
      ) : null}
      {key === "tattoo" &&
      longSleevedTops.includes(value.top) &&
      !["none", "neck"].includes(value.tattoo) ? (
        <FieldDescription>De lange ærmer dækker dine tatoveringer.</FieldDescription>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = value[key] === option.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={selected}
              aria-label={option.label}
              title={view ? undefined : option.label}
              onClick={() => onChange(choose(value, option.id))}
              className={cn(
                "border-2 outline-none focus-visible:ring-3 focus-visible:ring-ring",
                view
                  ? "flex w-24 flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 text-xs font-medium"
                  : "size-11 rounded-full p-1",
                selected ? "border-primary" : "border-border hover:bg-muted",
                selected && view ? "bg-primary/5" : null,
              )}
            >
              {view ? (
                <>
                  <PixelAvatar
                    config={choose(model, option.id)}
                    view={view}
                    className={view === "full" ? "h-35 w-14" : "size-21"}
                  />
                  {option.label}
                </>
              ) : (
                <svg viewBox="0 0 10 10" className="size-full text-primary" aria-hidden="true">
                  <circle
                    cx={5}
                    cy={5}
                    r={4.8}
                    fill={option.color === "brand" ? "currentColor" : option.color}
                    strokeWidth={0.3}
                    className="stroke-foreground/25"
                  />
                </svg>
              )}
            </button>
          );
        })}
      </div>
    </FieldSet>
  );
}
