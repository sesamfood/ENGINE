"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  ChevronDownIcon,
  CopyIcon,
  EllipsisVerticalIcon,
  FilmIcon,
  LinkIcon,
  ImageIcon,
  ListVideoIcon,
  MonitorIcon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  UnplugIcon,
  UploadIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAccess, usePermission } from "@/components/app-shell";
import { LocationField } from "@/components/location-field";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { compressImage } from "@/lib/compress-image";
import { dateTimeFormatter } from "@/lib/date";
import {
  MAX_SCREEN_IMAGE_BYTES,
  MAX_SCREEN_LONG_SIDE,
  MAX_SCREEN_SHORT_SIDE,
  MAX_SCREEN_VIDEO_BYTES,
  recommendedResolution,
  SCREEN_IMAGE_TYPES,
  SCREEN_ONLINE_WINDOW_MS,
  SCREEN_RESOLUTION_MODES,
  SCREEN_VIDEO_TYPES,
} from "@/lib/screens";
import { uploadToStorage } from "@/lib/upload-to-storage";
import { getUserErrorMessage } from "@/lib/user-errors";
import { cn } from "@/lib/utils";

type Overview = FunctionReturnType<typeof api.screens.overview>;
type Screen = Overview["screens"][number];
type Media = Overview["media"][number];
type Orientation = Screen["orientation"];
type Resolution = Screen["resolution"];

export const orientationLabels: Record<Orientation, string> = {
  landscape: "Liggende",
  portrait: "Stående",
  "landscape-flipped": "Liggende, vendt",
  "portrait-flipped": "Stående, vendt",
};

const resolutionLabels: Record<Resolution, string> = {
  "720p": "720p",
  "1080p": "1080p",
  "2160p": "4K",
};

// What every attached box reported: the modes all of their screens can show.
function displayInfo(displays: Screen["displays"]) {
  if (!displays.length) return null;
  const modes = displays
    .map((display) => display.modes)
    .reduce((common, next) => common.filter((mode) => next.includes(mode)));
  const supported = (Object.keys(SCREEN_RESOLUTION_MODES) as Resolution[]).filter((value) =>
    modes.includes(SCREEN_RESOLUTION_MODES[value]),
  );
  return {
    name: [...new Set(displays.map((display) => display.name).filter(Boolean))].join(", ") || "Skærmen",
    supported,
    recommended: recommendedResolution(modes),
  };
}

function groupByLocation(screens: Screen[]) {
  const groups = new Map<string, { name: string; screens: Screen[] }>();
  for (const screen of screens) {
    const group = groups.get(screen.locationId) ?? { name: screen.locationName, screens: [] };
    group.screens.push(screen);
    groups.set(screen.locationId, group);
  }
  return [...groups.entries()].sort(([, left], [, right]) => left.name.localeCompare(right.name, "da"));
}

// How long the old link keeps working after a new one is made, in milliseconds.
const oldLinkOptions = [
  { value: "0", label: "Stopper med det samme" },
  { value: String(60 * 60 * 1000), label: "1 time mere" },
  { value: String(24 * 60 * 60 * 1000), label: "24 timer mere" },
  { value: String(7 * 24 * 60 * 60 * 1000), label: "7 dage mere" },
];

function formatExpiry(timestamp: number) {
  return dateTimeFormatter("da-DK", { dateStyle: "medium", timeStyle: "short" }).format(timestamp);
}

export function screenLink(token: string) {
  return `${window.location.origin}/screen/${token}`;
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(interval);
  }, [intervalMs]);
  return now;
}

function ScreenStatus({ lastSeenAt, now }: { lastSeenAt: number | null; now: number }) {
  if (lastSeenAt === null) return <Badge variant="outline">Ikke forbundet</Badge>;
  return now - lastSeenAt < SCREEN_ONLINE_WINDOW_MS ? (
    <Badge variant="success">Online</Badge>
  ) : (
    <Badge variant="destructive">Offline</Badge>
  );
}

