"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { ImageIcon, SearchIcon, Trash2Icon, UploadIcon, VideoIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { MediaSearch, MediaTile } from "@/components/family/media";
import { useFileDrop, useMediaUpload } from "@/components/family/use-media-upload";
import { ClipField, type Clip } from "@/components/family/video-clip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { lessonImageTypes, type LessonMediaKind } from "@/lib/family/media";

const copy = {
  image: {
    label: "Billede",
    choose: "Vælg billede",
    change: "Skift billede",
    remove: "Fjern billede",
    upload: "Upload billede",
    limits: "JPEG, PNG, WebP, AVIF eller GIF. Store billeder bliver gjort mindre, før de uploades.",
    empty: "Ingen billeder endnu",
    accept: lessonImageTypes.join(","),
    icon: ImageIcon,
  },
  video: {
    label: "Video",
    choose: "Vælg video",
    change: "Skift video",
    remove: "Fjern video",
    upload: "Upload video",
    limits: "Nye videoer bliver gjort mindre, før de uploades. Højst 200 MB.",
    empty: "Ingen videoer endnu",
    accept: "video/*",
    icon: VideoIcon,
  },
};

type Picked = { kind: LessonMediaKind; storageId: Id<"_storage">; url: string };
type Upload = ReturnType<typeof useMediaUpload>;

/**
 * Picks from the media library or adds to it. One new file is picked right away. Keep it mounted:
 * an upload goes on when the dialog is closed, and shows its progress in place.
 */
