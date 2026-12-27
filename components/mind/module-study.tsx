"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ArrowRightIcon, XIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { useState } from "react";
import { PixelAvatar } from "@/components/mind/avatar";
import { MindTitle } from "@/components/mind/brand";
import { LinkButton } from "@/components/mind/link-button";
import { PageSpinner, useMind } from "@/components/mind/mind-shell";
import { ModulePlayer } from "@/components/mind/module-player";
import { useSave } from "@/components/mind/use-save";
import { api } from "@/convex/_generated/api";
import { readLocalDraft, removeLocalDraft, writeLocalDraft } from "@/lib/local-draft";
import { quizItems, signoffItems } from "@/lib/mind/journey";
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
  const [missed, setMissed] = useState(0);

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
        <Finished training={training} missed={missed} />
      </ModulePlayer>
    </div>
  );
}

const SHOWN_POINTS = 5;

function Finished({ training, missed }: { training: Training; missed: number }) {
  const mind = useMind();
  const questions = quizItems(training.blocks).length;
  const points = signoffItems(training.blocks);
  const onboarder = training.onboarderName?.split(" ")[0] ?? "din onboarder";
  return (
    <>
      <PixelAvatar
        config={mind.avatar}
        className="size-32 animate-in duration-500 zoom-in-50 motion-reduce:animate-none"
      />
      <MindTitle sub={questions ? `${questions - missed} af ${questions} rigtige i første forsøg` : undefined}>
        Godt gået
      </MindTitle>
      {!training.canStudy ? (
        <p>Det her var en prøve. Der er ikke gemt noget.</p>
      ) : training.approvedAt ? (
        <p>Modulet er gennemført.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p>Næste gang I er på vagt sammen, gennemgår {onboarder} det her med dig:</p>
          <ul className="flex flex-col gap-2 rounded-xl bg-muted p-4">
            {points.slice(0, SHOWN_POINTS).map((item) => (
              <li key={item.id} className="wrap-break-word">
                {item.label}
              </li>
            ))}
            {points.length > SHOWN_POINTS ? (
              <li className="text-muted-foreground">og {points.length - SHOWN_POINTS} mere</li>
            ) : null}
          </ul>
        </div>
      )}
      <div className="flex flex-col gap-2">
        {training.next ? (
          <LinkButton
            href={`/mind/modules/${training.next.id}/start`}
            size="lg"
            className="h-auto min-h-12 whitespace-normal"
          >
            Næste: {training.next.title}
            <ArrowRightIcon data-icon="inline-end" />
          </LinkButton>
        ) : null}
        <LinkButton href="/mind/journey" size="lg" variant="outline">
          Til Mind Camp
        </LinkButton>
      </div>
    </>
  );
}
