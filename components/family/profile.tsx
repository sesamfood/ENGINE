"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { DownloadIcon, EyeIcon, EyeOffIcon, LogOutIcon, PencilIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { FamilyPanel, FamilyTitle } from "@/components/family/brand";
import { PushPanel } from "@/components/family/device-setup";
import { downloadJson } from "@/components/family/download-json";
import { InfoFacts, InfoWizard } from "@/components/family/info-wizard";
import { useFamily } from "@/components/family/family-shell";
import { AvatarPanel, ProfileAvatar } from "@/components/family/profile-avatar";
import { PrivacyNotice } from "@/components/family/privacy-notice";
import { useSave } from "@/components/family/use-save";
import { EmailSignature } from "@/components/profile/email-signature";
import { PasswordForm } from "@/components/profile/password-form";
import { ProfileDetailsPanel } from "@/components/profile/profile-details";
import { LinkButton } from "@/components/family/link-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { avatarFrom, type AvatarConfig } from "@/lib/family/avatar";
import { timestampText } from "@/lib/family/format";
import type { StaffInfo } from "@/lib/family/info";

export function FamilyProfile() {
  const family = useFamily();
  const [draft, setDraft] = useState<AvatarConfig>();
  const [signaturePrompt, setSignaturePrompt] = useState(false);
  const { employee } = family;

  return (
    <>
      <div className="flex items-center gap-4">
        <ProfileAvatar
          avatar={family.avatar}
          onEdit={draft ? undefined : () => setDraft(avatarFrom(family.avatar))}
        />
        <FamilyTitle sub={employee?.title}>{employee?.name ?? family.userName}</FamilyTitle>
      </div>
      {draft ? (
        <AvatarPanel draft={draft} onDraft={setDraft} onSaved={() => setSignaturePrompt(true)} />
      ) : null}
      {employee ? (
        <>
          <OwnInfo
            employeeId={employee.id}
            submitted={employee.infoSubmitted}
          />
          <FamilyPanel title="Dine data">
            <p className="max-w-3xl">
              Du kan hente alt, vi har gemt om dig i SESAM FAMILY, og se, hvem der har set eller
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
          </FamilyPanel>
        </>
      ) : (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          Du er ikke oprettet som medarbejder i SESAM FAMILY, så her er ingen personoplysninger.
        </p>
      )}
      <ProfileDetailsPanel onSaved={() => setSignaturePrompt(true)} />
      <EmailSignature prompting={signaturePrompt} onPrompting={setSignaturePrompt} />
      <PushPanel />
      <FamilyPanel title="Login">
        <div className="max-w-md">
          <PasswordForm />
        </div>
        <Button
          type="button"
          size="lg"
          variant="outline"
          className="self-start"
          onClick={family.signOut}
        >
          <LogOutIcon data-icon="inline-start" />
          Log ud
        </Button>
      </FamilyPanel>
    </>
  );
}

function OwnInfo({
  employeeId,
  submitted,
}: {
  employeeId: Id<"familyEmployees">;
  submitted: boolean;
}) {
  const view = useMutation(api.family.records.view);
  const { pending, run } = useSave();
  const [info, setInfo] = useState<StaffInfo>();
  const [editing, setEditing] = useState<StaffInfo>();

  async function load(then: (info: StaffInfo) => void) {
    await run(
      async () => {
        const found = await view({ employeeId });
        if (found) then(found);
      },
      { failure: "Dine oplysninger kunne ikke hentes. Prøv igen." },
    );
  }

  return (
    <FamilyPanel title="Dine oplysninger">
      {submitted ? (
        <>
          {info ? (
            <InfoFacts info={info} />
          ) : (
            <p>Fødselsdato, telefon og pårørende er skjult, så andre ikke kan læse med over skulderen.</p>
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
            <Button type="button" size="lg" disabled={pending} onClick={() => void load(setEditing)}>
              <PencilIcon data-icon="inline-start" />
              Ret oplysninger
            </Button>
          </div>
          <Dialog open={editing !== undefined} onOpenChange={() => setEditing(undefined)}>
            <DialogContent appearance="fullScreen" showCloseButton={false}>
              <DialogTitle className="sr-only">Ret oplysninger</DialogTitle>
              {editing ? (
                <InfoWizard
                  initial={editing}
                  exit={
                    <DialogClose
                      render={<Button type="button" variant="ghost" size="icon" aria-label="Luk" />}
                    >
                      <XIcon />
                    </DialogClose>
                  }
                  onDone={() => {
                    setEditing(undefined);
                    setInfo(undefined);
                  }}
                />
              ) : null}
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <>
          <p>Du mangler at udfylde dine oplysninger. Det tager cirka 2 minutter.</p>
          <LinkButton href="/welcome" size="lg" className="self-start">
            Udfyld oplysninger
          </LinkButton>
        </>
      )}
    </FamilyPanel>
  );
}

export function ExportButton({ employeeId }: { employeeId: Id<"familyEmployees"> }) {
  const exportData = useMutation(api.family.records.exportData);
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
          async () => downloadJson(await exportData({ employeeId }), "sesam-family-data.json"),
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
  const { timeZone } = useFamily();
  const log = useQuery(api.family.records.myLog);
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
