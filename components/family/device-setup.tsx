"use client";

import {
  ArrowRightIcon,
  BellIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  EllipsisVerticalIcon,
  ShareIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { FamilyPanel } from "@/components/family/brand";
import { PageSpinner } from "@/components/family/family-shell";
import { LinkButton } from "@/components/family/link-button";
import { QuestionScreen } from "@/components/family/question-screen";
import { useInstall } from "@/components/family/use-install";
import { usePush } from "@/components/family/use-push";
import { useSave } from "@/components/family/use-save";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  currentPhone,
  isChromeOnIos,
  isDeviceSetUp,
  isInstalledApp,
  setDeviceSetUp,
  type Phone,
} from "@/lib/family/device";
import { siteUrls } from "@/lib/sites";

/** Puts the app on the phone and turns notifications on. */
export function DeviceSetup({ onDone }: { onDone: () => void }) {
  const push = usePush();
  const [phone] = useState(currentPhone);
  const [step, setStep] = useState<"install" | "push">(() =>
    isInstalledApp() ? "push" : "install",
  );
  const canTurnOn = push.state === "off" || push.state === "denied";
  const nothingLeft = step === "push" && push.state !== "loading" && !canTurnOn;

  useEffect(() => {
    if (!nothingLeft) return;
    setDeviceSetUp(true);
    onDone();
  }, [nothingLeft, onDone]);

  if (push.state === "loading" || nothingLeft) return <PageSpinner />;

  function finish() {
    setDeviceSetUp(true);
    onDone();
  }

  if (step === "install") {
    const next = canTurnOn && phone ? () => setStep("push") : finish;
    if (phone === "Android") return <InstallOnAndroid onNext={next} />;
    if (phone) return <InstallOnIos phone={phone} onNext={next} />;
    return <ContinueOnPhone onNext={finish} />;
  }
  return (
    <SetupStep
      title="Slå notifikationer til"
      actions={
        <>
          {push.state === "off" ? <EnablePush enable={push.enable} raised /> : null}
          <Button type="button" size="lg" variant="ghost" onClick={finish}>
            Ikke nu
          </Button>
        </>
      }
    >
      <p className="text-lg">
        Så får du besked på telefonen, når der er vigtigt nyt fra din arbejdsplads. Tryk på Tillad,
        når telefonen spørger.
      </p>
      <p className="text-muted-foreground">Du kan slå dem fra igen under Profil.</p>
      {push.state === "denied" ? <PushDenied /> : null}
    </SetupStep>
  );
}

function SetupStep({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <QuestionScreen
      step={title}
      title={title}
      footer={<div className="flex w-full flex-col gap-1">{actions}</div>}
    >
      {children}
    </QuestionScreen>
  );
}

function Steps({ children }: { children: ReactNode[] }) {
  return (
    <ol className="flex flex-col gap-5">
      {children.map((step, index) => (
        <li key={index} className="flex gap-4">
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-full bg-primary font-semibold text-primary-foreground tabular-nums"
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 pt-0.5 text-lg leading-normal">{step}</div>
        </li>
      ))}
    </ol>
  );
}

/** The icon to look for, next to its name in the text. */
function Icon({ icon: Glyph }: { icon: typeof ShareIcon }) {
  return (
    <span
      aria-hidden="true"
      className="mx-0.5 inline-grid size-8 place-items-center rounded-md border bg-background align-middle"
    >
      <Glyph className="size-5" />
    </span>
  );
}

function InstallOnIos({ phone, onNext }: { phone: Phone; onNext: () => void }) {
  const [chrome] = useState(isChromeOnIos);
  return (
    <SetupStep
      title={`Hent appen på din ${phone}`}
      actions={
        <Button type="button" size="lg" variant="outline" appearance="raised" onClick={onNext}>
          Fortsæt i browseren
        </Button>
      }
    >
      <p className="text-lg">Det tager under et minut, og du skal ikke bruge App Store.</p>
      <Steps>
        {[
          chrome ? (
            <>
              Tryk på Del <Icon icon={ShareIcon} /> til højre for adresselinjen.
            </>
          ) : (
            <>
              Tryk på Del <Icon icon={ShareIcon} />. Kan du ikke se den, så tryk først på de tre
              prikker <Icon icon={EllipsisIcon} />.
            </>
          ),
          <>
            Rul ned, og tryk på{" "}
            <strong>{chrome ? "Føj til startskærm" : "Føj til hjemmeskærm"}</strong>.
          </>,
          <>
            Tryk på <strong>Tilføj</strong>. Kan du se <strong>Åbn som webapp</strong>, skal det
            være slået til.
          </>,
          <>
            Åbn SESAM FAMILY fra din hjemmeskærm, og log ind. Så hjælper vi dig med at slå
            notifikationer til.
          </>,
        ]}
      </Steps>
      <CopyLink>Kan du ikke finde det i menuen? Kopiér linket, og åbn det i Safari.</CopyLink>
    </SetupStep>
  );
}

