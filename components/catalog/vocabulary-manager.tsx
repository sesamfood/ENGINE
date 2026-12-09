"use client";

import { cn } from "@/lib/utils";
import { getUserErrorMessage } from "@/lib/user-errors";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import {
  Building2Icon,
  Clock3Icon,
  MergeIcon,
  PencilIcon,
  PlusIcon,
  Settings2Icon,
  ShapesIcon,
  Trash2Icon,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import { toast } from "sonner";
import { useDelayedLoading } from "@/components/catalog/use-delayed-loading";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TableSkeleton } from "@/components/page-skeletons";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const LocationOpeningHours = dynamic(() =>
  import("@/components/organization/location-opening-hours").then(
    (module) => module.LocationOpeningHours,
  ),
);
const LocationDetails = dynamic(() =>
  import("@/components/organization/location-details").then(
    (module) => module.LocationDetails,
  ),
);
const LocationCountSetup = dynamic(() =>
  import("@/components/organization/location-count-setup").then(
    (module) => module.LocationCountSetup,
  ),
);

type VocabularyKind = "unit" | "location";
type VocabularyItem = {
  id: string;
  name: string;
  pluralName?: string;
  inUse: boolean;
  isStandard?: boolean;
};
type Unit = FunctionReturnType<typeof api.catalog.listUnits>[number];
type Location = FunctionReturnType<typeof api.locations.listLocations>[number];

const vocabularyKinds = {
  unit: {
    singular: "enhed",
    plural: "Enheder",
    definite: "Enheden",
    deleteNoun: " enheder",
    description:
      "Vedligehold de enheder, der kan bruges i alle produktformularer.",
    emptyDescription:
      "Tilføj en her, eller opret den direkte i en produktformular.",
  },
  location: {
    singular: "lokation",
    plural: "Lokationer",
    definite: "Lokationen",
    deleteNoun: " lokationer",
    description:
      "Vedligehold de lokationer, der kan bruges i Transfer og Count.",
    emptyDescription:
      "Tilføj den første lokation for at kunne oprette transfers.",
  },
};

export function VocabularyManager({ kind }: { kind: VocabularyKind }) {
  return kind === "unit" ? <UnitManager /> : <LocationManager />;
}

