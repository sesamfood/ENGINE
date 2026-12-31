"use client";

import { useMutation } from "convex/react";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsRightIcon,
} from "lucide-react";
import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { toast } from "sonner";
import { ReadStatusDialog } from "@/components/family/announcement-read-status";
import { useFamily } from "@/components/family/family-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { timestampDayText } from "@/lib/family/format";
import { getUserErrorMessage } from "@/lib/user-errors";
import { cn } from "@/lib/utils";

export const categoryLabels: Record<string, string> = {
  important: "Vigtigt",
  news: "Nyt",
  event: "Event",
  culture: "Culture",
};

const SWIPE_START_PX = 12;
const SWIPE_THRESHOLD_PX = 92;
const SWIPE_MAX_PX = 160;

function isInteractiveTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest("button, a, input, textarea, select, [role='button']") !== null
  );
}

export function AnnouncementCard({
  announcement,
  interactive = true,
  onMarkedRead,
}: {
  announcement: {
    id: Id<"familyAnnouncements">;
    title: string;
    category: string;
    slides: { text: string; alt: string; imageUrl: string | null }[];
    publishAt: number;
    authorName: string;
    readAt: number | null;
    canViewReadStatus?: boolean;
  };
  interactive?: boolean;
  onMarkedRead?: (id: Id<"familyAnnouncements">) => void;
}) {
  const { timeZone } = useFamily();
  const markRead = useMutation(api.family.announcements.markRead);
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const [justConfirmed, setJustConfirmed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [offset, setOffset] = useState(0);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    locked: "horizontal" | "vertical" | null;
  } | null>(null);

  const { slides } = announcement;
  const slide = slides[Math.min(index, slides.length - 1)];
  const isUnread = interactive && announcement.readAt === null;
  const swipeReady = offset >= SWIPE_THRESHOLD_PX;

  function resetDrag() {
    dragRef.current = null;
    setDragging(false);
    setOffset(0);
  }

  async function confirm() {
    if (pending || announcement.readAt !== null) return;
    setPending(true);
    try {
      await markRead({ announcementId: announcement.id });
      setJustConfirmed(true);
      onMarkedRead?.(announcement.id);
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Din bekræftelse kunne ikke gemmes. Prøv igen."));
    } finally {
      setPending(false);
    }
  }

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    // Always clear any stale drag state before early returns.
    resetDrag();
    // Ignore events that bubbled through a React portal (e.g. ReadStatusDialog).
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) {
      return;
    }
    if (!isUnread || pending || event.button !== 0 || isInteractiveTarget(event.target)) {
      return;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      locked: null,
    };
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.pointerType === "mouse" && event.buttons === 0) {
      resetDrag();
      return;
    }
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    if (drag.locked === null) {
      if (Math.abs(dy) > SWIPE_START_PX && Math.abs(dy) >= Math.abs(dx)) {
        drag.locked = "vertical";
        return;
      }
      if (dx > SWIPE_START_PX && dx > Math.abs(dy) * 1.2) {
        drag.locked = "horizontal";
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      } else {
        return;
      }
    }

    if (drag.locked !== "horizontal") return;
    if (dx <= 0) {
      setOffset(0);
      return;
    }
    const damped =
      dx <= SWIPE_MAX_PX ? dx : SWIPE_MAX_PX + (dx - SWIPE_MAX_PX) * 0.2;
    setOffset(damped);
  }

  function finishSwipe(event: PointerEvent<HTMLElement>, cancelled = false) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const wasHorizontal = drag.locked === "horizontal";
    const dx = event.clientX - drag.startX;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    resetDrag();
    if (!cancelled && wasHorizontal && dx >= SWIPE_THRESHOLD_PX) {
      void confirm();
    }
  }

  return (
    <div className="relative overflow-hidden rounded-xl ring-1 ring-foreground/10">
      {isUnread ? (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-px flex items-center justify-start gap-2.5 rounded-xl bg-success px-5 text-sm font-semibold text-success-foreground transition-opacity",
            offset === 0 ? "opacity-0" : "opacity-100",
          )}
        >
          <span
            data-ready={swipeReady ? "true" : "false"}
            className="swipe-check-cue flex size-9 items-center justify-center rounded-full bg-success-foreground/20"
          >
            <CheckIcon className="size-5" />
          </span>
          <span>{swipeReady ? "Slip for at markere" : "Markér som læst"}</span>
        </div>
      ) : null}

      <article
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => finishSwipe(event, false)}
        onPointerCancel={(event) => finishSwipe(event, true)}
        onLostPointerCapture={() => {
          if (dragRef.current) resetDrag();
        }}
        data-dragging={dragging ? "true" : "false"}
        style={
          isUnread && (dragging || offset !== 0)
            ? ({ "--swipe-x": `${offset}px` } as CSSProperties)
            : undefined
        }
        className={cn(
          "relative flex flex-col overflow-hidden rounded-xl bg-card text-card-foreground",
          isUnread && "swipe-card touch-pan-y select-none",
          justConfirmed && "read-card-pulse",
        )}
      >
        {slide.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
          <img
            src={slide.imageUrl}
            alt={slide.alt}
            draggable={false}
            className="aspect-video w-full bg-muted object-cover"
          />
        ) : null}
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Badge variant={announcement.category === "important" ? "default" : "secondary"}>
              {categoryLabels[announcement.category] ?? announcement.category}
            </Badge>
            <span>
              {timestampDayText(announcement.publishAt, timeZone)} · {announcement.authorName}
            </span>
          </div>
          <h3 className="text-lg leading-tight font-semibold wrap-break-word">
            {announcement.title}
          </h3>
          {slide.text ? (
            <p
              className="text-base leading-relaxed wrap-break-word whitespace-pre-line"
              aria-live="polite"
            >
              {slide.text}
            </p>
          ) : null}
          {slides.length > 1 ? (
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Forrige side"
                disabled={index === 0}
                onClick={() => setIndex(index - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="flex gap-1.5" aria-hidden="true">
                {slides.map((_, dot) => (
                  <span
                    key={dot}
                    className={cn(
                      "size-2 rounded-full transition-colors",
                      dot === index ? "bg-primary" : "bg-foreground/20",
                    )}
                  />
                ))}
              </span>
              <span className="sr-only">
                Side {index + 1} af {slides.length}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Næste side"
                disabled={index === slides.length - 1}
                onClick={() => setIndex(index + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          ) : null}

          {interactive || announcement.canViewReadStatus ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {interactive ? (
                announcement.readAt ? (
                  <p
                    role="status"
                    className={cn(
                      "flex items-center gap-2 text-sm font-medium text-success",
                      justConfirmed && "read-confirm-pop",
                    )}
                  >
                    <CheckIcon className="size-4" aria-hidden="true" />
                    Læst {timestampDayText(announcement.readAt, timeZone)}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      size="lg"
                      disabled={pending}
                      onClick={() => void confirm()}
                    >
                      {pending ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <CheckIcon data-icon="inline-start" />
                      )}
                      Markér som læst
                    </Button>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      eller swipe
                      <ChevronsRightIcon
                        className="swipe-hint-nudge size-3.5"
                        aria-hidden="true"
                      />
                    </span>
                  </div>
                )
              ) : (
                <span />
              )}

              {announcement.canViewReadStatus ? (
                <ReadStatusDialog announcementId={announcement.id} title={announcement.title} />
              ) : null}
            </div>
          ) : null}
        </div>
      </article>
    </div>
  );
}
