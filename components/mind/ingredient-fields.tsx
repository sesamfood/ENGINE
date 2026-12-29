"use client";

import { XIcon } from "lucide-react";
import { useState } from "react";
import { BlockOption } from "@/components/mind/block-option";
import { ImageField } from "@/components/mind/image-field";
import type { ModuleFiles, RecipeBlock } from "@/components/mind/module-blocks";
import { VideoField } from "@/components/mind/video-field";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import type { Id } from "@/convex/_generated/dataModel";

const MAX_FILES = 4;

export type IngredientBlock = Extract<RecipeBlock, { type: "ingredient" }>;
type Media = IngredientBlock["media"];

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
  onFile: (storageId: Id<"_storage">, file: Blob) => void;
  onUploading: (busy: boolean) => void;
}) {
  const { id, media, caption } = block;
  const [adding, setAdding] = useState<Media[number]["kind"]>();
  const [uploading, setUploading] = useState(false);
  // Stays open when the text is cleared.
  const [text, setText] = useState(Boolean(caption));
  const [focusText, setFocusText] = useState(false);
  const full = media.length >= MAX_FILES;
  const options = [
    ...(full ? [] : (["image", "video"] as const).filter((kind) => kind !== adding)),
    ...(text ? [] : (["text"] as const)),
  ];
  const upload = {
    url: null,
    onBusy: (busy: boolean) => {
      setUploading(busy);
      onUploading(busy);
    },
    onChange: (storageId: Id<"_storage"> | null, file: Blob | null) => {
      if (!adding || !storageId || !file) return;
      onFile(storageId, file);
      onMedia((current) => [...current, { kind: adding, storageId }]);
      setAdding(undefined);
    },
  };

  return (
    <div className="flex flex-col gap-4">
      {media.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {media.map(({ kind, storageId }, index) => {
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
                  <video
                    src={url}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label={label}
                    className="aspect-video w-full rounded-lg bg-muted"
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
      {adding === "image" ? (
        <ImageField label="Billede" purpose="module" {...upload} />
      ) : adding === "video" ? (
        <VideoField id={`${id}-video`} {...upload} />
      ) : null}
      {text ? (
        <Field>
          <FieldLabel htmlFor={`${id}-caption`}>Tekst til trinnet (valgfri)</FieldLabel>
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
                if (type !== "text") return setAdding(type);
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
