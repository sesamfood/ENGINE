"use client";

import { useMutation } from "convex/react";
import { EyeIcon, PencilIcon } from "lucide-react";
import { PixelAvatar } from "@/components/family/avatar";
import { AvatarBuilder } from "@/components/family/avatar-builder";
import { FamilyPanel } from "@/components/family/brand";
import { useSave } from "@/components/family/use-save";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { AvatarConfig, StoredAvatar } from "@/lib/family/avatar";

/** The user's own avatar on the profile pages in SESAM FAMILY and ENGINE. */
export function ProfileAvatar({
  avatar,
  onEdit,
}: {
  avatar: StoredAvatar | null;
  /** Left out while the avatar is being edited. */
  onEdit?: () => void;
}) {
  return (
    <div className="group relative flex shrink-0 flex-col items-center gap-2">
      <PixelAvatar config={avatar} className="size-24 sm:size-36" />
      {onEdit ? (
        <div className="absolute inset-x-0 bottom-1 flex flex-col items-center justify-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-has-focus-visible:opacity-100 sm:flex-row pointer-coarse:static pointer-coarse:flex-row pointer-coarse:opacity-100">
          <Dialog>
            <DialogTrigger
              render={<Button type="button" size="xs" variant="secondary" />}
              aria-label="Vis avatar"
            >
              <EyeIcon data-icon="inline-start" />
              Vis
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Din avatar</DialogTitle>
              </DialogHeader>
              <PixelAvatar
                config={avatar}
                view="full"
                className="h-90 w-36 justify-self-center sm:h-135 sm:w-54"
              />
            </DialogContent>
          </Dialog>
          <Button
            type="button"
            size="xs"
            aria-label="Redigér avatar"
            onClick={onEdit}
          >
            <PencilIcon data-icon="inline-start" />
            Redigér
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function AvatarPanel({
  draft,
  onDraft,
  onSaved,
}: {
  draft: AvatarConfig;
  onDraft: (draft: AvatarConfig | undefined) => void;
  onSaved: () => void;
}) {
  const save = useMutation(api.family.journey.saveAvatar);
  const { pending, run } = useSave();
  return (
    <FamilyPanel title="Avatar" className="overflow-clip">
      <AvatarBuilder value={draft} onChange={onDraft} />
      <div className="sticky bottom-0 z-10 flex flex-wrap gap-2 bg-card py-2">
        <Button
          type="button"
          size="lg"
          disabled={pending}
          onClick={async () => {
            const done = await run(() => save({ avatar: draft }), {
              success: "Din avatar er gemt",
              failure: "Din avatar kunne ikke gemmes. Prøv igen.",
            });
            if (!done) return;
            onDraft(undefined);
            onSaved();
          }}
        >
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Gem avatar
        </Button>
        <Button
          type="button"
          size="lg"
          variant="outline"
          disabled={pending}
          onClick={() => onDraft(undefined)}
        >
          Annullér
        </Button>
      </div>
    </FamilyPanel>
  );
}
