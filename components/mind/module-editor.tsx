"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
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
import {
  ArrowLeftIcon,
  BookOpenIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  DumbbellIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  HeartIcon,
  ImageIcon,
  LinkIcon,
  ListChecksIcon,
  MessagesSquareIcon,
  TextIcon,
  VideoIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AppBottomBar } from "@/components/app-bottom-bar";
import { MindTitle } from "@/components/mind/brand";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { LinkButton } from "@/components/mind/link-button";
import { PageSpinner, Redirect } from "@/components/mind/mind-shell";
import {
  BlockFields,
  blockProblem,
  newBlock,
  withoutEmptyChoices,
  withoutEmptyRows,
  type Block,
  type BlockType,
  type DraftBlock,
} from "@/components/mind/module-block-fields";
import { ModulePlayer, type PlayerModule } from "@/components/mind/module-player";
import { useSave } from "@/components/mind/use-save";
import {
  SortableListRow,
  sortableListInstructions,
} from "@/components/organization/sortable-list-row";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import { newPlayerState, playerSteps } from "@/lib/mind/player";
import { cn } from "@/lib/utils";

type Training = NonNullable<FunctionReturnType<typeof api.mind.content.getModuleForEdit>>;

const COVER = "cover";
const MAX_BLOCKS = 40;

const blockGroups: {
  title: string;
  types: { type: BlockType; label: string; help: string; icon: LucideIcon }[];
}[] = [
  {
    title: "Læs og se",
    types: [
      { type: "text", label: "Tekst", help: "Et kort afsnit", icon: TextIcon },
      { type: "why", label: "Why", help: "Hvorfor det er vigtigt", icon: HeartIcon },
      { type: "image", label: "Billede", help: "Vis, hvordan det ser ud", icon: ImageIcon },
      { type: "video", label: "Video", help: "Vis, hvordan man gør", icon: VideoIcon },
      { type: "link", label: "Link", help: "Til en fil eller en side", icon: LinkIcon },
    ],
  },
  {
    title: "Test",
    types: [
      { type: "quiz", label: "Quiz", help: "Svar med det samme", icon: CircleHelpIcon },
    ],
  },
  {
    title: "Sammen med onboarderen",
    types: [
      { type: "checklist", label: "Tjekliste", help: "Punkter, I gennemgår", icon: ListChecksIcon },
      { type: "questions", label: "Spørgsmål", help: "Noget, I taler om", icon: MessagesSquareIcon },
      { type: "exercise", label: "Øvelse", help: "Skal bestås på vagten", icon: DumbbellIcon },
    ],
  },
];
const blockInfo = new Map(
  blockGroups.flatMap((group) => group.types).map((info) => [info.type, info]),
);

/** One line that tells blocks apart when they are closed. */
function blockSummary(block: DraftBlock) {
  switch (block.type) {
    case "text":
      return block.heading || block.body;
    case "why":
      return block.body;
    case "checklist":
      return block.heading || block.items.map((item) => item.term).join(", ");
    case "questions":
      return block.items.map((item) => item.text).join(" ");
    case "quiz":
      return block.items.map((item) => item.text).join(" ");
    case "exercise":
      return block.title;
    case "image":
      return block.caption || block.alt;
    case "video":
      return block.caption;
    case "link":
      return block.label;
  }
}

export function MindModuleEditor({ moduleId }: { moduleId: string }) {
  const training = useQuery(api.mind.content.getModuleForEdit, { moduleId });
  if (training === undefined) return <PageSpinner />;
  if (training === null || !training.canEdit) return <Redirect to="/mind/program" />;
  return <Editor training={training} />;
}