function InstallOnAndroid({ onNext }: { onNext: () => void }) {
  const { state, install } = useInstall();
  const installed = state === "installed";
  return (
    <SetupStep
      title="Hent appen på din telefon"
      actions={
        <>
          {state === "ready" ? (
            <Button type="button" size="lg" appearance="raised" onClick={() => void install()}>
              <DownloadIcon data-icon="inline-start" />
              Installér appen
            </Button>
          ) : null}
          <Button
            type="button"
            size="lg"
            variant={installed ? "default" : state === "ready" ? "ghost" : "outline"}
            appearance={state === "ready" ? undefined : "raised"}
            onClick={onNext}
          >
            {installed ? "Næste" : "Fortsæt uden appen"}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        </>
      }
    >
      {installed ? (
        <p className="flex items-start gap-2 text-lg" role="status">
          <CheckIcon className="mt-1 size-5 shrink-0 text-success" aria-hidden="true" />
          Appen bliver installeret. Du finder SESAM FAMILY sammen med dine andre apps.
        </p>
      ) : (
        <p className="text-lg">Det tager under et minut, og du skal ikke bruge Google Play.</p>
      )}
      {state === "manual" ? (
        <>
          <Steps>
            {[
              <>
                Tryk på de tre prikker <Icon icon={EllipsisVerticalIcon} /> til højre for
                adresselinjen.
              </>,
              <>
                Tryk på <strong>Installer og opret genvej</strong>. På nogle telefoner hedder det{" "}
                <strong>Føj til startskærm</strong>.
              </>,
              <>
                Tryk på <strong>Installer</strong>.
              </>,
              <>Åbn SESAM FAMILY fra din startskærm.</>,
            ]}
          </Steps>
          <CopyLink>Kan du ikke finde det i menuen? Kopiér linket, og åbn det i Chrome.</CopyLink>
        </>
      ) : null}
    </SetupStep>
  );
}

function ContinueOnPhone({ onNext }: { onNext: () => void }) {
  return (
    <SetupStep
      title="Få appen på telefonen"
      actions={
        <Button type="button" size="lg" appearance="raised" onClick={onNext}>
          Fortsæt
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      }
    >
      <p className="text-lg">
        Åbn <strong className="wrap-break-word">{new URL(siteUrls.family).host}</strong> på din
        telefon, og log ind. Så hjælper vi dig med at hente appen og slå notifikationer til.
      </p>
    </SetupStep>
  );
}

function CopyLink({ children }: { children: ReactNode }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      toast.success("Linket er kopieret");
    } catch {
      toast.error(`Linket kunne ikke kopieres. Skriv ${window.location.host} i stedet.`);
    }
  }
  return (
    <div className="flex flex-col items-start gap-3 border-t pt-5">
      <p className="text-muted-foreground">{children}</p>
      <Button type="button" variant="outline" onClick={() => void copy()}>
        <CopyIcon data-icon="inline-start" />
        Kopiér link
      </Button>
    </div>
  );
}

function EnablePush({
  enable,
  raised = false,
}: {
  enable: () => Promise<boolean>;
  raised?: boolean;
}) {
  const { pending, run } = useSave();
  return (
    <Button
      type="button"
      size="lg"
      appearance={raised ? "raised" : undefined}
      disabled={pending}
      onClick={() =>
        void run(
          async () => {
            if (await enable()) toast.success("Notifikationer er slået til");
          },
          { failure: "Notifikationer kunne ikke slås til. Prøv igen." },
        )
      }
    >
      {pending ? <Spinner data-icon="inline-start" /> : <BellIcon data-icon="inline-start" />}
      Slå notifikationer til
    </Button>
  );
}

function PushDenied() {
  const [phone] = useState(currentPhone);
  return (
    <Alert>
      <AlertDescription>
        {phone
          ? "Notifikationer er blokeret. Åbn telefonens indstillinger, find SESAM FAMILY, og tillad notifikationer. Kom så tilbage hertil."
          : "Notifikationer er blokeret. Tillad dem for siden i browserens indstillinger."}
      </AlertDescription>
    </Alert>
  );
}

/** On the front page, until the phone has been through the guide. */
export function useDeviceSetupOffer() {
  const { state } = usePush();
  const [device] = useState(() => ({
    phone: currentPhone(),
    installed: isInstalledApp(),
    done: isDeviceSetUp(),
  }));
  if (!device.phone || device.done) return null;
  if (!device.installed) return "install";
  return state === "off" ? "push" : null;
}

export function InstallCard() {
  return (
    <section className="flex flex-col items-start gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Få SESAM FAMILY på din hjemmeskærm</h2>
        <p className="text-muted-foreground">
          Så er den nem at finde, og du kan få besked om vigtige nyheder.
        </p>
      </div>
      <LinkButton href="/welcome" size="lg">
        Vis hvordan
        <ArrowRightIcon data-icon="inline-end" />
      </LinkButton>
    </section>
  );
}

/** Under Profil. */
export function PushPanel() {
  const push = usePush();
  const { pending, run } = useSave();
  const [canInstall] = useState(() => currentPhone() !== null && !isInstalledApp());
  return (
    <FamilyPanel title="Notifikationer">
      {push.state === "loading" ? <Spinner aria-label="Indlæser" /> : null}
      {push.state === "on" ? <p>Du får besked om vigtige nyheder på denne enhed.</p> : null}
      {push.state === "off" ? <p>Få besked på denne enhed, når der er vigtigt nyt.</p> : null}
      {push.state === "denied" ? <PushDenied /> : null}
      {push.state === "unsupported" ? (
        <p>
          {canInstall
            ? "Hent appen på din telefon for at få besked om vigtige nyheder."
            : "Du kan ikke få notifikationer i denne browser."}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {push.state === "off" ? <EnablePush enable={push.enable} /> : null}
        {push.state === "on" ? (
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={pending}
            onClick={() =>
              void run(push.disable, {
                success: "Notifikationer er slået fra",
                failure: "Notifikationer kunne ikke slås fra. Prøv igen.",
              })
            }
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Slå fra
          </Button>
        ) : null}
        {canInstall ? (
          <LinkButton href="/welcome" size="lg" variant="outline">
            Hent appen
          </LinkButton>
        ) : null}
      </div>
    </FamilyPanel>
  );
}
