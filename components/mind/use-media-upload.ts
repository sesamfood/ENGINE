"use client";

import { useMutation } from "convex/react";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { compressFoodSafetyVideo } from "@/lib/food-safety-video";
import { lessonMediaProblem, mediaProblem, type LessonMediaKind } from "@/lib/mind/media";
import { uploadToStorage } from "@/lib/upload-to-storage";
import { getUserErrorMessage } from "@/lib/user-errors";

/** Adds files to the media library. With a kind, only files a lesson can show, and smaller videos. */
export function useMediaUpload(kind?: LessonMediaKind) {
  const generateUploadUrl = useMutation(api.mind.media.generateUploadUrl);
  const add = useMutation(api.mind.media.add);
  const [uploading, setUploading] = useState(0);
  // Set while a video is being compressed.
  const [progress, setProgress] = useState<number>();

  async function compress(file: File) {
    setProgress(0);
    try {
      const video = await compressFoodSafetyVideo(file, setProgress);
      if (video === file) return file;
      return new File([video], `${file.name.replace(/\.[^.]*$/, "")}.mp4`, { type: video.type });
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
            ? await compress(original)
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
