"use client";

import { XIcon } from "lucide-react";
import { useState } from "react";
import { BlockOption } from "@/components/family/block-option";
import { MediaPicker } from "@/components/family/media-picker";
import type { Ingredient, ModuleFiles, RecipeBlock } from "@/components/family/module-blocks";
import { ClipField } from "@/components/family/video-clip";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Id } from "@/convex/_generated/dataModel";

const MAX_FILES = 4;

export type IngredientBlock = Extract<RecipeBlock, { type: "ingredient" }>;
type Media = IngredientBlock["media"];

/** Which of the product's ingredients a step uses. */
export function StepIngredientsField({
  label,
  ingredients,
  value = [],
  onChange,
}: {
  label: string;
  ingredients: Ingredient[];
  value?: Id<"products">[];
  onChange: (ids: Id<"products">[]) => void;
}) {
  if (!ingredients.length) return null;
  return (
    <Field>
      <FieldTitle>{label}</FieldTitle>
      <ToggleGroup
        multiple
        variant="outline"
        aria-label={label}
        className="w-full flex-wrap"
        value={value}
        onValueChange={(ids) => onChange(ids as Id<"products">[])}
      >
        {ingredients.map((item) => (
          <ToggleGroupItem
            key={item.productId}
            value={item.productId}
            className="max-w-full shrink"
          >
            <span className="truncate">{item.name}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Field>
  );
}

/** What an ingredient's step shows. Each kind of content gets its field once it is chosen. */
export function IngredientFields({
  block,
  files,
  onMedia,
  onCaption,
  onFile,
  onUploading,
}: {
  block: IngredientBlock;
  files: ModuleFiles;
  /** Uploads finish later, so this changes the newest list. */
  onMedia: (change: (media: Media) => Media) => void;
  onCaption: (caption: string) => void;
  onFile: (storageId: Id<"_storage">, url: string) => void;
  onUploading: (busy: boolean) => void;
}) {
  const { id, media, caption } = block;
  const [picking, setPicking] = useState(false);
  const [kind, setKind] = useState<Media[number]["kind"]>("image");
  const [uploading, setUploading] = useState(false);
  // Stays open when the text is cleared.
  const [text, setText] = useState(Boolean(caption));
  const [focusText, setFocusText] = useState(false);
  const full = media.length >= MAX_FILES;
  const options = [
    ...(full ? [] : (["image", "video"] as const)),
    ...(text ? [] : (["text"] as const)),
  ];

  return (
    <div className="flex flex-col gap-4">
      {media.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {media.map(({ kind, storageId, clip }, index) => {
            const url = files.find((file) => file.storageId === storageId)?.url;
            const label = `${kind === "image" ? "Billede" : "Video"} ${index + 1}`;
            return (
              <li key={storageId} className="relative">
                {kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
                  <img
                    src={url}
                    alt={label}
                    className="aspect-video w-full rounded-lg bg-muted object-contain"
                  />
                ) : (
                  <ClipField
                    url={url}
                    clip={clip}
                    label={label}
                    className="aspect-video"
                    onChange={(clip) =>
                      onMedia((current) =>
                        current.map((file) =>
                          file.storageId === storageId ? { ...file, clip } : file,
                        ),
                      )
                    }
                  />
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="absolute top-1 right-1"
                  aria-label={`Fjern ${label.toLowerCase()}`}
                  onClick={() =>
                    onMedia((current) => current.filter((file) => file.storageId !== storageId))
                  }
                >
                  <XIcon />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <MediaPicker
        kind={kind}
        open={picking}
        taken={media.map((file) => file.storageId)}
        onOpenChange={setPicking}
        onPick={({ kind, storageId, url }) => {
          onFile(storageId, url);
          onMedia((current) => [...current, { kind, storageId }]);
        }}
        onBusy={(busy) => {
          setUploading(busy);
          onUploading(busy);
        }}
      />
      {text ? (
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor={`${id}-caption`}>Tekst til trinnet (valgfri)</FieldLabel>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Fjern tekst"
              onClick={() => {
                setText(false);
                onCaption("");
              }}
            >
              <XIcon />
            </Button>
          </div>
          <Textarea
            id={`${id}-caption`}
            value={caption}
            maxLength={300}
            rows={3}
            autoFocus={focusText}
            onChange={(event) => onCaption(event.target.value)}
          />
        </Field>
      ) : null}
      {options.length ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {options.map((type) => (
            <BlockOption
              key={type}
              type={type}
              disabled={type !== "text" && uploading}
              onClick={() => {
                if (type !== "text") {
                  setKind(type);
                  setPicking(true);
                  return;
                }
                setText(true);
                setFocusText(true);
              }}
            />
          ))}
        </div>
      ) : null}
      {full ? (
        <p className="text-sm text-muted-foreground">
          En ingrediens kan højst have {MAX_FILES} billeder og videoer.
        </p>
      ) : null}
    </div>
  );
}