async function copyLink(token: string) {
  try {
    await navigator.clipboard.writeText(screenLink(token));
    toast.success("Linket er kopieret");
  } catch {
    toast.error("Linket kunne ikke kopieres");
  }
}

function readVideoSize(file: File) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      resolve({ width: video.videoWidth, height: video.videoHeight });
      URL.revokeObjectURL(url);
    };
    video.onerror = () => {
      reject(new Error("Videoen kunne ikke læses"));
      URL.revokeObjectURL(url);
    };
    video.src = url;
  });
}

// Images are scaled down to 1080p in the browser. Videos cannot be, so larger ones are refused.
async function prepareUpload(file: File): Promise<Blob> {
  if (SCREEN_IMAGE_TYPES.includes(file.type)) {
    const image = await compressImage(file, {
      maxWidth: MAX_SCREEN_LONG_SIDE,
      maxHeight: MAX_SCREEN_LONG_SIDE,
      quality: 0.9,
    });
    if (image.size > MAX_SCREEN_IMAGE_BYTES) throw new Error("Billedet må højst fylde 20 MB");
    return image;
  }
  if (SCREEN_VIDEO_TYPES.includes(file.type)) {
    if (file.size > MAX_SCREEN_VIDEO_BYTES) throw new Error("Videoen må højst fylde 200 MB");
    const { width, height } = await readVideoSize(file);
    if (
      Math.max(width, height) > MAX_SCREEN_LONG_SIDE ||
      Math.min(width, height) > MAX_SCREEN_SHORT_SIDE
    ) {
      throw new Error("Videoen må højst være 1080p. Eksportér den som 1080p H.264 MP4");
    }
    return file;
  }
  throw new Error("Brug et billede i JPEG, PNG eller WebP, eller en MP4-video");
}

// Screens and media are shared across locations, so the server only lets managers with
// access to every location in.
export function useScreenAccess() {
  const canManage = usePermission("screens.manage");
  const access = useAccess();
  const kiosk = Boolean(access?.kiosk?.kioskModeEnabled);
  return {
    hidden: !canManage || kiosk,
    allLocations: Boolean(access?.locationScope.all),
    allowed: canManage && !kiosk && Boolean(access?.locationScope.all),
    loading: !access,
  };
}

export function AllLocationsNotice() {
  return (
    <Alert className="max-w-xl">
      <AlertTitle>Kræver adgang til alle lokationer</AlertTitle>
      <AlertDescription>
        Skærme og medier deles af hele organisationen. Du skal have adgang til alle lokationer for at se og
        ændre dem.
      </AlertDescription>
    </Alert>
  );
}

