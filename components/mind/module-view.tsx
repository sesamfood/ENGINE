"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ArrowLeftIcon, CheckIcon, ExternalLinkIcon, PencilIcon } from "lucide-react";
import { notFound, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Duration, StageTag } from "@/components/mind/brand";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { PageSpinner, useMind } from "@/components/mind/mind-shell";
import { useSave } from "@/components/mind/use-save";
import { LinkButton } from "@/components/mind/link-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { timestampDayText, timestampText } from "@/lib/mind/format";
import { signoffItems } from "@/lib/mind/journey";
import { updateLoadedQueries } from "@/lib/optimistic";
import { cn } from "@/lib/utils";

type Training = NonNullable<FunctionReturnType<typeof api.mind.journey.getModule>>;
type Block = Training["blocks"][number];

/** With employeeId, the onboarder signs the module off for that person. */
export function ModuleView({ moduleId, employeeId }: { moduleId: string; employeeId?: string }) {
  const mind = useMind();
  const trainee = employeeId as Id<"mindEmployees"> | undefined;
  const training = useQuery(api.mind.journey.getModule, { moduleId, employeeId: trainee });
  if (training === undefined) return <PageSpinner />;
  if (training === null) notFound();

  const back = trainee
    ? { href: `/mind/team/${trainee}`, label: training.traineeName ?? "Medarbejder" }
    : { href: "/mind/journey", label: "Mind Camp" };
  const items = signoffItems(training.blocks);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LinkButton href={back.href} variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          {back.label}
        </LinkButton>
        {mind.permissions.content && !trainee ? (
          <LinkButton href={`/mind/program/modules/${training.id}`} variant="ghost">
            <PencilIcon data-icon="inline-start" />
            Redigér modul
          </LinkButton>
        ) : null}
      </div>
      <article className="flex overflow-hidden rounded-4xl bg-card">
        <span aria-hidden="true" className="w-3 shrink-0 bg-primary sm:w-5" />
        <div className="flex min-w-0 flex-1 flex-col gap-8 p-5 sm:p-8 lg:p-10">
          <header className="flex flex-col items-start gap-4">
            <div className="flex flex-wrap items-center gap-3">
              {training.stageLabel ? <StageTag>{training.stageLabel}</StageTag> : null}
              {training.minutes ? <Duration minutes={training.minutes} /> : null}
              {training.status === "draft" ? <Badge variant="paused">Kladde</Badge> : null}
              {training.required ? null : <Badge variant="outline">Valgfrit</Badge>}
            </div>
            <h1 className="max-w-3xl text-3xl leading-none font-extrabold tracking-tight wrap-break-word text-primary uppercase sm:text-5xl">
              {training.title}
            </h1>
            {training.summary ? <p className="max-w-2xl text-lg">{training.summary}</p> : null}
            {training.approvedAt ? (
              <p className="flex items-center gap-2 rounded-lg bg-success/10 px-3 py-2 text-sm font-semibold text-success">
                <CheckIcon className="size-4 shrink-0" aria-hidden="true" />
                Godkendt {timestampDayText(training.approvedAt, mind.timeZone)} af{" "}
                {training.approvedByName}
              </p>
            ) : trainee && items.length ? (
              <p className="text-sm text-muted-foreground">
                Kryds punkterne af sammen med {training.traineeName}. Godkend modulet, når alt er
                gennemgået.
              </p>
            ) : null}
          </header>
          {training.blocks.map((block) => (
            <BlockView key={block.id} block={block} training={training} employeeId={trainee} />
          ))}
          {trainee ? (
            <SignOff training={training} employeeId={trainee} itemCount={items.length} />
          ) : null}
        </div>
      </article>
    </div>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-lg font-extrabold tracking-tight text-primary uppercase">{children}</h2>
  );
}

