export const MEDIA_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
export const MEDIA_VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
export const MAX_MEDIA_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_MEDIA_VIDEO_BYTES = 200 * 1024 * 1024;
export const MAX_MEDIA_NAME_LENGTH = 100;

export function mediaKind(type: string) {
  if (MEDIA_IMAGE_TYPES.includes(type)) return "image";
  if (MEDIA_VIDEO_TYPES.includes(type)) return "video";
  return null;
}

/** Why the file cannot be used, or null. The browser asks before upload, the server after. */
export function mediaProblem({ type, size }: { type: string; size: number }) {
  const kind = mediaKind(type);
  if (!kind) return "Brug et billede i JPEG, PNG, WebP eller AVIF, eller en video i MP4, MOV eller WebM";
  if (kind === "image" && size > MAX_MEDIA_IMAGE_BYTES) return "Billedet må højst fylde 20 MB";
  if (kind === "video" && size > MAX_MEDIA_VIDEO_BYTES) return "Videoen må højst fylde 200 MB";
  return null;
}