export function ScreenSettings() {
  const screenAccess = useScreenAccess();
  const overview = useQuery(api.screens.overview, screenAccess.allowed ? {} : "skip");
  const now = useNow(30_000);
  const [editing, setEditing] = useState<Id<"screens"> | "new" | null>(null);
  // Just created from its code: only the display settings are left to choose.
  const [created, setCreated] = useState(false);
  const [deleting, setDeleting] = useState<Screen | null>(null);
  const [relinking, setRelinking] = useState<Screen | null>(null);
  const [oldLinkLifetime, setOldLinkLifetime] = useState(oldLinkOptions[2].value);
  const [endingOldLink, setEndingOldLink] = useState<Screen | null>(null);
  const [disconnecting, setDisconnecting] = useState<Screen | null>(null);
  const [pairing, setPairing] = useState<Screen | null>(null);
  const [busy, setBusy] = useState(false);
  const deleteScreen = useMutation(api.screens.deleteScreen);
  const regenerateLink = useMutation(api.screens.regenerateScreenLink);
  const endOldLink = useMutation(api.screens.endOldLink);
  const disconnectDevices = useMutation(api.screens.disconnectDevices);

  if (screenAccess.hidden) return null;
  if (!screenAccess.loading && !screenAccess.allLocations) return <AllLocationsNotice />;
  const editingScreen = overview?.screens.find((screen) => screen.id === editing);

  async function run(action: () => Promise<unknown>, success: string, fallback: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      setDeleting(null);
      setRelinking(null);
      setEndingOldLink(null);
      setDisconnecting(null);
    } catch (error) {
      toast.error(getUserErrorMessage(error, fallback));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center">
            Skærme
            <HelpTooltip
              label="skærme"
              content="Tænd afspilleren, så viser den en kode. Vælg Ny skærm, og indtast koden. En skærm kan også afspilles i en browser via sit link. Skærmen er online, når den har meldt sig inden for de seneste 3 minutter."
            />
          </CardTitle>
          <CardAction>
            <Button
              size="lg"
              className="min-h-11"
              disabled={!overview}
              onClick={() => {
                setCreated(false);
                setEditing("new");
              }}
            >
              <PlusIcon data-icon="inline-start" />
              Ny skærm
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {overview === undefined ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : overview.screens.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MonitorIcon />
                </EmptyMedia>
                <EmptyTitle>Ingen skærme endnu</EmptyTitle>
                <EmptyDescription>
                  Tænd en afspiller, så den viser en kode. Vælg så Ny skærm, og indtast koden.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex flex-col gap-6">
              {groupByLocation(overview.screens).map(([locationId, group]) => (
                <section key={locationId} aria-labelledby={`screens-${locationId}`} className="flex flex-col">
                  <h3 id={`screens-${locationId}`} className="flex items-baseline gap-2 border-b pb-2 font-semibold">
                    {group.name || "Ukendt lokation"}
                    <span className="text-sm font-normal text-muted-foreground">
                      {group.screens.length === 1 ? "1 skærm" : `${group.screens.length} skærme`}
                    </span>
                  </h3>
                  <ul className="flex flex-col divide-y">
                    {group.screens.map((screen) => (
                      <li key={screen.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                        <div className="flex min-w-0 flex-1 basis-full flex-col min-[640px]:basis-0">
                          <span className="truncate font-medium">{screen.name}</span>
                          <span className="truncate text-sm text-muted-foreground">
                            {orientationLabels[screen.orientation]} ·{" "}
                            {resolutionLabels[screen.resolution]} ·{" "}
                            {screen.playlist.length === 1 ? "1 medie" : `${screen.playlist.length} medier`}
                            {screen.deviceCount
                              ? ` · ${screen.deviceCount === 1 ? "1 enhed" : `${screen.deviceCount} enheder`}`
                              : ""}
                          </span>
                          {screen.oldLinkExpiresAt ? (
                            <span className="truncate text-sm text-muted-foreground">
                              Gammelt link virker til {formatExpiry(screen.oldLinkExpiresAt)}
                            </span>
                          ) : null}
                        </div>
                        <ScreenStatus lastSeenAt={screen.lastSeenAt} now={now} />
                        <div className="flex items-center gap-1">
                          <Button
                            variant="outline"
                            size="lg"
                            className="min-h-11"
                            render={<Link href={`/administration/screens/${screen.id}`} />}
                            nativeButton={false}
                          >
                            <ListVideoIcon data-icon="inline-start" />
                            Playliste
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-lg"
                            className="size-11"
                            aria-label={`Kopiér link til ${screen.name}`}
                            onClick={() => void copyLink(screen.token)}
                          >
                            <CopyIcon />
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-lg"
                                  className="size-11"
                                  aria-label={`Flere handlinger for ${screen.name}`}
                                />
                              }
                            >
                              <EllipsisVerticalIcon />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-48">
                              <DropdownMenuGroup>
                                <DropdownMenuItem className="min-h-11" onClick={() => setPairing(screen)}>
                                  <PlugIcon />
                                  Forbind enhed
                                </DropdownMenuItem>
                                <DropdownMenuItem className="min-h-11" onClick={() => {
                                    setCreated(false);
                                    setEditing(screen.id);
                                  }}>
                                  <PencilIcon />
                                  Redigér
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  className="min-h-11"
                                  onClick={() => {
                                    setOldLinkLifetime(oldLinkOptions[2].value);
                                    setRelinking(screen);
                                  }}
                                >
                                  <RefreshCwIcon />
                                  Nyt link
                                </DropdownMenuItem>
                                {screen.deviceCount ? (
                                  <DropdownMenuItem className="min-h-11" onClick={() => setDisconnecting(screen)}>
                                    <UnplugIcon />
                                    Fjern enheder
                                  </DropdownMenuItem>
                                ) : null}
                                {screen.oldLinkExpiresAt ? (
                                  <DropdownMenuItem className="min-h-11" onClick={() => setEndingOldLink(screen)}>
                                    <LinkIcon />
                                    Stop gammelt link
                                  </DropdownMenuItem>
                                ) : null}
                                <DropdownMenuItem
                                  variant="destructive"
                                  className="min-h-11"
                                  onClick={() => setDeleting(screen)}
                                >
                                  <Trash2Icon />
                                  Slet
                                </DropdownMenuItem>
                              </DropdownMenuGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <MediaLibrary media={overview?.media} />

      {editing !== null && overview && (editing === "new" || editingScreen) ? (
        <ScreenDialog
          key={editing}
          screen={editingScreen ?? null}
          created={created}
          onCreated={(screenId) => {
            setCreated(true);
            setEditing(screenId);
          }}
          locations={overview.locations}
          onClose={() => {
            setEditing(null);
            setCreated(false);
          }}
        />
      ) : null}

      {pairing ? <PairDialog screen={pairing} onClose={() => setPairing(null)} /> : null}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && !busy && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Slet skærm?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.name} og dens playliste slettes. Linket holder op med at virke. Medierne bevares.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annullér</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() =>
                deleting &&
                void run(
                  () => deleteScreen({ screenId: deleting.id }),
                  "Skærmen er slettet",
                  "Skærmen kunne ikke slettes. Prøv igen.",
                )
              }
            >
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Slet
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={relinking !== null} onOpenChange={(open) => !open && !busy && setRelinking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Lav nyt link?</AlertDialogTitle>
            <AlertDialogDescription>
              Det nye link til {relinking?.name} bliver kopieret. Skærme på det gamle link holder op med
              at afspille, når det udløber.
              {relinking?.oldLinkExpiresAt
                ? " Det nuværende gamle link stopper med det samme."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field data-disabled={busy}>
            <FieldLabel htmlFor="screen-old-link">Gammelt link</FieldLabel>
            <Select
              items={oldLinkOptions}
              value={oldLinkLifetime}
              onValueChange={(value) => value && setOldLinkLifetime(value)}
              disabled={busy}
            >
              <SelectTrigger id="screen-old-link" className="h-11! w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {oldLinkOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annullér</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={() =>
                relinking &&
                void run(
                  async () => {
                    const lifetime = Number(oldLinkLifetime);
                    const token = await regenerateLink({
                      screenId: relinking.id,
                      oldLinkExpiresAt: lifetime ? Date.now() + lifetime : null,
                    });
                    await copyLink(token);
                  },
                  "Der er lavet et nyt link",
                  "Linket kunne ikke laves. Prøv igen.",
                )
              }
            >
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Lav nyt link
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={disconnecting !== null}
        onOpenChange={(open) => !open && !busy && setDisconnecting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Fjern enheder?</AlertDialogTitle>
            <AlertDialogDescription>
              {disconnecting?.deviceCount === 1
                ? `Enheden holder op med at vise ${disconnecting.name} og viser sin kode igen, så du kan forbinde den til en anden skærm.`
                : `De ${disconnecting?.deviceCount} enheder holder op med at vise ${disconnecting?.name} og viser deres kode igen, så du kan forbinde dem til en anden skærm.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annullér</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() =>
                disconnecting &&
                void run(
                  () => disconnectDevices({ screenId: disconnecting.id }),
                  "Enhederne er fjernet",
                  "Enhederne kunne ikke fjernes. Prøv igen.",
                )
              }
            >
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Fjern
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={endingOldLink !== null}
        onOpenChange={(open) => !open && !busy && setEndingOldLink(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop gammelt link?</AlertDialogTitle>
            <AlertDialogDescription>
              Skærme, der stadig bruger det gamle link til {endingOldLink?.name}, holder op med at
              afspille med det samme.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annullér</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() =>
                endingOldLink &&
                void run(
                  () => endOldLink({ screenId: endingOldLink.id }),
                  "Det gamle link er stoppet",
                  "Linket kunne ikke stoppes. Prøv igen.",
                )
              }
            >
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Stop link
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PairDialog({ screen, onClose }: { screen: Screen; onClose: () => void }) {
  const pair = useMutation(api.screens.pairScreen);
  const [code, setCode] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const result = await pair({ screenId: screen.id, code });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Enheden er forbundet til ${screen.name}`);
      onClose();
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Enheden kunne ikke forbindes. Prøv igen."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form onSubmit={save} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Forbind enhed</DialogTitle>
            <DialogDescription>
              Tænd afspilleren. Den viser en kode på skærmen. Indtast koden for at vise {screen.name} på den.
            </DialogDescription>
          </DialogHeader>
          <Field data-disabled={saving}>
            <FieldLabel htmlFor="pair-code">Kode</FieldLabel>
            <Input
              id="pair-code"
              className="h-11"
              value={code}
              maxLength={12}
              required
              autoFocus
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={saving}
              placeholder="ABC234"
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" disabled={saving} onClick={onClose}>
              Annullér
            </Button>
            <Button type="submit" size="lg" disabled={saving}>
              {saving ? <Spinner data-icon="inline-start" /> : null}
              Forbind
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// A new screen starts from the code on its box, then goes straight to its display settings.
function ScreenDialog({
  screen,
  created,
  locations,
  onCreated,
  onClose,
}: {
  screen: Screen | null;
  created: boolean;
  locations: Overview["locations"];
  onCreated: (screenId: Id<"screens">) => void;
  onClose: () => void;
}) {
  const create = useMutation(api.screens.createScreen);
  const update = useMutation(api.screens.updateScreen);
  const showGuide = useMutation(api.screens.showOrientationGuide);
  const [code, setCode] = useState("");
  const [name, setName] = useState(screen?.name ?? "");
  const [locationId, setLocationId] = useState<string>(
    screen?.locationId ?? (locations.length === 1 ? locations[0].id : ""),
  );
  const [orientation, setOrientation] = useState<Orientation>(screen?.orientation ?? "landscape");
  const [resolution, setResolution] = useState<Resolution>(screen?.resolution ?? "1080p");
  const display = screen ? displayInfo(screen.displays) : null;
  const [saving, setSaving] = useState(false);
  // The screen shows an arrow in the picked orientation until the dialog closes. A screen
  // that was just connected shows it straight away.
  const guide = useRef<Orientation | null>(created ? (screen?.orientation ?? "landscape") : null);
  const screenId = screen?.id;
  useEffect(() => {
    if (!screenId) return;
    const send = (value: Orientation | null) =>
      void showGuide({ screenId, orientation: value }).catch(() => undefined);
    if (guide.current) send(guide.current);
    // The server drops a guide after 2 minutes, so a closed tab cannot leave it behind.
    const interval = window.setInterval(() => guide.current && send(guide.current), 60_000);
    return () => {
      window.clearInterval(interval);
      if (guide.current) send(null);
    };
  }, [screenId, showGuide]);

  function pickOrientation(value: Orientation) {
    setOrientation(value);
    if (!screenId) return;
    guide.current = value;
    void showGuide({ screenId, orientation: value }).catch(() => undefined);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!locationId) {
      toast.error("Vælg en lokation");
      return;
    }
    setSaving(true);
    try {
      const input = { name, locationId: locationId as Id<"locations"> };
      if (screen) {
        await update({ screenId: screen.id, ...input, orientation, resolution });
        toast.success("Skærmen er gemt");
        onClose();
        return;
      }
      const result = await create({ ...input, code });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("Skærmen er forbundet");
      onCreated(result.screenId);
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Skærmen kunne ikke gemmes. Prøv igen."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form onSubmit={save} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{created ? screen?.name : screen ? "Redigér skærm" : "Ny skærm"}</DialogTitle>
            <DialogDescription>
              {created
                ? "Skærmen er forbundet. Vælg retning og opløsning. Ændringerne vises på skærmen, når du gemmer."
                : screen
                  ? "Ændringerne vises på skærmen, når du gemmer."
                  : "Tænd afspilleren. Den viser en kode på skærmen."}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            {!screen ? (
              <Field data-disabled={saving}>
                <FieldLabel htmlFor="screen-code">Kode</FieldLabel>
                <Input
                  id="screen-code"
                  className="h-11"
                  value={code}
                  maxLength={12}
                  required
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  disabled={saving}
                  placeholder="ABC234"
                  onChange={(event) => setCode(event.target.value.toUpperCase())}
                />
              </Field>
            ) : null}
            {created ? null : (
              <>
              <Field data-disabled={saving}>
                <FieldLabel htmlFor="screen-name">Navn</FieldLabel>
                <Input
                  id="screen-name"
                  className="h-11"
                  value={name}
                  maxLength={100}
                  required
                  disabled={saving}
                  placeholder="Fx Ved kassen"
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>
              <Field data-disabled={saving}>
                <FieldLabel htmlFor="screen-location">Lokation</FieldLabel>
                <LocationField
                  id="screen-location"
                  locations={locations}
                  value={locationId}
                  disabled={saving}
                  onValueChange={setLocationId}
                />
              </Field>
              </>
            )}
            {screen ? (
              <>
                <Field data-disabled={saving}>
                  <div className="flex items-center gap-1">
                    <FieldLabel>Retning</FieldLabel>
                    <HelpTooltip
                      label="retning"
                      content="Vælg Stående, hvis skærmen hænger på højkant: indholdet drejes 90° med uret. Vendt drejer det den modsatte vej, så du kan vælge efter, hvordan skærmen er hængt op."
                    />
                  </div>
                  <ToggleGroup
                    variant="outline"
                    className="grid w-full grid-cols-2"
                    value={[orientation]}
                    disabled={saving}
                    onValueChange={(value) => pickOrientation((value[0] as Orientation | undefined) ?? orientation)}
                  >
                    {(Object.keys(orientationLabels) as Orientation[]).map((value) => (
                      <ToggleGroupItem key={value} value={value} className="min-h-11">
                        {orientationLabels[value]}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <FieldDescription>Skærmen viser en pil, når du vælger. Vælg den retning, hvor pilen peger opad.</FieldDescription>
                </Field>
                <Field data-disabled={saving}>
                  <div className="flex items-center gap-1">
                    <FieldLabel>Opløsning</FieldLabel>
                    <HelpTooltip
                      label="opløsning"
                      content="Gælder de færdige afspillere, som skifter skærmen til opløsningen. Kan skærmen ikke vise den, beholder den sin nuværende. 4K kræver en 4K-skærm og gør afspilleren langsommere, og medierne er højst 1080p."
                    />
                  </div>
                  <ToggleGroup
                    variant="outline"
                    className="grid w-full grid-cols-3"
                    value={[resolution]}
                    disabled={saving}
                    onValueChange={(value) => value[0] && setResolution(value[0] as Resolution)}
                  >
                    {(Object.keys(resolutionLabels) as Resolution[]).map((value) => (
                      <ToggleGroupItem
                        key={value}
                        value={value}
                        className="min-h-11"
                        disabled={display?.supported.length ? !display.supported.includes(value) : false}
                      >
                        {resolutionLabels[value]}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  {display?.supported.length ? (
                    <FieldDescription>
                      {display.name} kan vise op til {resolutionLabels[display.supported[display.supported.length - 1]]}.
                      {display.recommended ? ` Anbefalet: ${resolutionLabels[display.recommended]}.` : ""}
                    </FieldDescription>
                  ) : null}
                </Field>
              </>
            ) : null}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" disabled={saving} onClick={onClose}>
              {created ? "Spring over" : "Annullér"}
            </Button>
            <Button type="submit" size="lg" disabled={saving}>
              {saving ? <Spinner data-icon="inline-start" /> : null}
              {screen ? "Gem" : "Forbind"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MediaThumbnail({ media, className }: { media: Pick<Media, "kind" | "url" | "name">; className?: string }) {
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden bg-muted text-muted-foreground", className)}>
      {media.url && media.kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element -- Convex storage URLs
        <img src={media.url} alt="" className="size-full object-cover" loading="lazy" />
      ) : media.url ? (
        <video src={`${media.url}#t=0.1`} className="size-full object-cover" muted preload="metadata" />
      ) : media.kind === "image" ? (
        <ImageIcon aria-hidden="true" />
      ) : (
        <FilmIcon aria-hidden="true" />
      )}
    </div>
  );
}

function MediaLibrary({ media }: { media: Media[] | undefined }) {
  const generateUploadUrl = useMutation(api.screens.generateMediaUploadUrl);
  const addMedia = useMutation(api.screens.addMedia);
  const deleteMedia = useMutation(api.screens.deleteMedia);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [editing, setEditing] = useState<Media | null>(null);
  const [deleting, setDeleting] = useState<Media | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function upload(files: File[]) {
    setUploading(files.length);
    let added = 0;
    for (const file of files) {
      try {
        const blob = await prepareUpload(file);
        const storageId = await uploadToStorage({ uploadUrl: await generateUploadUrl(), file: blob });
        await addMedia({
          storageId,
          name: (file.name.replace(/\.[^.]+$/, "") || file.name).trim().slice(0, 100),
        });
        added += 1;
      } catch (error) {
        toast.error(`${file.name}: ${getUserErrorMessage(error, "Filen kunne ikke uploades")}`);
      }
      setUploading((value) => value - 1);
    }
    if (added) toast.success(added === 1 ? "Mediet er uploadet" : `${added} medier er uploadet`);
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteMedia({ mediaId: deleting.id });
      toast.success("Mediet er slettet");
      setDeleting(null);
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Mediet kunne ikke slettes. Prøv igen."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center">
          Medier
          <HelpTooltip
            label="medier"
            content="Brug billeder i JPEG, PNG eller WebP og videoer i MP4 (H.264) på højst 1080p. Store billeder bliver gjort mindre ved upload. Videoer må højst fylde 200 MB og afspilles uden lyd."
          />
        </CardTitle>
        <CardDescription>
          {media === undefined
            ? "Fælles for alle organisationens skærme."
            : `${media.length === 1 ? "1 medie" : `${media.length} medier`}, fælles for alle organisationens skærme.`}
        </CardDescription>
        <CardAction>
          <div className="flex gap-1">
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              tabIndex={-1}
              multiple
              accept={[...SCREEN_IMAGE_TYPES, ...SCREEN_VIDEO_TYPES].join(",")}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = "";
                if (files.length) void upload(files);
              }}
            />
            <Button
              size="lg"
              variant="outline"
              className="min-h-11"
              disabled={uploading > 0}
              onClick={() => fileInput.current?.click()}
            >
              {uploading > 0 ? <Spinner data-icon="inline-start" /> : <UploadIcon data-icon="inline-start" />}
              {uploading > 0 ? `Uploader (${uploading})` : "Upload"}
            </Button>
            <Button
              variant="ghost"
              size="icon-lg"
              className="size-11"
              aria-expanded={open}
              aria-controls="screen-media-list"
              aria-label={open ? "Skjul medier" : "Vis medier"}
              onClick={() => setOpen((value) => !value)}
            >
              <ChevronDownIcon className={cn("transition-transform", open && "rotate-180")} />
            </Button>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent id="screen-media-list" hidden={!open}>
        {media === undefined ? (
          <div className="grid grid-cols-2 gap-3 min-[640px]:grid-cols-3 min-[1024px]:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="aspect-video w-full" />
            ))}
          </div>
        ) : media.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ImageIcon />
              </EmptyMedia>
              <EmptyTitle>Ingen medier endnu</EmptyTitle>
              <EmptyDescription>Upload billeder og videoer, som skærmene kan vise.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="grid grid-cols-2 gap-3 min-[640px]:grid-cols-3 min-[1024px]:grid-cols-4">
            {media.map((item) => (
              <li key={item.id} className="flex min-w-0 flex-col overflow-hidden rounded-lg border">
                <MediaThumbnail media={item} className="aspect-video w-full" />
                <div className="flex items-center gap-1 p-2">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{item.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {item.kind === "image" ? `Billede · ${item.seconds} sek.` : "Video"}
                      {item.screenCount ? ` · ${item.screenCount === 1 ? "1 skærm" : `${item.screenCount} skærme`}` : ""}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    className="size-11"
                    aria-label={`Redigér ${item.name}`}
                    onClick={() => setEditing(item)}
                  >
                    <PencilIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    className="size-11"
                    aria-label={`Slet ${item.name}`}
                    onClick={() => setDeleting(item)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {editing ? <MediaDialog media={editing} onClose={() => setEditing(null)} /> : null}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && !busy && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Slet medie?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.screenCount
                ? `${deleting.name} fjernes fra ${deleting.screenCount === 1 ? "1 skærms playliste" : `${deleting.screenCount} skærmes playlister`} og slettes.`
                : `${deleting?.name} slettes.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Annullér</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={busy} onClick={() => void confirmDelete()}>
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Slet
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function MediaDialog({ media, onClose }: { media: Media; onClose: () => void }) {
  const update = useMutation(api.screens.updateMedia);
  const [name, setName] = useState(media.name);
  const [seconds, setSeconds] = useState(String(media.seconds));
  const [saving, setSaving] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      await update({ mediaId: media.id, name, seconds: Number(seconds) });
      toast.success("Mediet er gemt");
      onClose();
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Mediet kunne ikke gemmes. Prøv igen."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form onSubmit={save} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Redigér medie</DialogTitle>
          </DialogHeader>
          <MediaThumbnail media={media} className="aspect-video w-full rounded-lg" />
          <FieldGroup>
            <Field data-disabled={saving}>
              <FieldLabel htmlFor="screen-media-name">Navn</FieldLabel>
              <Input
                id="screen-media-name"
                className="h-11"
                value={name}
                maxLength={100}
                required
                disabled={saving}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            {media.kind === "image" ? (
              <Field data-disabled={saving}>
                <div className="flex items-center gap-1">
                  <FieldLabel htmlFor="screen-media-seconds">Visningstid i sekunder</FieldLabel>
                  <HelpTooltip
                    label="visningstid"
                    content="Gælder alle skærme, medmindre playlisten angiver en anden tid."
                  />
                </div>
                <Input
                  id="screen-media-seconds"
                  className="h-11"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={3600}
                  step={1}
                  required
                  value={seconds}
                  disabled={saving}
                  onChange={(event) => setSeconds(event.target.value)}
                />
              </Field>
            ) : null}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" disabled={saving} onClick={onClose}>
              Annullér
            </Button>
            <Button type="submit" size="lg" disabled={saving}>
              {saving ? <Spinner data-icon="inline-start" /> : null}
              Gem
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
