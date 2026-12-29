"use client";

import type { FunctionArgs } from "convex/server";
import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import {
  IngredientFields,
  StepIngredientsField,
  type IngredientBlock,
} from "@/components/family/ingredient-fields";
import { MediaField } from "@/components/family/media-picker";
import type { Ingredient, ModuleFiles, RecipeBlock } from "@/components/family/module-blocks";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import type { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { LessonMediaKind } from "@/lib/family/media";

const MAX_ITEMS = 40;
const MAX_CHOICES = 6;

export type Block =
  | FunctionArgs<typeof api.family.content.saveModule>["content"]["blocks"][number]
  | RecipeBlock;
/** Blocks written from scratch. Ingredients come from the product. */
export type BlockType = Exclude<Block["type"], "ingredient">;
type FileBlock = Extract<Block, { type: "image" | "video" }>;
type WithoutFile<T> = T extends FileBlock
  ? Omit<T, "storageId"> & { storageId: Id<"_storage"> | null }
  : T;
/** An image or video block has no file until one is chosen. */
export type DraftBlock = WithoutFile<Block>;
type QuizItem = Extract<Block, { type: "quiz" }>["items"][number];

const newChoice = () => ({ id: crypto.randomUUID(), text: "" });

function newQuizItem(): QuizItem {
  const choices = [newChoice(), newChoice(), newChoice()];
  return {
    id: crypto.randomUUID(),
    text: "",
    choices,
    correctId: choices[0].id,
    explanation: "",
  };
}

export function newBlock(type: BlockType): DraftBlock {
  const id = crypto.randomUUID();
  switch (type) {
    case "text":
      return { id, type, heading: "", body: "" };
    case "why":
      return { id, type, body: "" };
    case "checklist":
      return {
        id,
        type,
        heading: "",
        items: [{ id: crypto.randomUUID(), term: "", explanation: "" }],
      };
    case "questions":
      return { id, type, items: [{ id: crypto.randomUUID(), text: "" }] };
    case "exercise":
      return { id, type, title: "", instructions: "", criteria: "" };
    case "quiz":
      return { id, type, items: [newQuizItem()] };
    case "image":
      return { id, type, storageId: null, alt: "", caption: "" };
    case "video":
      return { id, type, storageId: null, caption: "" };
    case "link":
      return { id, type, label: "", url: "" };
  }
}

export const newIngredientBlock = (productId: Id<"products">): IngredientBlock => ({
  id: crypto.randomUUID(),
  type: "ingredient",
  productId,
  caption: "",
  media: [],
});

/** Keeps at least one row, so an untouched list still shows as missing. */
function keepFilled<T>(items: T[], isEmpty: (item: T) => boolean) {
  const filled = items.filter((item) => !isEmpty(item));
  return filled.length ? filled : items.slice(0, 1);
}

export const withoutEmptyChoices = (item: QuizItem): QuizItem => ({
  ...item,
  choices: item.choices.filter((choice) => choice.text.trim() || choice.id === item.correctId),
});

/** Drops rows nobody wrote in, so they never stop a save. */
export function withoutEmptyRows(block: DraftBlock): DraftBlock {
  switch (block.type) {
    case "checklist":
      return {
        ...block,
        items: keepFilled(block.items, (item) => !item.term.trim() && !item.explanation.trim()),
      };
    case "questions":
      return { ...block, items: keepFilled(block.items, (item) => !item.text.trim()) };
    case "quiz":
      return {
        ...block,
        items: keepFilled(
          block.items,
          (item) => !item.text.trim() && item.choices.every((choice) => !choice.text.trim()),
        ).map(withoutEmptyChoices),
      };
    default:
      return block;
  }
}

/** What stops the block from being saved, in the order the fields are shown. */
export function blockProblem(block: DraftBlock, recipe = false): string | null {
  const blank = (value: string) => !value.trim();
  switch (block.type) {
    case "text":
    case "why":
      return blank(block.body) ? "Skriv en tekst" : null;
    case "checklist":
      return block.items.some((item) => blank(item.term)) ? "Skriv en titel på hvert punkt" : null;
    case "questions":
      return block.items.some((item) => blank(item.text)) ? "Skriv et spørgsmål" : null;
    case "exercise":
      return blank(block.title)
        ? "Skriv et navn"
        : blank(block.instructions)
          ? "Skriv, hvad medarbejderen skal gøre"
          : blank(block.criteria)
            ? "Skriv, hvornår øvelsen er bestået"
            : null;
    case "quiz":
      return block.items.some((item) => blank(item.text))
        ? "Skriv et spørgsmål"
        : block.items.some(
              (item) =>
                item.choices.length < 2 || item.choices.some((choice) => blank(choice.text)),
            )
          ? "Skriv mindst to svar til hvert spørgsmål, også det rigtige"
          : null;
    case "image":
      return !block.storageId
        ? "Vælg et billede"
        : blank(block.alt) && !recipe
          ? "Skriv en billedbeskrivelse"
          : null;
    case "video":
      return block.storageId ? null : "Vælg en video";
    case "ingredient":
      return null;
    case "link":
      return blank(block.label)
        ? "Skriv en tekst til knappen"
        : /^https:\/\/\S+$/i.test(block.url.trim()) || /^\/(?![/\\])\S*$/.test(block.url.trim())
          ? null
          : "Linket skal starte med https://";
  }
}

export function BlockFields({
  block,
  files,
  focus,
  showProblems,
  recipe = false,
  ingredients = [],
  onIngredients,
  onChange,
  onShowItem,
  onUploading,
  onFile,
}: {
  block: DraftBlock;
  files: ModuleFiles;
  /** Puts the cursor in the first field, or shows the media picker, when the block opens. */
  focus: boolean;
  showProblems: boolean;
  /** Pictures and videos get a step text instead of a caption and a description. */
  recipe?: boolean;
  /** The product's ingredients, in a recipe. */
  ingredients?: Ingredient[];
  onIngredients: (ids: Id<"products">[]) => void;
  /** A function gets the newest block. */
  onChange: (
    patch: Record<string, unknown> | ((block: DraftBlock) => Record<string, unknown>),
  ) => void;
  /** Called with the quiz question being edited. */
  onShowItem: (index: number) => void;
  onUploading: (busy: boolean) => void;
  onFile: (storageId: Id<"_storage">, url: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  // The picker opens first. The cursor goes to the text once there is a file.
  const needsFile = "storageId" in block && !block.storageId;
  useEffect(() => {
    if (!focus || needsFile) return;
    root.current?.querySelector<HTMLElement>("input:not([type=file], [type=range]), textarea")?.focus({
      preventScroll: true,
    });
    root.current?.closest("li")?.scrollIntoView({ block: "center" });
  }, [focus, needsFile]);

  const line = (key: string, label: string, value: string, maxLength: number, help?: string) => (
    <Field>
      <FieldLabel htmlFor={`${block.id}-${key}`}>{label}</FieldLabel>
      <Input
        id={`${block.id}-${key}`}
        value={value}
        maxLength={maxLength}
        aria-invalid={showProblems && !value.trim() && !label.includes("valgfri")}
        onChange={(event) => onChange({ [key]: event.target.value })}
      />
      {help ? <FieldDescription>{help}</FieldDescription> : null}
    </Field>
  );
  const area = (key: string, label: string, value: string, maxLength: number, rows = 4) => (
    <Field>
      <FieldLabel htmlFor={`${block.id}-${key}`}>{label}</FieldLabel>
      <Textarea
        id={`${block.id}-${key}`}
        value={value}
        maxLength={maxLength}
        rows={rows}
        aria-invalid={showProblems && !value.trim() && !label.includes("valgfri")}
        onChange={(event) => onChange({ [key]: event.target.value })}
      />
    </Field>
  );
  const stepText = (value: string) => area("caption", "Tekst til trinnet (valgfri)", value, 300, 3);
  const fileUrl =
    "storageId" in block
      ? (files.find((file) => file.storageId === block.storageId)?.url ?? null)
      : null;

  const mediaField = (kind: LessonMediaKind) => (
    <MediaField
      id={`${block.id}-file`}
      kind={kind}
      url={fileUrl}
      defaultOpen={focus}
      onChange={(media) => {
        if (media) onFile(media.storageId, media.url);
        onChange({ storageId: media?.storageId ?? null, clip: undefined });
      }}
      clip={"clip" in block ? block.clip : undefined}
      onClip={recipe ? (clip) => onChange({ clip }) : undefined}
      onBusy={onUploading}
    />
  );

  const main = block.type === "ingredient" ? block.productId : undefined;
  return (
    <div ref={root} className="flex flex-col gap-5">
      {fields()}
      {recipe ? (
        <StepIngredientsField
          label={main ? "Flere ingredienser i trinnet (valgfri)" : "Ingredienser i trinnet (valgfri)"}
          ingredients={ingredients.filter((item) => item.productId !== main)}
          value={"ingredientIds" in block ? block.ingredientIds : undefined}
          onChange={onIngredients}
        />
      ) : null}
    </div>
  );

  function fields() {
    switch (block.type) {
      case "text":
        return (
          <FieldGroup>
            {line("heading", "Overskrift (valgfri)", block.heading, 120)}
            {area("body", "Tekst", block.body, 5000, 6)}
          </FieldGroup>
        );
      case "why":
        return area("body", "Hvorfor er det vigtigt?", block.body, 2000);
      case "exercise":
        return (
          <FieldGroup>
            {line("title", "Navn", block.title, 120)}
            {area("instructions", "Hvad skal medarbejderen gøre?", block.instructions, 2000)}
            {area("criteria", "Hvornår er den bestået?", block.criteria, 1000, 2)}
          </FieldGroup>
        );
      case "link":
        return (
          <FieldGroup>
            {line("label", "Tekst på knappen", block.label, 120)}
            {line("url", "Link", block.url, 500, "Skal starte med https://")}
          </FieldGroup>
        );
      case "image":
        return (
          <FieldGroup>
            {mediaField("image")}
            {recipe ? (
              stepText(block.caption)
            ) : (
              <>
                {line(
                  "alt",
                  "Billedbeskrivelse",
                  block.alt,
                  200,
                  "Læses højt for dem, der ikke kan se billedet.",
                )}
                {line("caption", "Billedtekst (valgfri)", block.caption, 300)}
              </>
            )}
          </FieldGroup>
        );
      case "video":
        return (
          <FieldGroup>
            {mediaField("video")}
            {recipe
              ? stepText(block.caption)
              : line("caption", "Videotekst (valgfri)", block.caption, 300)}
          </FieldGroup>
        );
      case "ingredient":
        return (
          <IngredientFields
            block={block}
            files={files}
            onFile={onFile}
            onUploading={onUploading}
            onCaption={(caption) => onChange({ caption })}
            onMedia={(change) =>
              onChange((current) =>
                current.type === "ingredient" ? { media: change(current.media) } : {},
              )
            }
          />
        );
      case "checklist": {
        const { items } = block;
        const patch = (id: string, change: Partial<(typeof items)[number]>) =>
          onChange({
            items: items.map((item) => (item.id === id ? { ...item, ...change } : item)),
          });
        return (
          <FieldGroup>
            {line("heading", "Overskrift (valgfri)", block.heading, 120)}
            <ItemList
              items={items}
              addLabel="Tilføj punkt"
              add={() =>
                onChange({
                  items: [...items, { id: crypto.randomUUID(), term: "", explanation: "" }],
                })
              }
              remove={(id) => onChange({ items: items.filter((item) => item.id !== id) })}
            >
              {(item, index) => (
                <>
                  <Input
                    aria-label={`Punkt ${index + 1}`}
                    placeholder="Punkt"
                    value={item.term}
                    maxLength={120}
                    aria-invalid={showProblems && !item.term.trim()}
                    onChange={(event) => patch(item.id, { term: event.target.value })}
                  />
                  <Textarea
                    aria-label={`Forklaring til punkt ${index + 1}`}
                    placeholder="Forklaring (valgfri)"
                    value={item.explanation}
                    maxLength={1000}
                    rows={1}
                    onChange={(event) => patch(item.id, { explanation: event.target.value })}
                  />
                </>
              )}
            </ItemList>
          </FieldGroup>
        );
      }
      case "questions": {
        const { items } = block;
        return (
          <ItemList
            items={items}
            addLabel="Tilføj spørgsmål"
            add={() => onChange({ items: [...items, { id: crypto.randomUUID(), text: "" }] })}
            remove={(id) => onChange({ items: items.filter((item) => item.id !== id) })}
          >
            {(item, index) => (
              <Textarea
                aria-label={`Spørgsmål ${index + 1}`}
                placeholder="Spørgsmål"
                value={item.text}
                maxLength={500}
                rows={2}
                aria-invalid={showProblems && !item.text.trim()}
                onChange={(event) =>
                  onChange({
                    items: items.map((row) =>
                      row.id === item.id ? { ...row, text: event.target.value } : row,
                    ),
                  })
                }
              />
            )}
          </ItemList>
        );
      }
      case "quiz": {
        const { items } = block;
        return (
          <ItemList
            items={items}
            addLabel="Tilføj spørgsmål"
            add={() => {
              onChange({ items: [...items, newQuizItem()] });
            }}
            remove={(id) => onChange({ items: items.filter((item) => item.id !== id) })}
            onFocusItem={onShowItem}
          >
            {(item, index) => (
              <QuizFields
                item={item}
                number={index + 1}
                showProblems={showProblems}
                onChange={(change) =>
                  onChange({
                    items: items.map((row) => (row.id === item.id ? { ...row, ...change } : row)),
                  })
                }
              />
            )}
          </ItemList>
        );
      }
    }
  }
}

function QuizFields({
  item,
  number,
  showProblems,
  onChange,
}: {
  item: QuizItem;
  number: number;
  showProblems: boolean;
  onChange: (change: Partial<QuizItem>) => void;
}) {
  const written = item.choices.filter((choice) => choice.text.trim()).length;
  return (
    <>
      <Textarea
        aria-label={`Spørgsmål ${number}`}
        placeholder="Spørgsmål"
        value={item.text}
        maxLength={300}
        rows={2}
        aria-invalid={showProblems && !item.text.trim()}
        onChange={(event) => onChange({ text: event.target.value })}
      />
      <p className="text-sm text-muted-foreground">Skriv svarene, og markér det rigtige.</p>
      <RadioGroup
        aria-label={`Rigtigt svar på spørgsmål ${number}`}
        value={item.correctId}
        onValueChange={(correctId) => onChange({ correctId: correctId as string })}
      >
        {item.choices.map((choice, index) => {
          const correct = choice.id === item.correctId;
          return (
            <div key={choice.id} className="flex items-center gap-1">
              <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                <RadioGroupItem
                  value={choice.id}
                  className="size-5"
                  aria-label={`Svar ${index + 1} er rigtigt`}
                />
              </label>
              <Input
                aria-label={correct ? `Svar ${index + 1}, det rigtige` : `Svar ${index + 1}`}
                placeholder={correct ? "Det rigtige svar" : "Et forkert svar"}
                value={choice.text}
                maxLength={200}
                aria-invalid={showProblems && !choice.text.trim() && (correct || written < 2)}
                onChange={(event) =>
                  onChange({
                    choices: item.choices.map((row) =>
                      row.id === choice.id ? { ...row, text: event.target.value } : row,
                    ),
                  })
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Fjern svar ${index + 1}`}
                disabled={item.choices.length <= 2 || correct}
                onClick={() =>
                  onChange({ choices: item.choices.filter((row) => row.id !== choice.id) })
                }
              >
                <XIcon />
              </Button>
            </div>
          );
        })}
      </RadioGroup>
      {item.choices.length < MAX_CHOICES ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          onClick={() => onChange({ choices: [...item.choices, newChoice()] })}
        >
          <PlusIcon data-icon="inline-start" />
          Tilføj svar
        </Button>
      ) : null}
      <Textarea
        aria-label={`Forklaring til spørgsmål ${number}`}
        placeholder="Forklaring, der vises efter svaret (valgfri)"
        value={item.explanation}
        maxLength={500}
        rows={2}
        onChange={(event) => onChange({ explanation: event.target.value })}
      />
    </>
  );
}

function ItemList<T extends { id: string }>({
  items,
  addLabel,
  add,
  remove,
  onFocusItem,
  children,
}: {
  items: T[];
  addLabel: string;
  add: () => void;
  remove: (id: string) => void;
  onFocusItem?: (index: number) => void;
  children: (item: T, index: number) => ReactNode;
}) {
  const list = useRef<HTMLOListElement>(null);
  const adding = useRef(false);
  useEffect(() => {
    if (!adding.current) return;
    adding.current = false;
    list.current?.lastElementChild?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, [items.length]);
  function addRow() {
    if (items.length >= MAX_ITEMS) return;
    adding.current = true;
    add();
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <ol ref={list} className="flex w-full flex-col gap-3">
        {items.map((item, index) => (
          <li
            key={item.id}
            className="flex flex-wrap items-start gap-1 border-t pt-3 first:border-t-0 first:pt-0 sm:flex-nowrap"
            onFocus={() => onFocusItem?.(index)}
          >
            <span
              aria-hidden="true"
              className="flex h-11 w-7 flex-1 items-center text-sm sm:flex-none font-semibold text-muted-foreground tabular-nums"
            >
              {index + 1}
            </span>
            <div className="order-last flex w-full min-w-0 flex-col gap-2 sm:order-none sm:w-0 sm:flex-1">
              {children(item, index)}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`${addLabel.replace("Tilføj", "Fjern")} ${index + 1}`}
              disabled={items.length === 1}
              onClick={() => remove(item.id)}
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ol>
      <Button
        type="button"
        variant="outline"
        disabled={items.length >= MAX_ITEMS}
        onClick={addRow}
      >
        <PlusIcon data-icon="inline-start" />
        {addLabel}
      </Button>
    </div>
  );
}
