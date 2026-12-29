"use client";

import { useMutation } from "convex/react";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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

export function AnnouncementCard({
  announcement,
}: {
  announcement: {
    id: Id<"familyAnnouncements">;
    title: string;
    category: string;
    slides: { text: string; alt: string; imageUrl: string | null }[];
    requireAck: boolean;
    publishAt: number;
    authorName: string;
    readAt: number | null;
  };
}) {
  const { timeZone } = useFamily();
  const markRead = useMutation(api.family.announcements.markRead);
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const { slides } = announcement;
  const slide = slides[Math.min(index, slides.length - 1)];

  async function confirm() {
    setPending(true);
    try {
      await markRead({ announcementId: announcement.id });
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Din bekræftelse kunne ikke gemmes. Prøv igen."));
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="flex flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      {slide.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
        <img
          src={slide.imageUrl}
          alt={slide.alt}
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
                    "size-2 rounded-full",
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
        {announcement.requireAck ? (
          announcement.readAt ? (
            <p className="flex items-center gap-2 text-sm font-medium text-success">
              <CheckIcon className="size-4" aria-hidden="true" />
              Læst {timestampDayText(announcement.readAt, timeZone)}
            </p>
          ) : (
            <Button
              type="button"
              size="lg"
              className="self-start"
              disabled={pending}
              onClick={() => void confirm()}
            >
              {pending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <CheckIcon data-icon="inline-start" />
              )}
              Jeg har læst det
            </Button>
          )
        ) : null}
      </div>
    </article>
  );
}
