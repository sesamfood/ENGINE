"use client";

import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { PhotoField } from "@/components/photo-field";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { uploadToStorage } from "@/lib/upload-to-storage";
import { getUserErrorMessage } from "@/lib/user-errors";

const MAX_BYTES = 10 * 1024 * 1024;

/** Uploads right away and hands back the stored file. */
export function ImageField({
  label,
  purpose,
  url,
  clearLabel = "Fjern billede",
  onChange,
  onBusy,
}: {
  label: string;
  purpose: "module" | "announcement";
  /** The image already saved, if any. */
  url: string | null;
  clearLabel?: string;
  onChange: (storageId: Id<"_storage"> | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const generateUploadUrl = useMutation(api.mind.images.generateUploadUrl);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  async function select(next: File | null) {
    setFile(next);
    if (!next) {
      onChange(null);
      return;
    }
    setUploading(true);
    onBusy(true);
    try {
      onChange(
        await uploadToStorage({
          uploadUrl: await generateUploadUrl({ for: purpose }),
          file: next,
        }),
      );
    } catch (error) {
      setFile(null);
      onChange(null);
      toast.error(getUserErrorMessage(error, "Billedet kunne ikke uploades. Prøv igen."));
    } finally {
      setUploading(false);
      onBusy(false);
    }
  }

  if (url && !file) {
    return (
      <div className="flex max-w-md flex-col items-start gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- signed storage URL */}
        <img src={url} alt="" className="aspect-video w-full rounded-lg bg-muted object-contain" />
        <Button type="button" variant="outline" onClick={() => onChange(null)}>
          {clearLabel}
        </Button>
      </div>
    );
  }
  return (
    <div className="max-w-md">
      <PhotoField
        label={label}
        file={file}
        camera={false}
        maxFileSize={MAX_BYTES}
        disabled={uploading}
        onChange={(next) => void select(next)}
      />
      {uploading ? <FieldDescription>Uploader billedet …</FieldDescription> : null}
    </div>
  );
}
