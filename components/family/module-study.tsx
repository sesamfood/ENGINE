"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { XIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { useState } from "react";
import { LinkButton } from "@/components/family/link-button";
import { PageSpinner, useFamily } from "@/components/family/family-shell";
import { ModuleFinish } from "@/components/family/module-finish";
import { ModulePlayer } from "@/components/family/module-player";
import { usePlanLink } from "@/components/family/plan-link";
import { useSave } from "@/components/family/use-save";
import { api } from "@/convex/_generated/api";
import { readLocalDraft, removeLocalDraft, writeLocalDraft } from "@/lib/local-draft";
import { newPlayerState, type PlayerState } from "@/lib/family/player";

type Training = NonNullable<FunctionReturnType<typeof api.family.journey.getModule>>;

/** The module in full screen. Editors without an onboarding try it without saving. */
export function ModuleStudy({ moduleId }: { moduleId: string }) {
  const { planId } = usePlanLink();
  const training = useQuery(api.family.journey.getModule, { moduleId, programId: planId });
  if (training === undefined) return <PageSpinner />;
  if (training === null) notFound();
  return <Study key={training.id} training={training} />;
}

function Study({ training: latest }: { training: Training }) {
  const family = useFamily();
  const { planHref } = usePlanLink();
  // Answers belong to one version of the module, so an edit made meanwhile waits for the next time.
  const [{ blocks, images, updatedAt }] = useState(latest);
  const training = { ...latest, blocks, images };
  const complete = useMutation(api.family.journey.completeModule);
  const { pending, run } = useSave();
  const draftKey = `family-module.${family.userId}.${training.id}.${updatedAt}`;
  const [state, setState] = useState<PlayerState>(
    () => readLocalDraft<PlayerState>(draftKey) ?? newPlayerState,
  );
  // Read from the start, so the numbers are ready for the celebration.
  const { course: lessonOf } = training;
  const journey = useQuery(
    api.family.journey.mine,
    training.canStudy && !lessonOf ? {} : "skip",
  );
  const course = useQuery(
    api.family.courses.get,
    training.canStudy && lessonOf ? { courseId: lessonOf.id } : "skip",
  );
  const [missed, setMissed] = useState(0);
  // Going through a module again does not finish its stage a second time.
  const [first] = useState(training.studiedAt === null && training.approvedAt === null);

  // Someone called to the floor finds the module where they left it.
  function change(next: PlayerState) {
    setState(next);
    writeLocalDraft(draftKey, next);
  }

  async function finish(missedIds: string[]) {
    const done =
      !training.canStudy ||
      (await run(() => complete({ moduleId: training.id, missedIds }), {
        failure: "Lektionen kunne ikke afsluttes. Prøv igen.",
      }));
    if (!done) return;
    removeLocalDraft(draftKey);
    setMissed(missedIds.length);
    setState((current) => ({ ...current, index: Number.MAX_SAFE_INTEGER }));
  }

  return (
    <div className="flex h-dvh flex-col">
      <ModulePlayer
        module={training}
        state={state}
        onChange={change}
        onFinish={(missedIds) => void finish(missedIds)}
        finishLabel="Afslut lektion"
        finishing={pending}
        exit={
          <LinkButton
            href={lessonOf ? `/courses/${lessonOf.id}` : planHref("/onboarding")}
            variant="ghost"
            size="icon"
            aria-label="Luk lektionen"
          >
            <XIcon />
          </LinkButton>
        }
      >
        <ModuleFinish
          training={training}
          stages={journey?.stages.filter((stage) => stage.modules.length) ?? []}
          course={course ?? undefined}
          missed={missed}
          first={first}
        />
      </ModulePlayer>
    </div>
  );
}
