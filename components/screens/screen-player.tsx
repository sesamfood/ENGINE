"use client";

import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowUpIcon } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { SCREEN_TOKEN_KEY, ScreenPairing } from "@/components/screens/screen-pairing";
import { api } from "@/convex/_generated/api";
import { HEARTBEAT_INTERVAL_MS, SCREEN_FIT_CLASSES, SCREEN_RESOLUTION_MODES } from "@/lib/screens";
import { cn } from "@/lib/utils";

type Player = NonNullable<FunctionReturnType<typeof api.screens.getPlayer>>;
type Item = Player["items"][number];

const CACHE_NAME = "screen-media-v1";
// apps/engine/public/sw.js serves this page and its scripts from here when the network is down.
const PAGE_CACHE = "screen-page-v1";
const cacheKey = (key: string) => `/screen-media/${key}`;

// Keeps exactly the playlist's files in the Cache API, so playback survives a network drop.
async function syncCache(items: Item[]) {
  if (!("caches" in window)) return;
  const cache = await caches.open(CACHE_NAME);
  const wanted = new Set(items.map((item) => cacheKey(item.key)));
  for (const request of await cache.keys()) {
    if (!wanted.has(new URL(request.url).pathname)) await cache.delete(request);
  }
  for (const item of items) {
    if (await cache.match(cacheKey(item.key))) continue;
    try {
      const response = await fetch(item.url);
      if (response.ok) await cache.put(cacheKey(item.key), response);
    } catch {
      // Try again when the playlist next changes or the page reloads.
    }
  }
}

const noSubscription = () => () => {};

// Keeps exactly this page and the scripts it loaded in the cache.
async function cachePage() {
  if (!("caches" in window)) return;
  // /screen is what the box opens on boot.
  const urls = new Set([window.location.href, `${window.location.origin}/screen`]);
  for (const entry of performance.getEntriesByType("resource")) {
    const url = new URL(entry.name);
    if (url.origin === window.location.origin && url.pathname.startsWith("/_next/static/")) urls.add(url.href);
  }
  const cache = await caches.open(PAGE_CACHE);
  await cache.addAll([...urls]);
  for (const request of await cache.keys()) {
    if (!urls.has(request.url)) await cache.delete(request);
  }
}

function useMediaSource(item: Item) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    void (async () => {
      const cached =
        "caches" in window
          ? await caches.match(cacheKey(item.key), { cacheName: CACHE_NAME }).catch(() => undefined)
          : undefined;
      if (cached) objectUrl = URL.createObjectURL(await cached.blob());
      if (cancelled) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      } else {
        setSource(objectUrl ?? item.url);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.key, item.url]);
  return source;
}

