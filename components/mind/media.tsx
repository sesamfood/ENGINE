"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  ExternalLinkIcon,
  FileIcon,
  FilmIcon,
  ImageIcon,
  MusicIcon,
  PlayIcon,
  SearchIcon,
  UploadIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { PageTitle } from "@/components/app-page-header";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { LinkButton } from "@/components/mind/link-button";
import { PageSpinner } from "@/components/mind/mind-shell";
import { OptionSelect } from "@/components/mind/option-select";
import { useSave } from "@/components/mind/use-save";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { MAX_MEDIA_NAME_LENGTH, mediaProblem } from "@/lib/mind/media";
import { uploadToStorage } from "@/lib/upload-to-storage";
import { getUserErrorMessage } from "@/lib/user-errors";

type Media = FunctionReturnType<typeof api.mind.media.list>["items"][number];

const filters = [
  { value: "all", label: "Alle medier" },
  { value: "image", label: "Billeder" },
  { value: "video", label: "Videoer" },
  { value: "audio", label: "Lyd" },
  { value: "file", label: "Andre filer" },
];
const dateFormat = new Intl.DateTimeFormat("da-DK", { dateStyle: "medium" });

const kinds = {
  image: { label: "Billede", icon: ImageIcon },
  video: { label: "Video", icon: FilmIcon },
  audio: { label: "Lyd", icon: MusicIcon },
  file: { label: "Fil", icon: FileIcon },
};

function describe(media: Media) {
  return `${media.format ?? kinds[media.kind].label} · ${dateFormat.format(media.uploadedAt)}`;
}