function UnitManager() {
  const items = useQuery(api.catalog.listUnits);
  const create = useMutation(api.catalog.createUnit);
  const rename = useMutation(api.catalog.renameUnit);
  const remove = useMutation(api.catalog.deleteUnit);
  const mergeUnits = useMutation(api.catalog.mergeUnits);
  const [pendingMerge, setPendingMerge] = useState<Unit | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState<Id<"units"> | null>(null);
  const [mergeError, setMergeError] = useState("");
  const [isMerging, setIsMerging] = useState(false);
  const mergeOptions = (items ?? [])
    .filter((item) => item.id !== pendingMerge?.id)
    .map((item) => ({ value: item.id, label: item.name }));
  function openMerge(item: Unit) {
    setPendingMerge(item);
    setMergeTargetId(null);
    setMergeError("");
  }

  async function merge() {
    if (!pendingMerge || !mergeTargetId) return;
    const target = items?.find((item) => item.id === mergeTargetId);
    setIsMerging(true);
    setMergeError("");
    try {
      await mergeUnits({
        sourceUnitId: pendingMerge.id,
        targetUnitId: mergeTargetId,
      });
      toast.success(
        `Enheden er sammenlagt med ${target?.name ?? "den valgte enhed"}`,
      );
      setPendingMerge(null);
    } catch (caught) {
      setMergeError(getUserErrorMessage(caught, "Indstillingen kunne ikke gemmes. Prøv igen."));
    } finally {
      setIsMerging(false);
    }
  }

  return (
    <>
      <VocabularyList
        kind="unit"
        items={items}
        onCreate={(name, pluralName) => create({ name, pluralName })}
        onRename={(item, name, pluralName) =>
          rename({ unitId: item.id, name, pluralName })
        }
        onRemove={(item) => remove({ unitId: item.id })}
        renderActions={(item) => (
          <>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    aria-label={`Sammenlæg ${item.name} med en anden enhed`}
                    disabled={item.isStandard || (items?.length ?? 0) < 2}
                    onClick={() => openMerge(item)}
                  />
                }
              >
                <MergeIcon />
              </TooltipTrigger>
              <TooltipContent>Sammenlæg</TooltipContent>
            </Tooltip>
          </>
        )}
      />
      <Dialog
        open={Boolean(pendingMerge)}
        onOpenChange={(open) => {
          if (!open && !isMerging) setPendingMerge(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sammenlæg enheder</DialogTitle>
            <DialogDescription>
              Vælg den enhed, som {pendingMerge?.name} skal samles med.
              Produkter og aktive opsætninger flyttes, og {pendingMerge?.name}{" "}
              fjernes. Historiske registreringer ændres ikke.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={Boolean(mergeError)}>
              <FieldLabel htmlFor="unit-merge-target">
                Behold denne enhed
              </FieldLabel>
              <Select
                items={mergeOptions}
                value={mergeTargetId}
                onValueChange={(value) => {
                  setMergeTargetId(
                    items?.find((item) => item.id === value)?.id ?? null,
                  );
                  setMergeError("");
                }}
              >
                <SelectTrigger
                  id="unit-merge-target"
                  className="w-full"
                  aria-invalid={Boolean(mergeError)}
                >
                  <SelectValue placeholder="Vælg enhed" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {mergeOptions.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldError>{mergeError}</FieldError>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={isMerging}
              onClick={() => setPendingMerge(null)}
            >
              Annullér
            </Button>
            <Button
              variant="destructive"
              disabled={!mergeTargetId || isMerging}
              onClick={merge}
            >
              {isMerging ? <Spinner data-icon="inline-start" /> : null}
              Sammenlæg enheder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function LocationManager() {
  const items = useQuery(api.locations.listLocations);
  const create = useMutation(api.locations.createLocation);
  const rename = useMutation(api.locations.renameLocation);
  const remove = useMutation(api.locations.deleteLocation);
  const [openingHoursLocation, setOpeningHoursLocation] =
    useState<Location | null>(null);
  const [detailsLocation, setDetailsLocation] = useState<Location | null>(null);
  const [countSetupLocation, setCountSetupLocation] = useState<Location | null>(
    null,
  );
  return (
    <>
      <VocabularyList
        kind="location"
        items={items}
        onCreate={(name) => create({ name })}
        onRename={(item, name) => rename({ locationId: item.id, name })}
        onRemove={(item) => remove({ locationId: item.id })}
        renderActions={(item) => (
          <>
            <Button variant="outline" size="lg" className="min-h-11" aria-label={`Redigér stamdata for ${item.name}`} onClick={() => setDetailsLocation(item)}>
              <Building2Icon data-icon="inline-start" />
              Stamdata
            </Button>
            <Button variant="outline" size="lg" className="min-h-11" aria-label={`Redigér åbningstider for ${item.name}`} onClick={() => setOpeningHoursLocation(item)}>
              <Clock3Icon data-icon="inline-start" />
              Åbningstider
            </Button>
            <Button variant="outline" size="lg" className="min-h-11" aria-label={`Produkter og områder for ${item.name}`} onClick={() => setCountSetupLocation(item)}>
              <Settings2Icon data-icon="inline-start" />
              Produkter og områder
            </Button>
          </>
        )}
      />
      {openingHoursLocation ? (
        <LocationOpeningHours
          locationId={openingHoursLocation.id}
          locationName={openingHoursLocation.name}
          open
          onOpenChange={(open) => {
            if (!open) setOpeningHoursLocation(null);
          }}
        />
      ) : null}

      {detailsLocation ? (
        <LocationDetails
          locationId={detailsLocation.id}
          locationName={detailsLocation.name}
          open
          onOpenChange={(open) => {
            if (!open) setDetailsLocation(null);
          }}
        />
      ) : null}

      {countSetupLocation ? (
        <LocationCountSetup
          locationId={countSetupLocation.id}
          locationName={countSetupLocation.name}
          open
          onOpenChange={(open) => {
            if (!open) setCountSetupLocation(null);
          }}
        />
      ) : null}
    </>
  );
}

function VocabularyList<Item extends VocabularyItem>({
  kind,
  items,
  onCreate,
  onRename,
  onRemove,
  renderActions,
}: {
  kind: VocabularyKind;
  items: Item[] | undefined;
  onCreate: (name: string, pluralName: string) => Promise<unknown>;
  onRename: (item: Item, name: string, pluralName: string) => Promise<unknown>;
  onRemove: (item: Item) => Promise<unknown>;
  renderActions: (item: Item) => ReactNode;
}) {
  const config = vocabularyKinds[kind];
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Item | null>(null);
  const [name, setName] = useState("");
  const [pluralName, setPluralName] = useState("");
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const showSkeleton = useDelayedLoading(items === undefined);

  function openEditor(item: Item | "new") {
    setEditing(item);
    setName(item === "new" ? "" : item.name);
    setPluralName(item === "new" ? "" : (item.pluralName ?? ""));
    setError("");
  }

  async function save() {
    if (!name.trim()) {
      setError(`Indtast et navn til ${config.singular}`);
      return;
    }
    setIsSaving(true);
    setError("");
    try {
      if (editing === "new") {
        await onCreate(name, pluralName);
      } else if (editing) {
        await onRename(editing, name, pluralName);
      }
      toast.success(`${config.definite} er gemt`);
      setEditing(null);
    } catch (caught) {
      setError(getUserErrorMessage(caught, "Indstillingen kunne ikke gemmes. Prøv igen."));
    } finally {
      setIsSaving(false);
    }
  }

  async function remove() {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      await onRemove(pendingDelete);
      toast.success(`${config.definite} er fjernet`);
      setPendingDelete(null);
    } catch (caught) {
      toast.error(getUserErrorMessage(caught, "Indstillingen kunne ikke gemmes. Prøv igen."));
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="text-2xl font-semibold tracking-tight">
            {config.plural}
          </h2>
          <p className="text-sm leading-6 text-muted-foreground">
            {config.description}
          </p>
        </div>
        <Button
          size="lg"
          appearance="standard"
          className="min-h-11"
          onClick={() => openEditor("new")}
        >
          <PlusIcon data-icon="inline-start" />
          Ny {config.singular}
        </Button>
      </div>

      {showSkeleton ? (
        <TableSkeleton rows={4} />
      ) : null}

      {items?.length === 0 ? (
        <Empty appearance="outlined" className="min-h-72">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShapesIcon />
            </EmptyMedia>
            <EmptyTitle>
              Ingen {config.plural.toLocaleLowerCase("da")} endnu
            </EmptyTitle>
            <EmptyDescription>{config.emptyDescription}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button appearance="standard" className="min-h-11" onClick={() => openEditor("new")}>
              <PlusIcon data-icon="inline-start" />
              Ny {config.singular}
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}

      {items && items.length > 0 ? (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader className={cn(kind === "location" && "hidden lg:table-header-group")}>
              <TableRow>
                <TableHead>Navn</TableHead>
                <TableHead className={cn("text-right", kind === "location" ? "w-2/3" : "w-48")}>Handlinger</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id} className={cn(kind === "location" && "flex flex-col lg:table-row")}>
                  <TableCell appearance="label">
                    <span className="flex items-center gap-2">
                      {item.name}
                      {item.pluralName ? (
                        <span className="font-normal text-muted-foreground">
                          {item.pluralName}
                        </span>
                      ) : null}
                      {item.isStandard ? (
                        <Badge variant="secondary">Standard</Badge>
                      ) : null}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className={cn("flex gap-2", kind === "location" ? "flex-wrap lg:justify-end" : "justify-end")}>
                      {renderActions(item)}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-lg"
                              aria-label={`Omdøb ${item.name}`}
                              disabled={item.isStandard}
                              onClick={() => openEditor(item)}
                            />
                          }
                        >
                          <PencilIcon />
                        </TooltipTrigger>
                        <TooltipContent>Omdøb</TooltipContent>
                      </Tooltip>
                      {kind === "location" && item.inUse ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span
                                className="inline-flex"
                                tabIndex={0}
                                aria-label={`Hvorfor ${item.name} ikke kan fjernes`}
                              />
                            }
                          >
                            <Button
                              variant="ghost"
                              size="icon-lg"
                              aria-label={`Fjern ${item.name}`}
                              disabled
                            >
                              <Trash2Icon />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            Lokationen er i brug og kan derfor ikke fjernes.
                          </TooltipContent>
                        </Tooltip>
                      ) : (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-lg"
                                aria-label={`Fjern ${item.name}`}
                                disabled={item.inUse || item.isStandard}
                                onClick={() => setPendingDelete(item)}
                              />
                            }
                          >
                            <Trash2Icon />
                          </TooltipTrigger>
                          <TooltipContent>Fjern</TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open && !isSaving) setEditing(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing === "new"
                ? `Ny ${config.singular}`
                : `Omdøb ${config.singular}`}
            </DialogTitle>
            <DialogDescription>
              Navnet deles på tværs af den aktive organisation.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={`${kind}-name`}>Navn</FieldLabel>
              <Input
                id={`${kind}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void save();
                  }
                }}
                aria-invalid={Boolean(error)}
              />
              <FieldError>{error}</FieldError>
            </Field>
            {kind === "unit" ? (
              <Field>
                <FieldLabel htmlFor="unit-plural-name">
                  Navn i flertal (valgfrit)
                </FieldLabel>
                <Input
                  id="unit-plural-name"
                  value={pluralName}
                  placeholder={name.trim() || undefined}
                  onChange={(event) => setPluralName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void save();
                    }
                  }}
                />
                <FieldDescription>
                  Bruges ved alle antal undtagen 1, fx 2 kasser.
                </FieldDescription>
              </Field>
            ) : null}
          </FieldGroup>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={isSaving}
              onClick={() => setEditing(null)}
            >
              Annullér
            </Button>
            <Button disabled={isSaving} onClick={save}>
              {isSaving ? <Spinner data-icon="inline-start" /> : null}
              Gem
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Fjern {config.singular}?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.name} fjernes permanent. Kun
              {config.deleteNoun}, der ikke er i brug, kan fjernes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>
              Annullér
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isDeleting}
              onClick={remove}
            >
              {isDeleting ? <Spinner data-icon="inline-start" /> : null}
              Fjern
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
