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
import { ArrowLeftIcon, EllipsisVerticalIcon, EyeIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AppBottomBar } from "@/components/app-bottom-bar";
import { AddByTitle } from "@/components/mind/add-by-title";
import { MindPanel, MindTitle } from "@/components/mind/brand";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { useLeaveGuard } from "@/components/mind/content-editor";
import { LinkButton } from "@/components/mind/link-button";
import { PageSpinner, Redirect } from "@/components/mind/mind-shell";
import { moduleEditHref } from "@/components/mind/module-editor";
import { ModuleText } from "@/components/mind/module-text";
import { useSave } from "@/components/mind/use-save";
import {
  SortableListRow,
  sortableListInstructions,
} from "@/components/organization/sortable-list-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import { countText, minutesText } from "@/lib/mind/format";
import { getUserErrorMessage } from "@/lib/user-errors";

type Course = NonNullable<FunctionReturnType<typeof api.mind.courses.getForEdit>>;
type LessonId = Course["lessons"][number]["id"];

export function MindCourseEditor({ courseId }: { courseId: string }) {
  const course = useQuery(api.mind.courses.getForEdit, { courseId });
  if (course === undefined) return <PageSpinner />;
  if (course === null) return <Redirect to="/mind/courses" />;
  return <Editor course={course} />;
}

