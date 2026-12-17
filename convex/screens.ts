import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import {
  requireAllLocationAccess,
  requirePermission,
  type OrganizationAuth,
} from "./lib/auth";
import { randomSecret } from "./lib/dashboardShareCrypto";
import {
  combineDisabledFeatures,
  getEntitlements,
  getOrganizationDisabledFeatures,
} from "./lib/features";
import {
  claimStorageForOrganization,
  preserveStorageOwnership,
} from "./lib/storageOwnership";
import {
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

const orientationValidator = v.union(v.literal("landscape"), v.literal("portrait"));
const kindValidator = v.union(v.literal("image"), v.literal("video"));
const playlistItemValidator = v.object({
  mediaId: v.id("screenMedia"),
  seconds: v.union(v.number(), v.null()),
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
        token: v.string(),
        lastSeenAt: v.union(v.number(), v.null()),
        playlist: v.array(playlistItemValidator),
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
    const [screens, media, locations] = await Promise.all([
      listScreens(ctx, organizationId),
      listMedia(ctx, organizationId),
      ctx.db
        .query("locations")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(500),
    ]);
    const locationNames = new Map(locations.map((location) => [location._id, location.name]));
    return {
      screens: screens
        .map((screen) => ({
          id: screen._id,
          name: screen.name,
          locationId: screen.locationId,
          locationName: locationNames.get(screen.locationId) ?? "",
          orientation: screen.orientation,
          token: screen.token,
          lastSeenAt: screen.lastSeenAt ?? null,
          playlist: screen.playlist.map((item) => ({
            mediaId: item.mediaId,
            seconds: item.seconds ?? null,
          })),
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

const screenInput = {
  name: v.string(),
  locationId: v.id("locations"),
  orientation: orientationValidator,
};

export const createScreen = mutation({
  args: screenInput,
  returns: v.id("screens"),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    await requireOwnLocation(ctx, auth, args.locationId);
    if ((await listScreens(ctx, auth.organizationId)).length >= MAX_SCREENS) {
      throw new ConvexError(`Organisationen kan højst have ${MAX_SCREENS} skærme`);
    }
    return await ctx.db.insert("screens", {
      organizationId: auth.organizationId,
      locationId: args.locationId,
      name: normalizeName(args.name),
      orientation: args.orientation,
      token: randomSecret(),
      playlist: [],
      updatedAt: Date.now(),
    });
  },
});

export const updateScreen = mutation({
  args: { screenId: v.id("screens"), ...screenInput },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    await requireOwnLocation(ctx, auth, args.locationId);
    await ctx.db.patch("screens", screen._id, {
      name: normalizeName(args.name),
      locationId: args.locationId,
      orientation: args.orientation,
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
    await ctx.db.delete("screens", screen._id);
    return null;
  },
});

// The old link stops working at once.
export const regenerateScreenLink = mutation({
  args: { screenId: v.id("screens") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireScreenManager(ctx);
    const screen = await getOwnScreen(ctx, auth, args.screenId);
    await ctx.db.patch("screens", screen._id, {
      token: randomSecret(),
      lastSeenAt: undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const savePlaylist = mutation({
  args: { screenId: v.id("screens"), items: v.array(playlistItemValidator) },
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
    await claimStorageForOrganization(ctx, auth.organizationId, args.storageId);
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
    await ctx.db.delete("screenMedia", media._id);
    await preserveStorageOwnership(ctx, auth.organizationId, media.storageId);
    return null;
  },
});

async function getActiveScreen(ctx: QueryCtx | MutationCtx, token: string) {
  const screen = await ctx.db
    .query("screens")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique();
  if (!screen) return null;
  const [entitlements, disabled] = await Promise.all([
    getEntitlements(ctx, screen.organizationId),
    getOrganizationDisabledFeatures(ctx, screen.organizationId),
  ]);
  if (
    entitlements?.status === "suspended" ||
    combineDisabledFeatures(disabled, entitlements).includes("screens")
  ) {
    return null;
  }
  return screen;
}

// Public: the secret link is the screen's only credential.
export const getPlayer = query({
  args: { token: v.string() },
  returns: v.union(
    v.object({
      name: v.string(),
      orientation: orientationValidator,
      items: v.array(
        v.object({
          key: v.string(),
          kind: kindValidator,
          url: v.string(),
          seconds: v.number(),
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
              kind: entry.kind,
              url,
              seconds: item.seconds ?? entry.seconds,
            }
          : null;
      }),
    );
    return {
      name: screen.name,
      orientation: screen.orientation,
      items: items.filter((item) => item !== null),
    };
  },
});

export const heartbeat = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const screen = await getActiveScreen(ctx, args.token);
    if (screen) await ctx.db.patch("screens", screen._id, { lastSeenAt: Date.now() });
    return null;
  },
});
