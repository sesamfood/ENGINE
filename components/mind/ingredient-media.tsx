"use client";

import { XIcon } from "lucide-react";
import { useState } from "react";
import { ImageField } from "@/components/mind/image-field";
import type { ModuleFiles, RecipeBlock } from "@/components/mind/module-blocks";
import { VideoField } from "@/components/mind/video-field";
import { Button } from "@/components/ui/button";
import type { Id } from "@/convex/_generated/dataModel";

const MAX_FILES = 4;

export type IngredientBlock = Extract<RecipeBlock, { type: "ingredient" }>;
type Media = IngredientBlock["media"];

/** The pictures and videos of one ingredient. */
export function IngredientMedia({
  id,
  media,
  files,
  onChange,
  onFile,
  onUploading,
}: {
  id: string;
  media: Media;
  files: ModuleFiles;
  /** Uploads finish later, so this changes the newest list. */
  onChange: (change: (media: Media) => Media) => void;
  onFile: (storageId: Id<"_storage">, file: Blob) => void;
  onUploading: (busy: boolean) => void;
}) {
  // Uploads count towards the limit before they are done.
  const [uploading, setUploading] = useState(0);
  // Gives an empty picture field after each upload.
  const [round, setRound] = useState(0);
  const full = media.length + uploading >= MAX_FILES;
  const busy = (isBusy: boolean) => {
    setUploading((count) => count + (isBusy ? 1 : -1));
    onUploading(isBusy);
  };
  const add = (kind: Media[number]["kind"]) => (
    storageId: Id<"_storage"> | null,
    file: Blob | null,
  ) => {
    if (!storageId || !file) return;
    onFile(storageId, file);
    onChange((current) => [...current, { kind, storageId }]);
    if (kind === "image") setRound((current) => current + 1);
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
                    onChange((current) => current.filter((file) => file.storageId !== storageId))
                  }
                >
                  <XIcon />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {full && !uploading ? (
        <p className="text-sm text-muted-foreground">
          En ingrediens kan højst have {MAX_FILES} billeder og videoer.
        </p>
      ) : (
        <>
          <ImageField
            key={round}
            label="Tilføj billede"
            purpose="module"
            url={null}
            onChange={add("image")}
            onBusy={busy}
          />
          <VideoField id={`${id}-video`} url={null} onChange={add("video")} onBusy={busy} />
        </>
      )}
    </div>
  );
}
