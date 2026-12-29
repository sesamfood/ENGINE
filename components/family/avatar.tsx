"use client";

import { useLayoutEffect, useRef } from "react";
import { avatarFrom, avatarOptions, type StoredAvatar } from "@/lib/family/avatar";
import { drawAvatar } from "@/lib/family/avatar-art";
import { avatarViews, hexToRgb, type AvatarView } from "@/lib/family/avatar-canvas";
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
    const { x, y, width, height } = avatarViews[view];
    const avatar = avatarFrom(JSON.parse(key) as StoredAvatar | null);
    const brand = parseColor(getComputedStyle(canvas).color);
    const backdrop = avatarOptions.background.find(({ id }) => id === avatar.background)!.color;
    const pixels = drawAvatar(avatar, view, brand);
    context.globalCompositeOperation = "source-over";
    context.putImageData(new ImageData(pixels, avatarViews.full.width), -x, -y);
    if (cutout) return;
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = `rgb(${(backdrop === "brand" ? brand : hexToRgb(backdrop)).join(" ")})`;
    context.fillRect(0, 0, width, height);
  }, [key, view, cutout]);

  return (
    <canvas
      ref={ref}
      width={area.width}
      height={area.height}
      className={cn("pixelated shrink-0 text-primary", !cutout && "rounded-xl", className)}
      aria-hidden="true"
    />
  );
}