function BlockView({
  block,
  training,
  employeeId,
}: {
  block: Block;
  training: Training;
  employeeId?: Id<"mindEmployees">;
}) {
  const point = (itemId: string, content: ReactNode) => (
    <SignOffPoint key={itemId} itemId={itemId} training={training} employeeId={employeeId}>
      {content}
    </SignOffPoint>
  );
  switch (block.type) {
    case "text":
      return (
        <section className="flex max-w-3xl flex-col gap-2">
          {block.heading ? <Heading>{block.heading}</Heading> : null}
          <p className="text-base leading-relaxed whitespace-pre-line">{block.body}</p>
        </section>
      );
    case "why":
      return (
        <section className="flex max-w-3xl flex-col gap-2 rounded-2xl bg-canvas p-5">
          <Heading>Why</Heading>
          <p className="text-base leading-relaxed whitespace-pre-line">{block.body}</p>
        </section>
      );
    case "checklist":
      return (
        <section className="flex max-w-3xl flex-col gap-2">
          {block.heading ? <Heading>{block.heading}</Heading> : null}
          <ul className="flex flex-col">
            {block.items.map((item) =>
              point(
                item.id,
                <>
                  <strong className="font-bold">{item.term}</strong>
                  {item.explanation ? (
                    <span className="text-muted-foreground"> = {item.explanation}</span>
                  ) : null}
                </>,
              ),
            )}
          </ul>
        </section>
      );
    case "questions":
      return (
        <section className="flex max-w-3xl flex-col gap-2">
          <Heading>Spørgsmål</Heading>
          <ul className="flex flex-col">{block.items.map((item) => point(item.id, item.text))}</ul>
        </section>
      );
    case "exercise":
      return (
        <section className="flex max-w-3xl flex-col gap-2">
          <Heading>Øvelse</Heading>
          <ul>
            {point(
              block.id,
              <span className="flex flex-col gap-2">
                <strong className="font-bold">{block.title}</strong>
                <span className="whitespace-pre-line">{block.instructions}</span>
                <span className="text-muted-foreground">
                  <span className="font-semibold text-foreground">Bestået, når:</span>{" "}
                  {block.criteria}
                </span>
              </span>,
            )}
          </ul>
        </section>
      );
    case "image": {
      const url = training.images.find((image) => image.storageId === block.storageId)?.url;
      return url ? (
        <figure className="flex flex-col gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- signed storage URL */}
          <img src={url} alt={block.alt} className="w-full rounded-2xl" />
          {block.caption ? (
            <figcaption className="text-sm text-muted-foreground">{block.caption}</figcaption>
          ) : null}
        </figure>
      ) : null;
    }
    case "link": {
      const external = !block.url.startsWith("/");
      return (
        <LinkButton
          href={block.url}
          variant="outline"
          size="lg"
          className="self-start"
          {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        >
          {block.label}
          {external ? (
            <ExternalLinkIcon data-icon="inline-end" aria-label="Åbner i ny fane" />
          ) : null}
        </LinkButton>
      );
    }
  }
}

function showTick(store: OptimisticLocalStore, args: FunctionArgs<typeof api.mind.people.setTick>) {
  updateLoadedQueries(store, api.mind.journey.getModule, (current) => {
    if (current?.id !== args.moduleId) return current;
    const ticks = current.ticks.filter((row) => row.itemId !== args.itemId);
    return {
      ...current,
      ticks: args.ticked
        ? [...ticks, { itemId: args.itemId, byName: "Dig", at: Date.now() }]
        : ticks,
    };
  });
}

function SignOffPoint({
  itemId,
  training,
  employeeId,
  children,
}: {
  itemId: string;
  training: Training;
  employeeId?: Id<"mindEmployees">;
  children: ReactNode;
}) {
  const { timeZone } = useMind();
  const setTick = useMutation(api.mind.people.setTick).withOptimisticUpdate(showTick);
  const { run } = useSave();
  const tick = training.ticks.find((row) => row.itemId === itemId);
  const note = tick ? `${tick.byName}, ${timestampText(tick.at, timeZone)}` : null;
  const text = (
    <span className="flex min-w-0 flex-col gap-1 text-base leading-relaxed">
      <span>{children}</span>
      {note ? <span className="text-xs text-muted-foreground">Krydset af: {note}</span> : null}
    </span>
  );

  if (employeeId && training.canSign && !training.approvedAt) {
    return (
      <li>
        <label className="flex min-h-14 cursor-pointer items-start gap-4 rounded-xl px-3 py-3 hover:bg-muted">
          <span className="flex h-7 items-center">
            <Checkbox
              className="size-6"
              checked={Boolean(tick)}
              onCheckedChange={(ticked) =>
                void run(() => setTick({ employeeId, moduleId: training.id, itemId, ticked }), {
                  failure: "Punktet kunne ikke gemmes. Prøv igen.",
                })
              }
            />
          </span>
          {text}
        </label>
      </li>
    );
  }
  return (
    <li className="flex items-start gap-4 px-3 py-3">
      <span className="flex h-7 items-center">
        <span
          className={cn(
            "flex items-center justify-center",
            tick
              ? "size-5 rounded-sm bg-success text-success-foreground"
              : "mx-1.5 size-2 bg-primary",
          )}
        >
          {tick ? <CheckIcon className="size-4" aria-hidden="true" /> : null}
        </span>
      </span>
      {text}
    </li>
  );
}

function SignOff({
  training,
  employeeId,
  itemCount,
}: {
  training: Training;
  employeeId: Id<"mindEmployees">;
  itemCount: number;
}) {
  const router = useRouter();
  const approve = useMutation(api.mind.people.approveModule);
  const withdraw = useMutation(api.mind.people.withdrawApproval);
  const { pending, run } = useSave();
  const args = { employeeId, moduleId: training.id };
  if (!training.canSign) {
    return (
      <p className="text-sm text-muted-foreground">
        Du kan godkende modulet, når medarbejderen har oprettet sin konto, og modulet er udgivet.
      </p>
    );
  }
  if (training.approvedAt) {
    return (
      <ConfirmButton
        className="self-start"
        title="Vil du trække godkendelsen tilbage?"
        description="Modulet kommer tilbage på listen over det, der mangler. Punkterne er stadig krydset af."
        confirm="Træk tilbage"
        onConfirm={() =>
          run(() => withdraw(args), {
            success: "Godkendelsen er trukket tilbage",
            failure: "Godkendelsen kunne ikke trækkes tilbage. Prøv igen.",
          })
        }
      >
        Træk godkendelse tilbage
      </ConfirmButton>
    );
  }
  const ids = new Set(signoffItems(training.blocks).map((item) => item.id));
  const missing = itemCount - training.ticks.filter((tick) => ids.has(tick.itemId)).length;
  return (
    <div className="flex flex-col items-start gap-2 border-t pt-6">
      <Button
        type="button"
        size="lg"
        appearance="wide"
        disabled={pending || missing > 0}
        aria-describedby="approve-hint"
        onClick={async () => {
          const done = await run(() => approve(args), {
            success: "Modulet er godkendt",
            failure: "Modulet kunne ikke godkendes. Prøv igen.",
          });
          if (done) router.push(`/mind/team/${employeeId}`);
        }}
      >
        {pending ? <Spinner data-icon="inline-start" /> : <CheckIcon data-icon="inline-start" />}
        Godkend modul
      </Button>
      <p id="approve-hint" className="text-sm text-muted-foreground">
        {missing > 0
          ? `Du mangler at krydse ${missing} ${missing === 1 ? "punkt" : "punkter"} af.`
          : "Alle punkter er gennemgået."}
      </p>
    </div>
  );
}
