"use client";

import { closestCorners, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ArrowLeftIcon, ExternalLinkIcon, PlusIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { SortableListRow, sortableListInstructions } from "@/components/organization/sortable-list-row";
import {
  AllLocationsNotice,
  MediaThumbnail,
  MediaUploadButton,
  orientationLabels,
  screenLink,
  useMediaUpload,
  useScreenAccess,
} from "@/components/organization/screen-settings";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { MAX_PLAYLIST_ITEMS } from "@/lib/screens";
import { getUserErrorMessage } from "@/lib/user-errors";

type Fit = "contain" | "cover" | "fill";
type DraftItem = { id: string; mediaId: Id<"screenMedia">; seconds: string; fit: Fit };

const fitOptions: { value: Fit; label: string }[] = [
  { value: "contain", label: "Vis hele" },
  { value: "cover", label: "Fyld skærmen" },
  { value: "fill", label: "Stræk" },
];

export function ScreenPlaylist({ screenId }: { screenId: string }) {
  const screenAccess = useScreenAccess();
  const overview = useQuery(api.screens.overview, screenAccess.allowed ? {} : "skip");
  const savePlaylist = useMutation(api.screens.savePlaylist);
  const [draft, setDraft] = useState<DraftItem[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const { uploading, upload } = useMediaUpload();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (screenAccess.hidden) return null;
  if (!screenAccess.loading && !screenAccess.allLocations) return <AllLocationsNotice />;
  if (overview === undefined) return <Skeleton className="h-96 w-full" />;

  const screen = overview.screens.find((item) => item.id === screenId);
  if (!screen) {
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertTitle>Skærmen blev ikke fundet</AlertTitle>
        <AlertDescription>Den kan være slettet. Gå tilbage til skærmoversigten.</AlertDescription>
      </Alert>
    );
  }

  const mediaById = new Map(overview.media.map((media) => [media.id, media]));
  const items =
    draft ??
    screen.playlist.map((item, index) => ({
      id: `${index}:${item.mediaId}`,
      mediaId: item.mediaId,
      seconds: item.seconds === null ? "" : String(item.seconds),
      fit: item.fit,
    }));
  const dirty = draft !== null;
  // Files being uploaded have a reserved place.
  const freeSlots = MAX_PLAYLIST_ITEMS - items.length - uploading;

  // Always from the latest draft: an upload can add to it at any time.
  function edit(change: (items: DraftItem[]) => DraftItem[]) {
    setDraft((current) => change(current ?? items));
  }

  function update(id: string, change: Partial<DraftItem>) {
    edit((entries) => entries.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)));
  }

  function add(mediaId: Id<"screenMedia">) {
    edit((entries) => [...entries, { id: crypto.randomUUID(), mediaId, seconds: "", fit: "contain" }]);
  }

  function uploadFiles(files: File[]) {
    if (files.length > freeSlots) {
      toast.error(`Playlisten kan højst have ${MAX_PLAYLIST_ITEMS} medier. Vælg færre filer.`);
      return;
    }
    void upload(files, add);
  }

  async function save() {
    if (!screen) return;
    setSaving(true);
    try {
      await savePlaylist({
        screenId: screen.id,
        items: items
          .filter((item) => mediaById.has(item.mediaId))
          .map((item) => ({
            mediaId: item.mediaId,
            seconds: item.seconds.trim() ? Number(item.seconds) : null,
            fit: item.fit,
          })),
      });
      setDraft(null);
      toast.success("Playlisten er gemt");
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Playlisten kunne ikke gemmes. Prøv igen."));
    } finally {
      setSaving(false);
    }
  }

  const portrait = screen.orientation === "portrait" || screen.orientation === "portrait-flipped";

  return (
    <div className="flex flex-col gap-6 pb-10">
      <Button
        variant="ghost"
        size="lg"
        className="min-h-11 w-fit"
        render={<Link href="/administration/screens" />}
        nativeButton={false}
      >
        <ArrowLeftIcon data-icon="inline-start" />
        Alle skærme
      </Button>
      <div className="grid items-start gap-6 min-[1024px]:grid-cols-3">
        <Card className="min-[1024px]:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center">
              {screen.name}
              <HelpTooltip
                label="playliste"
                content="Træk medierne for at ændre rækkefølgen. Playlisten gentages hele tiden. Lad visningstiden stå tom for at bruge billedets egen tid. Videoer afspilles til ende. Har et medie en anden form end skærmen, giver Vis hele sorte kanter, Fyld skærmen skærer kanterne af, og Stræk forvrænger det."
              />
            </CardTitle>
            <CardDescription>
              {screen.locationName} · {orientationLabels[screen.orientation]}
            </CardDescription>
            <CardAction>
              <Button
                size="lg"
                variant="outline"
                className="min-h-11"
                disabled={saving || freeSlots <= 0}
                onClick={() => setPicking(true)}
              >
                {uploading > 0 ? <Spinner data-icon="inline-start" /> : <PlusIcon data-icon="inline-start" />}
                {uploading > 0 ? `Uploader (${uploading})` : "Tilføj"}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {items.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>Playlisten er tom</EmptyTitle>
                  <EmptyDescription>Tilføj de billeder og videoer, skærmen skal vise.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <DndContext
                accessibility={{
                  screenReaderInstructions: sortableListInstructions,
                  announcements: {
                    onDragStart: () => "Mediet er valgt.",
                    onDragOver: ({ over }) =>
                      over ? `Flyttes til plads ${items.findIndex((item) => item.id === over.id) + 1}.` : undefined,
                    onDragEnd: () => "Mediet er placeret.",
                    onDragCancel: () => "Flytning af mediet blev annulleret.",
                  },
                }}
                collisionDetection={closestCorners}
                sensors={sensors}
                onDragEnd={({ active, over }) => {
                  if (saving || !over || active.id === over.id) return;
                  edit((entries) => {
                    const from = entries.findIndex((item) => item.id === active.id);
                    const to = entries.findIndex((item) => item.id === over.id);
                    return from >= 0 && to >= 0 ? arrayMove(entries, from, to) : entries;
                  });
                }}
              >
                <SortableContext items={items} strategy={verticalListSortingStrategy}>
                  <ol className="flex flex-col gap-2" aria-label="Playliste">
                    {items.map((item, index) => {
                      const media = mediaById.get(item.mediaId);
                      if (!media) return null;
                      return (
                        <SortableListRow
                          key={item.id}
                          id={item.id}
                          label={media.name}
                          position={index + 1}
                          disabled={saving}
                          roleDescription="medie, der kan flyttes"
                          className="flex-wrap"
                          actions={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-lg"
                              className="size-11"
                              aria-label={`Fjern ${media.name}`}
                              disabled={saving}
                              onClick={() => edit((entries) => entries.filter((entry) => entry.id !== item.id))}
                            >
                              <Trash2Icon />
                            </Button>
                          }
                        >
                          <MediaThumbnail media={media} className="hidden aspect-video w-16 shrink-0 rounded-md min-[640px]:flex" />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate font-medium">{media.name}</span>
                            <span className="truncate text-xs text-muted-foreground">
                              {media.kind === "image" ? "Billede" : "Video"}
                            </span>
                          </div>
                          {/* Below the name until there is room beside it. */}
                          <div className="order-last flex basis-full gap-2 px-1 pb-1 min-[1280px]:order-none min-[1280px]:basis-auto min-[1280px]:p-0">
                            {media.kind === "image" ? (
                              <Field data-disabled={saving} className="relative w-24 shrink-0">
                                <FieldLabel htmlFor={`playlist-seconds-${item.id}`} className="sr-only">
                                  Visningstid i sekunder for {media.name}
                                </FieldLabel>
                                <Input
                                  id={`playlist-seconds-${item.id}`}
                                  className="h-11"
                                  type="number"
                                  inputMode="numeric"
                                  min={1}
                                  max={3600}
                                  step={1}
                                  placeholder={`${media.seconds} sek.`}
                                  value={item.seconds}
                                  disabled={saving}
                                  onChange={(event) => update(item.id, { seconds: event.target.value })}
                                />
                              </Field>
                            ) : null}
                            <Field data-disabled={saving} className="relative min-w-0 flex-1 min-[1280px]:w-36 min-[1280px]:flex-none">
                              <FieldLabel htmlFor={`playlist-fit-${item.id}`} className="sr-only">
                                Billedformat for {media.name}
                              </FieldLabel>
                              <Select
                                items={fitOptions}
                                value={item.fit}
                                disabled={saving}
                                onValueChange={(value) => value && update(item.id, { fit: value })}
                              >
                                <SelectTrigger id={`playlist-fit-${item.id}`} className="h-11! w-full">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {fitOptions.map((option) => (
                                      <SelectItem key={option.value} value={option.value}>
                                        {option.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>
                          </div>
                        </SortableListRow>
                      );
                    })}
                  </ol>
                </SortableContext>
              </DndContext>
            )}
          </CardContent>
          <CardFooter>
            <div className="ml-auto flex gap-2">
              <Button variant="outline" size="lg" disabled={!dirty || saving || uploading > 0} onClick={() => setDraft(null)}>
                Fortryd
              </Button>
              <Button size="lg" disabled={!dirty || saving || uploading > 0} onClick={() => void save()}>
                {saving ? <Spinner data-icon="inline-start" /> : null}
                Gem playliste
              </Button>
            </div>
          </CardFooter>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Forhåndsvisning</CardTitle>
            <CardDescription>Viser den gemte playliste.</CardDescription>
            <CardAction>
              <Button
                variant="ghost"
                size="icon-lg"
                className="size-11"
                aria-label="Åbn skærmen i en ny fane"
                render={<a href={screenLink(screen.token)} target="_blank" rel="noreferrer" />}
                nativeButton={false}
              >
                <ExternalLinkIcon />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <iframe
              key={screen.token}
              title={`Forhåndsvisning af ${screen.name}`}
              src={`/screen/${screen.token}?preview=1`}
              className={portrait ? "mx-auto aspect-9/16 w-1/2 rounded-md border bg-black" : "aspect-video w-full rounded-md border bg-black"}
            />
          </CardContent>
        </Card>
      </div>

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Tilføj medier</DialogTitle>
            <DialogDescription>
              {overview.media.length === 0
                ? "Upload nye medier. De føjes til slutningen af playlisten."
                : "Upload nye medier, eller tryk på et medie nedenfor. De føjes til slutningen af playlisten."}
            </DialogDescription>
          </DialogHeader>
          <div>
            <MediaUploadButton
              uploading={uploading}
              disabled={saving || freeSlots <= 0}
              onFiles={uploadFiles}
            />
          </div>
          <ul className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto empty:hidden min-[640px]:grid-cols-3">
            {overview.media.map((media) => (
              <li key={media.id}>
                <button
                  type="button"
                  className="flex w-full flex-col overflow-hidden rounded-lg border text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                  disabled={freeSlots <= 0}
                  onClick={() => {
                    add(media.id);
                    toast.success(`${media.name} er tilføjet`);
                  }}
                >
                  <MediaThumbnail media={media} fit="contain" className="aspect-square w-full" />
                  <span className="truncate p-2 text-sm font-medium">{media.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