function Editor({ course }: { course: Course }) {
  const save = useMutation(api.mind.courses.save);
  const remove = useMutation(api.mind.courses.remove);
  const { pending, run } = useSave();
  const [title, setTitle] = useState(course.title);
  const [summary, setSummary] = useState(course.summary);
  const [everyone, setEveryone] = useState(course.locationIds === null);
  const [locationIds, setLocationIds] = useState(course.locationIds ?? []);
  const [dirty, setDirty] = useState(false);
  const leaving = useLeaveGuard(dirty, "kurset");

  const published = course.status === "published";
  const ready = course.lessons.some((lesson) => lesson.blocks > 0);
  const titleProblem = title.trim() ? null : "Skriv en titel";
  const locationProblem =
    everyone || locationIds.length ? null : "Vælg mindst én lokation, eller vælg alle";
  const invalid = Boolean(titleProblem || locationProblem);
  function change<T>(set: (value: T) => void) {
    return (value: T) => {
      setDirty(true);
      set(value);
    };
  }

  async function submit(status: Course["status"], success: string) {
    const done = await run(
      () =>
        save({
          courseId: course.id,
          title,
          summary,
          locationIds: everyone ? null : locationIds,
          status,
        }),
      { success, failure: "Kurset kunne ikke gemmes. Prøv igen." },
    );
    if (done) setDirty(false);
  }

  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <LinkButton href="/mind/courses" variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          Kurser
        </LinkButton>
        <div className="flex w-full flex-col items-start gap-3">
          <div className="w-full">
            <MindTitle
              actions={
                <LinkButton href={`/mind/courses/${course.id}`} size="lg" variant="outline">
                  <EyeIcon data-icon="inline-start" />
                  Se som medarbejder
                </LinkButton>
              }
            >
              {title.trim() || "Nyt kursus"}
            </MindTitle>
          </div>
          {published ? (
            <Badge variant="success">Udgivet</Badge>
          ) : (
            <Badge variant="paused">Kladde</Badge>
          )}
        </div>
      </div>

      <div className="grid items-start gap-6 pb-(--spacing-safe-bottom-bar) xl:grid-cols-(--grid-cols-inspection-wide)">
        <Lessons course={course} />

        <MindPanel title="Om kurset">
          <FieldGroup>
            <Field data-invalid={Boolean(titleProblem)}>
              <FieldLabel htmlFor="course-title">Titel</FieldLabel>
              <Input
                id="course-title"
                value={title}
                maxLength={100}
                aria-invalid={Boolean(titleProblem)}
                onChange={(event) => change(setTitle)(event.target.value)}
              />
              <FieldError>{titleProblem}</FieldError>
            </Field>
            <Field>
              <FieldLabel htmlFor="course-summary">Kort beskrivelse (valgfri)</FieldLabel>
              <Textarea
                id="course-summary"
                rows={3}
                value={summary}
                maxLength={300}
                onChange={(event) => change(setSummary)(event.target.value)}
              />
            </Field>
            <FieldSet>
              <FieldLegend>Hvem kan tage kurset?</FieldLegend>
              <Field orientation="horizontal" className="min-h-11">
                <Switch
                  id="course-everyone"
                  checked={everyone}
                  onCheckedChange={change(setEveryone)}
                />
                <FieldLabel htmlFor="course-everyone">Alle lokationer</FieldLabel>
              </Field>
              {everyone ? null : (
                <div className="grid gap-1 sm:grid-cols-2 xl:grid-cols-1">
                  {course.locations.map((location) => (
                    <Field key={location.id} orientation="horizontal" className="min-h-11">
                      <Checkbox
                        id={`course-location-${location.id}`}
                        checked={locationIds.includes(location.id)}
                        onCheckedChange={(checked) =>
                          change(setLocationIds)(
                            checked
                              ? [...locationIds, location.id]
                              : locationIds.filter((id) => id !== location.id),
                          )
                        }
                      />
                      <FieldLabel
                        htmlFor={`course-location-${location.id}`}
                        appearance="regular"
                      >
                        {location.name}
                      </FieldLabel>
                    </Field>
                  ))}
                </div>
              )}
              <FieldError>{locationProblem}</FieldError>
            </FieldSet>
          </FieldGroup>
        </MindPanel>

        <div className="flex flex-wrap gap-2 xl:col-span-2">
          {published ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending || invalid}
              onClick={() => void submit("draft", "Kurset er gjort til kladde")}
            >
              Gør til kladde
            </Button>
          ) : null}
          <ConfirmButton
            disabled={pending}
            title="Vil du slette kurset?"
            description={
              course.lessons.length
                ? `${countText(course.lessons.length, "lektion", "lektioner")} bliver også slettet. Tidligere godkendelser er stadig gemt.`
                : "Kurset har ingen lektioner."
            }
            confirm="Slet kursus"
            onConfirm={() =>
              run(() => remove({ courseId: course.id }), {
                success: "Kurset er slettet",
                failure: "Kurset kunne ikke slettes. Prøv igen.",
              })
            }
          >
            Slet kursus
          </ConfirmButton>
        </div>
      </div>

      <AppBottomBar>
        <div className="mx-auto flex w-full max-w-page flex-wrap items-center justify-end gap-2 sm:px-4 lg:px-8">
          <p role="status" className="mr-auto text-sm text-muted-foreground">
            {dirty
              ? "Du har ændringer, der ikke er gemt"
              : published
                ? ""
                : ready
                  ? "Lektioner med indhold bliver udgivet sammen med kurset"
                  : "Lav mindst én lektion med indhold for at udgive"}
          </p>
          <Button
            type="button"
            size="lg"
            variant={published ? "default" : "outline"}
            disabled={pending || !dirty || invalid}
            onClick={() =>
              void submit(course.status, published ? "Ændringerne er gemt" : "Kladden er gemt")
            }
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {published ? "Gem ændringer" : "Gem kladde"}
          </Button>
          {published ? null : (
            <Button
              type="button"
              size="lg"
              disabled={pending || invalid || !ready}
              onClick={() => void submit("published", "Kurset er udgivet")}
            >
              Udgiv kursus
            </Button>
          )}
        </div>
      </AppBottomBar>
      {leaving}
    </>
  );
}

