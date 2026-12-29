export const MAX_MEDIA_NAME_LENGTH = 100;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_FILE_BYTES = 200 * 1024 * 1024;

/** Every file type is accepted. The kind decides how the page shows it. */
export function mediaKind(type: string) {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "file";
}

/** Why the file cannot be used, or null. The browser asks before upload, the server after. */
export function mediaProblem({ type, size }: { type: string; size: number }) {
  if (mediaKind(type) === "image" && size > MAX_IMAGE_BYTES) return "Billedet må højst fylde 20 MB";
  if (size > MAX_FILE_BYTES) return "Filen må højst fylde 200 MB";
  return null;
}

export type LessonMediaKind = "image" | "video";
export const lessonImageTypes = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const MAX_LESSON_IMAGE_BYTES = 10 * 1024 * 1024;

/** Why a lesson, recipe or announcement cannot show the file, or null. */
export function lessonMediaProblem(
  kind: LessonMediaKind,
  { type, size }: { type: string; size: number },
) {
  if (kind === "video") {
    return mediaKind(type) === "video" ? mediaProblem({ type, size }) : "Vælg en video";
  }
  if (!lessonImageTypes.includes(type)) return "Brug et billede i JPEG, PNG, WebP eller AVIF";
  return size > MAX_LESSON_IMAGE_BYTES ? "Billedet må højst fylde 10 MB" : null;
}

/** "Menu 2026.pdf" becomes the name "Menu 2026" and the format "PDF". */
export function splitFileName(fileName: string) {
  const match = /^(.+)\.([a-z0-9]{1,10})$/i.exec(fileName.trim());
  return {
    name: (match?.[1] ?? fileName).trim().slice(0, MAX_MEDIA_NAME_LENGTH),
    format: match?.[2].toUpperCase(),
  };
}
