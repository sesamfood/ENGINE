"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { PlusIcon, Trash2Icon, VideoIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { toast } from "sonner";
import { SortableIngredientList } from "@/components/catalog/ingredient-editor-row";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  compressFoodSafetyVideo,
  MAX_FOOD_SAFETY_VIDEO_BYTES,
} from "@/lib/food-safety-video";
import { uploadToStorage } from "@/lib/upload-to-storage";
import { getUserErrorMessage } from "@/lib/user-errors";

const MAX_STEPS = 50;

export type PrepStepDraft = {
  key: string;
  description: string;
  minutes: string;
  videoStorageId: Id<"_storage"> | null;
  videoUrl: string | null;
  // The form can't be saved while a video uploads.
  uploading: boolean;
};

export function prepStepDrafts(
  steps: NonNullable<
    FunctionReturnType<typeof api.catalog.getProduct>
  >["prepSteps"],
): PrepStepDraft[] {
  return steps.map((step) => ({
    ...step,
    key: crypto.randomUUID(),
    minutes: step.minutes?.toString() ?? "",
    uploading: false,
  }));
}

export function prepStepInputs(rows: PrepStepDraft[]) {
  return rows.map((row) => ({
    description: row.description,
    minutes: row.minutes.trim() ? Number(row.minutes) : null,
    videoStorageId: row.videoStorageId,
  }));
}

export function validatePrepSteps(
  rows: PrepStepDraft[],
  errors: Record<string, string>,
) {
  for (const row of rows) {
    if (!row.description.trim() && !row.videoStorageId) {
      errors[`${row.key}-description`] =
        "Skriv en beskrivelse eller tilføj en video";
    }
    const minutes = Number(row.minutes);
    if (
      row.minutes.trim() &&
      !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440)
    ) {
      errors[`${row.key}-minutes`] = "Angiv hele minutter fra 1 til 1440";
    }
  }
}

export function PrepStepsEditor({
  rows,
  onChange,
  errors,
}: {
  rows: PrepStepDraft[];
  onChange: Dispatch<SetStateAction<PrepStepDraft[]>>;
  errors: Record<string, string>;
}) {
  return (
    <div className="flex flex-col gap-5">
      {rows.length ? (
        <SortableIngredientList
          rows={rows}
          onReorder={onChange}
          rowLabel={(row) => `trin ${rows.indexOf(row) + 1}`}
          listLabel="Rækkefølge af trin"
          handleInHeader
        >
          {(row) => (
            <PrepStepRow
              row={row}
              number={rows.indexOf(row) + 1}
              errors={errors}
              onChange={(patch) =>
                onChange((current) =>
                  current.map((item) =>
                    item.key === row.key ? { ...item, ...patch } : item,
                  ),
                )
              }
              onRemove={() =>
                onChange((current) =>
                  current.filter((item) => item.key !== row.key),
                )
              }
            />
          )}
        </SortableIngredientList>
      ) : (
        <Empty
          appearance="notice"
          className="block w-auto min-w-auto flex-initial text-start"
        >
          Produktet har endnu ingen trin.
        </Empty>
      )}
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={rows.length >= MAX_STEPS}
        onClick={() =>
          onChange((current) => [
            ...current,
            {
              key: crypto.randomUUID(),
              description: "",
              minutes: "",
              videoStorageId: null,
              videoUrl: null,
              uploading: false,
            },
          ])
        }
      >
        <PlusIcon data-icon="inline-start" />
        Tilføj trin
      </Button>
    </div>
  );
}

