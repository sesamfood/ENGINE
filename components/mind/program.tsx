"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  PencilIcon,
  PlusIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { MindPanel, MindTitle, StageTag } from "@/components/mind/brand";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { PageSpinner } from "@/components/mind/mind-shell";
import { OptionSelect } from "@/components/mind/option-select";
import { useSave } from "@/components/mind/use-save";
import { LinkButton } from "@/components/mind/link-button";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { minutesText } from "@/lib/mind/format";

type Program = FunctionReturnType<typeof api.mind.content.getProgram>;
type LabelledStage = Program["stages"][number];
type Stage = Omit<LabelledStage, "label">;
type Training = Program["modules"][number];

const kinds = [
  { value: "introduction", label: "Introduktion" },
  { value: "shift", label: "Vagt" },
  { value: "checkin", label: "Check-in på en bestemt dag" },
];

function move<T>(list: T[], from: number, to: number) {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function MindProgram() {
  const program = useQuery(api.mind.content.getProgram);
  const saveProgram = useMutation(api.mind.content.saveProgram);
  const createFromTemplate = useMutation(api.mind.content.createFromTemplate);
  const { pending, run } = useSave();
  const [editing, setEditing] = useState<Stage>();
  // undefined: closed. null: a module outside the plan.
  const [creatingIn, setCreatingIn] = useState<string | null>();
  if (!program) return <PageSpinner />;

  const { modules, canEdit } = program;
  const stages: Stage[] = program.stages.map((stage) => ({
    id: stage.id,
    kind: stage.kind,
    title: stage.title,
    goal: stage.goal,
    verify: stage.verify,
    day: stage.day,
    moduleIds: stage.moduleIds,
  }));
  const byId = new Map(modules.map((item) => [item.id, item]));
  const used = new Set(stages.flatMap((stage) => stage.moduleIds));
  const loose = modules.filter((item) => !used.has(item.id));
  const drafts = modules.filter((item) => item.status === "draft").length;

  const save = (next: Stage[], success?: string) =>
    run(() => saveProgram({ stages: next }), {
      success,
      failure: "Planen kunne ikke gemmes. Prøv igen.",
    });
  /** Puts the module last in the stage, or outside the plan when it is null. */
  const place = (id: Id<"mindModules">, stageId: string | null) =>
    save(
      stages.map((stage) => {
        const rest = stage.moduleIds.filter((item) => item !== id);
        return { ...stage, moduleIds: stage.id === stageId ? [...rest, id] : rest };
      }),
    );

  const menu = (training: Training, stageId: string | null) => (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            disabled={pending}
            aria-label={`Flyt ${training.title}`}
          />
        }
      >
        <EllipsisVerticalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Flyt til</DropdownMenuLabel>
          {program.stages
            .filter((stage) => stage.id !== stageId)
            .map((stage) => (
              <DropdownMenuItem
                key={stage.id}
                className="min-h-11"
                onClick={() => void place(training.id, stage.id)}
              >
                {stage.title}
              </DropdownMenuItem>
            ))}
        </DropdownMenuGroup>
        {stageId ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem className="min-h-11" onClick={() => void place(training.id, null)}>
                Tag ud af planen
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <MindTitle
        actions={
          <>
            <LinkButton href="/mind/journey" size="lg" variant="outline">
              <EyeIcon data-icon="inline-start" />
              Se som medarbejder
            </LinkButton>
            {canEdit ? (
              <Button type="button" size="lg" onClick={() => setCreatingIn(null)}>
                <PlusIcon data-icon="inline-start" />
                Nyt modul
              </Button>
            ) : null}
          </>
        }
      >
        Onboardingplan
      </MindTitle>
      {canEdit ? null : (
        <p>Planen gælder alle lokationer. Kun brugere med adgang til dem alle kan ændre den.</p>
      )}
      {drafts ? (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          {drafts === 1 ? "1 modul er en kladde" : `${drafts} moduler er kladder`}. Medarbejderne
          ser først et modul, når du udgiver det.
        </p>
      ) : null}

      {!stages.length && !modules.length ? (
        <section className="flex flex-col items-start gap-4 rounded-xl bg-card ring-1 ring-foreground/10 p-4 sm:p-6">
          <h2 className="text-xl font-semibold">Kom i gang</h2>
          <p className="max-w-2xl">
            Start med skabelonen: Introduction Day, syv vagter og samtaler efter 30, 60 og 90 dage.
            Moduler om Food safety, maskiner og opskrifter er kladder, så du kan rette dem til jeres
            egne regler, før de bliver udgivet.
          </p>
          {canEdit ? (
            <Button
              type="button"
              size="lg"
              disabled={pending}
              onClick={() =>
                void run(() => createFromTemplate({}), {
                  success: "Planen er oprettet",
                  failure: "Planen kunne ikke oprettes. Prøv igen.",
                })
              }
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Opret fra skabelon
            </Button>
          ) : null}
        </section>
      ) : null}

      <ol className="flex flex-col gap-8">
        {program.stages.map((stage, index) => {
          const plain = stages[index];
          const list = stage.moduleIds.flatMap((id) => byId.get(id) ?? []);
          return (
            <li key={stage.id}>
              <MindPanel
                title={stage.title}
                action={
                  canEdit ? (
                    <div className="flex">
                      <MoveButtons
                        name={stage.title}
                        index={index}
                        count={stages.length}
                        disabled={pending}
                        onMove={(to) => void save(move(stages, index, to))}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Redigér ${stage.title}`}
                        onClick={() => setEditing(plain)}
                      >
                        <PencilIcon />
                      </Button>
                    </div>
                  ) : null
                }
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="max-w-2xl min-w-0 flex-1">{stage.goal}</p>
                  <StageTag>{stage.label}</StageTag>
                </div>
                <ul className="flex flex-col divide-y">
                  {list.map((training, position) => (
                    <ModuleLine key={training.id} training={training}>
                      {canEdit ? (
                        <>
                          <MoveButtons
                            name={training.title}
                            index={position}
                            count={list.length}
                            disabled={pending}
                            onMove={(to) =>
                              void save(
                                stages.map((item) =>
                                  item.id === stage.id
                                    ? {
                                        ...item,
                                        moduleIds: move(
                                          list.map(({ id }) => id),
                                          position,
                                          to,
                                        ),
                                      }
                                    : item,
                                ),
                              )
                            }
                          />
                          {menu(training, stage.id)}
                        </>
                      ) : null}
                    </ModuleLine>
                  ))}
                </ul>
                {canEdit ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="self-start"
                    onClick={() => setCreatingIn(stage.id)}
                  >
                    <PlusIcon data-icon="inline-start" />
                    Nyt modul her
                  </Button>
                ) : null}
              </MindPanel>
            </li>
          );
        })}
      </ol>

      {canEdit && (stages.length || modules.length) ? (
        <Button
          type="button"
          size="lg"
          variant="outline"
          className="self-start"
          onClick={() =>
            setEditing({
              id: crypto.randomUUID(),
              kind: "shift",
              title: "",
              goal: "",
              verify: "",
              day: null,
              moduleIds: [],
            })
          }
        >
          <PlusIcon data-icon="inline-start" />
          Tilføj trin
        </Button>
      ) : null}

      {loose.length ? (
        <MindPanel title="Ikke i planen">
          <p>Modulerne her indgår ikke i onboardingen. Flyt dem til et trin for at bruge dem.</p>
          <ul className="flex flex-col divide-y">
            {loose.map((training) => (
              <ModuleLine key={training.id} training={training}>
                {canEdit && stages.length ? menu(training, null) : null}
              </ModuleLine>
            ))}
          </ul>
        </MindPanel>
      ) : null}

      {editing ? (
        <StageDialog
          key={editing.id}
          stage={editing}
          exists={stages.some((stage) => stage.id === editing.id)}
          pending={pending}
          onClose={() => setEditing(undefined)}
          onSave={async (stage) => {
            const exists = stages.some((item) => item.id === stage.id);
            const done = await save(
              exists
                ? stages.map((item) => (item.id === stage.id ? stage : item))
                : [...stages, stage],
              "Trinnet er gemt",
            );
            if (done) setEditing(undefined);
          }}
          onDelete={async () => {
            const done = await save(
              stages.filter((item) => item.id !== editing.id),
              "Trinnet er slettet",
            );
            if (done) setEditing(undefined);
            return done;
          }}
        />
      ) : null}
      {creatingIn !== undefined ? (
        <CreateModuleDialog stageId={creatingIn} onClose={() => setCreatingIn(undefined)} />
      ) : null}
    </>
  );
}

function ModuleLine({ training, children }: { training: Training; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 py-2">
      <Link
        href={`/mind/program/modules/${training.id}`}
        className="flex min-h-11 min-w-48 flex-1 flex-col justify-center rounded-lg outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
      >
        <span className="font-medium wrap-break-word">{training.title}</span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {minutesText(training.minutes)}
          {training.items
            ? ` · ${training.items} ${training.items === 1 ? "punkt" : "punkter"}`
            : null}
          {training.required ? null : " · Valgfrit"}
          {training.status === "draft" ? <Badge variant="paused">Kladde</Badge> : null}
        </span>
      </Link>
      <div className="flex">{children}</div>
    </li>
  );
}

export function MoveButtons({
  name,
  index,
  count,
  disabled,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (to: number) => void;
}) {
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Flyt ${name} op`}
        disabled={disabled || index === 0}
        onClick={() => onMove(index - 1)}
      >
        <ArrowUpIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Flyt ${name} ned`}
        disabled={disabled || index === count - 1}
        onClick={() => onMove(index + 1)}
      >
        <ArrowDownIcon />
      </Button>
    </>
  );
}

function StageDialog({
  stage,
  exists,
  pending,
  onClose,
  onSave,
  onDelete,
}: {
  stage: Stage;
  exists: boolean;
  pending: boolean;
  onClose: () => void;
  onSave: (stage: Stage) => Promise<void>;
  onDelete: () => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(stage);
  const [day, setDay] = useState(String(stage.day ?? 30));
  const validDay = Number.isInteger(Number(day)) && Number(day) >= 1 && Number(day) <= 730;
  const set = (patch: Partial<Stage>) => setDraft({ ...draft, ...patch });
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-(--spacing-dialog-dynamic) overflow-y-auto">
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void onSave({ ...draft, day: draft.kind === "checkin" ? Number(day) : null });
          }}
        >
          <DialogHeader>
            <DialogTitle>{exists ? "Redigér trin" : "Nyt trin"}</DialogTitle>
            <DialogDescription>
              Et trin er en vagt eller en samtale. Det samler de moduler, der hører til.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="stage-title">Titel</FieldLabel>
              <Input
                id="stage-title"
                value={draft.title}
                maxLength={80}
                onChange={(event) => set({ title: event.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="stage-kind">Type</FieldLabel>
              <OptionSelect
                id="stage-kind"
                options={kinds}
                value={draft.kind}
                onChange={(kind) => set({ kind: kind as Stage["kind"] })}
              />
            </Field>
            {draft.kind === "checkin" ? (
              <Field data-invalid={!validDay}>
                <FieldLabel htmlFor="stage-day">Dag i ansættelsen</FieldLabel>
                <Input
                  id="stage-day"
                  inputMode="numeric"
                  value={day}
                  maxLength={3}
                  aria-invalid={!validDay}
                  onChange={(event) => setDay(event.target.value)}
                />
                <FieldDescription>
                  Startdatoen er dag 1. Skriv et tal fra 1 til 730.
                </FieldDescription>
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="stage-goal">Mål</FieldLabel>
              <Textarea
                id="stage-goal"
                value={draft.goal}
                maxLength={600}
                onChange={(event) => set({ goal: event.target.value })}
              />
              <FieldDescription>Vises til medarbejderen.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="stage-verify">Det skal onboarderen se</FieldLabel>
              <Textarea
                id="stage-verify"
                value={draft.verify}
                maxLength={600}
                onChange={(event) => set({ verify: event.target.value })}
              />
              <FieldDescription>Vises på medarbejderens side under Medarbejdere.</FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            {exists ? (
              <ConfirmButton
                size="lg"
                disabled={pending}
                title="Vil du slette trinnet?"
                description="Modulerne bliver ikke slettet. De lander under Ikke i planen."
                confirm="Slet trin"
                onConfirm={onDelete}
              >
                Slet trin
              </ConfirmButton>
            ) : null}
            <Button
              type="submit"
              size="lg"
              disabled={pending || !draft.title.trim() || (draft.kind === "checkin" && !validDay)}
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Gem trin
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CreateModuleDialog({ stageId, onClose }: { stageId: string | null; onClose: () => void }) {
  const router = useRouter();
  const create = useMutation(api.mind.content.createModule);
  const { pending, run } = useSave();
  const [title, setTitle] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void run(
              async () => {
                const id = await create({ title, stageId });
                router.push(`/mind/program/modules/${id}`);
              },
              { failure: "Modulet kunne ikke oprettes. Prøv igen." },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Nyt modul</DialogTitle>
            <DialogDescription>
              Modulet starter som kladde. Du udgiver det, når det er klar.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="module-new-title">Titel</FieldLabel>
            <Input
              id="module-new-title"
              value={title}
              maxLength={100}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button type="submit" size="lg" disabled={pending || !title.trim()}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Opret modul
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
