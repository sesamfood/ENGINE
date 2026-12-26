"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ImageIcon, ImagePlusIcon, LinkIcon, PencilIcon, SearchIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MindPanel, MindTitle } from "@/components/mind/brand";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { ImageField } from "@/components/mind/image-field";
import { PageSpinner, useMind } from "@/components/mind/mind-shell";
import { OptionSelect } from "@/components/mind/option-select";
import { useSave } from "@/components/mind/use-save";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";

type Training = FunctionReturnType<typeof api.mind.media.list>["groups"][number]["modules"][number];
type Media = Training["media"][number];
type Editing = { training: Training; type: Media["type"]; media: Media | null };

const filters = [
  { value: "all", label: "Alle moduler" },
  { value: "missing", label: "Moduler uden medier" },
  { value: "filled", label: "Moduler med medier" },
];

export function MindMedia() {
  const mind = useMind();
  const data = useQuery(api.mind.media.list);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<Editing>();
  if (!data) return <PageSpinner />;

  const all = data.groups.flatMap((group) => group.modules);
  const filled = all.filter((training) => training.media.length).length;
  const term = search.trim().toLocaleLowerCase("da");
  const groups = data.groups
    .map((group) => ({
      ...group,
      modules: group.modules.filter(
        (training) =>
          (filter === "all" || (filter === "filled") === training.media.length > 0) &&
          training.title.toLocaleLowerCase("da").includes(term),
      ),
    }))
    .filter((group) => group.modules.length);

  return (
    <>
      <MindTitle>Medier</MindTitle>
      <div className="flex max-w-2xl flex-col gap-2">
        <p>
          Her tilføjer og udskifter du billeder og links til videoer og filer i modulerne.
          {all.length
            ? ` ${filled} af ${all.length} ${all.length === 1 ? "modul" : "moduler"} har medier.`
            : null}
        </p>
        {mind.permissions.announce ? (
          <p className="text-sm text-muted-foreground">
            Billeder i nyheder retter du under{" "}
            <Link href="/mind/announcements" className="font-semibold text-primary underline">
              Nyheder
            </Link>
            .
          </p>
        ) : null}
        {data.canEdit ? null : (
          <p>Kun brugere med adgang til alle lokationer kan ændre modulerne.</p>
        )}
      </div>
      {all.length ? (
        <div className="grid gap-3 rounded-4xl bg-card p-4 sm:grid-cols-2">
          <div className="relative">
            <SearchIcon
              className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              appearance="search"
              aria-label="Søg efter modul"
              placeholder="Søg"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="media-filter" className="sr-only">
              Vis
            </label>
            <OptionSelect id="media-filter" options={filters} value={filter} onChange={setFilter} />
          </div>
        </div>
      ) : (
        <p className="rounded-4xl bg-card p-6">
          Der er ingen moduler endnu. Opret dem under{" "}
          <Link href="/mind/program" className="font-semibold text-primary underline">
            Onboardingplan
          </Link>
          .
        </p>
      )}
      {all.length && !groups.length ? (
        <p className="rounded-4xl bg-card p-6">
          Ingen moduler passer til søgningen eller filteret.
        </p>
      ) : null}

      {groups.map((group) => (
        <MindPanel key={group.id} title={group.title ?? "Ikke i planen"}>
          <ul className="flex flex-col divide-y">
            {group.modules.map((training) => (
              <ModuleMedia
                key={training.id}
                training={training}
                canEdit={data.canEdit}
                onEdit={(type, media) => setEditing({ training, type, media })}
              />
            ))}
          </ul>
        </MindPanel>
      ))}

      {editing ? <MediaDialog {...editing} onClose={() => setEditing(undefined)} /> : null}
    </>
  );
}

