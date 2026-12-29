"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { XIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { useState } from "react";
import { LinkButton } from "@/components/mind/link-button";
import { PageSpinner, useMind } from "@/components/mind/mind-shell";
import { ModuleFinish } from "@/components/mind/module-finish";
import { ModulePlayer } from "@/components/mind/module-player";
import { usePlanLink } from "@/components/mind/plan-link";
import { useSave } from "@/components/mind/use-save";
import { api } from "@/convex/_generated/api";
import { moduleWords } from "@/lib/mind/format";
import { readLocalDraft, removeLocalDraft, writeLocalDraft } from "@/lib/local-draft";
import { newPlayerState, type PlayerState } from "@/lib/mind/player";

type Training = NonNullable<FunctionReturnType<typeof api.mind.journey.getModule>>;

/** The module in full screen. Editors without an onboarding try it without saving. */
export function ModuleStudy({ moduleId }: { moduleId: string }) {
  const { planId } = usePlanLink();
  const training = useQuery(api.mind.journey.getModule, { moduleId, programId: planId });
  if (training === undefined) return <PageSpinner />;
  if (training === null) notFound();
  return <Study key={training.id} training={training} />;
}

function Study({ training: latest }: { training: Training }) {
  const mind = useMind();
  const { planHref } = usePlanLink();
  // Answers belong to one version of the module, so an edit made meanwhile waits for the next time.
  const [{ blocks, images, updatedAt }] = useState(latest);
  const training = { ...latest, blocks, images };
  const complete = useMutation(api.mind.journey.completeModule);
  const { pending, run } = useSave();
  const draftKey = `mind-module.${mind.userId}.${training.id}.${updatedAt}`;
  const [state, setState] = useState<PlayerState>(
    () => readLocalDraft<PlayerState>(draftKey) ?? newPlayerState,
  );
  // Read from the start, so the numbers are ready for the celebration.
  const { course: lessonOf } = training;
  const words = moduleWords(lessonOf);
  const journey = useQuery(
    api.mind.journey.mine,
    training.canStudy && !lessonOf ? {} : "skip",
  );
  const course = useQuery(
    api.mind.courses.get,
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
        failure: `${words.The} kunne ikke afsluttes. Prøv igen.`,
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
        finishLabel={`Afslut ${words.one}`}
        finishing={pending}
        exit={
          <LinkButton
            href={lessonOf ? `/mind/courses/${lessonOf.id}` : planHref("/mind/journey")}
            variant="ghost"
            size="icon"
            aria-label={`Luk ${words.the}`}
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
