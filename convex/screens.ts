import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  requireAllLocationAccess,
  requirePermission,
  type OrganizationAuth,
} from "./lib/auth";
import { randomSecret } from "./lib/dashboardShareCrypto";
import { rateLimiter } from "./lib/rateLimits";
import { getEntitlements } from "./lib/features";
import {
  claimStorageForOrganization,
  preserveStorageOwnership,
} from "./lib/storageOwnership";
import {
  recommendedResolution,
  DEFAULT_IMAGE_SECONDS,
  MAX_PLAYLIST_ITEMS,
  MAX_SCREEN_IMAGE_BYTES,
  MAX_SCREEN_VIDEO_BYTES,
  SCREEN_IMAGE_TYPES,
  SCREEN_VIDEO_TYPES,
} from "../lib/screens";

const MAX_SCREENS = 100;
const MAX_MEDIA = 500;
const MAX_NAME_LENGTH = 100;
const MAX_OLD_LINK_MS = 30 * 24 * 60 * 60 * 1000;
const PAIRING_MS = 30 * 60 * 1000;
// No 0/O, 1/I/L, so a code read off a screen is typed right.
const PAIRING_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PAIRING_CODE_LENGTH = 6;
// A device key is 32 random bytes in hex, made by the box on first start.
const DEVICE_KEY_PATTERN = /^[0-9a-f]{64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// A guide left behind by a closed browser tab disappears by itself.
const ORIENTATION_GUIDE_MS = 2 * 60 * 1000;
// Two renewals from the screens page.
const WATCH_MS = 2 * 60 * 1000;
// A free box not started for this long is forgotten; it gets a new code when it returns.
const DEVICE_IDLE_MS = 180 * DAY_MS;

const orientationValidator = v.union(
  v.literal("landscape"),
  v.literal("portrait"),
  v.literal("landscape-flipped"),
  v.literal("portrait-flipped"),
);
const fitValidator = v.union(v.literal("contain"), v.literal("cover"), v.literal("fill"));
const resolutionValidator = v.union(v.literal("720p"), v.literal("1080p"), v.literal("2160p"));
const displayValidator = v.object({ name: v.string(), modes: v.array(v.string()) });
const DEFAULT_FIT = "contain";
const DEFAULT_RESOLUTION = "1080p";
const kindValidator = v.union(v.literal("image"), v.literal("video"));
const playlistItemValidator = v.object({
  mediaId: v.id("screenMedia"),
  seconds: v.union(v.number(), v.null()),
  fit: fitValidator,
});

async function requireScreenManager(ctx: QueryCtx | MutationCtx) {
  const auth = await requirePermission(ctx, "screens.manage");
  if (auth.kioskModeEnabled) throw new ConvexError("Du har ikke adgang");
  // Media is shared by every location's screens, so managers need the whole organization.
  requireAllLocationAccess(auth);
  return auth;
}

function normalizeName(value: string) {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) throw new ConvexError("Navnet skal udfyldes");
  if (name.length > MAX_NAME_LENGTH) {
    throw new ConvexError(`Navnet må højst være ${MAX_NAME_LENGTH} tegn`);
  }
  return name;
}

function validateSeconds(seconds: number) {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
    throw new ConvexError("Visningstiden skal være mellem 1 og 3600 sekunder");
  }
  return seconds;
}

async function getOwnScreen(ctx: QueryCtx | MutationCtx, auth: OrganizationAuth, screenId: Id<"screens">) {
  const screen = await ctx.db.get("screens", screenId);
  if (!screen || screen.organizationId !== auth.organizationId) {
    throw new ConvexError("Skærmen blev ikke fundet");
  }
  return screen;
}

async function getOwnMedia(ctx: QueryCtx | MutationCtx, auth: OrganizationAuth, mediaId: Id<"screenMedia">) {
  const media = await ctx.db.get("screenMedia", mediaId);
  if (!media || media.organizationId !== auth.organizationId) {
    throw new ConvexError("Mediet blev ikke fundet");
  }
  return media;
}

async function requireOwnLocation(ctx: MutationCtx, auth: OrganizationAuth, locationId: Id<"locations">) {
  const location = await ctx.db.get("locations", locationId);
  if (!location || location.organizationId !== auth.organizationId) {
    throw new ConvexError("Lokationen blev ikke fundet");
  }
}