function ModuleMedia({
  training,
  canEdit,
  onEdit,
}: {
  training: Training;
  canEdit: boolean;
  onEdit: (type: Media["type"], media: Media | null) => void;
}) {
  const images = training.media.flatMap((item) => (item.type === "image" ? [item] : []));
  const links = training.media.flatMap((item) => (item.type === "link" ? [item] : []));
  return (
    <li className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-48 flex-1 flex-col">
          <h3 className="flex flex-wrap items-center gap-2 font-bold wrap-break-word">
            <Link
              href={`/mind/modules/${training.id}`}
              className="flex min-h-11 items-center rounded-lg text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
            >
              {training.title}
            </Link>
            {training.status === "draft" ? <Badge variant="paused">Kladde</Badge> : null}
          </h3>
          {training.summary ? (
            <p className="max-w-2xl text-sm text-muted-foreground">{training.summary}</p>
          ) : null}
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              aria-label={`Tilføj billede til ${training.title}`}
              onClick={() => onEdit("image", null)}
            >
              <ImagePlusIcon data-icon="inline-start" />
              Tilføj billede
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-label={`Tilføj link til ${training.title}`}
              onClick={() => onEdit("link", null)}
            >
              <LinkIcon data-icon="inline-start" />
              Tilføj link
            </Button>
          </div>
        ) : null}
      </div>
      {images.length ? (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          {images.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col gap-2">
              {item.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
                <img
                  src={item.imageUrl}
                  alt={item.alt}
                  loading="lazy"
                  className="aspect-video w-full rounded-lg bg-muted object-contain"
                />
              ) : (
                <span className="grid aspect-video place-items-center rounded-lg bg-muted">
                  <ImageIcon className="size-8 text-muted-foreground" aria-hidden="true" />
                </span>
              )}
              <p className="line-clamp-2 flex-1 text-sm wrap-break-word text-muted-foreground">
                {item.caption || item.alt}
              </p>
              {canEdit ? (
                <Button
                  type="button"
                  variant="outline"
                  aria-label={`Redigér billede: ${item.alt}`}
                  onClick={() => onEdit("image", item)}
                >
                  <PencilIcon data-icon="inline-start" />
                  Redigér
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {links.length ? (
        <ul className="flex flex-col gap-2">
          {links.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-lg bg-muted p-2 pl-4"
            >
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-lg outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
              >
                <span className="font-semibold wrap-break-word text-primary">
                  {item.label}
                  <span className="sr-only"> (åbner i ny fane)</span>
                </span>
                <span className="truncate text-sm text-muted-foreground">{item.url}</span>
              </a>
              {canEdit ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Redigér link: ${item.label}`}
                  onClick={() => onEdit("link", item)}
                >
                  <PencilIcon />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function MediaDialog({ training, type, media, onClose }: Editing & { onClose: () => void }) {
  const save = useMutation(api.mind.media.save);
  const remove = useMutation(api.mind.media.remove);
  const { pending, run } = useSave();
  const [id] = useState(() => media?.id ?? crypto.randomUUID());
  const [uploading, setUploading] = useState(false);
  const image = media?.type === "image" ? media : null;
  const link = media?.type === "link" ? media : null;
  const [storageId, setStorageId] = useState<Id<"_storage"> | null>(image?.storageId ?? null);
  const [alt, setAlt] = useState(image?.alt ?? "");
  const [caption, setCaption] = useState(image?.caption ?? "");
  const [label, setLabel] = useState(link?.label ?? "");
  const [url, setUrl] = useState(link?.url ?? "");
  const name = type === "image" ? "billede" : "link";
  const isNew = !media;
  const busy = pending || uploading;

  async function submit() {
    const done = await run(
      async () => {
        if (type === "link") {
          await save({ moduleId: training.id, isNew, block: { id, type, label, url } });
        } else if (storageId) {
          await save({
            moduleId: training.id,
            isNew,
            block: { id, type, storageId, alt, caption },
          });
        }
      },
      {
        success: type === "image" ? "Billedet er gemt" : "Linket er gemt",
        failure: "Ændringen kunne ikke gemmes. Prøv igen.",
      },
    );
    if (done) onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-(--spacing-dialog-dynamic) overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{media ? `Redigér ${name}` : `Tilføj ${name}`}</DialogTitle>
          <DialogDescription>
            <span className="block font-semibold">Modul: {training.title}</span>
            {training.status === "published"
              ? "Medarbejderne ser ændringen, så snart du gemmer."
              : "Modulet er en kladde. Medarbejderne ser ændringen, når det bliver udgivet."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {type === "image" ? (
            <FieldGroup>
              <ImageField
                label="Billede"
                purpose="module"
                clearLabel="Skift billede"
                url={image && storageId === image.storageId ? image.imageUrl : null}
                onChange={setStorageId}
                onBusy={setUploading}
              />
              <Field>
                <FieldLabel htmlFor="media-alt">Billedbeskrivelse</FieldLabel>
                <Input
                  id="media-alt"
                  value={alt}
                  maxLength={200}
                  onChange={(event) => setAlt(event.target.value)}
                />
                <FieldDescription>Læses højt for dem, der ikke kan se billedet.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="media-caption">Billedtekst (valgfri)</FieldLabel>
                <Input
                  id="media-caption"
                  value={caption}
                  maxLength={300}
                  onChange={(event) => setCaption(event.target.value)}
                />
              </Field>
            </FieldGroup>
          ) : (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="media-label">Tekst på knappen</FieldLabel>
                <Input
                  id="media-label"
                  value={label}
                  maxLength={120}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="media-url">Link til video eller fil</FieldLabel>
                <Input
                  id="media-url"
                  type="url"
                  value={url}
                  maxLength={500}
                  onChange={(event) => setUrl(event.target.value)}
                />
                <FieldDescription>Skal starte med https://</FieldDescription>
              </Field>
            </FieldGroup>
          )}
          {media ? null : (
            <p className="text-sm text-muted-foreground">
              {type === "image" ? "Billedet" : "Linket"} bliver sat ind nederst i modulet. Du kan
              flytte det under Onboardingplan.
            </p>
          )}
          <DialogFooter>
            {media ? (
              <ConfirmButton
                size="lg"
                disabled={busy}
                title={type === "image" ? "Vil du slette billedet?" : "Vil du slette linket?"}
                description={`Det forsvinder fra modulet ${training.title}.`}
                confirm={type === "image" ? "Slet billede" : "Slet link"}
                onConfirm={async () => {
                  const done = await run(
                    () => remove({ moduleId: training.id, blockId: media.id }),
                    {
                      success: type === "image" ? "Billedet er slettet" : "Linket er slettet",
                      failure: `${type === "image" ? "Billedet" : "Linket"} kunne ikke slettes. Prøv igen.`,
                    },
                  );
                  if (done) onClose();
                  return done;
                }}
              >
                {type === "image" ? "Slet billede" : "Slet link"}
              </ConfirmButton>
            ) : null}
            <Button
              type="submit"
              size="lg"
              disabled={
                busy ||
                (type === "image" ? !storageId || !alt.trim() : !label.trim() || !url.trim())
              }
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {type === "image" ? "Gem billede" : "Gem link"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
