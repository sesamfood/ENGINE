"use client";

import { useRef, useState } from "react";
import type { RecipeBlock } from "@/components/family/module-blocks";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

export type Clip = Extract<RecipeBlock, { type: "video" }>["clip"];

const MIN_SECONDS = 1;
/** Browsers do not always land exactly on the time they are asked for. */
const TOLERANCE = 0.5;

const formatTime = (seconds: number) => {
  const tenths = Math.round(seconds * 10);
  const rest = ((tenths % 600) / 10).toLocaleString("da-DK", {
    minimumIntegerDigits: 2,
    minimumFractionDigits: 1,
  });
  return `${Math.floor(tenths / 600)}:${rest}`;
};

/** Plays a recipe's video over and over, or only the chosen part of it. */
export function RecipeVideo({ url, clip, label }: { url: string; clip: Clip; label: string }) {
  const restart = (video: HTMLVideoElement) => {
    video.currentTime = clip?.start ?? 0;
  };
  return (
    <video
      src={url}
      controls
      playsInline
      autoPlay
      muted
      loop={!clip}
      preload="metadata"
      aria-label={label}
      onLoadedMetadata={(event) => clip && restart(event.currentTarget)}
      onTimeUpdate={({ currentTarget: video }) => {
        if (!clip || video.seeking) return;
        if (video.currentTime < clip.start - TOLERANCE || video.currentTime >= clip.end) {
          restart(video);
        }
      }}
      // The part can end with the video itself.
      onEnded={({ currentTarget: video }) => {
        if (!clip) return;
        restart(video);
        void video.play().catch(() => {});
      }}
      className="max-h-(--spacing-product-picker) w-full rounded-2xl bg-muted"
    />
  );
}

/** Shows the whole video and picks the part the step uses. */
export function ClipField({
  url,
  clip,
  label,
  className,
  onChange,
}: {
  url: string | undefined;
  clip: Clip;
  label: string;
  /** Size of the video. */
  className: string;
  onChange: (clip: Clip) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  // Rounded down, so the end never lies after the video.
  const max = Math.floor(duration * 10) / 10;
  const start = Math.min(clip?.start ?? 0, Math.max(max - MIN_SECONDS, 0));
  const end = Math.min(clip?.end ?? max, max);

  function change(from: number, to: number) {
    onChange(from <= 0 && to >= max ? undefined : { start: from, end: to });
  }
  const now = () => Math.round((video.current?.currentTime ?? 0) * 10) / 10;

  return (
    <div className="flex flex-col gap-3">
      <video
        ref={video}
        src={url}
        controls
        playsInline
        preload="metadata"
        aria-label={label}
        onLoadedMetadata={({ currentTarget }) => {
          if (clip) currentTarget.currentTime = clip.start;
        }}
        onDurationChange={({ currentTarget }) =>
          setDuration(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0)
        }
        className={cn("w-full rounded-lg bg-muted", className)}
      />
      {max > MIN_SECONDS ? (
        <div role="group" aria-label={`Udsnit af ${label.toLowerCase()}`} className="flex flex-col gap-3">
          <div className="flex flex-wrap justify-between gap-x-3 text-sm">
            <span className="font-medium">Udsnit</span>
            <span className="text-muted-foreground tabular-nums">
              {clip ? `${formatTime(start)} – ${formatTime(end)}` : "Hele videoen"}
            </span>
          </div>
          <div className="px-1 py-2">
            <Slider
              min={0}
              max={max}
              step={0.1}
              minStepsBetweenValues={MIN_SECONDS * 10}
              value={[start, end]}
              getAriaLabel={(index) => (index === 0 ? "Udsnittets start" : "Udsnittets slutning")}
              onValueChange={(value) => {
                if (typeof value === "number") return;
                const [from, to] = value;
                // Shows the picture at the end being moved.
                if (video.current) {
                  video.current.pause();
                  video.current.currentTime = from !== start ? from : to;
                }
                change(from, to);
              }}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const from = Math.min(now(), max - MIN_SECONDS);
                change(from, end - from >= MIN_SECONDS ? end : max);
              }}
            >
              Start her
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const to = Math.min(Math.max(now(), MIN_SECONDS), max);
                change(to - start >= MIN_SECONDS ? start : 0, to);
              }}
            >
              Slut her
            </Button>
            {clip ? (
              <Button type="button" variant="ghost" onClick={() => onChange(undefined)}>
                Hele videoen
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
