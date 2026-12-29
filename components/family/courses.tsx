"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeftIcon, ChevronDownIcon, PencilIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useState } from "react";
import { Duration, FamilyTitle } from "@/components/family/brand";
import { NextModule, ownModuleHref } from "@/components/family/journey";
import { LinkButton } from "@/components/family/link-button";
import { PageSpinner, useFamily } from "@/components/family/family-shell";
import { ModuleRow } from "@/components/family/module-row";
import { useSave } from "@/components/family/use-save";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { countText } from "@/lib/family/format";

type Course = FunctionReturnType<typeof api.family.courses.list>["courses"][number];

function courseProgress({ lessons }: Pick<Course, "lessons">) {
  const required = lessons.filter((item) => item.required);
  const done = required.filter((item) => item.approvedAt !== null).length;
  return {
    done,
    total: required.length,
    waiting: lessons.filter((item) => item.approvedAt === null && item.studiedAt !== null).length,
    minutes: lessons.reduce((sum, item) => sum + item.minutes, 0),
  };
}

function CourseProgress({ course }: { course: Pick<Course, "title" | "lessons"> }) {
  const { done, total, waiting } = courseProgress(course);
  if (!total) return null;
  return (
    <span className="flex flex-col gap-2">
      <Progress
        value={(done / total) * 100}
        size="lg"
        aria-label={`Fremgang i ${course.title}`}
      />
      <span className="text-sm text-muted-foreground">
        {done} af {countText(total, "lektion", "lektioner")} gennemført
        {waiting ? `, ${waiting} venter på onboarder` : null}
      </span>
    </span>
  );
}

