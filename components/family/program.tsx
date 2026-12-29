"use client";

import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeftIcon, ChevronDownIcon, EllipsisVerticalIcon, EyeIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AddByTitle } from "@/components/family/add-by-title";
import { FamilyPanel, FamilyTitle, StageTag } from "@/components/family/brand";
import { ConfirmDialog } from "@/components/family/confirm-button";
import { LinkButton } from "@/components/family/link-button";
import { PageSpinner, Redirect } from "@/components/family/family-shell";
import { ModuleText } from "@/components/family/module-text";
import { OptionSelect } from "@/components/family/option-select";
import { planHref } from "@/components/family/plan-link";
import { useSave } from "@/components/family/use-save";
import {
  SortableListRow,
  sortableListInstructions,
} from "@/components/organization/sortable-list-row";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { countText, deadlineText, minutesText } from "@/lib/family/format";
import { MAX_SHIFT, stageLabels, stageProblem } from "@/lib/family/journey";
import { getUserErrorMessage } from "@/lib/user-errors";
import { cn } from "@/lib/utils";

type Program = NonNullable<FunctionReturnType<typeof api.family.content.getProgram>>;
type Stage = Omit<Program["stages"][number], "label">;
type Training = Program["modules"][number];
type ModuleId = Id<"familyModules">;
/** Module ids by stage id, plus the ones outside the plan. */
type Lists = Record<string, ModuleId[]>;

const LOOSE = "loose";
const kinds = [
  {
    value: "introduction",
    label: "Introduktion",
    help: "Den første dag. Modulet får automatisk medarbejderens startdato.",
  },
  {
    value: "shift",
    label: "Vagt",
    help: "Oplæring på en bestemt vagt sammen med onboarderen.",
  },
  {
    value: "checkin",
    label: "Check-in på en bestemt dag",
    help: "En samtale på en bestemt dag i ansættelsen, for eksempel efter 30 dage.",
  },
];
const NO_DEADLINE = "none";
const deadlines = [
  { value: NO_DEADLINE, label: "Ingen frist" },
  { value: "shift", label: "Inden for et antal vagter" },
  { value: "day", label: "Inden for et antal dage" },
];

/** The module under the pointer, else the stage under it. */
const underPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (!hits.length) return args.pointerCoordinates ? [] : closestCorners(args);
  const isRow = (id: string | number) =>
    args.droppableContainers.some((item) => item.id === id && item.data.current?.sortable);
  const rows = hits.filter((hit) => isRow(hit.id));
  if (!rows.length) return hits;
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter((item) =>
      rows.some((row) => row.id === item.id),
    ),
  });
};

function newStage(stages: Stage[]): Stage {
  return {
    id: crypto.randomUUID(),
    kind: "shift",
    title: "",
    goal: "",
    verify: "",
    shift: Math.min(MAX_SHIFT, Math.max(0, ...stages.map((stage) => stage.shift ?? 0)) + 1),
    day: null,
    deadline: null,
    moduleIds: [],
  };
}

export function FamilyProgram({ programId }: { programId: string }) {
  const program = useQuery(api.family.content.getProgram, { programId });
  if (program === undefined) return <PageSpinner />;
  if (program === null) return <Redirect to="/program" />;
  return <Builder key={program.id} program={program} />;
}

