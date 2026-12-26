"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { DownloadIcon, EyeIcon, EyeOffIcon, LogOutIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { AvatarBuilder } from "@/components/mind/avatar-builder";
import { PixelAvatar } from "@/components/mind/avatar";
import { MindPanel, MindTitle } from "@/components/mind/brand";
import { downloadJson } from "@/components/mind/download-json";
import { ContactFacts, infoValues, InfoWizard, PayrollFacts } from "@/components/mind/info-wizard";
import { useMind } from "@/components/mind/mind-shell";
import { PrivacyNotice } from "@/components/mind/privacy-notice";
import { useSave } from "@/components/mind/use-save";
import { PasswordForm } from "@/components/profile/password-form";
import { LinkButton } from "@/components/mind/link-button";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { avatarFrom, type AvatarConfig, type StoredAvatar } from "@/lib/mind/avatar";
import { timestampText } from "@/lib/mind/format";

type View = FunctionReturnType<typeof api.mind.records.view>;
type Info = { payroll: NonNullable<View["payroll"]>; contact: NonNullable<View["contact"]> };

export function MindProfile() {
  const mind = useMind();
  const [editing, setEditing] = useState<Info>();
  const [draft, setDraft] = useState<AvatarConfig>();
  const { employee } = mind;

  if (editing) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Button type="button" variant="ghost" onClick={() => setEditing(undefined)}>
          Annullér
        </Button>
        <InfoWizard
          initial={infoValues(editing.payroll, editing.contact)}
          withAvatar={false}
          title="Ret oplysninger"
          onDone={() => setEditing(undefined)}
        />
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center gap-4">
        {draft ? (
          <PixelAvatar config={mind.avatar} className="size-24 sm:size-36" />
        ) : (
          <button
            type="button"
            onClick={() => setDraft(avatarFrom(mind.avatar))}
            className="group relative shrink-0 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring"
          >
            <PixelAvatar config={mind.avatar} className="size-24 sm:size-36" />
            <span className="absolute right-0 bottom-0 flex sm:inset-x-0 sm:bottom-1 sm:mx-auto w-fit items-center gap-1.5 rounded-full bg-primary p-2 text-sm font-semibold text-primary-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 sm:px-3 sm:py-1.5 pointer-coarse:opacity-100">
              <PencilIcon className="size-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Redigér</span>
              <span className="sr-only">avatar</span>
            </span>
          </button>
        )}
        <MindTitle sub={employee?.title}>{employee?.name ?? mind.userName}</MindTitle>
      </div>
      <AvatarPanel avatar={mind.avatar} draft={draft} onDraft={setDraft} />
      {employee ? (
        <>
          <OwnInfo
            employeeId={employee.id}
            submitted={employee.infoSubmitted}
            onEdit={setEditing}
          />
          <MindPanel title="Dine data">
            <p className="max-w-3xl">
              Du kan hente alt, vi har gemt om dig i SESAM MIND, og se, hvem der har set eller
              ændret det.
            </p>
            <ExportButton employeeId={employee.id} />
            <OwnLog />
            <details>
              <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-lg font-semibold underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring">
                Sådan bruger vi dine oplysninger
              </summary>
              <div className="pt-3">
                <PrivacyNotice />
              </div>
            </details>
          </MindPanel>
        </>
      ) : (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          Du er ikke oprettet som medarbejder i SESAM MIND, så her er ingen personoplysninger.
        </p>
      )}
      <MindPanel title="Login">
        <div className="max-w-md">
          <PasswordForm />
        </div>
        <Button
          type="button"
          size="lg"
          variant="outline"
          className="self-start"
          onClick={mind.signOut}
        >
          <LogOutIcon data-icon="inline-start" />
          Log ud
        </Button>
      </MindPanel>
    </>
  );
}

