// Screens run on Raspberry Pi 3-class players: keep media to what they decode smoothly.
export const SCREEN_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const SCREEN_VIDEO_TYPES = ["video/mp4"];
export const MAX_SCREEN_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_SCREEN_VIDEO_BYTES = 200 * 1024 * 1024;
// Longest side and shortest side of a 1080p frame.
export const MAX_SCREEN_LONG_SIDE = 1920;
export const MAX_SCREEN_SHORT_SIDE = 1080;
export const DEFAULT_IMAGE_SECONDS = 10;
export const MAX_PLAYLIST_ITEMS = 100;
// The output size the prebuilt player sets for each resolution setting.
export const SCREEN_RESOLUTION_MODES = {
  "720p": "1280x720",
  "1080p": "1920x1080",
  "2160p": "3840x2160",
} as const;
export type ScreenResolution = keyof typeof SCREEN_RESOLUTION_MODES;

// 1080p when the screen can show it, also on 4K screens: the player cannot draw 4K smoothly.
export function recommendedResolution(modes: string[]): ScreenResolution | null {
  if (modes.includes(SCREEN_RESOLUTION_MODES["1080p"])) return "1080p";
  if (modes.includes(SCREEN_RESOLUTION_MODES["720p"])) return "720p";
  return null;
}

export const SCREEN_FIT_CLASSES = {
  contain: "object-contain",
  cover: "object-cover",
  fill: "object-fill",
} as const;

export const HEARTBEAT_INTERVAL_MS = 60_000;
// A screen counts as online for three missed beats.
export const SCREEN_ONLINE_WINDOW_MS = 3 * HEARTBEAT_INTERVAL_MS;
