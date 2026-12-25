"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeftIcon, EyeIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { MindTitle } from "@/components/mind/brand";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { ImageField } from "@/components/mind/image-field";
import { PageSpinner, Redirect } from "@/components/mind/mind-shell";
import { MoveButtons } from "@/components/mind/program";
import { useSave } from "@/components/mind/use-save";
import { LinkButton } from "@/components/mind/link-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";

type Training = NonNullable<FunctionReturnType<typeof api.mind.content.getModuleForEdit>>;
type Block = Training["blocks"][number];
type ImageBlock = Extract<Block, { type: "image" }>;
// An image block has no file until one is chosen.
type DraftBlock =
  | Exclude<Block, ImageBlock>
  | (Omit<ImageBlock, "storageId"> & { storageId: Id<"_storage"> | null });

const blockTypes: { type: Block["type"]; label: string; help: string }[] = [
  { type: "text", label: "Tekst", help: "Læses af medarbejderen." },
  { type: "why", label: "Why", help: "Forklar, hvorfor det er vigtigt." },
  { type: "checklist", label: "Tjekliste", help: "Onboarderen krydser punkterne af." },
  { type: "questions", label: "Spørgsmål", help: "Onboarderen krydser af, når I har talt om dem." },
  { type: "exercise", label: "Øvelse", help: "Onboarderen krydser af, når den er bestået." },
  { type: "image", label: "Billede", help: "Vises i fuld bredde." },
  { type: "link", label: "Link", help: "Til en video, en fil eller en anden side." },
];

function newBlock(type: Block["type"]): DraftBlock {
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
    case "image":
      return { id, type, storageId: null, alt: "", caption: "" };
    case "link":
      return { id, type, label: "", url: "" };
  }
}

export function MindModuleEditor({ moduleId }: { moduleId: string }) {
  const training = useQuery(api.mind.content.getModuleForEdit, { moduleId });
  if (training === undefined) return <PageSpinner />;
  if (training === null || !training.canEdit) return <Redirect to="/mind/program" />;
  return <Editor training={training} />;
}

