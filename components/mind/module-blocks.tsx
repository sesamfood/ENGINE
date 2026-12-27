"use client";

import type { FunctionReturnType } from "convex/server";
import { ExternalLinkIcon } from "lucide-react";
import type { ReactNode } from "react";
import { LinkButton } from "@/components/mind/link-button";
import type { api } from "@/convex/_generated/api";

export type ModuleBlock = NonNullable<
  FunctionReturnType<typeof api.mind.journey.getModule>
>["blocks"][number];
export type ModuleFiles = { storageId: string; url: string }[];

function Heading({ children }: { children: ReactNode }) {
  return <h2 className="text-lg font-semibold">{children}</h2>;
}

/** One block of a module. The caller decides how sign-off points look. */
export function ModuleBlockView({
  block,
  files,
  point,
}: {
  block: Exclude<ModuleBlock, { type: "quiz" }>;
  files: ModuleFiles;
  point: (itemId: string, content: ReactNode) => ReactNode;
}) {
  const fileUrl =
    "storageId" in block
      ? files.find((file) => file.storageId === block.storageId)?.url
      : undefined;
  switch (block.type) {
    case "text":
      return (
        <section className="flex max-w-3xl flex-col gap-2">
          {block.heading ? <Heading>{block.heading}</Heading> : null}
          <p className="text-base leading-relaxed wrap-break-word whitespace-pre-line">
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
          <img src={fileUrl} alt={block.alt} className="w-full rounded-2xl" />
          {block.caption ? (
            <figcaption className="text-sm text-muted-foreground">{block.caption}</figcaption>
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
            preload="metadata"
            aria-label={block.caption || "Video"}
            className="max-h-(--spacing-product-picker) w-full rounded-2xl bg-muted"
          />
          {block.caption ? (
            <figcaption className="text-sm text-muted-foreground">{block.caption}</figcaption>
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