export function FamilyCourses() {
  const data = useQuery(api.family.courses.list);
  const [adding, setAdding] = useState(false);
  if (!data) return <PageSpinner />;
  const { courses, canEdit } = data;
  return (
    <>
      <FamilyTitle
        actions={
          canEdit ? (
            <Button type="button" size="lg" onClick={() => setAdding(true)}>
              <PlusIcon data-icon="inline-start" />
              Nyt kursus
            </Button>
          ) : null
        }
      >
        Kurser
      </FamilyTitle>
      {courses.length ? (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {courses.map((course) => {
            const { minutes, done, waiting } = courseProgress(course);
            return (
              <li
                key={course.id}
                className="flex min-w-0 flex-col rounded-xl bg-card ring-1 ring-foreground/10"
              >
                <Link
                  href={`/courses/${course.id}`}
                  className="flex flex-1 flex-col gap-3 rounded-xl p-4 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-lg leading-tight font-semibold wrap-break-word">
                      {course.title}
                    </span>
                    {course.status === "draft" ? <Badge variant="paused">Kladde</Badge> : null}
                  </span>
                  {course.summary ? (
                    <span className="wrap-break-word text-muted-foreground">{course.summary}</span>
                  ) : null}
                  <span className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                    {countText(course.lessons.length, "lektion", "lektioner")}
                    {minutes ? <Duration minutes={minutes} /> : null}
                  </span>
                  {done || waiting ? <CourseProgress course={course} /> : null}
                </Link>
                {canEdit ? (
                  <div className="p-4 pt-0">
                    <LinkButton
                      href={`/courses/${course.id}/edit`}
                      variant="outline"
                      className="w-full"
                      aria-label={`Redigér ${course.title}`}
                    >
                      <PencilIcon data-icon="inline-start" />
                      Redigér
                    </LinkButton>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Ingen kurser endnu</EmptyTitle>
            <EmptyDescription>
              {canEdit
                ? "Vælg Nyt kursus, giv det en titel, og tilføj lektionerne."
                : "Kurserne vises her, når de er udgivet."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {adding ? <NewCourse onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function NewCourse({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const create = useMutation(api.family.courses.create);
  const { pending, run } = useSave();
  const [title, setTitle] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim()) return;
            void run(
              async () => {
                const id = await create({ title });
                router.push(`/courses/${id}/edit`);
              },
              { failure: "Kurset kunne ikke oprettes. Prøv igen." },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Nyt kursus</DialogTitle>
            <DialogDescription>
              Kurset er en kladde, indtil du udgiver det. Du tilføjer lektionerne på næste side.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="course-title">Titel</FieldLabel>
            <Input
              id="course-title"
              value={title}
              maxLength={100}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button type="submit" size="lg" disabled={pending || !title.trim()}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Opret kursus
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FamilyCourse({ courseId }: { courseId: string }) {
  const family = useFamily();
  const course = useQuery(api.family.courses.get, { courseId });
  if (course === undefined) return <PageSpinner />;
  if (course === null) notFound();
  const { minutes, done, waiting } = courseProgress(course);
  const next = course.lessons.find((item) => item.approvedAt === null && item.studiedAt === null);
  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <LinkButton href="/courses" variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          Kurser
        </LinkButton>
        <div className="flex w-full flex-col gap-3">
          <FamilyTitle
            actions={
              course.canEdit ? (
                <LinkButton href={`/courses/${course.id}/edit`} size="lg" variant="outline">
                  <PencilIcon data-icon="inline-start" />
                  Redigér kursus
                </LinkButton>
              ) : null
            }
          >
            {course.title}
          </FamilyTitle>
          <div className="flex flex-wrap items-center gap-3">
            {course.status === "draft" ? <Badge variant="paused">Kladde</Badge> : null}
            {minutes ? <Duration minutes={minutes} /> : null}
          </div>
          {course.summary ? <p className="max-w-2xl text-lg">{course.summary}</p> : null}
        </div>
      </div>
      {course.preview ? (
        <p className="max-w-3xl rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          {family.permissions.content
            ? "Sådan ser kurset ud for medarbejderne. Kladder vises ikke. Åbn en lektion for at prøve den. Der bliver ikke gemt noget."
            : "Åbn en lektion for at gå i gang. Din fremgang bliver ikke gemt."}
        </p>
      ) : course.lessons.length ? (
        <section className="flex max-w-3xl flex-col gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
          <CourseProgress course={course} />
          {next ? (
            <div>
              <NextModule module={next} started={done > 0 || waiting > 0} />
            </div>
          ) : (
            <p>
              {waiting
                ? "Du er igennem alle lektioner. Nu mangler din onboarder bare at godkende de sidste."
                : "Du er igennem hele kurset. Godt gået."}
            </p>
          )}
        </section>
      ) : null}
      <section className="flex max-w-3xl flex-col gap-3">
        <h2 className="text-xl font-semibold">Lektioner</h2>
        {course.lessons.length ? (
          <ol className="rounded-xl bg-card p-2 ring-1 ring-foreground/10">
            {course.lessons.map((lesson, index) => (
              <li key={lesson.id}>
                <ModuleRow
                  module={lesson}
                  href={ownModuleHref(lesson)}
                  detail={`Lektion ${index + 1}`}
                />
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground">Der er ingen udgivne lektioner endnu.</p>
        )}
      </section>
    </>
  );
}

/** The trainee's lessons in one course, for the onboarder. */
export function CourseLessons({
  course,
  moduleHref,
}: {
  course: Course;
  moduleHref: (lesson: { id: string }) => string;
}) {
  const { done, total, waiting } = courseProgress(course);
  return (
    <details className="group/course">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronDownIcon
          className="size-4 shrink-0 -rotate-90 group-open/course:rotate-0"
          aria-hidden="true"
        />
        <span className="flex min-w-0 flex-col">
          <span className="font-medium wrap-break-word">{course.title}</span>
          <span className="text-sm text-muted-foreground">
            {total
              ? `${done} af ${countText(total, "lektion", "lektioner")} gennemført`
              : countText(course.lessons.length, "valgfri lektion", "valgfrie lektioner")}
            {waiting ? `, ${waiting} klar til godkendelse` : null}
          </span>
        </span>
      </summary>
      <ol>
        {course.lessons.map((lesson, index) => (
          <li key={lesson.id}>
            <ModuleRow
              module={lesson}
              href={moduleHref(lesson)}
              detail={`Lektion ${index + 1}`}
              showQuiz
              waitingLabel="Klar til godkendelse"
            />
          </li>
        ))}
      </ol>
    </details>
  );
}
