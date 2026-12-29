"use client";

import { useMutation } from "convex/react";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { compressImage } from "@/lib/compress-image";
import { compressFoodSafetyVideo } from "@/lib/food-safety-video";
import {
  lessonImageTypes,
  lessonMediaProblem,
  mediaProblem,
  type LessonMediaKind,
} from "@/lib/family/media";
import { uploadToStorage } from "@/lib/upload-to-storage";
import { getUserErrorMessage } from "@/lib/user-errors";

const LARGE_IMAGE_BYTES = 1024 * 1024;

async function shrinkImage(file: File) {
  // Redrawing a GIF would stop its animation.
  if (
    file.size <= LARGE_IMAGE_BYTES ||
    file.type === "image/gif" ||
    !lessonImageTypes.includes(file.type)
  ) {
    return file;
  }
  try {
    const image = await compressImage(file, {
      maxWidth: 2000,
      maxHeight: 2000,
      // Safari cannot write WebP and would turn a photo into a large PNG.
      type: file.type === "image/jpeg" ? "image/jpeg" : "image/webp",
    });
    return image.size < file.size ? withType(file, image) : file;
  } catch {
    // The original still works when this browser cannot redraw it.
    return file;
  }
}

/** The smaller version under the original name. */
function withType(file: File, smaller: Blob) {
  const extension = smaller.type.split("/")[1].replace("jpeg", "jpg");
  return new File([smaller], `${file.name.replace(/\.[^.]*$/, "")}.${extension}`, {
    type: smaller.type,
  });
}

/** Adds files to the media library. With a kind, only files a lesson can show, made smaller first. */
export function useMediaUpload(kind?: LessonMediaKind) {
  const generateUploadUrl = useMutation(api.family.media.generateUploadUrl);
  const add = useMutation(api.family.media.add);
  const [uploading, setUploading] = useState(0);
  // Set while a video is being compressed.
  const [progress, setProgress] = useState<number>();

  async function shrinkVideo(file: File) {
    setProgress(0);
    try {
      const video = await compressFoodSafetyVideo(file, setProgress);
      return video === file ? file : withType(file, video);
    } finally {
      setProgress(undefined);
    }
  }

  async function upload(files: File[]) {
    setUploading(files.length);
    const added: { storageId: Id<"_storage">; file: File }[] = [];
    for (const original of files) {
      try {
        const file =
          kind === "video" && original.type.startsWith("video/")
            ? await shrinkVideo(original)
            : kind === "image"
              ? await shrinkImage(original)
              : original;
        const problem = kind ? lessonMediaProblem(kind, file) : mediaProblem(file);
        if (problem) {
          toast.error(`${original.name}: ${problem}`);
        } else {
          const storageId = await uploadToStorage({ uploadUrl: await generateUploadUrl(), file });
          await add({ storageId, fileName: file.name });
          added.push({ storageId, file });
        }
      } catch (error) {
        toast.error(
          `${original.name}: ${getUserErrorMessage(error, "Filen kunne ikke uploades. Prøv igen.")}`,
        );
      }
      setUploading((left) => left - 1);
    }
    return added;
  }

  return { uploading, progress, upload };
}

/** The whole window takes files. Otherwise the browser opens one dropped beside the content. */
export function useFileDrop(enabled: boolean, onFiles: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false);
  const onDragOver = useEffectEvent((event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = enabled ? "copy" : "none";
    setDragging(enabled);
  });
  const onDrop = useEffectEvent((event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    setDragging(false);
    const files = [...event.dataTransfer.files];
    if (enabled && files.length) onFiles(files);
  });
  useEffect(() => {
    const over = (event: DragEvent) => onDragOver(event);
    const drop = (event: DragEvent) => onDrop(event);
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    window.addEventListener("dragleave", leave);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
      window.removeEventListener("dragleave", leave);
    };
  }, []);
  return dragging;
}