function listScreens(ctx: QueryCtx | MutationCtx, organizationId: string) {
  return ctx.db
    .query("screens")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .take(MAX_SCREENS);
}

function listMedia(ctx: QueryCtx | MutationCtx, organizationId: string) {
  return ctx.db
    .query("screenMedia")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .take(MAX_MEDIA);
}

export const overview = query({
  args: {},
  returns: v.object({
    screens: v.array(
      v.object({
        id: v.id("screens"),
        name: v.string(),
        locationId: v.id("locations"),
        locationName: v.string(),
        orientation: orientationValidator,
        resolution: resolutionValidator,
        token: v.string(),
        lastSeenAt: v.union(v.number(), v.null()),
        oldLinkExpiresAt: v.union(v.number(), v.null()),
        playlist: v.array(playlistItemValidator),
        deviceCount: v.number(),
        // What the attached boxes read from their screens.
        displays: v.array(displayValidator),
      }),
    ),
    media: v.array(
      v.object({
        id: v.id("screenMedia"),
        name: v.string(),
        kind: kindValidator,
        seconds: v.number(),
        url: v.union(v.string(), v.null()),
        screenCount: v.number(),
      }),
    ),
    locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
  }),
  handler: async (ctx) => {
    const { organizationId } = await requireScreenManager(ctx);
    const [screens, media, locations, devices, beats] = await Promise.all([
      listScreens(ctx, organizationId),
      listMedia(ctx, organizationId),
      ctx.db
        .query("locations")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(500),
      ctx.db
        .query("screenDevices")
        .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
        .take(1000),
      ctx.db
        .query("screenHeartbeats")
        .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
        .take(MAX_SCREENS),
    ]);
    const lastSeen = new Map(beats.map((beat) => [beat.screenId, beat.lastSeenAt]));
    const locationNames = new Map(locations.map((location) => [location._id, location.name]));
    return {
      screens: screens
        .map((screen) => ({
          id: screen._id,
          name: screen.name,
          locationId: screen.locationId,
          locationName: locationNames.get(screen.locationId) ?? "",
          orientation: screen.orientation,
          resolution: screen.resolution ?? DEFAULT_RESOLUTION,
          token: screen.token,
          lastSeenAt: lastSeen.get(screen._id) ?? null,
          oldLinkExpiresAt: activePreviousToken(screen, Date.now())
            ? (screen.previousTokenExpiresAt ?? null)
            : null,
          playlist: screen.playlist.map((item) => ({
            mediaId: item.mediaId,
            seconds: item.seconds ?? null,
            fit: item.fit ?? DEFAULT_FIT,
          })),
          deviceCount: devices.filter((device) => device.screenId === screen._id).length,
          displays: devices.flatMap((device) =>
            device.screenId === screen._id && device.display ? [device.display] : [],
          ),
        }))
        .sort((left, right) => left.name.localeCompare(right.name, "da")),
      media: await Promise.all(
        media
          .sort((left, right) => right.createdAt - left.createdAt)
          .map(async (item) => ({
            id: item._id,
            name: item.name,
            kind: item.kind,
            seconds: item.seconds,
            url: await ctx.storage.getUrl(item.storageId),
            screenCount: screens.filter((screen) =>
              screen.playlist.some((entry) => entry.mediaId === item._id),
            ).length,
          })),
      ),
      locations: locations.map((location) => ({ id: location._id, name: location.name })),
    };
  },
});

// Separate from overview, so a slide change does not re-read every screen and media file.
export const nowPlaying = query({
  args: {},
  returns: v.array(v.object({ screenId: v.id("screens"), mediaId: v.id("screenMedia") })),
  handler: async (ctx) => {
    const { organizationId } = await requireScreenManager(ctx);
    const rows = await ctx.db
      .query("screenPlaying")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .take(MAX_SCREENS);
    return rows.map((row) => ({ screenId: row.screenId, mediaId: row.mediaId }));
  },
});

function getWatch(ctx: QueryCtx | MutationCtx, organizationId: string) {
  return ctx.db
    .query("screenWatches")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .unique();
}

// The screens page renews this while it is visible, so players report every slide.
export const watchPlaying = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const { organizationId } = await requireScreenManager(ctx);
    const expiresAt = Date.now() + WATCH_MS;
    const watch = await getWatch(ctx, organizationId);
    if (watch) await ctx.db.patch("screenWatches", watch._id, { expiresAt });
    else await ctx.db.insert("screenWatches", { organizationId, expiresAt });
    await ctx.scheduler.runAt(expiresAt, internal.screens.expireWatch, { organizationId });
    return null;
  },
});