function Editor({ training }: { training: Training }) {
  const save = useMutation(api.mind.content.saveModule);
  const remove = useMutation(api.mind.content.removeModule);
  const { pending, run } = useSave();
  const [title, setTitle] = useState(training.title);
  const [summary, setSummary] = useState(training.summary);
  const [minutes, setMinutes] = useState(String(training.minutes));
  const [required, setRequired] = useState(training.required);
  const [blocks, setBlocks] = useState<DraftBlock[]>(training.blocks);
  const [uploads, setUploads] = useState(0);
  // The version these edits build on. Moves on only when this page saves.
  const [version, setVersion] = useState(training.updatedAt);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  if (saving && training.updatedAt !== version) {
    setSaving(false);
    setVersion(training.updatedAt);
  }

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function change<T>(set: (value: T) => void) {
    return (value: T) => {
      setDirty(true);
      set(value);
    };
  }
  const updateBlocks = change(setBlocks);
  const published = training.status === "published";

  async function submit(status: Training["status"], success: string) {
    const count = Number(minutes);
    await run(
      async () => {
        const images = blocks.filter((block) => block.type === "image" && !block.storageId);
        if (images.length)
          throw new Error("Vælg et billede i hver billedblok, eller fjern blokken");
        await save({
          moduleId: training.id,
          expectedUpdatedAt: version,
          content: {
            title,
            summary,
            minutes: Number.isInteger(count) ? count : -1,
            required,
            status,
            blocks: blocks as Block[],
          },
        });
        setSaving(true);
        setDirty(false);
      },
      { success, failure: "Modulet kunne ikke gemmes. Prøv igen." },
    );
  }

  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <LinkButton href="/mind/program" variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          Onboardingplan
        </LinkButton>
        <div className="flex w-full flex-wrap items-center gap-3">
          <MindTitle>Redigér modul</MindTitle>
          {published ? (
            <Badge variant="success">Udgivet</Badge>
          ) : (
            <Badge variant="paused">Kladde</Badge>
          )}
        </div>
      </div>

      <form
        className="flex max-w-4xl flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(training.status, "Modulet er gemt");
        }}
      >
        <section className="rounded-4xl bg-card p-5 sm:p-8">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="module-title">Titel</FieldLabel>
              <Input
                id="module-title"
                value={title}
                maxLength={100}
                onChange={(event) => change(setTitle)(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="module-summary">Kort beskrivelse</FieldLabel>
              <Textarea
                id="module-summary"
                rows={2}
                value={summary}
                maxLength={300}
                onChange={(event) => change(setSummary)(event.target.value)}
              />
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="module-minutes">Varighed i minutter</FieldLabel>
                <Input
                  id="module-minutes"
                  inputMode="numeric"
                  value={minutes}
                  maxLength={3}
                  onChange={(event) => change(setMinutes)(event.target.value)}
                />
              </Field>
              <Field orientation="horizontal">
                <Switch
                  id="module-required"
                  checked={required}
                  onCheckedChange={change(setRequired)}
                />
                <FieldContent>
                  <FieldLabel htmlFor="module-required">Skal gennemføres</FieldLabel>
                  <FieldDescription>Tæller med i medarbejderens fremgang.</FieldDescription>
                </FieldContent>
              </Field>
            </div>
          </FieldGroup>
        </section>

        {blocks.map((block, index) => {
          const info = blockTypes.find((item) => item.type === block.type);
          const label = info?.label ?? "";
          return (
            <section key={block.id} className="flex flex-col gap-4 rounded-4xl bg-card p-5 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-extrabold tracking-tight text-primary uppercase">
                    {label}
                  </h2>
                  <p className="text-sm text-muted-foreground">{info?.help}</p>
                </div>
                <div className="flex">
                  <MoveButtons
                    name={`blok ${index + 1}, ${label}`}
                    index={index}
                    count={blocks.length}
                    onMove={(to) => {
                      const next = [...blocks];
                      next.splice(to, 0, ...next.splice(index, 1));
                      updateBlocks(next);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Fjern blok ${index + 1}, ${label}`}
                    onClick={() => updateBlocks(blocks.filter((item) => item.id !== block.id))}
                  >
                    <XIcon />
                  </Button>
                </div>
              </div>
              <BlockFields
                block={block}
                images={training.images}
                onUploading={(busy) => setUploads((count) => count + (busy ? 1 : -1))}
                onChange={(patch) => {
                  setDirty(true);
                  // Uploads finish later, so this builds on the newest blocks.
                  setBlocks((current) =>
                    current.map((item) =>
                      item.id === block.id ? ({ ...item, ...patch } as DraftBlock) : item,
                    ),
                  );
                }}
              />
            </section>
          );
        })}

        <section className="flex flex-col gap-3 rounded-4xl border-2 border-dashed border-foreground/20 p-5 sm:p-6">
          <h2 className="font-bold">Tilføj indhold</h2>
          <div className="flex flex-wrap gap-2">
            {blockTypes.map((item) => (
              <Button
                key={item.type}
                type="button"
                variant="outline"
                onClick={() => updateBlocks([...blocks, newBlock(item.type)])}
              >
                <PlusIcon data-icon="inline-start" />
                {item.label}
              </Button>
            ))}
          </div>
        </section>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            size="lg"
            variant={published ? "default" : "outline"}
            disabled={pending || saving || uploads > 0 || !dirty}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {published ? "Gem ændringer" : "Gem kladde"}
          </Button>
          <Button
            type="button"
            size="lg"
            variant={published ? "outline" : "default"}
            disabled={pending || saving || uploads > 0}
            onClick={() =>
              void submit(
                published ? "draft" : "published",
                published ? "Modulet er gjort til kladde" : "Modulet er udgivet",
              )
            }
          >
            {published ? "Gør til kladde" : "Udgiv modul"}
          </Button>
          {dirty ? null : (
            <LinkButton href={`/mind/modules/${training.id}`} size="lg" variant="ghost">
              <EyeIcon data-icon="inline-start" />
              Se modulet
            </LinkButton>
          )}
          <ConfirmButton
            size="lg"
            className="sm:ml-auto"
            title="Vil du slette modulet?"
            description="Det forsvinder fra planen og fra medarbejdernes fremgang. Tidligere godkendelser er stadig gemt."
            confirm="Slet modul"
            onConfirm={() =>
              run(() => remove({ moduleId: training.id }), {
                success: "Modulet er slettet",
                failure: "Modulet kunne ikke slettes. Prøv igen.",
              })
            }
          >
            Slet modul
          </ConfirmButton>
        </div>
      </form>
    </>
  );
}

type Patch = Record<string, unknown>;

function BlockFields({
  block,
  images,
  onChange,
  onUploading,
}: {
  block: DraftBlock;
  images: Training["images"];
  onChange: (patch: Patch) => void;
  onUploading: (busy: boolean) => void;
}) {
  const line = (key: string, label: string, value: string, maxLength: number, help?: string) => (
    <Field>
      <FieldLabel htmlFor={`${block.id}-${key}`}>{label}</FieldLabel>
      <Input
        id={`${block.id}-${key}`}
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange({ [key]: event.target.value })}
      />
      {help ? <FieldDescription>{help}</FieldDescription> : null}
    </Field>
  );
  const area = (key: string, label: string, value: string, maxLength: number) => (
    <Field>
      <FieldLabel htmlFor={`${block.id}-${key}`}>{label}</FieldLabel>
      <Textarea
        id={`${block.id}-${key}`}
        value={value}
        maxLength={maxLength}
        rows={4}
        onChange={(event) => onChange({ [key]: event.target.value })}
      />
    </Field>
  );
  switch (block.type) {
    case "text":
      return (
        <FieldGroup>
          {line("heading", "Overskrift (valgfri)", block.heading, 120)}
          {area("body", "Tekst", block.body, 5000)}
        </FieldGroup>
      );
    case "why":
      return area("body", "Hvorfor er det vigtigt?", block.body, 2000);
    case "exercise":
      return (
        <FieldGroup>
          {line("title", "Navn", block.title, 120)}
          {area("instructions", "Hvad skal medarbejderen gøre?", block.instructions, 2000)}
          {area("criteria", "Hvornår er den bestået?", block.criteria, 1000)}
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
          <ImageField
            label="Billede"
            purpose="module"
            url={images.find((image) => image.storageId === block.storageId)?.url ?? null}
            onChange={(storageId) => onChange({ storageId })}
            onBusy={onUploading}
          />
          {line(
            "alt",
            "Billedbeskrivelse",
            block.alt,
            200,
            "Læses højt for dem, der ikke kan se billedet.",
          )}
          {line("caption", "Billedtekst (valgfri)", block.caption, 300)}
        </FieldGroup>
      );
    case "checklist": {
      const { items } = block;
      const patch = (id: string, change: Partial<(typeof items)[number]>) =>
        onChange({ items: items.map((item) => (item.id === id ? { ...item, ...change } : item)) });
      return (
        <FieldGroup>
          {line("heading", "Overskrift (valgfri)", block.heading, 120)}
          <ItemList
            items={items}
            add={() =>
              onChange({
                items: [...items, { id: crypto.randomUUID(), term: "", explanation: "" }],
              })
            }
            remove={(id) => onChange({ items: items.filter((item) => item.id !== id) })}
          >
            {(item, index) => (
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Input
                  aria-label={`Punkt ${index + 1}`}
                  placeholder="Punkt"
                  value={item.term}
                  maxLength={120}
                  onChange={(event) => patch(item.id, { term: event.target.value })}
                />
                <Textarea
                  aria-label={`Forklaring til punkt ${index + 1}`}
                  placeholder="Forklaring (valgfri)"
                  value={item.explanation}
                  maxLength={1000}
                  rows={2}
                  onChange={(event) => patch(item.id, { explanation: event.target.value })}
                />
              </div>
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
          add={() => onChange({ items: [...items, { id: crypto.randomUUID(), text: "" }] })}
          remove={(id) => onChange({ items: items.filter((item) => item.id !== id) })}
        >
          {(item, index) => (
            <Textarea
              className="min-w-0 flex-1"
              aria-label={`Spørgsmål ${index + 1}`}
              placeholder="Spørgsmål"
              value={item.text}
              maxLength={500}
              rows={2}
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
  }
}

function ItemList<T extends { id: string }>({
  items,
  add,
  remove,
  children,
}: {
  items: T[];
  add: () => void;
  remove: (id: string) => void;
  children: (item: T, index: number) => ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-3">
      <ol className="flex w-full flex-col gap-3">
        {items.map((item, index) => (
          <li key={item.id} className="flex items-start gap-2">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-foreground text-sm font-bold text-background">
              {index + 1}
            </span>
            {children(item, index)}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Fjern punkt ${index + 1}`}
              disabled={items.length === 1}
              onClick={() => remove(item.id)}
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ol>
      <Button type="button" variant="outline" disabled={items.length >= 40} onClick={add}>
        <PlusIcon data-icon="inline-start" />
        Tilføj punkt
      </Button>
    </div>
  );
}
