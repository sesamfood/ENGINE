"use client";

import type { FunctionReturnType } from "convex/server";
import { ExternalLinkIcon } from "lucide-react";
import type { ReactNode } from "react";
import { LinkButton } from "@/components/mind/link-button";
import { cn } from "@/lib/utils";
import type { api } from "@/convex/_generated/api";

export type ModuleBlock = NonNullable<
  FunctionReturnType<typeof api.mind.journey.getModule>
>["blocks"][number];
export type ModuleFiles = { storageId: string; url: string }[];

function Heading({ recipe = false, children }: { recipe?: boolean; children: ReactNode }) {
  return (
    <h2 className={cn("text-lg font-semibold", recipe && "@5xl:text-2xl @page:text-3xl")}>
      {children}
    </h2>
  );
}

function Caption({ recipe, children }: { recipe: boolean; children: ReactNode }) {
  return (
    <figcaption
      className={
        recipe
          ? "text-lg leading-relaxed wrap-break-word whitespace-pre-line @5xl:text-xl @page:text-2xl"
          : "text-sm text-muted-foreground"
      }
    >
      {children}
    </figcaption>
  );
}

/** One block of a module. The caller decides how sign-off points look. */
export function ModuleBlockView({
  block,
  files,
  point,
  recipe = false,
}: {
  block: Exclude<ModuleBlock, { type: "quiz" }>;
  files: ModuleFiles;
  point: (itemId: string, content: ReactNode) => ReactNode;
  /** In a recipe the text beside a picture or video is the step itself. */
  recipe?: boolean;
}) {
  const fileUrl =
    "storageId" in block
      ? files.find((file) => file.storageId === block.storageId)?.url
      : undefined;
  switch (block.type) {
    case "text":
      return (
        <section className={cn("flex max-w-3xl flex-col gap-2", recipe && "mx-auto w-full")}>
          {block.heading ? <Heading recipe={recipe}>{block.heading}</Heading> : null}
          <p
            className={cn(
              "leading-relaxed wrap-break-word whitespace-pre-line",
              recipe ? "text-lg @5xl:text-xl @page:text-2xl" : "text-base",
            )}
          >
            {block.body}
          </p>
        </section>
      );
    case "why":
      return (
        <section className="flex max-w-3xl flex-col gap-2 rounded-lg bg-muted p-4">
          <Heading>Why</Heading>
          <p className="text-base leading-relaxed wrap-break-word whitespace-pre-line">
            {block.body}
          </p>
        </section>
      );
    case "checklist":
      return (
        <section className="flex max-w-3xl flex-col gap-2">
          {block.heading ? <Heading>{block.heading}</Heading> : null}
          <ul className="flex flex-col">
            {block.items.map((item) =>
              point(
                item.id,
                <>
                  <strong className="font-semibold">{item.term}</strong>
                  {item.explanation ? (
                    <span className="text-muted-foreground"> = {item.explanation}</span>
                  ) : null}
                </>,
              ),
            )}
          </ul>
        </section>
      );
    case "questions":
      return (
        <section className="flex max-w-3xl flex-col gap-2">
          <Heading>Spørgsmål</Heading>
          <ul className="flex flex-col">{block.items.map((item) => point(item.id, item.text))}</ul>
        </section>
      );
    case "exercise":
      return (
        <section className="flex max-w-3xl flex-col gap-2">
          <Heading>Øvelse</Heading>
          <ul>
            {point(
              block.id,
              <span className="flex flex-col gap-2">
                <strong className="font-semibold">{block.title}</strong>
                <span className="whitespace-pre-line">{block.instructions}</span>
                <span className="text-muted-foreground">
                  <span className="font-semibold text-foreground">Bestået, når:</span>{" "}
                  {block.criteria}
                </span>
              </span>,
            )}
          </ul>
        </section>
      );
    case "image":
      return fileUrl ? (
        <figure className="flex flex-col gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- signed storage URL */}
          <img
            src={fileUrl}
            alt={block.alt}
            className={cn(
              "w-full rounded-2xl",
              recipe && "max-h-(--spacing-product-picker) object-contain",
            )}
          />
          {block.caption ? (
            <Caption recipe={recipe}>{block.caption}</Caption>
          ) : null}
        </figure>
      ) : null;
    case "video":
      return fileUrl ? (
        <figure className="flex flex-col gap-2">
          <video
            src={fileUrl}
            controls
            playsInline
            autoPlay={recipe}
            muted={recipe}
            loop={recipe}
            preload="metadata"
            aria-label={block.caption || "Video"}
            className="max-h-(--spacing-product-picker) w-full rounded-2xl bg-muted"
          />
          {block.caption ? (
            <Caption recipe={recipe}>{block.caption}</Caption>
          ) : null}
        </figure>
      ) : null;
    case "link": {
      const external = !block.url.startsWith("/");
      return (
        <LinkButton
          href={block.url}
          variant="outline"
          size="lg"
          className="self-start"
          {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        >
          {block.label}
          {external ? (
            <ExternalLinkIcon data-icon="inline-end" aria-label="Åbner i ny fane" />
          ) : null}
        </LinkButton>
      );
    }
  }
}