export const expireWatch = internalMutation({
  args: { organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const watch = await getWatch(ctx, args.organizationId);
    // A later renewal has its own timer.
    if (watch && watch.expiresAt <= Date.now()) await ctx.db.delete("screenWatches", watch._id);
    return null;
  },
});

const screenInput = {
  name: v.string(),
  locationId: v.id("locations"),
};

const INVALID_CODE = "Koden findes ikke eller er udløbet. Tjek koden på skærmen";
// Wrong codes are returned, not thrown: a throw would roll back the rate limit too.
const pairResultValidator = v.union(
  v.object({ ok: v.literal(true), screenId: v.id("screens") }),
  v.object({ ok: v.literal(false), error: v.string() }),
);

// A free box or a live short code, ready to attach; null when the code is wrong.
async function findCode(ctx: MutationCtx, auth: OrganizationAuth, value: string) {
  const limit = await rateLimiter.limit(ctx, "screenPairingAttempt", { key: auth.organizationId });
  if (!limit.ok) throw new ConvexError("For mange forsøg. Vent et øjeblik og prøv igen");
  const code = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!code) return null;
  // A box keeps its code, which only attaches it while it is free.
  const device = await ctx.db
    .query("screenDevices")
    .withIndex("by_code", (q) => q.eq("code", code))
    .first();
  if (device) return device.screenId ? null : { deviceId: device._id, pairingId: null };
  const pairing = await ctx.db
    .query("screenPairings")
    .withIndex("by_code", (q) => q.eq("code", code))
    .first();
  return pairing && !pairing.screenId && pairing.expiresAt > Date.now()
    ? { deviceId: null, pairingId: pairing._id }
    : null;
}

async function attach(
  ctx: MutationCtx,
  auth: OrganizationAuth,
  found: NonNullable<Awaited<ReturnType<typeof findCode>>>,
  screenId: Id<"screens">,
) {
  if (found.deviceId) {
    await ctx.db.patch("screenDevices", found.deviceId, { screenId, organizationId: auth.organizationId });
  } else if (found.pairingId) {
    await ctx.db.patch("screenPairings", found.pairingId, { screenId });
  }
}

// A screen starts from the box showing the code, so it is never set up without one.
export const createScreen = mutation({
  args: { ...screenInput, code: v.string() },
  returns: pairResultValidator,
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    await requireOwnLocation(ctx, auth, args.locationId);
    const name = normalizeName(args.name);
    if ((await listScreens(ctx, auth.organizationId)).length >= MAX_SCREENS) {
      throw new ConvexError(`Organisationen kan højst have ${MAX_SCREENS} skærme`);
    }
    const found = await findCode(ctx, auth, args.code);
    if (!found) return { ok: false as const, error: INVALID_CODE };
    const display = found.deviceId ? (await ctx.db.get("screenDevices", found.deviceId))?.display : undefined;
    const screenId = await ctx.db.insert("screens", {
      organizationId: auth.organizationId,
      locationId: args.locationId,
      name,
      orientation: "landscape",
      resolution: (display && recommendedResolution(display.modes)) ?? DEFAULT_RESOLUTION,
      token: randomSecret(),
      playlist: [],
      updatedAt: Date.now(),
    });
    await attach(ctx, auth, found, screenId);
    return { ok: true as const, screenId };
  },
});