function Builder({ program }: { program: Program }) {
  const saveProgram = useMutation(api.family.content.saveProgram).withOptimisticUpdate(
    (store, args) => {
      const key = { programId: args.programId };
      const current = store.getQuery(api.family.content.getProgram, key);
      if (!current) return;
      const labels = stageLabels(args.stages);
      store.setQuery(
        api.family.content.getProgram,
        key,
        {
          ...current,
          stages: args.stages.map((stage) => ({
            ...stage,
            shift: stage.shift ?? null,
            label: labels.get(stage.id) ?? "",
          })),
        },
      );
    },
  );
  const removeStage = useMutation(api.family.content.removeStage);
  const removeModule = useMutation(api.family.content.removeModule);
  const createModule = useMutation(api.family.content.createModule);
  const duplicate = useMutation(api.family.content.duplicateModule);
  const setStatus = useMutation(api.family.content.setModuleStatus);
  const { pending, run } = useSave();
  const [editing, setEditing] = useState<Stage>();
  const [removingStage, setRemovingStage] = useState<Stage>();
  const [removingModule, setRemovingModule] = useState<Training>();
  // The editor links back to the stage its module is in.
  const [linked] = useState(() => window.location.hash.slice(1));
  const [opened, setOpen] = useState<ReadonlySet<string>>();
  const [drag, setDrag] = useState<{ id: ModuleId; lists: Lists }>();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  useEffect(() => {
    if (linked) document.getElementById(linked)?.scrollIntoView({ block: "start" });
  }, [linked]);

  const { modules, canEdit, template } = program;
  const programId = program.id;
  const first = program.stages.find(({ id }) => id === linked) ?? program.stages[0];
  const open = opened ?? new Set(first ? [first.id] : []);
  const byId = new Map(modules.map((item) => [item.id, item]));
  const stages: Stage[] = program.stages.map((stage) => ({
    id: stage.id,
    kind: stage.kind,
    title: stage.title,
    goal: stage.goal,
    verify: stage.verify,
    shift: stage.shift,
    day: stage.day,
    deadline: stage.deadline,
    moduleIds: stage.moduleIds,
  }));
  const used = new Set(stages.flatMap((stage) => stage.moduleIds));
  const saved: Lists = {
    ...Object.fromEntries(stages.map((stage) => [stage.id, stage.moduleIds])),
    [LOOSE]: modules.filter((item) => !used.has(item.id)).map((item) => item.id),
  };
  const lists = drag?.lists ?? saved;
  const loose = lists[LOOSE];
  const drafts = modules.filter((item) => item.status === "draft" && used.has(item.id)).length;
  const minutes = modules.reduce((sum, item) => sum + (used.has(item.id) ? item.minutes : 0), 0);
  const allOpen = stages.every((stage) => open.has(stage.id));

  const save = (next: Stage[], success: string) =>
    run(() => saveProgram({ programId, stages: next }), {
      success,
      failure: "Planen kunne ikke gemmes. Prøv igen.",
    });
  /** Shows the new order at once and saves it behind the scenes. */
  function reorder(next: Stage[]) {
    saveProgram({ programId, stages: next }).catch((error: unknown) =>
      toast.error(getUserErrorMessage(error, "Planen kunne ikke gemmes. Prøv igen.")),
    );
  }
  const saveLists = (next: Lists) =>
    reorder(stages.map((stage) => ({ ...stage, moduleIds: next[stage.id] })));
  /** Puts the module last in another list. */
  function moved(from: Lists, id: ModuleId, to: string): Lists {
    const next = Object.fromEntries(
      Object.entries(from).map(([key, ids]) => [key, ids.filter((item) => item !== id)]),
    );
    return { ...next, [to]: [...next[to], id] };
  }
  const listOf = (from: Lists, id: string) =>
    id in from ? id : Object.keys(from).find((key) => from[key].includes(id as ModuleId));

  function onDragOver({ active, over }: DragOverEvent) {
    if (!drag || !over) return;
    const id = active.id as ModuleId;
    const from = listOf(drag.lists, id);
    const to = listOf(drag.lists, String(over.id));
    // A closed stage takes the module when it is dropped.
    if (!to || from === to || (to !== LOOSE && !open.has(to))) return;
    const next = moved(drag.lists, id, to);
    const position = drag.lists[to].indexOf(over.id as ModuleId);
    if (position >= 0) next[to] = arrayMove(next[to], next[to].length - 1, position);
    setDrag({ id, lists: next });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setDrag(undefined);
    if (!drag || !over) return;
    const id = active.id as ModuleId;
    const to = listOf(drag.lists, String(over.id));
    if (!to) return;
    let next = drag.lists;
    if (!next[to].includes(id)) next = moved(next, id, to);
    else if (over.id !== to) {
      const list = next[to];
      next = { ...next, [to]: arrayMove(list, list.indexOf(id), list.indexOf(over.id as ModuleId)) };
    }
    if (stages.some((stage) => next[stage.id].join() !== saved[stage.id].join())) saveLists(next);
  }

  const row = (id: ModuleId, stageId: string) => {
    const training = byId.get(id);
    if (!training) return null;
    const empty = training.blocks === 0;
    const published = training.status === "published";
    if (!canEdit) {
      return (
        <li key={id} className="flex min-h-14 items-center rounded-lg border bg-background px-3 py-1">
          <ModuleText training={training} />
        </li>
      );
    }
    return (
      <SortableListRow
        key={id}
        id={id}
        label={training.title}
        roleDescription="lektion, der kan flyttes"
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon" aria-label={`Handlinger for ${training.title}`} />
              }
            >
              <EllipsisVerticalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  className="min-h-11"
                  render={<Link href={planHref(`/program/modules/${id}`, programId)} />}
                >
                  Redigér
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="min-h-11"
                  disabled={pending}
                  onClick={() =>
                    void run(() => duplicate({ moduleId: id, programId }), {
                      success: "Lektionen er kopieret som kladde",
                      failure: "Lektionen kunne ikke kopieres. Prøv igen.",
                    })
                  }
                >
                  Duplikér
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="min-h-11"
                  disabled={pending || (empty && !published)}
                  onClick={() =>
                    void run(
                      () => setStatus({ moduleId: id, status: published ? "draft" : "published" }),
                      {
                        success: published ? "Lektionen er gjort til kladde" : "Lektionen er udgivet",
                        failure: "Lektionen kunne ikke ændres. Prøv igen.",
                      },
                    )
                  }
                >
                  {published ? "Gør til kladde" : "Udgiv"}
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                {stages.some((stage) => stage.id !== stageId) ? (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger className="min-h-11">Flyt til</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {program.stages
                        .filter((stage) => stage.id !== stageId)
                        .map((stage) => (
                          <DropdownMenuItem
                            key={stage.id}
                            className="min-h-11"
                            onClick={() => {
                              saveLists(moved(saved, id, stage.id));
                              toast.success(`Flyttet til ${stage.title}`);
                            }}
                          >
                            {stage.title}
                          </DropdownMenuItem>
                        ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ) : null}
                {stageId === LOOSE ? null : (
                  <DropdownMenuItem
                    className="min-h-11"
                    onClick={() => saveLists(moved(saved, id, LOOSE))}
                  >
                    Tag ud af {template ? "skabelonen" : "planen"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  className="min-h-11"
                  variant="destructive"
                  onClick={() => setRemovingModule(training)}
                >
                  Slet lektion
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        <Link
          href={planHref(`/program/modules/${id}`, programId)}
          className="flex min-h-12 min-w-0 flex-1 items-center rounded-lg px-1 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
        >
          <ModuleText training={training} />
        </Link>
      </SortableListRow>
    );
  };

  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <LinkButton href="/program" variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          Onboardingplaner
        </LinkButton>
        <div className="w-full">
          <FamilyTitle
            sub={template ? "Skabelon" : undefined}
            actions={
              <>
                <LinkButton href={planHref("/onboarding", programId)} size="lg" variant="outline">
                  <EyeIcon data-icon="inline-start" />
                  Se som medarbejder
                </LinkButton>
                {canEdit ? (
                  <Button type="button" size="lg" onClick={() => setEditing(newStage(stages))}>
                    <PlusIcon data-icon="inline-start" />
                    Nyt modul
                  </Button>
                ) : null}
              </>
            }
          >
            {program.name}
          </FamilyTitle>
        </div>
      </div>
      {canEdit ? null : <p>Kun brugere med adgang til alle lokationer kan ændre planen.</p>}

        <DndContext
          id="family-program"
          sensors={sensors}
          collisionDetection={underPointer}
          accessibility={{ screenReaderInstructions: sortableListInstructions }}
          onDragStart={({ active }) => setDrag({ id: active.id as ModuleId, lists: saved })}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => setDrag(undefined)}
        >
          <div className={cn("grid items-start gap-6", loose.length && "xl:grid-cols-(--grid-cols-inspection-wide)")}>
            <div className="flex min-w-0 flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="text-muted-foreground">
                  {[
                    countText(stages.length, "modul", "moduler"),
                    countText(used.size, "lektion", "lektioner"),
                    minutesText(minutes),
                  ].join(" · ")}
                  {drafts
                    ? `. ${countText(drafts, "lektion er en kladde", "lektioner er kladder")}, som medarbejderne ikke kan se endnu.`
                    : null}
                </p>
                {stages.length > 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      setOpen(new Set(allOpen ? [] : stages.map((stage) => stage.id)))
                    }
                  >
                    {allOpen ? "Skjul alle lektioner" : "Vis alle lektioner"}
                  </Button>
                ) : null}
              </div>
              {stages.length ? null : (
                <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
                  {canEdit
                    ? "Der er ingen moduler endnu. Vælg Nyt modul, og læg derefter lektioner i det."
                    : "Der er ingen moduler endnu."}
                </p>
              )}
              <ol className="flex flex-col gap-3">
                {program.stages.map((stage, index) => (
                  <StageCard
                    key={stage.id}
                    stage={stage}
                    modules={lists[stage.id].flatMap((id) => byId.get(id) ?? [])}
                    dragging={drag !== undefined}
                    open={open.has(stage.id)}
                    onToggle={() => {
                      const next = new Set(open);
                      if (!next.delete(stage.id)) next.add(stage.id);
                      setOpen(next);
                    }}
                    menu={
                      canEdit ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Handlinger for ${stage.title}`}
                              />
                            }
                          >
                            <EllipsisVerticalIcon />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="min-w-48">
                            <DropdownMenuGroup>
                              <DropdownMenuItem
                                className="min-h-11"
                                onClick={() => setEditing(stages[index])}
                              >
                                Redigér modul
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="min-h-11"
                                disabled={index === 0}
                                onClick={() => reorder(arrayMove(stages, index, index - 1))}
                              >
                                Flyt op
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="min-h-11"
                                disabled={index === stages.length - 1}
                                onClick={() => reorder(arrayMove(stages, index, index + 1))}
                              >
                                Flyt ned
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                            <DropdownMenuSeparator />
                            <DropdownMenuGroup>
                              <DropdownMenuItem
                                className="min-h-11"
                                variant="destructive"
                                onClick={() => setRemovingStage(stages[index])}
                              >
                                Slet modul
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null
                    }
                  >
                    <SortableContext
                      items={lists[stage.id]}
                      strategy={verticalListSortingStrategy}
                    >
                      <ul className="flex flex-col gap-2">
                        {lists[stage.id].map((id) => row(id, stage.id))}
                      </ul>
                    </SortableContext>
                    {canEdit ? (
                      <AddByTitle
                        label={`Titel på ny lektion i ${stage.title}`}
                        placeholder="Titel på ny lektion"
                        failure="Lektionen kunne ikke oprettes. Prøv igen."
                        onAdd={(title) => createModule({ programId, title, stageId: stage.id })}
                      />
                    ) : null}
                  </StageCard>
                ))}
              </ol>
            </div>
            {loose.length ? (
              <LoosePanel template={template}>
                <SortableContext items={loose} strategy={verticalListSortingStrategy}>
                  <ul className="flex flex-col gap-2">{loose.map((id) => row(id, LOOSE))}</ul>
                </SortableContext>
              </LoosePanel>
            ) : null}
          </div>
          <DragOverlay>
            {drag ? (
              <div className="flex min-h-14 items-center rounded-lg border border-primary bg-background px-4 shadow-lg">
                <span className="truncate font-medium">{byId.get(drag.id)?.title}</span>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>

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
                ? stages.map((item) =>
                    item.id === stage.id ? { ...stage, moduleIds: item.moduleIds } : item,
                  )
                : [...stages, stage],
              "Modulet er gemt",
            );
            if (!done) return;
            setOpen(new Set([...open, stage.id]));
            setEditing(undefined);
          }}
          onDelete={() => {
            setEditing(undefined);
            setRemovingStage(stages.find((stage) => stage.id === editing.id));
          }}
        />
      ) : null}
      {removingStage ? (
        <RemoveStage
          stage={removingStage}
          modules={removingStage.moduleIds.flatMap((id) => byId.get(id) ?? [])}
          onClose={() => setRemovingStage(undefined)}
          onConfirm={(removeModules) =>
            run(() => removeStage({ programId, stageId: removingStage.id, removeModules }), {
              success: "Modulet er slettet",
              failure: "Modulet kunne ikke slettes. Prøv igen.",
            })
          }
        />
      ) : null}
      {removingModule ? (
        <ConfirmDialog
          open
          onClose={() => setRemovingModule(undefined)}
          title={`Vil du slette ${removingModule.title}?`}
          description={moduleRemovalText(removingModule.usedIn)}
          confirm="Slet lektion"
          onConfirm={() =>
            run(() => removeModule({ moduleId: removingModule.id }), {
              success: "Lektionen er slettet",
              failure: "Lektionen kunne ikke slettes. Prøv igen.",
            })
          }
        />
      ) : null}
    </>
  );
}

/** What deleting a module does, with the other plans it disappears from. */
export function moduleRemovalText(usedIn: string[]) {
  return `${
    usedIn.length ? `Den forsvinder også fra ${usedIn.join(", ")}. ` : ""
  }Lektionen tæller ikke længere med i medarbejdernes fremgang. Tidligere godkendelser er stadig gemt.`;
}

function RemoveStage({
  stage,
  modules,
  onClose,
  onConfirm,
}: {
  stage: Stage;
  modules: Training[];
  onClose: () => void;
  onConfirm: (removeModules: boolean) => Promise<boolean>;
}) {
  const [removeModules, setRemoveModules] = useState(false);
  const own = modules.filter((item) => !item.usedIn.length).length;
  const shared = modules.length - own;
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={`Vil du slette ${stage.title}?`}
      description={
        !modules.length
          ? "Der er ingen lektioner i modulet."
          : own
            ? "Lektionerne bliver liggende uden for planen, medmindre du også sletter dem."
            : "Lektionerne bliver ikke slettet. De ligger bagefter uden for planen."
      }
      confirm="Slet modul"
      onConfirm={() => onConfirm(removeModules)}
    >
      {own ? (
        <Field orientation="horizontal" className="min-h-11">
          <Checkbox
            id="remove-modules"
            checked={removeModules}
            onCheckedChange={setRemoveModules}
          />
          <FieldLabel htmlFor="remove-modules" appearance="regular">
            Slet også {countText(own, "lektion", "lektioner")}
          </FieldLabel>
        </Field>
      ) : null}
      {shared ? (
        <p className="text-sm text-muted-foreground">
          {countText(shared, "lektion", "lektioner")} bliver ikke slettet, fordi andre planer eller
          skabeloner bruger {shared === 1 ? "den" : "dem"}.
        </p>
      ) : null}
    </ConfirmDialog>
  );
}

function StageCard({
  stage,
  modules,
  dragging,
  open,
  onToggle,
  menu,
  children,
}: {
  stage: Program["stages"][number];
  modules: Training[];
  dragging: boolean;
  open: boolean;
  onToggle: () => void;
  menu: ReactNode;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const drafts = modules.filter((item) => item.status === "draft").length;
  const minutes = modules.reduce((sum, item) => sum + item.minutes, 0);
  return (
    <li
      ref={setNodeRef}
      id={stage.id}
      className={cn(
        "flex scroll-mt-24 flex-col rounded-xl bg-card ring-1 ring-foreground/10",
        dragging && isOver && "ring-2 ring-primary",
      )}
    >
      <div className="flex items-center gap-1 p-2">
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="flex min-h-14 w-full items-center gap-3 rounded-lg px-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
          >
            <ChevronDownIcon
              className={cn("size-5 shrink-0 text-muted-foreground", !open && "-rotate-90")}
              aria-hidden="true"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1 py-1">
              <span className="font-semibold wrap-break-word">{stage.title}</span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-normal text-muted-foreground">
                <StageTag>{stage.label}</StageTag>
                {[
                  countText(modules.length, "lektion", "lektioner"),
                  minutes && minutesText(minutes),
                  drafts && countText(drafts, "kladde", "kladder"),
                  stage.deadline && deadlineText(stage.deadline),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </button>
        </h2>
        {menu}
      </div>
      {open ? (
        <div className="flex flex-col gap-3 px-3 pb-3 sm:px-4 sm:pb-4">
          {stage.goal ? <p className="max-w-2xl text-sm">{stage.goal}</p> : null}
          {children}
        </div>
      ) : null}
    </li>
  );
}

function LoosePanel({ template, children }: { template: boolean; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id: LOOSE });
  return (
    <div ref={setNodeRef} className="min-w-0 xl:sticky xl:top-24">
      <FamilyPanel title={template ? "Uden for skabelonen" : "Uden for planen"}>
        <p className="text-sm text-muted-foreground">
          Lektionerne her er ikke med i {template ? "skabelonen" : "planen"}, men kan være brugt i
          andre. Træk dem til et modul for at bruge dem.
        </p>
        {children}
      </FamilyPanel>
    </div>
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
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(stage);
  const [shift, setShift] = useState(String(stage.shift ?? 1));
  const [day, setDay] = useState(String(stage.day ?? 30));
  const [unit, setUnit] = useState<string>(stage.deadline?.unit ?? NO_DEADLINE);
  const [count, setCount] = useState(String(stage.deadline?.count ?? ""));
  const next: Stage = {
    ...draft,
    shift: draft.kind === "shift" ? Number(shift) : null,
    day: draft.kind === "checkin" ? Number(day) : null,
    deadline: unit === "shift" || unit === "day" ? { unit, count: Number(count) } : null,
  };
  const problem = stageProblem(next);
  const startProblem = problem?.field === "start" ? problem.message : null;
  // An empty field is not called wrong before something is written in it.
  const deadlineProblem = problem?.field === "deadline" && count ? problem.message : null;
  const title = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Stage>) => setDraft({ ...draft, ...patch });
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent initialFocus={title} className="max-h-(--spacing-dialog-dynamic) overflow-y-auto sm:max-w-2xl">
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void onSave(next);
          }}
        >
          <DialogHeader>
            <DialogTitle>{exists ? "Redigér modul" : "Nyt modul"}</DialogTitle>
            <DialogDescription>
              Et modul er en vagt eller en samtale. Det samler de lektioner, der hører til.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup className="sm:grid sm:grid-cols-2 sm:items-start">
            <Field className="sm:col-span-full">
              <HelpLabel htmlFor="stage-title" label="Titel">
                Navnet, medarbejderen ser i Onboarding.
              </HelpLabel>
              <Input
                ref={title}
                id="stage-title"
                value={draft.title}
                maxLength={80}
                placeholder="For eksempel Åbning og morgenvagt"
                onChange={(event) => set({ title: event.target.value })}
              />
            </Field>
            <Field className={cn(draft.kind === "introduction" && "sm:col-span-full")}>
              <HelpLabel htmlFor="stage-kind" label="Type">
                <span className="flex flex-col gap-1">
                  {kinds.map(({ value, label, help }) => (
                    <span key={value}>
                      <strong>{label}:</strong> {help}
                    </span>
                  ))}
                </span>
              </HelpLabel>
              <OptionSelect
                id="stage-kind"
                options={kinds}
                value={draft.kind}
                onChange={(kind) => set({ kind: kind as Stage["kind"] })}
              />
            </Field>
            {draft.kind === "shift" ? (
              <Field data-invalid={Boolean(startProblem)}>
                <HelpLabel htmlFor="stage-shift" label="Vagt nummer">
                  Den vagt, modulet er planlagt til. Vagt 1 er den første vagt efter
                  introduktionsdagen. Datoen kommer fra vagtplanen, eller onboarderen sætter den.
                  Lektionerne kan læses før vagten.
                </HelpLabel>
                <Input
                  id="stage-shift"
                  inputMode="numeric"
                  value={shift}
                  maxLength={3}
                  aria-invalid={Boolean(startProblem)}
                  onChange={(event) => setShift(event.target.value)}
                />
                <FieldError>{startProblem}</FieldError>
              </Field>
            ) : null}
            {draft.kind === "checkin" ? (
              <Field data-invalid={Boolean(startProblem)}>
                <HelpLabel htmlFor="stage-day" label="Dag i ansættelsen">
                  Den dag, samtalen er planlagt til. Startdatoen er dag 1. Lektionerne kan læses før
                  dagen.
                </HelpLabel>
                <Input
                  id="stage-day"
                  inputMode="numeric"
                  value={day}
                  maxLength={3}
                  aria-invalid={Boolean(startProblem)}
                  onChange={(event) => setDay(event.target.value)}
                />
                <FieldError>{startProblem}</FieldError>
              </Field>
            ) : null}
            <Field className="sm:col-span-full" data-invalid={Boolean(deadlineProblem)}>
              <HelpLabel htmlFor="stage-deadline" label="Frist">
                Den sidste vagt eller dag, hvor alle lektioner, der skal gennemføres, skal være
                godkendt. Efter fristen bliver modulet markeret med rødt hos medarbejderen og
                onboarderen. Lektionerne kan stadig åbnes.
              </HelpLabel>
              <div className="grid gap-3 sm:grid-cols-2 sm:gap-5">
                <OptionSelect
                  id="stage-deadline"
                  options={deadlines}
                  value={unit}
                  onChange={(value) => {
                    setUnit(value);
                    // Starts no earlier than the module itself.
                    setCount(
                      String(
                        value === "shift"
                          ? Math.max(5, next.shift || 0)
                          : Math.max(30, next.day || 0),
                      ),
                    );
                  }}
                />
                {unit === NO_DEADLINE ? null : (
                  <div className="relative">
                    <Input
                      aria-label={unit === "shift" ? "Frist, antal vagter" : "Frist, antal dage"}
                      aria-invalid={Boolean(deadlineProblem)}
                      inputMode="numeric"
                      value={count}
                      maxLength={3}
                      onChange={(event) => setCount(event.target.value)}
                    />
                    {count ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 left-3 flex items-center border-l border-transparent text-base whitespace-pre text-muted-foreground md:text-sm"
                      >
                        {/* Takes up the width of the number, so the text sits right after it. */}
                        <span className="invisible">{count}</span>
                        {unit === "shift"
                          ? count === "1" ? " vagt" : " vagter"
                          : count === "1" ? " dag" : " dage"}
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
              <FieldError>{deadlineProblem}</FieldError>
            </Field>
            <Field>
              <HelpLabel htmlFor="stage-goal" label="Mål">
                Det, medarbejderen skal kunne bagefter. Vises til medarbejderen under titlen.
              </HelpLabel>
              <Textarea
                id="stage-goal"
                value={draft.goal}
                maxLength={600}
                onChange={(event) => set({ goal: event.target.value })}
              />
            </Field>
            <Field>
              <HelpLabel htmlFor="stage-verify" label="Det skal onboarderen se">
                Det, onboarderen skal se medarbejderen gøre, før modulet er lært. Vises til
                onboarderen på medarbejderens side under Medarbejdere, ikke til medarbejderen.
              </HelpLabel>
              <Textarea
                id="stage-verify"
                value={draft.verify}
                maxLength={600}
                onChange={(event) => set({ verify: event.target.value })}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            {exists ? (
              <Button
                type="button"
                variant="destructive"
                size="lg"
                disabled={pending}
                onClick={onDelete}
              >
                Slet modul
              </Button>
            ) : null}
            <Button
              type="submit"
              size="lg"
              disabled={pending || !draft.title.trim() || problem !== null}
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Gem modul
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function HelpLabel({
  htmlFor,
  label,
  children,
}: {
  htmlFor: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1">
      <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
      <HelpTooltip label={label} content={children} />
    </div>
  );
}