function OwnInfo({
  employeeId,
  submitted,
  onEdit,
}: {
  employeeId: Id<"mindEmployees">;
  submitted: boolean;
  onEdit: (info: Info) => void;
}) {
  const view = useMutation(api.mind.records.view);
  const { pending, run } = useSave();
  const [info, setInfo] = useState<Info>();

  async function load(then: (info: Info) => void) {
    await run(
      async () => {
        const [payroll, contact] = await Promise.all([
          view({ employeeId, group: "payroll" }),
          view({ employeeId, group: "contact" }),
        ]);
        if (payroll.payroll && contact.contact) {
          then({ payroll: payroll.payroll, contact: contact.contact });
        }
      },
      { failure: "Dine oplysninger kunne ikke hentes. Prøv igen." },
    );
  }

  return (
    <MindPanel title="Dine oplysninger">
      {submitted ? (
        <>
          {info ? (
            <>
              <PayrollFacts payroll={info.payroll} />
              <ContactFacts contact={info.contact} />
            </>
          ) : (
            <p>Adresse, konto og pårørende er skjult, så andre ikke kan læse med over skulderen.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={pending}
              onClick={() => (info ? setInfo(undefined) : void load(setInfo))}
            >
              {pending ? (
                <Spinner data-icon="inline-start" />
              ) : info ? (
                <EyeOffIcon data-icon="inline-start" />
              ) : (
                <EyeIcon data-icon="inline-start" />
              )}
              {info ? "Skjul" : "Vis oplysninger"}
            </Button>
            <Button type="button" size="lg" disabled={pending} onClick={() => void load(onEdit)}>
              <PencilIcon data-icon="inline-start" />
              Ret oplysninger
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>Du mangler at udfylde dine oplysninger. Det tager cirka 10 minutter.</p>
          <LinkButton href="/mind/welcome" size="lg" className="self-start">
            Udfyld oplysninger
          </LinkButton>
        </>
      )}
    </MindPanel>
  );
}

function AvatarPanel({
  avatar,
  draft,
  onDraft,
}: {
  avatar: StoredAvatar | null;
  draft: AvatarConfig | undefined;
  onDraft: (draft: AvatarConfig | undefined) => void;
}) {
  const save = useMutation(api.mind.journey.saveAvatar);
  const { pending, run } = useSave();
  return (
    <MindPanel title="Avatar" className="overflow-clip">
      {draft ? (
        <>
          <AvatarBuilder value={draft} onChange={onDraft} />
          <div className="sticky bottom-0 z-10 flex flex-wrap gap-2 bg-card py-2">
            <Button
              type="button"
              size="lg"
              disabled={pending}
              onClick={async () => {
                const done = await run(() => save({ avatar: draft }), {
                  success: "Din avatar er gemt",
                  failure: "Din avatar kunne ikke gemmes. Prøv igen.",
                });
                if (done) onDraft(undefined);
              }}
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Gem avatar
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={pending}
              onClick={() => onDraft(undefined)}
            >
              Annullér
            </Button>
          </div>
        </>
      ) : (
        <PixelAvatar config={avatar} view="full" className="h-90 w-36" />
      )}
    </MindPanel>
  );
}

export function ExportButton({ employeeId }: { employeeId: Id<"mindEmployees"> }) {
  const exportData = useMutation(api.mind.records.exportData);
  const { pending, run } = useSave();
  return (
    <Button
      type="button"
      size="lg"
      variant="outline"
      className="self-start"
      disabled={pending}
      onClick={() =>
        void run(
          async () => downloadJson(await exportData({ employeeId }), "sesam-mind-data.json"),
          { failure: "Filen kunne ikke hentes. Prøv igen." },
        )
      }
    >
      {pending ? <Spinner data-icon="inline-start" /> : <DownloadIcon data-icon="inline-start" />}
      Hent som fil
    </Button>
  );
}

function OwnLog() {
  const { timeZone } = useMind();
  const log = useQuery(api.mind.records.myLog);
  if (!log) return <Spinner aria-label="Indlæser" />;
  if (!log.length) return null;
  return (
    <details>
      <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-lg font-semibold underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring">
        Se loggen
      </summary>
      <ul className="flex flex-col divide-y pt-2">
        {log.map((entry, index) => (
          <li key={index} className="flex flex-col py-3 sm:flex-row sm:justify-between sm:gap-6">
            <span>
              {entry.summary}
              <span className="text-muted-foreground"> · {entry.actorName}</span>
            </span>
            <span className="shrink-0 text-sm text-muted-foreground">
              {timestampText(entry.at, timeZone)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
