"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { XIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { useState } from "react";
import { LinkButton } from "@/components/mind/link-button";
import { PageSpinner } from "@/components/mind/mind-shell";
import { ModuleFinish } from "@/components/mind/module-finish";
import { ModulePlayer } from "@/components/mind/module-player";
import { useSave } from "@/components/mind/use-save";
import { api } from "@/convex/_generated/api";
import { readLocalDraft, removeLocalDraft, writeLocalDraft } from "@/lib/local-draft";
import { newPlayerState, type PlayerState } from "@/lib/mind/player";

type Training = NonNullable<FunctionReturnType<typeof api.mind.journey.getModule>>;

/** The module in full screen. Editors without an onboarding try it without saving. */
export function ModuleStudy({ moduleId }: { moduleId: string }) {
  const training = useQuery(api.mind.journey.getModule, { moduleId });
  if (training === undefined) return <PageSpinner />;
  if (training === null) notFound();
  // Answers belong to one version of the module.
  return <Study key={training.updatedAt} training={training} />;
}

function Study({ training }: { training: Training }) {
  const complete = useMutation(api.mind.journey.completeModule);
  const { pending, run } = useSave();
  const draftKey = `mind-module.${training.id}.${training.updatedAt}`;
  const [state, setState] = useState<PlayerState>(
    () => readLocalDraft<PlayerState>(draftKey) ?? newPlayerState,
  );
  // Read from the start, so the numbers are ready for the celebration.
  const journey = useQuery(api.mind.journey.mine, training.canStudy ? {} : "skip");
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
        failure: "Modulet kunne ikke afsluttes. Prøv igen.",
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
        finishing={pending}
        exit={
          <LinkButton href="/mind/journey" variant="ghost" size="icon" aria-label="Luk modulet">
            <XIcon />
          </LinkButton>
        }
      >
        <ModuleFinish
          training={training}
          stages={journey?.stages.filter((stage) => stage.modules.length) ?? []}
          missed={missed}
          first={first}
        />
      </ModulePlayer>
    </div>
  );
}
