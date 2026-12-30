"use client";

import { ArrowRightIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { DeviceSetup } from "@/components/family/device-setup";
import { InfoWizard } from "@/components/family/info-wizard";
import { useFamily } from "@/components/family/family-shell";
import { Celebration } from "@/components/family/module-finish";
import { Button } from "@/components/ui/button";
import { isDeviceSetUp } from "@/lib/family/device";

/** The questions, then the app and notifications, then the ending. */
export function FamilyWelcome() {
  const family = useFamily();
  const router = useRouter();
  // Decided once, so the answers coming in or the phone being set up changes nothing here.
  const [asks] = useState(family.employee !== null && !family.employee.infoSubmitted);
  // Someone who opens the guide again from Profil goes straight back.
  const [celebrates] = useState(() => family.employee !== null && (asks || !isDeviceSetUp()));
  const [step, setStep] = useState<"questions" | "device" | "done">(asks ? "questions" : "device");
  const goHome = useCallback(() => router.replace("/"), [router]);
  const finishDevice = useCallback(
    () => (celebrates ? setStep("done") : goHome()),
    [celebrates, goHome],
  );

  const firstName = family.employee?.name.split(" ")[0];

  if (step === "questions") {
    return (
      <InfoWizard
        exit={
          <Button type="button" variant="ghost" onClick={family.signOut}>
            Log ud
          </Button>
        }
        onDone={() => setStep("device")}
      />
    );
  }
  if (step === "device") return <DeviceSetup onDone={finishDevice} />;
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-background">
      <Celebration
        plain
        title="Velkommen i familien"
        actions={
          <Button type="button" size="lg" appearance="raised" className="w-full" onClick={goHome}>
            Kom indenfor
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        }
      >
        <p className="text-lg">Vi glæder os til at se dig{firstName ? `, ${firstName}` : null}. Kig dig bare omkring imens.</p>
      </Celebration>
    </div>
  );
}