function Slide({
  item,
  loop,
  onDone,
}: {
  item: Item;
  loop: boolean;
  onDone: () => void;
}) {
  const source = useMediaSource(item);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!source || item.kind !== "image") return;
    const timer = window.setTimeout(onDone, item.seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [item.kind, item.seconds, onDone, source]);

  useEffect(() => {
    if (!failed) return;
    // Skip a broken file without spinning through the playlist. A playlist of one keeps the
    // same slide, so it tries the file again.
    const timer = window.setTimeout(() => {
      setFailed(false);
      onDone();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [failed, onDone]);

  if (!source || failed) return null;
  return item.kind === "image" ? (
    // eslint-disable-next-line @next/next/no-img-element -- blob URLs from the cache
    <img src={source} alt="" className={cn("size-full", SCREEN_FIT_CLASSES[item.fit])} onError={() => setFailed(true)} />
  ) : (
    <video
      src={source}
      className={cn("size-full", SCREEN_FIT_CLASSES[item.fit])}
      autoPlay
      muted
      playsInline
      loop={loop}
      onEnded={onDone}
      onError={() => setFailed(true)}
    />
  );
}

// A preview plays the saved playlist without counting as the screen being online.
// A device box is attached by the server, so it never saves or asks for a link itself.
export function ScreenPlayer({
  token,
  preview = false,
  device = false,
}: {
  token: string;
  preview?: boolean;
  device?: boolean;
}) {
  const live = useQuery(api.screens.getPlayer, { token });
  const watched = useQuery(api.screens.isWatched, preview ? "skip" : { token });
  // The last playlist, so a reload without network still plays.
  const storageKey = `screen-player:${token}`;
  const savedJson = useSyncExternalStore(
    noSubscription,
    () => (preview ? null : localStorage.getItem(storageKey)),
    () => null,
  );
  const saved = useMemo(() => {
    try {
      if (!savedJson) return undefined;
      // Playlists saved before fit and resolution existed lack them.
      const parsed = JSON.parse(savedJson) as Player;
      return {
        ...parsed,
        resolution: parsed.resolution ?? "1080p",
        items: parsed.items.map((item) => ({ ...item, fit: item.fit ?? "contain" })),
      };
    } catch {
      return undefined;
    }
  }, [savedJson]);
  const player = live === undefined ? saved : live;
  const { isWebSocketConnected } = useConvexConnectionState();
  const heartbeat = useMutation(api.screens.heartbeat);
  const reportPlaying = useMutation(api.screens.reportPlaying);
  const [index, setIndex] = useState(0);
  const [landscapeViewport, setLandscapeViewport] = useState(true);

  const items = player?.items;
  // Other screen changes re-run the query; only a real playlist change should restart playback.
  // mediaId is in the key because playlists saved before it existed lack it.
  const playlistKey =
    items?.map((item) => `${item.key}:${item.mediaId}:${item.seconds}:${item.fit}`).join("|") ?? "";
  const playlist = useMemo(() => items ?? [], [playlistKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void syncCache(playlist).catch(() => undefined);
  }, [playlist]);

  // Only a working link is worth keeping for offline restarts.
  const playing = Boolean(live);
  useEffect(() => {
    if (preview || live === undefined) return;
    if (live) {
      // A guide is only for the moment it was asked for.
      localStorage.setItem(storageKey, JSON.stringify({ ...live, guide: null }));
      if (!device) localStorage.setItem(SCREEN_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(storageKey);
    }
  }, [device, live, preview, storageKey, token]);

  useEffect(() => {
    if (preview || !playing) return;
    // Wait for scripts that load after the first render.
    const timer = window.setTimeout(() => void cachePage().catch(() => undefined), 10_000);
    return () => window.clearTimeout(timer);
  }, [playing, preview]);

  // The prebuilt player reads the output size from the title and switches the screen to it.
  const resolution = player?.resolution;
  useEffect(() => {
    if (!preview && resolution) document.title = `Skærm · ${SCREEN_RESOLUTION_MODES[resolution]}`;
  }, [preview, resolution]);

  useEffect(() => {
    const update = () => setLandscapeViewport(window.innerWidth >= window.innerHeight);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const current = playlist.length ? playlist[index % playlist.length] : null;
  const playingMediaId = playing ? current?.mediaId : undefined;
  const beat = useEffectEvent(
    () => void heartbeat({ token, mediaId: playingMediaId }).catch(() => undefined),
  );
  // Beats again when playback starts, so a new screen's first slide shows at once.
  const started = playingMediaId !== undefined;
  useEffect(() => {
    if (preview) return;
    beat();
    const interval = window.setInterval(beat, HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [preview, started, token]);

  // Every slide is only worth a write while someone watches the screens page.
  // Not reported without network: the client would queue every slide and send them all later.
  useEffect(() => {
    if (!watched || !playingMediaId || !isWebSocketConnected) return;
    void reportPlaying({ token, mediaId: playingMediaId }).catch(() => undefined);
  }, [isWebSocketConnected, playingMediaId, reportPlaying, token, watched]);

  const next = useCallback(
    () => setIndex((value) => (value + 1) % Math.max(playlist.length, 1)),
    [playlist.length],
  );
  // Turned in the browser. An output already turned to portrait only needs the flip.
  // A preview frame has the screen's shape and shows the content upright.
  const guide = preview ? null : player?.guide;
  const turn = preview ? "inset-0" : {
    landscape: "inset-0",
    "landscape-flipped": "inset-0 rotate-180",
    portrait: landscapeViewport ? "screen-turned" : "inset-0",
    "portrait-flipped": landscapeViewport ? "screen-turned-back" : "inset-0 rotate-180",
  }[guide ?? player?.orientation ?? "landscape"];

  return (
    <main className={cn("fixed cursor-none overflow-hidden bg-black text-white select-none", turn)}>
      {player === null ? (
        device ? null : preview ? (
          <p className="grid size-full place-items-center text-lg text-white/60">
            Skærmen er ikke tilgængelig
          </p>
        ) : (
          // The link stopped working: let an administrator attach the box again.
          // The old link is still watched, so playback resumes if it comes back.
          <ScreenPairing />
        )
      ) : guide ? (
        // Shown in the orientation being picked: it is right when the arrow points up.
        <div className="flex size-full flex-col items-center justify-center gap-6">
          <ArrowUpIcon aria-hidden="true" className="size-64" strokeWidth={2.5} />
          <p className="text-8xl font-bold">Op</p>
        </div>
      ) : current ? (
        <Slide
          key={`${index % playlist.length}:${current.key}`}
          item={current}
          loop={playlist.length === 1}
          onDone={next}
        />
      ) : null}
    </main>
  );
}