function Editor({ training }: { training: Training }) {
  const router = useRouter();
  const save = useMutation(api.mind.content.saveModule);
  const remove = useMutation(api.mind.content.removeModule);
  const duplicate = useMutation(api.mind.content.duplicateModule);
  const { pending, run } = useSave();
  const [title, setTitle] = useState(training.title);
  const [summary, setSummary] = useState(training.summary);
  const [minutes, setMinutes] = useState(String(training.minutes));
  const [required, setRequired] = useState(training.required);
  const [blocks, setBlocks] = useState<DraftBlock[]>(training.blocks);
  // Saved files, plus the ones chosen since.
  const [files, setFiles] = useState(training.images);
  // Ids of the blocks that are uploading a file.
  const [uploads, setUploads] = useState<string[]>([]);
  // The version these edits build on. Moves on only when this page saves.
  const [version, setVersion] = useState(training.updatedAt);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [open, setOpen] = useState<string | null>(training.blocks.length ? null : COVER);
  const [added, setAdded] = useState<string>();
  const [preview, setPreview] = useState(newPlayerState);
  const [previewing, setPreviewing] = useState(false);
  if (saving && training.updatedAt !== version) {
    setSaving(false);
    setVersion(training.updatedAt);
  }
  const leaving = useLeaveGuard(dirty);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const published = training.status === "published";
  const count = Number(minutes);
  const minutesProblem =
    minutes.trim() && Number.isInteger(count) && count >= 0 && count <= 480
      ? null
      : "Skriv et helt tal fra 0 til 480";
  const titleProblem = title.trim() ? null : "Skriv en titel";
  const busy = pending || saving || uploads.length > 0;
  const previewModule: PlayerModule = {
    title,
    summary,
    minutes: minutesProblem ? 0 : count,
    stageLabel: training.stage?.label ?? null,
    blocks: (blocks as Block[]).map((block) =>
      block.type === "quiz" ? { ...block, items: block.items.map(withoutEmptyChoices) } : block,
    ),
    images: files,
  };

  /** Turns the preview to the card being edited. */
  function show(id: string, item = 0, list = blocks) {
    const step = playerSteps(list as Block[], {}).findIndex((entry) =>
      entry.kind === "cover"
        ? id === COVER
        : entry.kind === "block"
          ? entry.block.id === id
          : entry.blockId === id,
    );
    if (step >= 0) setPreview({ index: step + item, answers: {} });
  }
  function toggle(id: string) {
    setAdded(undefined);
    setOpen(open === id ? null : id);
    if (open !== id) show(id);
  }
  function change<T>(set: (value: T) => void) {
    return (value: T) => {
      setDirty(true);
      set(value);
    };
  }
  function updateBlocks(next: DraftBlock[]) {
    setDirty(true);
    setBlocks(next);
    // The preview's answers follow the order of the blocks.
    setPreview((current) => ({ ...current, answers: {} }));
  }

  function insert(block: DraftBlock, index: number) {
    const next = [...blocks];
    next.splice(index, 0, block);
    updateBlocks(next);
    setOpen(block.id);
    setAdded(block.id);
    show(block.id, 0, next);
  }

  async function submit(status: Training["status"], success: string) {
    const cleaned = blocks.map(withoutEmptyRows);
    const problem = cleaned.find((block) => blockProblem(block));
    if (titleProblem || minutesProblem || problem) {
      const id = titleProblem || minutesProblem || !problem ? COVER : problem.id;
      setShowProblems(true);
      setOpen(id);
      show(id);
      document.getElementById(`card-${id}`)?.scrollIntoView({ block: "center" });
      toast.error("Udfyld det, der mangler, før du gemmer");
      return;
    }
    if (status === "published" && !cleaned.length) {
      toast.error("Tilføj indhold, før du udgiver modulet");
      return;
    }
    await run(
      async () => {
        await save({
          moduleId: training.id,
          expectedUpdatedAt: version,
          content: {
            title,
            summary,
            minutes: count,
            required,
            status,
            blocks: cleaned as Block[],
          },
        });
        setBlocks(cleaned);
        setSaving(true);
        setDirty(false);
        setShowProblems(false);
      },
      { success, failure: "Modulet kunne ikke gemmes. Prøv igen." },
    );
  }

  const player = (exit?: ReactNode) => (
    <ModulePlayer
      exit={exit}
      module={previewModule}
      state={preview}
      onChange={setPreview}
      onFinish={() => setPreview({ index: Number.MAX_SAFE_INTEGER, answers: preview.answers })}
    >
      <div className="m-auto flex flex-col gap-4 p-6">
        <h2 className="text-2xl font-semibold">Modulet er slut</h2>
        <p>
          Her ser medarbejderen, hvad der skal gennemgås med onboarderen, og kan gå videre til næste
          modul.
        </p>
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => setPreview(newPlayerState)}
        >
          Start forfra
        </Button>
      </div>
    </ModulePlayer>
  );

  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <LinkButton
          href={training.stage ? `/mind/program#${training.stage.id}` : "/mind/program"}
          variant="ghost"
        >
          <ArrowLeftIcon data-icon="inline-start" />
          Onboardingplan
        </LinkButton>
        <div className="flex w-full flex-col items-start gap-3">
          <MindTitle>{title.trim() || "Nyt modul"}</MindTitle>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {published ? (
              <Badge variant="success">Udgivet</Badge>
            ) : (
              <Badge variant="paused">Kladde</Badge>
            )}
            {training.stage ? training.stage.label : "Uden for planen"}
          </div>
        </div>
      </div>

      <div className="grid items-start gap-8 pb-(--spacing-safe-bottom-bar) xl:grid-cols-(--grid-cols-inspection-wide)">
        <div className="flex min-w-0 flex-col gap-3">
          <section
            id={`card-${COVER}`}
            className="flex flex-col rounded-lg border bg-background p-1"
          >
            <CardToggle
              icon={BookOpenIcon}
              label="Forside"
              summary={[
                summary || "Titel, beskrivelse og varighed",
                !required && "Valgfrit",
              ]
                .filter(Boolean)
                .join(" · ")}
              problem={showProblems ? (titleProblem ?? minutesProblem) : null}
              open={open === COVER}
              onToggle={() => toggle(COVER)}
            />
            {open === COVER ? (
              <div className="px-3 pt-3 pb-4 sm:px-4">
                <FieldGroup>
                  <Field data-invalid={showProblems && Boolean(titleProblem)}>
                    <FieldLabel htmlFor="module-title">Titel</FieldLabel>
                    <Input
                      id="module-title"
                      value={title}
                      maxLength={100}
                      aria-invalid={showProblems && Boolean(titleProblem)}
                      onChange={(event) => change(setTitle)(event.target.value)}
                    />
                    {showProblems ? <FieldError>{titleProblem}</FieldError> : null}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="module-summary">Kort beskrivelse (valgfri)</FieldLabel>
                    <Textarea
                      id="module-summary"
                      rows={2}
                      value={summary}
                      maxLength={300}
                      onChange={(event) => change(setSummary)(event.target.value)}
                    />
                  </Field>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field data-invalid={Boolean(minutesProblem)}>
                      <FieldLabel htmlFor="module-minutes">Varighed i minutter</FieldLabel>
                      <Input
                        id="module-minutes"
                        inputMode="numeric"
                        value={minutes}
                        maxLength={3}
                        aria-invalid={Boolean(minutesProblem)}
                        onChange={(event) => change(setMinutes)(event.target.value)}
                      />
                      <FieldError>{minutesProblem}</FieldError>
                    </Field>
                    <Field orientation="horizontal">
                      <Switch
                        id="module-required"
                        checked={required}
                        onCheckedChange={change(setRequired)}
                      />
                      <FieldContent>
                        <FieldLabel htmlFor="module-required">Skal gennemføres</FieldLabel>
                        <FieldDescription>Tæller med i medarbejderens fremgang.</FieldDescription>
                      </FieldContent>
                    </Field>
                  </div>
                </FieldGroup>
              </div>
            ) : null}
          </section>

          <DndContext
            id="mind-module"
            sensors={sensors}
            collisionDetection={closestCenter}
            accessibility={{ screenReaderInstructions: sortableListInstructions }}
            onDragEnd={({ active, over }) => {
              if (!over || active.id === over.id) return;
              const index = (id: string | number) => blocks.findIndex((block) => block.id === id);
              updateBlocks(arrayMove(blocks, index(active.id), index(over.id)));
            }}
          >
            <SortableContext
              items={blocks.map((block) => block.id)}
              strategy={verticalListSortingStrategy}
            >
              <ol className="flex flex-col gap-3">
                {blocks.map((block, index) => {
                  const info = blockInfo.get(block.type)!;
                  const label = info.label;
                  const isOpen = open === block.id;
                  const uploading = uploads.includes(block.id);
                  const problem = showProblems ? blockProblem(withoutEmptyRows(block)) : null;
                  return (
                    <SortableListRow
                      key={block.id}
                      id={block.id}
                      label={`blok ${index + 1}, ${label}`}
                      roleDescription="blok, der kan flyttes"
                      className="flex-wrap"
                      actions={
                        <>
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Handlinger for blok ${index + 1}, ${label}`}
                                />
                              }
                            >
                              <EllipsisVerticalIcon />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-44">
                              <DropdownMenuGroup>
                                <DropdownMenuItem
                                  className="min-h-11"
                                  disabled={blocks.length >= MAX_BLOCKS || uploading}
                                  onClick={() => insert(copyBlock(block), index + 1)}
                                >
                                  Duplikér
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  className="min-h-11"
                                  disabled={index === 0}
                                  onClick={() => updateBlocks(arrayMove(blocks, index, index - 1))}
                                >
                                  Flyt op
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  className="min-h-11"
                                  disabled={index === blocks.length - 1}
                                  onClick={() => updateBlocks(arrayMove(blocks, index, index + 1))}
                                >
                                  Flyt ned
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  className="min-h-11"
                                  variant="destructive"
                                  disabled={uploading}
                                  onClick={() => {
                                    updateBlocks(blocks.filter((item) => item.id !== block.id));
                                    toast(`${label} er slettet`, {
                                      action: {
                                        label: "Fortryd",
                                        onClick: () => {
                                          setDirty(true);
                                          setBlocks((current) => {
                                            const next = [...current];
                                            next.splice(index, 0, block);
                                            return next;
                                          });
                                        },
                                      },
                                    });
                                  }}
                                >
                                  Slet
                                </DropdownMenuItem>
                              </DropdownMenuGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                          {isOpen || uploading ? (
                            <div
                              hidden={!isOpen}
                              className="w-full px-3 pt-2 pb-4 sm:px-4"
                            >
                              <BlockFields
                                block={block}
                                files={files}
                                focus={added === block.id}
                                showProblems={showProblems}
                                onShowItem={(item) => show(block.id, item)}
                                onUploading={(isUploading) =>
                                  setUploads((current) =>
                                    isUploading
                                      ? [...current, block.id]
                                      : current.filter((id) => id !== block.id),
                                  )
                                }
                                onFile={(storageId, file) =>
                                  setFiles((current) => [
                                    ...current,
                                    { storageId, url: URL.createObjectURL(file) },
                                  ])
                                }
                                onChange={(patch) => {
                                  setDirty(true);
                                  setPreview((current) => ({ ...current, answers: {} }));
                                  // Uploads finish later, so this builds on the newest blocks.
                                  setBlocks((current) =>
                                    current.map((item) =>
                                      item.id === block.id
                                        ? ({ ...item, ...patch } as DraftBlock)
                                        : item,
                                    ),
                                  );
                                }}
                              />
                            </div>
                          ) : null}
                        </>
                      }
                    >
                      <CardToggle
                        id={`card-${block.id}`}
                        icon={info.icon}
                        label={label}
                        summary={uploading ? "Uploader …" : blockSummary(block)}
                        problem={problem}
                        open={isOpen}
                        onToggle={() => toggle(block.id)}
                      />
                    </SortableListRow>
                  );
                })}
              </ol>
            </SortableContext>
          </DndContext>

          <section className="flex flex-col gap-4 rounded-xl border border-dashed p-4">
            <h2 className="font-semibold">Tilføj indhold</h2>
            {blockGroups.map((group) => (
              <div key={group.title} className="flex flex-col gap-2">
                <h3 className="text-sm text-muted-foreground">{group.title}</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {group.types.map(({ type, label, help, icon: Icon }) => (
                    <button
                      key={type}
                      type="button"
                      disabled={blocks.length >= MAX_BLOCKS}
                      onClick={() => insert(newBlock(type), blocks.length)}
                      className="flex min-h-14 min-w-0 items-center gap-3 rounded-lg border bg-card px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring disabled:opacity-50"
                    >
                      <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm font-medium">{label}</span>
                        <span className="text-xs text-muted-foreground">{help}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>

          <div className="flex flex-wrap gap-2 pt-4">
            {published ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void submit("draft", "Modulet er gjort til kladde")}
              >
                Gør til kladde
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={busy || dirty}
              onClick={() =>
                void run(
                  async () => {
                    const id = await duplicate({ moduleId: training.id });
                    router.push(`/mind/program/modules/${id}`);
                  },
                  {
                    success: "Modulet er kopieret som kladde",
                    failure: "Modulet kunne ikke kopieres. Prøv igen.",
                  },
                )
              }
            >
              Duplikér modul
            </Button>
            <ConfirmButton
              title="Vil du slette modulet?"
              description="Det forsvinder fra planen og fra medarbejdernes fremgang. Tidligere godkendelser er stadig gemt."
              confirm="Slet modul"
              onConfirm={() =>
                run(() => remove({ moduleId: training.id }), {
                  success: "Modulet er slettet",
                  failure: "Modulet kunne ikke slettes. Prøv igen.",
                })
              }
            >
              Slet modul
            </ConfirmButton>
          </div>
        </div>

        <aside
          aria-label="Forhåndsvisning"
          className="hidden flex-col gap-2 xl:sticky xl:top-24 xl:flex"
        >
          <p className="text-sm text-muted-foreground">Sådan ser medarbejderen modulet</p>
          <div className="flex h-(--spacing-mind-preview) flex-col overflow-hidden rounded-3xl border-4 border-foreground">
            {player()}
          </div>
        </aside>
      </div>

      <AppBottomBar>
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-end gap-2 sm:px-4 lg:px-8">
          <p role="status" className="mr-auto hidden text-sm text-muted-foreground sm:block">
            {uploads.length ? "Uploader filer …" : dirty ? "Du har ændringer, der ikke er gemt" : ""}
          </p>
          <Button
            type="button"
            size="lg"
            variant="ghost"
            className="mr-auto sm:mr-0 xl:hidden"
            onClick={() => setPreviewing(true)}
          >
            <EyeIcon data-icon="inline-start" />
            Forhåndsvis
          </Button>
          <Button
            type="button"
            size="lg"
            variant={published ? "default" : "outline"}
            disabled={busy || !dirty}
            onClick={() =>
              void submit(training.status, published ? "Ændringerne er gemt" : "Kladden er gemt")
            }
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {published ? "Gem ændringer" : "Gem kladde"}
          </Button>
          {published ? null : (
            <Button
              type="button"
              size="lg"
              disabled={busy}
              onClick={() => void submit("published", "Modulet er udgivet")}
            >
              Udgiv
            </Button>
          )}
        </div>
      </AppBottomBar>

      <Dialog open={previewing} onOpenChange={setPreviewing}>
        <DialogContent appearance="preview" showCloseButton={false}>
          <DialogTitle className="sr-only">Sådan ser medarbejderen modulet</DialogTitle>
          {player(
            <DialogClose render={<Button variant="ghost" size="icon" aria-label="Luk" />}>
              <XIcon />
            </DialogClose>,
          )}
        </DialogContent>
      </Dialog>
      {leaving}
    </>
  );
}

/** Asks before unsaved changes are lost to a link, a reload or a closed tab. */
function useLeaveGuard(dirty: boolean) {
  const router = useRouter();
  const [href, setHref] = useState<string>();
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const stop = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank") return;
      // The skip link stays on the page.
      if (link.hash && link.pathname === location.pathname) return;
      if (link.origin !== location.origin || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      setHref(link.pathname + link.search + link.hash);
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", stop, { capture: true });
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", stop, { capture: true });
    };
  }, [dirty]);
  return (
    <AlertDialog open={href !== undefined} onOpenChange={(open) => !open && setHref(undefined)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Vil du forlade modulet uden at gemme?</AlertDialogTitle>
          <AlertDialogDescription>De ændringer, du ikke har gemt, går tabt.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Bliv her</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => href && router.push(href)}>
            Forlad uden at gemme
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A copy with its own ids. */
function copyBlock(block: DraftBlock): DraftBlock {
  const id = crypto.randomUUID();
  if (!("items" in block)) return { ...block, id };
  return {
    ...block,
    id,
    items: block.items.map((item) => ({ ...item, id: crypto.randomUUID() })),
  } as DraftBlock;
}

function CardToggle({
  id,
  icon: Icon,
  label,
  summary,
  problem,
  open,
  onToggle,
}: {
  id?: string;
  icon: LucideIcon;
  label: string;
  summary: ReactNode;
  problem: string | null;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      id={id}
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md px-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
    >
      <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{label}</span>
        {problem ? (
          <span className="text-sm text-destructive">{problem}</span>
        ) : summary && !open ? (
          <span className="truncate text-sm text-muted-foreground">{summary}</span>
        ) : null}
      </span>
      <ChevronDownIcon
        className={cn("size-5 shrink-0 text-muted-foreground", !open && "-rotate-90")}
        aria-hidden="true"
      />
    </button>
  );
}
