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
import type { FunctionReturnType } from "convex/server";
import {
  ArrowLeftIcon,
  BookOpenIcon,
  ChevronDownIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  PlusIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AppBottomBar } from "@/components/app-bottom-bar";
import { FamilyTitle } from "@/components/family/brand";
import { BlockOption, blockInfo } from "@/components/family/block-option";
import { LinkButton } from "@/components/family/link-button";
import {
  BlockFields,
  blockProblem,
  newBlock,
  newIngredientBlock,
  withoutEmptyChoices,
  withoutEmptyRows,
  type Block,
  type BlockType,
  type DraftBlock,
} from "@/components/family/module-block-fields";
import {
  ingredientAmount,
  ingredientNames,
  stepIngredients,
  type Ingredient,
} from "@/components/family/module-blocks";
import { ModulePlayer, type PlayerModule } from "@/components/family/module-player";
import { useSave } from "@/components/family/use-save";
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
import { Spinner } from "@/components/ui/spinner";
import type { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { newPlayerState, playerSteps } from "@/lib/family/player";
import { cn } from "@/lib/utils";

const COVER = "cover";
const MAX_BLOCKS = 40;

type Saved = Pick<
  NonNullable<FunctionReturnType<typeof api.family.content.getModuleForEdit>>,
  "images" | "status" | "updatedAt"
> & { blocks: Block[] };

function countFiles(media: { kind: string }[], kind: string, one: string, many: string) {
  const count = media.filter((file) => file.kind === kind).length;
  return count ? `${count} ${count === 1 ? one : many}` : "";
}

/** One line that tells blocks apart when they are closed. */
function blockSummary(block: DraftBlock, ingredients: Ingredient[]) {
  switch (block.type) {
    case "ingredient":
      return [
        ingredients.length > 1
          ? ingredients.map((item) => `${item.name} ${ingredientAmount(item)}`).join(" · ")
          : ingredients.length
            ? ingredientAmount(ingredients[0])
            : "Ikke længere på produktet",
        countFiles(block.media, "image", "billede", "billeder"),
        countFiles(block.media, "video", "video", "videoer"),
        block.caption,
      ]
        .filter(Boolean)
        .join(" · ");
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

/** An ingredient's step as it was added, with nothing of the editor's own in it. */
const isUntouched = (block: DraftBlock) =>
  block.type === "ingredient" &&
  !block.caption.trim() &&
  !block.media.length &&
  !block.ingredientIds?.length;

/** Edits the blocks of a module or a recipe beside a live preview. */
export function ContentEditor({
  saved,
  name,
  blockName,
  back,
  context,
  groups,
  cover,
  preview: previewCover,
  previewEnd,
  finishLabel,
  recipe = false,
  onSave,
  actions,
}: {
  saved: Saved;
  /** What is being edited, such as "lektionen". */
  name: string;
  /** What one block is called, such as "blok". */
  blockName: string;
  back: { href: string; label: string };
  /** Shown beside the status. */
  context: ReactNode;
  groups: { title: string; types: BlockType[] }[];
  /** Fields of the first card, when it has any. */
  cover?: {
    summary: string;
    problem: string | null;
    fields: (showProblems: boolean, touch: () => void) => ReactNode;
  };
  preview: Omit<PlayerModule, "blocks" | "images">;
  /** What the preview shows after the last card. Without it, the preview starts over. */
  previewEnd?: ReactNode;
  /** The last button in the preview. */
  finishLabel?: string;
  recipe?: boolean;
  onSave: (content: {
    status: Saved["status"];
    blocks: Block[];
    expectedUpdatedAt: number;
  }) => Promise<unknown>;
  actions: (state: { busy: boolean; dirty: boolean }) => ReactNode;
}) {
  const title = `${name[0].toUpperCase()}${name.slice(1)}`;
  const { pending, run } = useSave();
  const [blocks, setBlocks] = useState<DraftBlock[]>(saved.blocks);
  // Saved files, plus the ones chosen since.
  const [files, setFiles] = useState(saved.images);
  // Ids of the blocks that are uploading a file.
  const [uploads, setUploads] = useState<string[]>([]);
  // The version these edits build on. Moves on only when this page saves.
  const [version, setVersion] = useState(saved.updatedAt);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [open, setOpen] = useState<string | null>(saved.blocks.length || !cover ? null : COVER);
  const [added, setAdded] = useState<string>();
  const [preview, setPreview] = useState(newPlayerState);
  const [previewing, setPreviewing] = useState(false);
  if (saving && saved.updatedAt !== version) {
    setSaving(false);
    setVersion(saved.updatedAt);
  }
  const leaving = useLeaveGuard(dirty, name);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const published = saved.status === "published";
  const busy = pending || saving || uploads.length > 0;
  const previewModule: PlayerModule = {
    ...previewCover,
    blocks: (blocks as Block[]).map((block) =>
      block.type === "quiz" ? { ...block, items: block.items.map(withoutEmptyChoices) } : block,
    ),
    images: files,
  };

  // Set for recipes only.
  const ingredients = previewCover.ingredients ?? [];
  const ingredientOf = (block: DraftBlock) =>
    block.type === "ingredient"
      ? ingredients.find((item) => item.productId === block.productId)
      : undefined;
  const unusedIn = (list: DraftBlock[]) =>
    ingredients.filter(
      (item) =>
        !list.some(
          (block) =>
            ingredientOf(block) === item || stepIngredients(block, ingredients).includes(item),
        ),
    );
  const unused = unusedIn(blocks);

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

  /** Puts each ingredient where the product has it among the others. */
  function withIngredientSteps(list: DraftBlock[], items: Ingredient[]) {
    const next = [...list];
    const place = (block: DraftBlock) => {
      const item = ingredientOf(block);
      return item ? ingredients.indexOf(item) : -1;
    };
    for (const item of items.slice(0, MAX_BLOCKS - next.length)) {
      const at = ingredients.indexOf(item);
      const before = next.findLastIndex((block) => place(block) >= 0 && place(block) < at);
      const after = next.findIndex((block) => place(block) > at);
      next.splice(
        before >= 0 ? before + 1 : Math.max(after, 0),
        0,
        newIngredientBlock(item.productId),
      );
    }
    return next;
  }

  /** An ingredient added to another one's step no longer needs its own, unless that was edited. */
  function setIngredients(block: DraftBlock, ids: Id<"products">[]) {
    const before = ("ingredientIds" in block && block.ingredientIds) || [];
    let next = blocks.map((item) =>
      item.id === block.id ? ({ ...item, ingredientIds: ids } as DraftBlock) : item,
    );
    if (block.type === "ingredient") {
      next = next.filter(
        (item) =>
          item.type !== "ingredient" ||
          !ids.includes(item.productId) ||
          before.includes(item.productId) ||
          !isUntouched(item) ||
          uploads.includes(item.id),
      );
      // One that is taken out again gets its step back.
      next = withIngredientSteps(
        next,
        unusedIn(next).filter((item) => before.includes(item.productId)),
      );
    }
    updateBlocks(next);
    show(block.id, 0, next);
  }

  async function submit(status: Saved["status"], success: string) {
    // Ingredients removed from the product meanwhile are not saved.
    const cleaned = blocks
      .filter((block) => block.type !== "ingredient" || ingredientOf(block))
      .map(withoutEmptyRows);
    const problem = cleaned.find((block) => blockProblem(block, recipe));
    if (cover?.problem || problem) {
      const id = cover?.problem || !problem ? COVER : problem.id;
      setShowProblems(true);
      setOpen(id);
      show(id);
      document.getElementById(`card-${id}`)?.scrollIntoView({ block: "center" });
      toast.error("Udfyld det, der mangler, før du gemmer");
      return;
    }
    if (status === "published" && !cleaned.length) {
      toast.error(`Tilføj indhold, før du udgiver ${name}`);
      return;
    }
    await run(
      async () => {
        await onSave({ status, blocks: cleaned as Block[], expectedUpdatedAt: version });
        setBlocks(cleaned);
        setSaving(true);
        setDirty(false);
        setShowProblems(false);
      },
      { success, failure: `${title} kunne ikke gemmes. Prøv igen.` },
    );
  }

  const player = (exit?: ReactNode) => (
    <ModulePlayer
      exit={exit}
      module={previewModule}
      state={preview}
      onChange={setPreview}
      onFinish={() =>
        setPreview(
          previewEnd
            ? { index: Number.MAX_SAFE_INTEGER, answers: preview.answers }
            : newPlayerState,
        )
      }
      recipe={recipe}
      finishLabel={recipe ? "Færdig" : finishLabel}
    >
      <div className="m-auto flex flex-col gap-4 p-6">
        {previewEnd}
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
        <LinkButton href={back.href} variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          {back.label}
        </LinkButton>
        <div className="flex w-full flex-col items-start gap-3">
          <FamilyTitle>{previewCover.title}</FamilyTitle>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {published ? (
              <Badge variant="success">Udgivet</Badge>
            ) : (
              <Badge variant="paused">Kladde</Badge>
            )}
            {context}
          </div>
        </div>
      </div>

      <div className="grid items-start gap-8 pb-(--spacing-safe-bottom-bar) xl:grid-cols-(--grid-cols-inspection-wide) 2xl:grid-cols-(--grid-cols-family-editor)">
        <div className="flex min-w-0 flex-col gap-3">
          {cover ? (
            <section
              id={`card-${COVER}`}
              className="flex flex-col rounded-lg border bg-background p-1"
            >
              <CardToggle
                icon={BookOpenIcon}
                label="Forside"
                summary={cover.summary}
                problem={showProblems ? cover.problem : null}
                open={open === COVER}
                onToggle={() => toggle(COVER)}
              />
              {open === COVER ? (
                <div className="px-3 pt-3 pb-4 sm:px-4">
                  {cover.fields(showProblems, () => setDirty(true))}
                </div>
              ) : null}
            </section>
          ) : null}

          {ingredients.length ? (
            <p className="text-sm text-muted-foreground">
              Ingredienserne kommer fra produktet. Når du flytter dem og gemmer, får produktet samme
              rækkefølge.
            </p>
          ) : recipe ? (
            <p className="text-sm text-muted-foreground">
              Produktet har ingen ingredienser. Tilføj dem på produktet i ENGINE, så kan de bruges
              her.
            </p>
          ) : null}

          <DndContext
            id="family-content"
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
                  const info = blockInfo[block.type];
                  const ingredient = ingredientOf(block);
                  const others = stepIngredients(block, ingredients);
                  const label = ingredient ? ingredientNames([ingredient, ...others]) : info.label;
                  const isOpen = open === block.id;
                  const uploading = uploads.includes(block.id);
                  const problem = showProblems ? blockProblem(withoutEmptyRows(block), recipe) : null;
                  return (
                    <SortableListRow
                      key={block.id}
                      id={block.id}
                      label={`${blockName} ${index + 1}, ${label}`}
                      roleDescription={`${blockName}, der kan flyttes`}
                      className="flex-wrap"
                      actions={
                        <>
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Handlinger for ${blockName} ${index + 1}, ${label}`}
                                />
                              }
                            >
                              <EllipsisVerticalIcon />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-44">
                              <DropdownMenuGroup>
                                <DropdownMenuItem
                                  className="min-h-11"
                                  disabled={
                                    blocks.length >= MAX_BLOCKS ||
                                    uploading ||
                                    block.type === "ingredient"
                                  }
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
                                    toast(
                                      block.type === "ingredient"
                                        ? `${label} er fjernet fra opskriften`
                                        : `${label} er slettet`,
                                      {
                                        action: {
                                          label: "Fortryd",
                                          onClick: () => {
                                            setDirty(true);
                                            setBlocks((current) => {
                                              const back = current.some(
                                                (item) =>
                                                  item.type === "ingredient" &&
                                                  block.type === "ingredient" &&
                                                  item.productId === block.productId,
                                              );
                                              if (back || current.length >= MAX_BLOCKS) {
                                                return current;
                                              }
                                              const next = [...current];
                                              next.splice(index, 0, block);
                                              return next;
                                            });
                                          },
                                        },
                                      },
                                    );
                                  }}
                                >
                                  {block.type === "ingredient" ? "Fjern fra opskriften" : "Slet"}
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
                                recipe={recipe}
                                ingredients={ingredients}
                                onIngredients={(ids) => setIngredients(block, ids)}
                                onShowItem={(item) => show(block.id, item)}
                                onUploading={(isUploading) =>
                                  setUploads((current) =>
                                    isUploading
                                      ? [...current, block.id]
                                      : current.filter((id) => id !== block.id),
                                  )
                                }
                                onFile={(storageId, url) =>
                                  setFiles((current) => [...current, { storageId, url }])
                                }
                                onChange={(patch) => {
                                  setDirty(true);
                                  setPreview((current) => ({ ...current, answers: {} }));
                                  // Uploads finish later, so this builds on the newest blocks.
                                  setBlocks((current) =>
                                    current.map((item) =>
                                      item.id === block.id
                                        ? ({
                                            ...item,
                                            ...(typeof patch === "function" ? patch(item) : patch),
                                          } as DraftBlock)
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
                        label={recipe ? `${index + 1}. ${label}` : label}
                        summary={
                          uploading
                            ? "Uploader …"
                            : [
                                blockSummary(block, ingredient ? [ingredient, ...others] : []),
                                ...(ingredient ? [] : others.map((item) => item.name)),
                              ]
                                .filter(Boolean)
                                .join(" · ")
                        }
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
            {unused.length ? (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm text-muted-foreground">
                  Ingredienser på produktet, der ikke er med
                </h3>
                <div className="flex flex-wrap gap-2">
                  {unused.map((item) => (
                    <Button
                      key={item.productId}
                      type="button"
                      variant="outline"
                      disabled={blocks.length >= MAX_BLOCKS}
                      onClick={() => updateBlocks(withIngredientSteps(blocks, [item]))}
                    >
                      <PlusIcon data-icon="inline-start" />
                      {item.name}
                    </Button>
                  ))}
                  {unused.length > 1 ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={blocks.length >= MAX_BLOCKS}
                      onClick={() => updateBlocks(withIngredientSteps(blocks, unused))}
                    >
                      Tilføj alle
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
            {groups.map((group) => (
              <div key={group.title} className="flex flex-col gap-2">
                <h3 className="text-sm text-muted-foreground">{group.title}</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {group.types.map((type) => (
                    <BlockOption
                      key={type}
                      type={type}
                      disabled={blocks.length >= MAX_BLOCKS}
                      onClick={() => insert(newBlock(type), blocks.length)}
                    />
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
                onClick={() => void submit("draft", `${title} er gjort til kladde`)}
              >
                Gør til kladde
              </Button>
            ) : null}
            {actions({ busy, dirty })}
          </div>
        </div>

        <aside
          aria-label="Forhåndsvisning"
          className="hidden flex-col gap-2 xl:sticky xl:top-24 xl:flex"
        >
          <p className="text-sm text-muted-foreground">Sådan ser medarbejderen {name}</p>
          <div className="flex h-(--spacing-family-preview) flex-col overflow-hidden rounded-3xl border-4 border-foreground">
            {player()}
          </div>
        </aside>
      </div>

      <AppBottomBar>
        <div className="mx-auto flex w-full max-w-page flex-wrap items-center justify-end gap-2 sm:px-4 lg:px-8">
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
              void submit(saved.status, published ? "Ændringerne er gemt" : "Kladden er gemt")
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
              onClick={() => void submit("published", `${title} er udgivet`)}
            >
              Udgiv
            </Button>
          )}
        </div>
      </AppBottomBar>

      <Dialog open={previewing} onOpenChange={setPreviewing}>
        <DialogContent appearance="preview" showCloseButton={false}>
          <DialogTitle className="sr-only">Sådan ser medarbejderen {name}</DialogTitle>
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
export function useLeaveGuard(dirty: boolean, name: string) {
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
          <AlertDialogTitle>Vil du forlade {name} uden at gemme?</AlertDialogTitle>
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
