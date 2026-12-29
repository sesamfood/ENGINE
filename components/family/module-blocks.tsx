"use client";

import type { FunctionReturnType } from "convex/server";
import { ExternalLinkIcon } from "lucide-react";
import type { ReactNode } from "react";
import { LinkButton } from "@/components/family/link-button";
import { RecipeVideo, type Clip } from "@/components/family/video-clip";
import { cn } from "@/lib/utils";
import type { api } from "@/convex/_generated/api";

type Recipe = NonNullable<FunctionReturnType<typeof api.recipes.get>>;
export type RecipeBlock = Recipe["blocks"][number];
export type Ingredient = Recipe["ingredients"][number];
export type ModuleBlock =
  | NonNullable<FunctionReturnType<typeof api.family.journey.getModule>>["blocks"][number]
  | RecipeBlock;
export type ModuleFiles = { storageId: string; url: string }[];

export const formatAmount = ({ quantity, unitName }: { quantity: number; unitName: string }) =>
  // Very small amounts keep their digits, so they never show as 0.
  `${quantity.toLocaleString("da-DK", {
    maximumFractionDigits: 3,
    maximumSignificantDigits: 3,
    roundingPriority: "morePrecision",
  })} ${unitName}`.trim();

const channelLabels = { online: "Kun Wolt", store: "Ikke Wolt" };

/** The amount, and which orders it is for when that is not all of them. */
export const ingredientAmount = (ingredient: Ingredient) =>
  [formatAmount(ingredient), ingredient.salesChannel && channelLabels[ingredient.salesChannel]]
    .filter(Boolean)
    .join(" · ");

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

/** The ingredients a recipe step uses, in the product's order. */
export const stepIngredients = (
  block: { type: string; ingredientIds?: string[] },
  ingredients: Ingredient[],
) => ingredients.filter((item) => block.ingredientIds?.includes(item.productId));

const nameList = new Intl.ListFormat("da-DK");
/** "Agurk, Mango og Kylling". */
export const ingredientNames = (items: Ingredient[]) =>
  nameList.format(items.map((item) => item.name));

function IngredientList({ items }: { items: Ingredient[] }) {
  if (!items.length) return null;
  return (
    <ul
      aria-label="Ingredienser i trinnet"
      className="flex flex-col divide-y text-lg @5xl:text-xl @page:text-2xl"
    >
      {items.map((item) => (
        <li key={item.productId} className="flex flex-wrap justify-between gap-x-4 py-2">
          <span className="min-w-0 font-medium wrap-break-word">{item.name}</span>
          <span className="text-muted-foreground">{ingredientAmount(item)}</span>
        </li>
      ))}
    </ul>
  );
}

/** One block of a module. The caller decides how sign-off points look. */
export function ModuleBlockView({
  block,
  files,
  ingredients = [],
  point,
  recipe = false,
}: {
  block: Exclude<ModuleBlock, { type: "quiz" }>;
  files: ModuleFiles;
  /** Names and amounts for a recipe's ingredients. */
  ingredients?: Ingredient[];
  point: (itemId: string, content: ReactNode) => ReactNode;
  /** In a recipe the text beside a picture or video is the step itself. */
  recipe?: boolean;
}) {
  const fileUrl =
    "storageId" in block
      ? files.find((file) => file.storageId === block.storageId)?.url
      : undefined;
  const others = stepIngredients(block, ingredients);
  const used = <IngredientList items={others} />;
  switch (block.type) {
    case "text":
      return (
        <section className={cn("flex max-w-3xl flex-col gap-2", recipe && "mx-auto w-full")}>
          {block.heading ? <Heading recipe={recipe}>{block.heading}</Heading> : null}
          {used}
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
          {used}
          {block.caption ? (
            <Caption recipe={recipe}>{block.caption}</Caption>
          ) : null}
        </figure>
      ) : null;
    case "video":
      return fileUrl ? (
        <figure className="flex flex-col gap-2">
          {recipe ? (
            <RecipeVideo
              url={fileUrl}
              clip={"clip" in block ? block.clip : undefined}
              label={block.caption || "Video"}
            />
          ) : (
            <video
              src={fileUrl}
              controls
              playsInline
              preload="metadata"
              aria-label={block.caption || "Video"}
              className="max-h-(--spacing-product-picker) w-full rounded-2xl bg-muted"
            />
          )}
          {used}
          {block.caption ? (
            <Caption recipe={recipe}>{block.caption}</Caption>
          ) : null}
        </figure>
      ) : null;
    case "ingredient": {
      const ingredient = ingredients.find((item) => item.productId === block.productId);
      if (!ingredient) return null;
      const media: { kind: string; url: string; clip?: Clip }[] = block.media.flatMap(
        ({ kind, storageId, clip }) => {
          const url = files.find((file) => file.storageId === storageId)?.url;
          return url ? [{ kind, url, clip }] : [];
        },
      );
      if (!media.length && ingredient.imageUrl) {
        media.push({ kind: "image", url: ingredient.imageUrl });
      }
      return (
        <section className="flex flex-col gap-4">
          {media.length ? (
            <div className={cn("grid gap-3", media.length > 1 && "@2xl:grid-cols-2")}>
              {media.map(({ kind, url, clip }) =>
                kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
                  <img
                    key={url}
                    src={url}
                    alt={ingredient.name}
                    className="max-h-(--spacing-product-picker) w-full rounded-2xl object-contain"
                  />
                ) : (
                  <RecipeVideo key={url} url={url} clip={clip} label={ingredient.name} />
                ),
              )}
            </div>
          ) : null}
          <div className="flex flex-col gap-1">
            <h2 className="text-2xl font-semibold wrap-break-word @5xl:text-3xl @page:text-4xl">
              {ingredientNames([ingredient, ...others])}
            </h2>
            {others.length ? null : (
              <p className="text-lg text-muted-foreground @5xl:text-xl @page:text-2xl">
                {ingredientAmount(ingredient)}
              </p>
            )}
          </div>
          {others.length ? <IngredientList items={[ingredient, ...others]} /> : null}
          {block.caption ? (
            <p className="text-lg leading-relaxed wrap-break-word whitespace-pre-line @5xl:text-xl @page:text-2xl">
              {block.caption}
            </p>
          ) : null}
        </section>
      );
    }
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