function PrepStepRow({
  row,
  number,
  errors,
  onChange,
  onRemove,
}: {
  row: PrepStepDraft;
  number: number;
  errors: Record<string, string>;
  onChange: (patch: Partial<PrepStepDraft>) => void;
  onRemove: () => void;
}) {
  const generateUploadUrl = useMutation(
    api.catalog.generateProductImageUploadUrl,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState(0);
  const descriptionError = errors[`${row.key}-description`];
  const minutesError = errors[`${row.key}-minutes`];
  const { videoUrl } = row;
  useEffect(
    () => () => {
      if (videoUrl?.startsWith("blob:")) URL.revokeObjectURL(videoUrl);
    },
    [videoUrl],
  );

  async function upload(file: File) {
    if (!file.type.startsWith("video/")) {
      toast.error("Vælg en video");
      return;
    }
    setProgress(0);
    onChange({ uploading: true });
    try {
      const video = await compressFoodSafetyVideo(file, setProgress);
      if (video.size > MAX_FOOD_SAFETY_VIDEO_BYTES) {
        toast.error(
          "Videoen fylder over 200 MB og kunne ikke komprimeres i denne browser. Vælg en kortere video.",
        );
        return;
      }
      setProgress(1);
      const videoStorageId = await uploadToStorage({
        uploadUrl: await generateUploadUrl({}),
        file: video,
      });
      onChange({ videoStorageId, videoUrl: URL.createObjectURL(video) });
    } catch (error) {
      toast.error(
        getUserErrorMessage(error, "Videoen kunne ikke uploades. Prøv igen."),
      );
    } finally {
      onChange({ uploading: false });
    }
  }

  return (
    <FieldGroup>
      {/* Leaves room for the drag handle. */}
      <div className="-mr-3 -mb-2 flex items-center justify-between gap-2 pl-8">
        <span className="font-medium">Trin {number}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          className="size-11"
          aria-label={`Fjern trin ${number}`}
          onClick={onRemove}
        >
          <Trash2Icon />
        </Button>
      </div>
      <Field data-invalid={Boolean(descriptionError)}>
        <FieldLabel htmlFor={`${row.key}-description`}>Beskrivelse</FieldLabel>
        <Textarea
          id={`${row.key}-description`}
          value={row.description}
          onChange={(event) => onChange({ description: event.target.value })}
          maxLength={5000}
          rows={3}
          aria-invalid={Boolean(descriptionError)}
        />
        <FieldError>{descriptionError}</FieldError>
      </Field>
      <div className="grid gap-5 @md/field-group:grid-cols-2">
        <Field data-invalid={Boolean(minutesError)}>
          {/* The help button is taller than the label and may overflow it. */}
          <div className="flex h-5 items-center">
            <FieldLabel htmlFor={`${row.key}-minutes`}>
              Tid pr. batch
            </FieldLabel>
            <HelpTooltip
              label="Tid pr. batch"
              content="Hvor lang tid trinnet tager for en hel batch. Skriv kun tid på de trin, hvor den er nyttig."
            />
          </div>
          <InputGroup className="h-11">
            <InputGroupInput
              id={`${row.key}-minutes`}
              type="text"
              inputMode="numeric"
              value={row.minutes}
              onChange={(event) => onChange({ minutes: event.target.value })}
              aria-invalid={Boolean(minutesError)}
            />
            <InputGroupAddon align="inline-end">min</InputGroupAddon>
          </InputGroup>
          <FieldError>{minutesError}</FieldError>
        </Field>
        <Field>
          <div className="flex h-5 items-center">
            <FieldLabel htmlFor={`${row.key}-video`}>Video</FieldLabel>
            <HelpTooltip
              label="Video"
              content="Videoen komprimeres til 720p, før den uploades. Kan browseren ikke komprimere den, må den højst fylde 200 MB."
            />
          </div>
          <input
            ref={inputRef}
            id={`${row.key}-video`}
            type="file"
            accept="video/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }}
          />
          {row.uploading ? (
            <Progress value={Math.round(progress * 100)}>
              <ProgressLabel>
                {progress < 1 ? "Komprimerer video" : "Uploader video"}
              </ProgressLabel>
              <ProgressValue />
            </Progress>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => inputRef.current?.click()}
              >
                <VideoIcon data-icon="inline-start" />
                {videoUrl ? "Skift video" : "Tilføj video"}
              </Button>
              {videoUrl ? (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() =>
                    onChange({ videoStorageId: null, videoUrl: null })
                  }
                >
                  <Trash2Icon data-icon="inline-start" />
                  Fjern video
                </Button>
              ) : null}
            </div>
          )}
        </Field>
      </div>
      {videoUrl ? (
        <video
          src={videoUrl}
          controls
          playsInline
          preload="metadata"
          aria-label={`Video til trin ${number}`}
          className="max-h-64 w-full rounded-lg bg-black"
        />
      ) : null}
    </FieldGroup>
  );
}
