"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { EllipsisVerticalIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { FamilyTitle } from "@/components/family/brand";
import { ConfirmDialog } from "@/components/family/confirm-button";
import { LocationChoice } from "@/components/family/location-choice";
import { PageSpinner } from "@/components/family/family-shell";
import { OptionSelect } from "@/components/family/option-select";
import { useSave } from "@/components/family/use-save";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { countText } from "@/lib/family/format";

type Overview = FunctionReturnType<typeof api.family.content.listPrograms>;
type Program = Overview["programs"][number];
type Editing =
  | { kind: "edit"; program: Program }
  | { kind: "create"; template: boolean; from?: Program };

const EMPTY = "empty";
const STANDARD = "standard";

export function FamilyPrograms() {
  const router = useRouter();
  const data = useQuery(api.family.content.listPrograms);
  const createFromTemplate = useMutation(api.family.content.createFromTemplate);
  const remove = useMutation(api.family.content.removeProgram);
  const { pending, run } = useSave();
  const [editing, setEditing] = useState<Editing>();
  const [removing, setRemoving] = useState<Program>();
  if (!data) return <PageSpinner />;
  const { programs, locations, canEdit } = data;
  const plans = programs.filter((program) => !program.template);
  const templates = programs.filter((program) => program.template);
  const locationNames = new Map(locations.map(({ id, name }) => [id, name]));

  const card = (program: Program) => (
    <li
      key={program.id}
      className="flex min-w-0 flex-col rounded-xl bg-card ring-1 ring-foreground/10"
    >
      <div className="flex flex-1 items-start gap-1 p-2">
        <Link
          href={`/program/${program.id}`}
          className="flex min-w-0 flex-1 flex-col gap-1 self-stretch rounded-lg p-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
        >
          <span className="text-lg leading-tight font-semibold wrap-break-word">
            {program.name}
          </span>
          {program.template ? null : (
            <span className="wrap-break-word">
              {program.locationIds
                ? program.locationIds.map((id) => locationNames.get(id)).join(", ") ||
                  "Ingen lokationer"
                : "Alle lokationer"}
            </span>
          )}
          <span className="text-sm text-muted-foreground">
            {[
              countText(program.stages, "modul", "moduler"),
              countText(program.modules, "lektion", "lektioner"),
              program.employees && countText(program.employees, "medarbejder", "medarbejdere"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </Link>
        {canEdit ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon" aria-label={`Handlinger for ${program.name}`} />
              }
            >
              <EllipsisVerticalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  className="min-h-11"
                  onClick={() => setEditing({ kind: "edit", program })}
                >
                  {program.template ? "Omdøb" : "Navn og lokationer"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="min-h-11"
                  onClick={() =>
                    setEditing({ kind: "create", template: program.template, from: program })
                  }
                >
                  Duplikér
                </DropdownMenuItem>
                {program.template ? null : (
                  <DropdownMenuItem
                    className="min-h-11"
                    onClick={() => setEditing({ kind: "create", template: true, from: program })}
                  >
                    Gem som skabelon
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem
                  className="min-h-11"
                  variant="destructive"
                  onClick={() => {
                    if (program.employees) {
                      toast.error(
                        `${countText(program.employees, "medarbejder", "medarbejdere")} er på planen. Vælg en anden plan til dem under Medarbejdere, før du sletter den.`,
                      );
                    } else setRemoving(program);
                  }}
                >
                  {program.template ? "Slet skabelon" : "Slet plan"}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {canEdit && program.template ? (
        <div className="p-4 pt-0">
          <Button
            type="button"
            variant="outline"
            className="w-full"
            aria-label={`Lav en plan ud fra ${program.name}`}
            onClick={() => setEditing({ kind: "create", template: false, from: program })}
          >
            Brug skabelon
          </Button>
        </div>
      ) : null}
    </li>
  );

  return (
    <>
      <FamilyTitle
        actions={
          canEdit && programs.length ? (
            <Button
              type="button"
              size="lg"
              onClick={() => setEditing({ kind: "create", template: false })}
            >
              <PlusIcon data-icon="inline-start" />
              Ny plan
            </Button>
          ) : null
        }
      >
        Onboardingplaner
      </FamilyTitle>
      {canEdit ? null : (
        <p>Kun brugere med adgang til alle lokationer kan ændre planer og skabeloner.</p>
      )}
      {programs.length ? (
        <>
          <Group
            title="Planer"
            text="Lav en plan til hver type medarbejder eller lokation. Du vælger planen, når du inviterer en medarbejder."
            empty="Der er ingen planer endnu."
          >
            {plans.map(card)}
          </Group>
          <Group
            title="Skabeloner"
            text="En ny plan kan starte som en kopi af en skabelon. Medarbejderne ser ikke skabelonerne."
            empty="Der er ingen skabeloner endnu."
            action={
              canEdit ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditing({ kind: "create", template: true })}
                >
                  <PlusIcon data-icon="inline-start" />
                  Ny skabelon
                </Button>
              ) : null
            }
          >
            {templates.map(card)}
          </Group>
        </>
      ) : (
        <section className="flex flex-col items-start gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:p-6">
          <h2 className="text-xl font-semibold">Kom i gang</h2>
          <p className="max-w-2xl">
            Skabelonen har Introduction Day, syv vagter og samtaler efter 30, 60 og 90 dage. Lektioner
            om Food safety, maskiner og opskrifter er kladder, så du kan rette dem til jeres egne
            regler, før de bliver udgivet.
          </p>
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="lg"
                disabled={pending}
                onClick={() =>
                  void run(
                    async () => router.push(`/program/${await createFromTemplate({})}`),
                    {
                      success: "Planen er oprettet",
                      failure: "Planen kunne ikke oprettes. Prøv igen.",
                    },
                  )
                }
              >
                {pending ? <Spinner data-icon="inline-start" /> : null}
                Opret fra skabelon
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                disabled={pending}
                onClick={() => setEditing({ kind: "create", template: false })}
              >
                Start med en tom plan
              </Button>
            </div>
          ) : null}
        </section>
      )}
      {editing ? (
        <ProgramDialog
          editing={editing}
          programs={programs}
          locations={locations}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          open
          onClose={() => setRemoving(undefined)}
          title={`Vil du slette ${removing.name}?`}
          description={
            removing.template
              ? "Planer, der er lavet ud fra skabelonen, og lektionerne bliver ikke slettet."
              : "Modulerne bliver slettet. Lektionerne bliver ikke slettet og kan bruges i andre planer."
          }
          confirm={removing.template ? "Slet skabelon" : "Slet plan"}
          onConfirm={() =>
            run(() => remove({ programId: removing.id }), {
              success: `${removing.name} er slettet`,
              failure: `${removing.name} kunne ikke slettes. Prøv igen.`,
            })
          }
        />
      ) : null}
    </>
  );
}

function Group({
  title,
  text,
  empty,
  action,
  children,
}: {
  title: string;
  text: string;
  empty: string;
  action?: ReactNode;
  children: ReactNode[];
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 className="text-xl font-semibold">{title}</h2>
          <p className="text-muted-foreground">{text}</p>
        </div>
        {action}
      </div>
      {children.length ? (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{children}</ul>
      ) : (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          {empty}
        </p>
      )}
    </section>
  );
}

function ProgramDialog({
  editing,
  programs,
  locations,
  onClose,
}: {
  editing: Editing;
  programs: Program[];
  locations: Overview["locations"];
  onClose: () => void;
}) {
  const router = useRouter();
  const create = useMutation(api.family.content.createProgram);
  const update = useMutation(api.family.content.updateProgram);
  const { pending, run } = useSave();
  const current = editing.kind === "edit" ? editing.program : undefined;
  const from = editing.kind === "create" ? editing.from : undefined;
  const template = editing.kind === "create" ? editing.template : editing.program.template;
  const [name, setName] = useState(
    current?.name ?? (from && from.template === template ? `${from.name.slice(0, 73)} (kopi)` : (from?.name ?? "")),
  );
  const [locationIds, setLocationIds] = useState<Id<"locations">[] | null>(
    current?.locationIds ?? from?.locationIds ?? null,
  );
  const [source, setSource] = useState<string>(
    from?.id ?? (template ? undefined : programs.find((program) => program.template)?.id) ?? EMPTY,
  );
  const sources = [
    { value: EMPTY, label: template ? "Tom skabelon" : "Tom plan" },
    ...programs
      .toSorted((a, b) => Number(b.template) - Number(a.template))
      .map((program) => ({
        value: program.id as string,
        label: `${program.template ? "Skabelon" : "Plan"}: ${program.name}`,
      })),
    { value: STANDARD, label: "SESAM FAMILYs standardskabelon" },
  ];
  const what = template ? "skabelon" : "plan";
  const invalid = !name.trim() || (!template && locationIds?.length === 0);

  async function submit() {
    if (invalid) return;
    if (current) {
      const done = await run(() => update({ programId: current.id, name, locationIds }), {
        success: "Ændringerne er gemt",
        failure: "Ændringerne kunne ikke gemmes. Prøv igen.",
      });
      if (done) onClose();
      return;
    }
    await run(
      async () => {
        const id = await create({
          name,
          template,
          locationIds,
          source:
            source === EMPTY
              ? null
              : source === STANDARD
                ? STANDARD
                : (source as Id<"familyPrograms">),
        });
        router.push(`/program/${id}`);
        onClose();
      },
      {
        success: template ? "Skabelonen er oprettet" : "Planen er oprettet",
        failure: `${template ? "Skabelonen" : "Planen"} kunne ikke oprettes. Prøv igen.`,
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-(--spacing-dialog-dynamic) overflow-y-auto">
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {current ? (template ? "Omdøb skabelon" : "Navn og lokationer") : `Ny ${what}`}
            </DialogTitle>
            <DialogDescription>
              {current
                ? template
                  ? "Navnet vises, når du laver en ny plan."
                  : "Medarbejdere, der allerede er på planen, bliver på den."
                : "Du kan ændre moduler og lektioner på næste side."}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="program-name">Navn</FieldLabel>
              <Input
                id="program-name"
                value={name}
                maxLength={80}
                placeholder="For eksempel Barista"
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            {current ? null : (
              <Field>
                <FieldLabel htmlFor="program-source">Start fra</FieldLabel>
                <OptionSelect
                  id="program-source"
                  options={sources}
                  value={source}
                  onChange={setSource}
                />
                <FieldDescription>
                  Modulerne bliver kopieret. Lektionerne er fælles, så en rettelse i en lektion gælder
                  alle planer, der bruger den.
                </FieldDescription>
              </Field>
            )}
            {template ? null : (
              <LocationChoice
                id="program"
                legend="Hvor kan planen bruges?"
                locations={locations}
                value={locationIds}
                onChange={setLocationIds}
              />
            )}
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" size="lg" disabled={pending || invalid}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {current ? "Gem" : `Opret ${what}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