export const updateScreen = mutation({
  args: {
    screenId: v.id("screens"),
    ...screenInput,
    orientation: orientationValidator,
    // Left out by older clients: the current value is kept.
    resolution: v.optional(resolutionValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    await requireOwnLocation(ctx, auth, args.locationId);
    await ctx.db.patch("screens", screen._id, {
      name: normalizeName(args.name),
      locationId: args.locationId,
      orientation: args.orientation,
      orientationGuide: undefined,
      resolution: args.resolution ?? screen.resolution,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const deleteScreen = mutation({
  args: { screenId: v.id("screens") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    await freeDevices(ctx, screen._id);
    const beat = await ctx.db
      .query("screenHeartbeats")
      .withIndex("by_screenId", (q) => q.eq("screenId", screen._id))
      .unique();
    if (beat) await ctx.db.delete("screenHeartbeats", beat._id);
    const playing = await ctx.db
      .query("screenPlaying")
      .withIndex("by_screenId", (q) => q.eq("screenId", screen._id))
      .unique();
    if (playing) await ctx.db.delete("screenPlaying", playing._id);
    await ctx.db.delete("screens", screen._id);
    return null;
  },
});

// The boxes go back to showing their code.
async function freeDevices(ctx: MutationCtx, screenId: Id<"screens">) {
  const devices = await ctx.db
    .query("screenDevices")
    .withIndex("by_screenId", (q) => q.eq("screenId", screenId))
    .take(100);
  for (const device of devices) {
    await ctx.db.patch("screenDevices", device._id, {
      screenId: undefined,
      organizationId: undefined,
    });
  }
  return devices.length;
}

export const disconnectDevices = mutation({
  args: { screenId: v.id("screens") },
  returns: v.number(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    return await freeDevices(ctx, screen._id);
  },
});

function activePreviousToken(screen: Doc<"screens">, now: number) {
  return screen.previousToken &&
    screen.previousTokenExpiresAt !== undefined &&
    screen.previousTokenExpiresAt > now
    ? screen.previousToken
    : null;
}

// The old link keeps working until oldLinkExpiresAt, or stops at once when it is null.
// A screen keeps one old link: a newer change ends the one before.
export const regenerateScreenLink = mutation({
  args: {
    screenId: v.id("screens"),
    oldLinkExpiresAt: v.union(v.number(), v.null()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    const now = Date.now();
    const expiresAt = args.oldLinkExpiresAt;
    if (expiresAt !== null && (expiresAt <= now || expiresAt > now + MAX_OLD_LINK_MS)) {
      throw new ConvexError("Det gamle link kan højst virke i 30 dage");
    }
    const token = randomSecret();
    await ctx.db.patch("screens", screen._id, {
      token,
      previousToken: expiresAt === null ? undefined : screen.token,
      previousTokenExpiresAt: expiresAt ?? undefined,
      updatedAt: now,
    });
    if (expiresAt !== null) {
      await ctx.scheduler.runAt(expiresAt, internal.screens.expireOldLink, {
        screenId: screen._id,
        token: screen.token,
      });
    }
    return token;
  },
});

export const endOldLink = mutation({
  args: { screenId: v.id("screens") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    await ctx.db.patch("screens", screen._id, {
      previousToken: undefined,
      previousTokenExpiresAt: undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// Shows an arrow on the screen in the given orientation, so it can be checked before saving.
// null clears it.
export const showOrientationGuide = mutation({
  args: { screenId: v.id("screens"), orientation: v.union(orientationValidator, v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    if (!args.orientation) {
      if (screen.orientationGuide) await ctx.db.patch("screens", screen._id, { orientationGuide: undefined });
      return null;
    }
    const expiresAt = Date.now() + ORIENTATION_GUIDE_MS;
    await ctx.db.patch("screens", screen._id, { orientationGuide: { orientation: args.orientation, expiresAt } });
    await ctx.scheduler.runAt(expiresAt, internal.screens.expireOrientationGuide, { screenId: screen._id });
    return null;
  },
});

export const expireOrientationGuide = internalMutation({
  args: { screenId: v.id("screens") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const screen = await ctx.db.get("screens", args.screenId);
    // A later choice has its own timer.
    if (screen?.orientationGuide && screen.orientationGuide.expiresAt <= Date.now()) {
      await ctx.db.patch("screens", screen._id, { orientationGuide: undefined });
    }
    return null;
  },
});

// Clearing the token at expiry also updates players still open on the old link.
export const expireOldLink = internalMutation({
  args: { screenId: v.id("screens"), token: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const screen = await ctx.db.get("screens", args.screenId);
    if (screen?.previousToken === args.token) {
      await ctx.db.patch("screens", screen._id, {
        previousToken: undefined,
        previousTokenExpiresAt: undefined,
      });
    }
    return null;
  },
});

export const savePlaylist = mutation({
  args: {
    screenId: v.id("screens"),
    items: v.array(v.object({ ...playlistItemValidator.fields, fit: v.optional(fitValidator) })),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    if (args.items.length > MAX_PLAYLIST_ITEMS) {
      throw new ConvexError(`En playliste kan højst have ${MAX_PLAYLIST_ITEMS} elementer`);
    }
    for (const item of args.items) {
      await getOwnMedia(ctx, auth, item.mediaId);
      if (item.seconds !== null) validateSeconds(item.seconds);
    }
    await ctx.db.patch("screens", screen._id, {
      playlist: args.items.map((item) => ({
        mediaId: item.mediaId,
        seconds: item.seconds ?? undefined,
        fit: item.fit,
      })),
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const generateMediaUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await requireScreenManager(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const addMedia = mutation({
  args: { storageId: v.id("_storage"), name: v.string() },
  returns: v.id("screenMedia"),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const file = await ctx.db.system.get("_storage", args.storageId);
    if (!file) throw new ConvexError("Uploaden blev ikke fundet");
    // Claimed first, so another organization's file is rejected before it is inspected.
    await claimStorageForOrganization(ctx, auth.organizationId, args.storageId);
    const type = file.contentType ?? "";
    const kind = SCREEN_IMAGE_TYPES.includes(type)
      ? "image"
      : SCREEN_VIDEO_TYPES.includes(type)
        ? "video"
        : null;
    if (!kind) {
      throw new ConvexError("Brug et billede i JPEG, PNG eller WebP, eller en MP4-video");
    }
    if (kind === "image" && file.size > MAX_SCREEN_IMAGE_BYTES) {
      throw new ConvexError("Billedet må højst fylde 20 MB");
    }
    if (kind === "video" && file.size > MAX_SCREEN_VIDEO_BYTES) {
      throw new ConvexError("Videoen må højst fylde 200 MB");
    }
    const existing = await ctx.db
      .query("screenMedia")
      .withIndex("by_storageId", (q) => q.eq("storageId", args.storageId))
      .first();
    if (existing) throw new ConvexError("Uploaden blev ikke fundet");
    if ((await listMedia(ctx, auth.organizationId)).length >= MAX_MEDIA) {
      throw new ConvexError(`Organisationen kan højst have ${MAX_MEDIA} medier`);
    }
    return await ctx.db.insert("screenMedia", {
      organizationId: auth.organizationId,
      storageId: args.storageId,
      kind,
      name: normalizeName(args.name),
      seconds: DEFAULT_IMAGE_SECONDS,
      createdAt: Date.now(),
    });
  },
});

export const updateMedia = mutation({
  args: { mediaId: v.id("screenMedia"), name: v.string(), seconds: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const media = await getOwnMedia(ctx, auth, args.mediaId);
    await ctx.db.patch("screenMedia", media._id, {
      name: normalizeName(args.name),
      seconds: validateSeconds(args.seconds),
    });
    return null;
  },
});

// Also removes the media from every playlist that shows it.
export const deleteMedia = mutation({
  args: { mediaId: v.id("screenMedia") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const media = await getOwnMedia(ctx, auth, args.mediaId);
    for (const screen of await listScreens(ctx, auth.organizationId)) {
      if (!screen.playlist.some((item) => item.mediaId === media._id)) continue;
      await ctx.db.patch("screens", screen._id, {
        playlist: screen.playlist.filter((item) => item.mediaId !== media._id),
        updatedAt: Date.now(),
      });
    }
    const playing = await ctx.db
      .query("screenPlaying")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .take(MAX_SCREENS);
    for (const row of playing) {
      if (row.mediaId === media._id) await ctx.db.delete("screenPlaying", row._id);
    }
    await ctx.db.delete("screenMedia", media._id);
    await preserveStorageOwnership(ctx, auth.organizationId, media.storageId);
    return null;
  },
});

async function getActiveScreen(ctx: QueryCtx | MutationCtx, token: string) {
  const screen =
    (await ctx.db
      .query("screens")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique()) ??
    (await ctx.db
      .query("screens")
      .withIndex("by_previousToken", (q) => q.eq("previousToken", token))
      .unique());
  if (!screen || (screen.token !== token && !activePreviousToken(screen, Date.now()))) {
    return null;
  }
  const entitlements = await getEntitlements(ctx, screen.organizationId);
  return entitlements?.status === "suspended" ? null : screen;
}

// Public: the secret link is the screen's only credential.
export const getPlayer = query({
  args: { token: v.string() },
  returns: v.union(
    v.object({
      name: v.string(),
      orientation: orientationValidator,
      // Set while an administrator picks an orientation: the screen shows an arrow instead.
      guide: v.union(orientationValidator, v.null()),
      resolution: resolutionValidator,
      items: v.array(
        v.object({
          key: v.string(),
          mediaId: v.id("screenMedia"),
          kind: kindValidator,
          url: v.string(),
          seconds: v.number(),
          fit: fitValidator,
        }),
      ),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const screen = await getActiveScreen(ctx, args.token);
    if (!screen) return null;
    const media = await Promise.all(
      screen.playlist.map((item) => ctx.db.get("screenMedia", item.mediaId)),
    );
    const items = await Promise.all(
      screen.playlist.map(async (item, index) => {
        const entry: Doc<"screenMedia"> | null = media[index];
        if (!entry || entry.organizationId !== screen.organizationId) return null;
        const url = await ctx.storage.getUrl(entry.storageId);
        return url
          ? {
              // Stable per stored file, so the player can cache by it.
              key: entry.storageId,
              mediaId: entry._id,
              kind: entry.kind,
              url,
              seconds: item.seconds ?? entry.seconds,
              fit: item.fit ?? DEFAULT_FIT,
            }
          : null;
      }),
    );
    return {
      name: screen.name,
      orientation: screen.orientation,
      guide: screen.orientationGuide?.orientation ?? null,
      resolution: screen.resolution ?? DEFAULT_RESOLUTION,
      items: items.filter((item) => item !== null),
    };
  },
});

// Public: whether the player should report each slide, or only with its heartbeat.
export const isWatched = query({
  args: { token: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const screen = await getActiveScreen(ctx, args.token);
    return screen !== null && (await getWatch(ctx, screen.organizationId)) !== null;
  },
});

async function savePlaying(ctx: MutationCtx, screen: Doc<"screens">, mediaId: Id<"screenMedia">) {
  if (!screen.playlist.some((item) => item.mediaId === mediaId)) return;
  const playing = await ctx.db
    .query("screenPlaying")
    .withIndex("by_screenId", (q) => q.eq("screenId", screen._id))
    .unique();
  if (!playing) {
    await ctx.db.insert("screenPlaying", {
      organizationId: screen.organizationId,
      screenId: screen._id,
      mediaId,
    });
  } else if (playing.mediaId !== mediaId) {
    await ctx.db.patch("screenPlaying", playing._id, { mediaId });
  }
}

export const heartbeat = mutation({
  args: { token: v.string(), mediaId: v.optional(v.id("screenMedia")) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const screen = await getActiveScreen(ctx, args.token);
    if (!screen) return null;
    const beat = await ctx.db
      .query("screenHeartbeats")
      .withIndex("by_screenId", (q) => q.eq("screenId", screen._id))
      .unique();
    if (beat) {
      await ctx.db.patch("screenHeartbeats", beat._id, { lastSeenAt: Date.now() });
    } else {
      await ctx.db.insert("screenHeartbeats", {
        organizationId: screen.organizationId,
        screenId: screen._id,
        lastSeenAt: Date.now(),
      });
    }
    if (args.mediaId) await savePlaying(ctx, screen, args.mediaId);
    return null;
  },
});

// Public: the player reports each slide it starts while someone watches the screens page.
export const reportPlaying = mutation({
  args: { token: v.string(), mediaId: v.id("screenMedia") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const screen = await getActiveScreen(ctx, args.token);
    if (screen) await savePlaying(ctx, screen, args.mediaId);
    return null;
  },
});

// Public: a box with no link asks for a code to show on its screen.
export const startPairing = mutation({
  args: {},
  returns: v.object({ deviceKey: v.string() }),
  handler: async (ctx) => {
    const limit = await rateLimiter.limit(ctx, "screenPairingStart");
    if (!limit.ok) throw new ConvexError("For mange forsøg. Vent et øjeblik og prøv igen");
    const now = Date.now();
    const code = await newPairingCode(ctx);
    const deviceKey = randomSecret();
    const expiresAt = now + PAIRING_MS;
    const pairingId = await ctx.db.insert("screenPairings", { code, deviceKey, expiresAt });
    await ctx.scheduler.runAt(expiresAt, internal.screens.deletePairing, { pairingId });
    return { deviceKey };
  },
});

// Unique across short-lived pairings and boxes.
async function newPairingCode(ctx: MutationCtx) {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(PAIRING_CODE_LENGTH));
    const code = [...bytes].map((byte) => PAIRING_ALPHABET[byte % PAIRING_ALPHABET.length]).join("");
    const [pairing, device] = await Promise.all([
      ctx.db
        .query("screenPairings")
        .withIndex("by_code", (q) => q.eq("code", code))
        .first(),
      ctx.db
        .query("screenDevices")
        .withIndex("by_code", (q) => q.eq("code", code))
        .first(),
    ]);
    if (!pairing && !device) return code;
  }
}

function getDevice(ctx: QueryCtx | MutationCtx, deviceKey: string) {
  return ctx.db
    .query("screenDevices")
    .withIndex("by_deviceKey", (q) => q.eq("deviceKey", deviceKey))
    .unique();
}

// Public: a box with a key on disk registers it on every start.
export const registerDevice = mutation({
  args: { deviceKey: v.string(), display: v.optional(displayValidator) },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (!DEVICE_KEY_PATTERN.test(args.deviceKey)) throw new ConvexError("Ugyldig enhed");
    const display = args.display && {
      name: args.display.name.trim().slice(0, 100),
      modes: [...new Set(args.display.modes.slice(0, 100).filter((mode) => /^\d{3,4}x\d{3,4}$/.test(mode)))].slice(0, 40),
    };
    const now = Date.now();
    const device = await getDevice(ctx, args.deviceKey);
    if (device) {
      const displayChanged = display && JSON.stringify(display) !== JSON.stringify(device.display);
      if (displayChanged || now - device.seenAt > DAY_MS) {
        await ctx.db.patch("screenDevices", device._id, { seenAt: now, ...(displayChanged ? { display } : {}) });
      }
      return null;
    }
    const limit = await rateLimiter.limit(ctx, "screenPairingStart");
    if (!limit.ok) throw new ConvexError("For mange forsøg. Vent et øjeblik og prøv igen");
    const deviceId = await ctx.db.insert("screenDevices", {
      deviceKey: args.deviceKey,
      code: await newPairingCode(ctx),
      display,
      seenAt: now,
    });
    await ctx.scheduler.runAt(now + DEVICE_IDLE_MS, internal.screens.forgetIdleDevice, { deviceId });
    return null;
  },
});

// Public: the device key is the only way to read a box's screen.
export const deviceStatus = query({
  args: { deviceKey: v.string() },
  returns: v.union(v.object({ code: v.string(), token: v.union(v.string(), v.null()) }), v.null()),
  handler: async (ctx, args) => {
    const device = await getDevice(ctx, args.deviceKey);
    if (!device) return null;
    const screen = device.screenId ? await ctx.db.get("screens", device.screenId) : null;
    return { code: device.code, token: screen?.token ?? null };
  },
});

export const forgetIdleDevice = internalMutation({
  args: { deviceId: v.id("screenDevices") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const device = await ctx.db.get("screenDevices", args.deviceId);
    if (!device) return null;
    const due = device.seenAt + DEVICE_IDLE_MS;
    if (device.screenId || due > Date.now()) {
      await ctx.scheduler.runAt(Math.max(due, Date.now() + DAY_MS), internal.screens.forgetIdleDevice, args);
    } else {
      await ctx.db.delete("screenDevices", device._id);
    }
    return null;
  },
});

// Public: the device key is the only way to read a pairing.
export const pairingStatus = query({
  args: { deviceKey: v.string() },
  returns: v.union(v.object({ code: v.string(), token: v.union(v.string(), v.null()) }), v.null()),
  handler: async (ctx, args) => {
    const pairing = await ctx.db
      .query("screenPairings")
      .withIndex("by_deviceKey", (q) => q.eq("deviceKey", args.deviceKey))
      .unique();
    if (!pairing || pairing.expiresAt <= Date.now()) return null;
    const screen = pairing.screenId ? await ctx.db.get("screens", pairing.screenId) : null;
    return { code: pairing.code, token: screen?.token ?? null };
  },
});

export const pairScreen = mutation({
  args: { screenId: v.id("screens"), code: v.string() },
  returns: pairResultValidator,
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    const found = await findCode(ctx, auth, args.code);
    if (!found) return { ok: false as const, error: INVALID_CODE };
    await attach(ctx, auth, found, screen._id);
    return { ok: true as const, screenId: screen._id };
  },
});

export const deletePairing = internalMutation({
  args: { pairingId: v.id("screenPairings") },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (await ctx.db.get("screenPairings", args.pairingId)) {
      await ctx.db.delete("screenPairings", args.pairingId);
    }
    return null;
  },
});