export function MindMedia() {
  const data = useQuery(api.mind.media.list);
  const generateUploadUrl = useMutation(api.mind.media.generateUploadUrl);
  const add = useMutation(api.mind.media.add);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState<Media>();
  const canDrop = Boolean(data?.canEdit) && !uploading && !open;

  async function upload(files: File[]) {
    setUploading(files.length);
    let added = 0;
    for (const file of files) {
      const problem = mediaProblem(file);
      if (problem) {
        toast.error(`${file.name}: ${problem}`);
      } else {
        try {
          const storageId = await uploadToStorage({ uploadUrl: await generateUploadUrl(), file });
          await add({ storageId, fileName: file.name });
          added += 1;
        } catch (error) {
          toast.error(
            `${file.name}: ${getUserErrorMessage(error, "Filen kunne ikke uploades. Prøv igen.")}`,
          );
        }
      }
      setUploading((left) => left - 1);
    }
    if (added) toast.success(added === 1 ? "Mediet er uploadet" : `${added} medier er uploadet`);
  }

  const onDragOver = useEffectEvent((event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = canDrop ? "copy" : "none";
    setDragging(canDrop);
  });
  const onDrop = useEffectEvent((event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    setDragging(false);
    const files = [...event.dataTransfer.files];
    if (canDrop && files.length) void upload(files);
  });
  // The whole window takes files. Otherwise the browser opens one dropped beside the content.
  useEffect(() => {
    const over = (event: DragEvent) => onDragOver(event);
    const drop = (event: DragEvent) => onDrop(event);
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    window.addEventListener("dragleave", leave);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
      window.removeEventListener("dragleave", leave);
    };
  }, []);
  if (!data) return <PageSpinner />;

  const { items, canEdit } = data;
  const term = search.trim().toLocaleLowerCase("da");
  const shown = items.filter(
    (item) =>
      (filter === "all" || item.kind === filter) &&
      item.name.toLocaleLowerCase("da").includes(term),
  );

  return (
    <div className="flex flex-1 flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1">
          <PageTitle>Medier</PageTitle>
          {canEdit ? (
            <HelpTooltip
              label="medier"
              content={
                <>
                  Upload billeder, videoer, lyd, PDF og andre filer. Billeder må højst fylde 20 MB
                  og andre filer 200 MB.
                  <span className="pointer-coarse:hidden"> Du kan også trække filer ind på siden.</span>
                </>
              }
            />
          ) : null}
        </div>
        {canEdit ? (
          <>
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              multiple
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = "";
                if (files.length) void upload(files);
              }}
            />
            <Button
              type="button"
              size="lg"
              disabled={uploading > 0}
              onClick={() => fileInput.current?.click()}
            >
              {uploading ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <UploadIcon data-icon="inline-start" />
              )}
              {uploading ? `Uploader (${uploading})` : "Upload"}
            </Button>
          </>
        ) : null}
      </header>
      {canEdit ? null : (
        <p className="text-muted-foreground">
          Kun brugere med adgang til alle lokationer kan uploade og ændre medier.
        </p>
      )}

      {items.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="relative">
            <SearchIcon
              className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              appearance="search"
              aria-label="Søg efter medie"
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
      ) : null}

      {shown.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((item) => (
            <li key={item.id} className="min-w-0">
              <button
                type="button"
                onClick={() => setOpen(item)}
                className="flex w-full flex-col overflow-hidden rounded-lg border bg-card text-left outline-none focus-visible:ring-3 focus-visible:ring-ring"
              >
                <Thumbnail media={item} />
                <span className="flex w-full min-w-0 flex-col p-2">
                  <span className="truncate text-sm font-medium">{item.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{describe(item)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty appearance="outlined">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {items.length ? <SearchIcon /> : <ImageIcon />}
            </EmptyMedia>
            <EmptyTitle>{items.length ? "Ingen resultater" : "Ingen medier endnu"}</EmptyTitle>
            <EmptyDescription>
              {items.length
                ? "Ingen medier passer til søgningen eller filteret."
                : canEdit
                  ? "Upload billeder, videoer og andre filer."
                  : "Der er ikke uploadet filer endnu."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {dragging ? (
        <div className="pointer-events-none fixed inset-2 z-50 flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary bg-background/90 font-medium">
          <UploadIcon aria-hidden="true" />
          Slip for at uploade
        </div>
      ) : null}
      {open ? (
        <MediaDialog media={open} canEdit={canEdit} onClose={() => setOpen(undefined)} />
      ) : null}
    </div>
  );
}

function Thumbnail({ media }: { media: Media }) {
  // Browsers cannot show every format, such as HEIC and AVI.
  const [failed, setFailed] = useState(false);
  const Icon = kinds[media.kind].icon;
  const shown = media.url && !failed;
  return (
    <span className="relative grid aspect-square w-full place-items-center overflow-hidden bg-muted text-muted-foreground">
      {shown && media.kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
        <img
          src={media.url ?? undefined}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="absolute size-full object-cover"
        />
      ) : shown && media.kind === "video" ? (
        <>
          <video
            src={`${media.url}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            onError={() => setFailed(true)}
            className="absolute size-full object-cover"
          />
          <span className="relative rounded-full bg-card p-3 text-foreground">
            <PlayIcon className="size-5" aria-hidden="true" />
          </span>
        </>
      ) : (
        <Icon className="size-10" aria-hidden="true" />
      )}
    </span>
  );
}

function Preview({ media }: { media: Media }) {
  const [failed, setFailed] = useState(false);
  if (!media.url) return <p>Filen kunne ikke hentes.</p>;
  // Phones without a built-in PDF viewer get the button below instead of an empty frame.
  if (media.format === "PDF" && navigator.pdfViewerEnabled) {
    return (
      <iframe
        src={`${media.url}#navpanes=0`}
        title={media.name}
        className="h-128 w-full rounded-lg border bg-muted"
      />
    );
  }
  if (failed || media.kind === "file") {
    return <p className="text-muted-foreground">Filen kan ikke vises her. Åbn den i stedet.</p>;
  }
  if (media.kind === "image") {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
      <img
        src={media.url}
        alt={media.name}
        onError={() => setFailed(true)}
        className="max-h-96 w-full rounded-lg bg-muted object-contain"
      />
    );
  }
  if (media.kind === "audio") {
    return (
      <audio src={media.url} controls onError={() => setFailed(true)} className="w-full" />
    );
  }
  return (
    <video
      src={media.url}
      controls
      playsInline
      preload="metadata"
      onError={() => setFailed(true)}
      className="max-h-96 w-full rounded-lg bg-muted"
    />
  );
}

function MediaDialog({
  media,
  canEdit,
  onClose,
}: {
  media: Media;
  canEdit: boolean;
  onClose: () => void;
}) {
  const rename = useMutation(api.mind.media.rename);
  const remove = useMutation(api.mind.media.remove);
  const { pending, run } = useSave();
  const [name, setName] = useState(media.name);
  const changed = name.trim() !== media.name;

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-(--spacing-dialog-dynamic) overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="mr-8 wrap-break-word">{media.name}</DialogTitle>
          <DialogDescription>{describe(media)}</DialogDescription>
        </DialogHeader>
        <Preview media={media} />
        {media.url ? (
          <LinkButton
            href={media.url}
            target="_blank"
            rel="noopener noreferrer"
            variant="outline"
            size="lg"
          >
            <ExternalLinkIcon data-icon="inline-start" />
            Åbn fil
          </LinkButton>
        ) : null}
        {canEdit ? (
          <form
            className="flex flex-col gap-5"
            onSubmit={async (event) => {
              event.preventDefault();
              const done = await run(() => rename({ mediaId: media.id, name }), {
                success: "Navnet er gemt",
                failure: "Navnet kunne ikke gemmes. Prøv igen.",
              });
              if (done) onClose();
            }}
          >
            <Field>
              <FieldLabel htmlFor="media-name">Navn</FieldLabel>
              <Input
                id="media-name"
                value={name}
                maxLength={MAX_MEDIA_NAME_LENGTH}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <DialogFooter>
              <ConfirmButton
                size="lg"
                disabled={pending}
                title="Vil du slette mediet?"
                description={`${media.name} bliver slettet og kan ikke gendannes.`}
                confirm="Slet"
                onConfirm={async () => {
                  const done = await run(() => remove({ mediaId: media.id }), {
                    success: "Mediet er slettet",
                    failure: "Mediet kunne ikke slettes. Prøv igen.",
                  });
                  if (done) onClose();
                  return done;
                }}
              >
                Slet
              </ConfirmButton>
              <Button type="submit" size="lg" disabled={pending || !name.trim() || !changed}>
                {pending ? <Spinner data-icon="inline-start" /> : null}
                Gem navn
              </Button>
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
