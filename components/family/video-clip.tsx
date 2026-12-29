"use client";

import { useEffect, useRef, useState } from "react";
import type { RecipeBlock } from "@/components/family/module-blocks";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

export type Clip = Extract<RecipeBlock, { type: "video" }>["clip"];

/** Clips are picked in tenths of a second, so whole numbers keep the comparisons exact. */
const MIN_TENTHS = 10;
/** Browsers do not always land exactly on the time they are asked for. */
const TOLERANCE = 0.5;

const formatTime = (tenths: number) => {
  const rest = ((tenths % 600) / 10).toLocaleString("da-DK", {
    minimumIntegerDigits: 2,
    minimumFractionDigits: 1,
  });
  return `${Math.floor(tenths / 600)}:${rest}`;
};

/** Plays a recipe's video over and over, or only the chosen part of it. */
export function RecipeVideo({ url, clip, label }: { url: string; clip: Clip; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const start = clip?.start;
  const end = clip?.end;
  const restart = (video: HTMLVideoElement) => {
    video.currentTime = start ?? 0;
  };
  // The editor's preview follows a changed clip, also while it is paused.
  useEffect(() => {
    const video = ref.current;
    if (!video?.readyState || start === undefined || end === undefined) return;
    if (video.currentTime < start || video.currentTime >= end) {
      video.currentTime = start;
    }
  }, [start, end]);
  return (
    <video
      ref={ref}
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
  const max = Math.floor(duration * 10);
  const start = Math.min(Math.round((clip?.start ?? 0) * 10), Math.max(max - MIN_TENTHS, 0));
  const end = clip ? Math.min(Math.round(clip.end * 10), max) : max;

  function change(from: number, to: number) {
    onChange(from <= 0 && to >= max ? undefined : { start: from / 10, end: to / 10 });
  }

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
      {max > MIN_TENTHS ? (
        <div role="group" aria-label={`Udsnit af ${label.toLowerCase()}`} className="flex flex-col gap-1">
          <div className="flex flex-wrap justify-between gap-x-3 text-sm">
            <span className="font-medium">Udsnit</span>
            <span className="text-muted-foreground tabular-nums">
              {formatTime(start)} – {formatTime(end)}
            </span>
          </div>
          <div className="flex items-center gap-2 pl-1">
            <Slider
              className="flex-1"
              min={0}
              max={max}
              minStepsBetweenValues={MIN_TENTHS}
              value={[start, end]}
              getAriaLabel={(index) => (index === 0 ? "Udsnittets start" : "Udsnittets slutning")}
              onValueChange={(value) => {
                if (typeof value === "number") return;
                const [from, to] = value;
                // Shows the picture at the end being moved.
                if (video.current) {
                  video.current.pause();
                  video.current.currentTime = (from !== start ? from : to) / 10;
                }
                change(from, to);
              }}
            />
            <Button
              type="button"
              variant="ghost"
              disabled={!clip}
              onClick={() => onChange(undefined)}
            >
              Hele videoen
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
