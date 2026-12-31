"use client";

import { useLayoutEffect, useRef } from "react";
import { avatarFrom, avatarOptions, type StoredAvatar } from "@/lib/family/avatar";
import { avatarSprites, drawAvatar } from "@/lib/family/avatar-art";
import {
  avatarViews,
  hexToRgb,
  readSprite,
  type AvatarView,
  type Sprite,
} from "@/lib/family/avatar-canvas";
import { spriteUrls } from "@/lib/family/avatar-sprites";
import { cn } from "@/lib/utils";

const parsedColors = new Map<string, [number, number, number]>();

/** The theme color can be in any CSS color space, so let the browser convert it. */
function parseColor(css: string) {
  const known = parsedColors.get(css);
  if (known) return known;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = css;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  parsedColors.set(css, [r, g, b]);
  return [r, g, b] as [number, number, number];
}

const sprites = new Map<string, Sprite>();
const loading = new Map<string, Promise<void>>();

/** Loads a picture once. One that fails is left out, and tried again by the next avatar. */
function loadSprite(name: string) {
  const known = loading.get(name);
  if (known) return known;
  const load = fetch(spriteUrls[name])
    .then(async (response) => {
      if (!response.ok) throw new Error(`${response.status}`);
      sprites.set(name, await readSprite(new Uint8Array(await response.arrayBuffer())));
    })
    .catch(() => void loading.delete(name));
  loading.set(name, load);
  return load;
}

/** Decorative: always place it next to the person's name. */
export function PixelAvatar({
  config,
  view = "bust",
  cutout = false,
  className,
}: {
  config: StoredAvatar | null;
  view?: AvatarView;
  /** Only the person, without the backdrop. */
  cutout?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const area = avatarViews[view];
  const key = JSON.stringify(config);

  useLayoutEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const avatar = avatarFrom(JSON.parse(key) as StoredAvatar | null);
    const draw = () => {
      const { x, y, width, height } = avatarViews[view];
      const brand = parseColor(getComputedStyle(canvas).color);
      const backdrop = avatarOptions.background.find(({ id }) => id === avatar.background)!.color;
      const pixels = drawAvatar(avatar, view, brand, sprites);
      context.globalCompositeOperation = "source-over";
      context.putImageData(new ImageData(pixels, avatarViews.full.width), -x, -y);
      if (cutout) return;
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = `rgb(${(backdrop === "brand" ? brand : hexToRgb(backdrop)).join(" ")})`;
      context.fillRect(0, 0, width, height);
    };
    const missing = avatarSprites(avatar, view).filter((name) => !sprites.has(name));
    if (!missing.length) return draw();
    let current = true;
    void Promise.all(missing.map(loadSprite)).then(() => {
      if (current) draw();
    });
    return () => {
      current = false;
    };
  }, [key, view, cutout]);

  return (
    <canvas
      ref={ref}
      width={area.width}
      height={area.height}
      className={cn("shrink-0 text-primary", !cutout && "rounded-xl", className)}
      aria-hidden="true"
    />
  );
}
