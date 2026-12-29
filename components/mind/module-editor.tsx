"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmButton } from "@/components/mind/confirm-button";
import { ContentEditor } from "@/components/mind/content-editor";
import { PageSpinner, Redirect } from "@/components/mind/mind-shell";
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

type Training = NonNullable<FunctionReturnType<typeof api.mind.content.getModuleForEdit>>;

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
              <FieldDescription>Tæller med i medarbejderens fremgang.</FieldDescription>
            </FieldContent>
          </Field>
        </div>
      </FieldGroup>
    );
  }

  return (
    <ContentEditor
      saved={training}
      name="modulet"
      blockName="blok"
      back={{
        href: training.stage ? `/mind/program#${training.stage.id}` : "/mind/program",
        label: "Onboardingplan",
      }}
      context={training.stage ? training.stage.label : "Uden for planen"}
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
        title: title.trim() || "Nyt modul",
        summary,
        minutes: minutesProblem ? 0 : count,
        stageLabel: training.stage?.label ?? null,
      }}
      previewEnd={
        <>
          <h2 className="text-2xl font-semibold">Modulet er slut</h2>
          <p>
            Her ser medarbejderen, hvad der skal gennemgås med onboarderen, og kan gå videre til
            næste modul.
          </p>
        </>
      }
      onSave={({ status, blocks, expectedUpdatedAt }) =>
        save({
          moduleId: training.id,
          expectedUpdatedAt,
          content: { title, summary, minutes: count, required, status, blocks },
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
        </>
      )}
    />
  );
}