/** Changes here are saved right away, unlike the fields about the course. */
function Lessons({ course }: { course: Course }) {
  const addLesson = useMutation(api.mind.courses.addLesson);
  const duplicate = useMutation(api.mind.content.duplicateModule);
  const setStatus = useMutation(api.mind.content.setModuleStatus);
  const reorderLessons = useMutation(api.mind.courses.reorderLessons).withOptimisticUpdate(
    (store, args) => {
      const key = { courseId: course.id };
      const current = store.getQuery(api.mind.courses.getForEdit, key);
      if (!current) return;
      const byId = new Map(current.lessons.map((lesson) => [lesson.id, lesson]));
      store.setQuery(api.mind.courses.getForEdit, key, {
        ...current,
        lessons: args.lessonIds.flatMap((id) => byId.get(id) ?? []),
      });
    },
  );
  const { pending, run } = useSave();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const { lessons } = course;
  const ids = lessons.map((lesson) => lesson.id);
  const minutes = lessons.reduce((sum, lesson) => sum + lesson.minutes, 0);
  const drafts = lessons.filter((lesson) => lesson.status === "draft").length;

  function move(from: number, to: number) {
    reorderLessons({ courseId: course.id, lessonIds: arrayMove(ids, from, to) }).catch(
      (error: unknown) =>
        toast.error(getUserErrorMessage(error, "Rækkefølgen kunne ikke gemmes. Prøv igen.")),
    );
  }

  return (
    <MindPanel title="Lektioner">
      <p className="text-sm text-muted-foreground">
        {lessons.length
          ? [countText(lessons.length, "lektion", "lektioner"), minutesText(minutes)].join(" · ")
          : "Skriv titlen på den første lektion. Åbn den bagefter for at lægge tekst, billeder, video og quiz i."}
        {drafts && course.status === "published"
          ? `. ${countText(drafts, "lektion er en kladde", "lektioner er kladder")}, som medarbejderne ikke kan se endnu.`
          : null}
      </p>
      <DndContext
        id="mind-course"
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{ screenReaderInstructions: sortableListInstructions }}
        onDragEnd={({ active, over }) => {
          if (!over || active.id === over.id) return;
          move(ids.indexOf(active.id as LessonId), ids.indexOf(over.id as LessonId));
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol className="flex flex-col gap-2">
            {lessons.map((lesson, index) => {
              const published = lesson.status === "published";
              const href = moduleEditHref(lesson.id, course.id);
              return (
                <SortableListRow
                  key={lesson.id}
                  id={lesson.id}
                  label={lesson.title}
                  position={index + 1}
                  roleDescription="lektion, der kan flyttes"
                  actions={
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Handlinger for ${lesson.title}`}
                          />
                        }
                      >
                        <EllipsisVerticalIcon />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-48">
                        <DropdownMenuGroup>
                          <DropdownMenuItem className="min-h-11" render={<Link href={href} />}>
                            Redigér
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="min-h-11"
                            disabled={pending}
                            onClick={() =>
                              void run(() => duplicate({ moduleId: lesson.id }), {
                                success: "Lektionen er kopieret som kladde",
                                failure: "Lektionen kunne ikke kopieres. Prøv igen.",
                              })
                            }
                          >
                            Duplikér
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="min-h-11"
                            disabled={pending || (!lesson.blocks && !published)}
                            onClick={() =>
                              void run(
                                () =>
                                  setStatus({
                                    moduleId: lesson.id,
                                    status: published ? "draft" : "published",
                                  }),
                                {
                                  success: published
                                    ? "Lektionen er gjort til kladde"
                                    : "Lektionen er udgivet",
                                  failure: "Lektionen kunne ikke ændres. Prøv igen.",
                                },
                              )
                            }
                          >
                            {published ? "Gør til kladde" : "Udgiv"}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="min-h-11"
                            disabled={index === 0}
                            onClick={() => move(index, index - 1)}
                          >
                            Flyt op
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="min-h-11"
                            disabled={index === lessons.length - 1}
                            onClick={() => move(index, index + 1)}
                          >
                            Flyt ned
                          </DropdownMenuItem>
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  }
                >
                  <Link
                    href={href}
                    className="flex min-h-12 min-w-0 flex-1 items-center rounded-lg px-1 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
                  >
                    <ModuleText training={lesson} />
                  </Link>
                </SortableListRow>
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>
      <AddByTitle
        label="Titel på ny lektion"
        placeholder="Titel på ny lektion"
        failure="Lektionen kunne ikke oprettes. Prøv igen."
        onAdd={(title) => addLesson({ courseId: course.id, title })}
      />
    </MindPanel>
  );
}
