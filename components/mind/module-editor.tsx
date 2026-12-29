"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { ContentEditor } from "@/components/mind/content-editor";
import { PageSpinner, Redirect } from "@/components/mind/mind-shell";
import { usePlanLink } from "@/components/mind/plan-link";
import { moduleRemovalText } from "@/components/mind/program";
import { useSave } from "@/components/mind/use-save";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import { moduleWords } from "@/lib/mind/format";

type Training = NonNullable<FunctionReturnType<typeof api.mind.content.getModuleForEdit>>;

/** The page a module or lesson is edited on. */
export const moduleEditHref = (id: string, courseId?: string) =>
  courseId ? `/mind/courses/${courseId}/lessons/${id}` : `/mind/program/modules/${id}`;

/** With courseId, the module is a lesson in that course. */
export function MindModuleEditor({ moduleId, courseId }: { moduleId: string; courseId?: string }) {
  const training = useQuery(api.mind.content.getModuleForEdit, { moduleId });
  const { planId } = usePlanLink();
  if (training === undefined) return <PageSpinner />;
  if (training === null || !training.canEdit) {
    return <Redirect to={courseId ? `/mind/courses/${courseId}/edit` : `/mind/program/${planId ?? ""}`} />;
  }
  return <Editor training={training} />;
}

function Editor({ training }: { training: Training }) {
  const router = useRouter();
  const save = useMutation(api.mind.content.saveModule);
  const remove = useMutation(api.mind.content.removeModule);
  const duplicate = useMutation(api.mind.content.duplicateModule);
  const { pending, run } = useSave();
  const { course, programs } = training;
  // The plan the user came from, or else one the module is in.
  const { planId = programs[0]?.id, planHref } = usePlanLink();
  const program = programs.find((item) => item.id === planId);
  const others = programs.filter((item) => item !== program).map((item) => item.name);
  const words = moduleWords(course);
  const [title, setTitle] = useState(training.title);
  const [summary, setSummary] = useState(training.summary);
  const [minutes, setMinutes] = useState(String(training.minutes));
  const [required, setRequired] = useState(training.required);

  const count = Number(minutes);
  const minutesProblem =
    minutes.trim() && Number.isInteger(count) && count >= 0 && count <= 480
      ? null
      : "Skriv et helt tal fra 0 til 480";
  const titleProblem = title.trim() ? null : "Skriv en titel";

  function fields(showProblems: boolean, touch: () => void) {
    function change<T>(set: (value: T) => void) {
      return (value: T) => {
        touch();
        set(value);
      };
    }
    return (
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
              <FieldDescription>
                Tæller med i {course ? "kursets" : "medarbejderens"} fremgang.
              </FieldDescription>
            </FieldContent>
          </Field>
        </div>
      </FieldGroup>
    );
  }

  return (
    <ContentEditor
      saved={training}
      name={words.the}
      blockName="blok"
      back={
        course
          ? { href: `/mind/courses/${course.id}/edit`, label: course.title }
          : {
              href: `/mind/program/${planId ?? ""}${program ? `#${program.stage.id}` : ""}`,
              label: program?.name ?? (planId ? "Tilbage til planen" : "Onboardingplaner"),
            }
      }
      context={
        course
          ? `Lektion ${course.position}`
          : [
              program?.stage.label ?? "Uden for planen",
              others.length && `Bruges også i ${others.join(", ")}`,
            ]
              .filter(Boolean)
              .join(" · ")
      }
      groups={[
        { title: "Læs og se", types: ["text", "why", "image", "video", "link"] },
        { title: "Test", types: ["quiz"] },
        { title: "Sammen med onboarderen", types: ["checklist", "questions", "exercise"] },
      ]}
      cover={{
        summary: [summary || "Titel, beskrivelse og varighed", !required && "Valgfrit"]
          .filter(Boolean)
          .join(" · "),
        problem: titleProblem ?? minutesProblem,
        fields,
      }}
      preview={{
        title: title.trim() || (course ? "Ny lektion" : "Nyt modul"),
        summary,
        minutes: minutesProblem ? 0 : count,
        stageLabel: course ? `Lektion ${course.position}` : (program?.stage.label ?? null),
      }}
      previewEnd={
        <>
          <h2 className="text-2xl font-semibold">{words.The} er slut</h2>
          <p>
            Her ser medarbejderen, hvad der skal gennemgås med onboarderen, og kan gå videre til
            næste {words.one}.
          </p>
        </>
      }
      finishLabel={`Afslut ${words.one}`}
      onSave={({ status, blocks, expectedUpdatedAt }) =>
        save({
          moduleId: training.id,
          expectedUpdatedAt,
          content: {
            title,
            summary,
            minutes: count,
            required,
            status,
            blocks: blocks.filter((block) => block.type !== "ingredient"),
          },
        })
      }
      actions={({ busy, dirty }) => (
        <>
          <Button
            type="button"
            variant="outline"
            disabled={busy || pending || dirty}
            onClick={() =>
              void run(
                async () => {
                  const id = await duplicate({ moduleId: training.id, programId: program?.id });
                  router.push(planHref(moduleEditHref(id, course?.id)));
                },
                {
                  success: `${words.The} er kopieret som kladde`,
                  failure: `${words.The} kunne ikke kopieres. Prøv igen.`,
                },
              )
            }
          >
            Duplikér {words.one}
          </Button>
          <ConfirmButton
            title={`Vil du slette ${words.the}?`}
            description={
              course
                ? "Den forsvinder fra kurset og fra medarbejdernes fremgang. Tidligere godkendelser er stadig gemt."
                : moduleRemovalText(others)
            }
            confirm={`Slet ${words.one}`}
            onConfirm={() =>
              run(() => remove({ moduleId: training.id }), {
                success: `${words.The} er slettet`,
                failure: `${words.The} kunne ikke slettes. Prøv igen.`,
              })
            }
          >
            Slet {words.one}
          </ConfirmButton>
        </>
      )}
    />
  );
}