export function MediaPicker({
  kind,
  open,
  taken = [],
  onOpenChange,
  onPick,
  onBusy,
}: {
  kind: LessonMediaKind;
  open: boolean;
  /** Files that cannot be picked again. */
  taken?: Id<"_storage">[];
  onOpenChange: (open: boolean) => void;
  onPick: (media: Picked) => void;
  onBusy: (busy: boolean) => void;
}) {
  const upload = useMediaUpload(kind);

  function pick(media: Picked) {
    onPick(media);
    onOpenChange(false);
  }
  async function add(files: File[]) {
    onBusy(true);
    const added = await upload.upload(files);
    onBusy(false);
    if (files.length === 1 && added.length) {
      const [{ storageId, file }] = added;
      pick({ kind, storageId, url: URL.createObjectURL(file) });
    } else if (added.length) {
      toast.success(added.length === 1 ? "Mediet er uploadet" : `${added.length} medier er uploadet`);
    }
  }

  return (
    <>
      {open ? null : <UploadStatus upload={upload} />}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex h-(--spacing-dialog-dynamic) flex-col overflow-hidden sm:max-w-3xl">
          <PickerContent
            kind={kind}
            taken={taken}
            upload={upload}
            onPick={pick}
            onFiles={(files) => void add(files)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function PickerContent({
  kind,
  taken,
  upload,
  onPick,
  onFiles,
}: {
  kind: LessonMediaKind;
  taken: Id<"_storage">[];
  upload: Upload;
  onPick: (media: Picked) => void;
  onFiles: (files: File[]) => void;
}) {
  const data = useQuery(api.family.media.list);
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const uploading = upload.uploading > 0;
  const dragging = useFileDrop(!uploading, onFiles);
  const { choose, upload: uploadLabel, limits, empty, accept, icon: Icon } = copy[kind];

  const items = data?.items.filter((item) => item.kind === kind) ?? [];
  const term = search.trim().toLocaleLowerCase("da");
  const shown = items.filter((item) => item.name.toLocaleLowerCase("da").includes(term));

  return (
    <>
      <DialogHeader>
        <DialogTitle>{choose}</DialogTitle>
        <DialogDescription>
          <span className="pointer-coarse:hidden">Vælg herunder, eller træk en ny fil ind. </span>
          {limits}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex-1">
          <MediaSearch value={search} onChange={setSearch} />
        </div>
        <input
          ref={input}
          type="file"
          accept={accept}
          multiple
          hidden
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            if (files.length) onFiles(files);
          }}
        />
        <Button
          type="button"
          size="lg"
          disabled={uploading}
          onClick={() => input.current?.click()}
        >
          <UploadIcon data-icon="inline-start" />
          {uploadLabel}
        </Button>
      </div>
      <UploadStatus upload={upload} />
      <div className="-m-1 min-h-0 flex-1 overflow-y-auto p-1">
        {!data ? (
          <Spinner className="mx-auto mt-8" />
        ) : shown.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map((item) => {
              const { storageId, url } = item;
              const problem = taken.includes(storageId)
                ? "Allerede tilføjet"
                : url
                  ? item.lessonProblem
                  : "Filen kunne ikke hentes";
              return (
                <li key={item.id} className="min-w-0">
                  <MediaTile
                    media={item}
                    problem={problem}
                    disabled={uploading || Boolean(problem)}
                    onClick={() => url && onPick({ kind, storageId, url })}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty appearance="outlined">
            <EmptyHeader>
              <EmptyMedia variant="icon">{items.length ? <SearchIcon /> : <Icon />}</EmptyMedia>
              <EmptyTitle>{items.length ? "Ingen resultater" : empty}</EmptyTitle>
              <EmptyDescription>
                {items.length ? "Ingen medier passer til søgningen." : "Upload den første fil."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
      {dragging ? (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary bg-background/90 font-medium">
          <UploadIcon aria-hidden="true" />
          Slip for at uploade
        </div>
      ) : null}
    </>
  );
}

function UploadStatus({ upload: { uploading, progress } }: { upload: Upload }) {
  if (!uploading) return null;
  const left = uploading > 1 ? ` (${uploading})` : "";
  return progress === undefined ? (
    <p role="status" className="flex items-center gap-2 text-sm">
      <Spinner />
      Uploader{left} …
    </p>
  ) : (
    <Progress value={Math.round(progress * 100)}>
      <ProgressLabel>Komprimerer video{left}</ProgressLabel>
      <ProgressValue />
    </Progress>
  );
}

/** One image or video. Opens the picker by itself when the block is new. */
export function MediaField({
  id,
  kind,
  url,
  defaultOpen,
  clip,
  onClip,
  onChange,
  onBusy,
}: {
  id: string;
  kind: LessonMediaKind;
  url: string | null;
  defaultOpen: boolean;
  clip?: Clip;
  /** Set when a part of the video can be chosen. */
  onClip?: (clip: Clip) => void;
  onChange: (media: Picked | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen && !url);
  const [uploading, setUploading] = useState(false);
  const { label, choose, change, remove, icon: Icon } = copy[kind];
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {!url ? null : kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
        <img
          src={url}
          alt="Valgt billede"
          className="aspect-video w-full rounded-lg bg-muted object-contain"
        />
      ) : onClip ? (
        <ClipField
          // A new video has its own length.
          key={url}
          url={url}
          clip={clip}
          label="Valgt video"
          className="max-h-64"
          onChange={onClip}
        />
      ) : (
        <video
          src={url}
          controls
          playsInline
          preload="metadata"
          aria-label="Valgt video"
          className="max-h-64 w-full rounded-lg bg-muted"
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          id={id}
          type="button"
          variant="outline"
          // The field label would otherwise replace the button's own text.
          aria-label={url ? change : choose}
          disabled={uploading}
          onClick={() => setOpen(true)}
        >
          <Icon data-icon="inline-start" />
          {url ? change : choose}
        </Button>
        {url ? (
          <Button
            type="button"
            variant="ghost"
            disabled={uploading}
            onClick={() => onChange(null)}
          >
            <Trash2Icon data-icon="inline-start" />
            {remove}
          </Button>
        ) : null}
      </div>
      <MediaPicker
        kind={kind}
        open={open}
        onOpenChange={setOpen}
        onPick={onChange}
        onBusy={(busy) => {
          setUploading(busy);
          onBusy(busy);
        }}
      />
    </Field>
  );
}
