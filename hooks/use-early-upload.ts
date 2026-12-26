"use client";

import { useRef } from "react";
import type { Id } from "@/convex/_generated/dataModel";

/**
 * Uploads each file once and remembers the result, so a form can start the
 * upload before it is submitted. A failed upload is tried again next time.
 * Files that never get submitted are removed by the orphaned upload cleanup.
 */
export function useEarlyUpload(
  upload: (file: File) => Promise<Id<"_storage">>,
) {
  const uploads = useRef(new WeakMap<File, Promise<Id<"_storage">>>());
  return (file: File) => {
    const started = uploads.current.get(file);
    if (started) return started;
    const result = upload(file);
    uploads.current.set(file, result);
    result.catch(() => uploads.current.delete(file));
    return result;
  };
}
