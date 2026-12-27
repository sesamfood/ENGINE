"use client";

import { useMutation } from "convex/react";
import { Trash2Icon, VideoIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  compressFoodSafetyVideo,
  MAX_FOOD_SAFETY_VIDEO_BYTES,
} from "@/lib/food-safety-video";
import { uploadToStorage } from "@/lib/upload-to-storage";
import { getUserErrorMessage } from "@/lib/user-errors";

/** Compresses and uploads right away and hands back the stored file. */
export function VideoField({
  id,
  url,
  onChange,
  onBusy,
}: {
  id: string;
  url: string | null;
  onChange: (storageId: Id<"_storage"> | null, file: Blob | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const generateUploadUrl = useMutation(api.mind.images.generateUploadUrl);
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number>();

  async function upload(file: File) {
    if (!file.type.startsWith("video/")) {
      toast.error("Vælg en video");
      return;
    }
    setProgress(0);
    onBusy(true);
    try {
      const video = await compressFoodSafetyVideo(file, setProgress);
      if (video.size > MAX_FOOD_SAFETY_VIDEO_BYTES) {
        toast.error("Videoen fylder over 200 MB. Vælg en kortere video.");
        return;
      }
      setProgress(1);
      const storageId = await uploadToStorage({
        uploadUrl: await generateUploadUrl({ for: "module" }),
        file: video,
      });
      onChange(storageId, video);
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Videoen kunne ikke uploades. Prøv igen."));
    } finally {
      setProgress(undefined);
      onBusy(false);
    }
  }

  return (
    <Field>
      <FieldLabel htmlFor={id}>Video</FieldLabel>
      <input
        ref={input}
        id={id}
        type="file"
        accept="video/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      {url ? (
        <video
          src={url}
          controls
          playsInline
          preload="metadata"
          aria-label="Valgt video"
          className="max-h-64 w-full rounded-lg bg-muted"
        />
      ) : null}
      {progress === undefined ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => input.current?.click()}>
            <VideoIcon data-icon="inline-start" />
            {url ? "Skift video" : "Vælg video"}
          </Button>
          {url ? (
            <Button type="button" variant="ghost" onClick={() => onChange(null, null)}>
              <Trash2Icon data-icon="inline-start" />
              Fjern video
            </Button>
          ) : null}
        </div>
      ) : (
        <Progress value={Math.round(progress * 100)}>
          <ProgressLabel>{progress < 1 ? "Komprimerer video" : "Uploader video"}</ProgressLabel>
          <ProgressValue />
        </Progress>
      )}
      <FieldDescription>Videoen bliver gjort mindre, før den uploades. Højst 200 MB.</FieldDescription>
    </Field>
  );
}
