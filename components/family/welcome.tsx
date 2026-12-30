"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { DeviceSetup } from "@/components/family/device-setup";
import { InfoWizard } from "@/components/family/info-wizard";
import { useFamily } from "@/components/family/family-shell";
import { Button } from "@/components/ui/button";

export function FamilyWelcome() {
  const family = useFamily();
  const router = useRouter();
  const goHome = useCallback(() => router.replace("/"), [router]);
  // Kept, so the ending stays on screen after the answers are in.
  const [asking, setAsking] = useState(
    family.employee !== null && !family.employee.infoSubmitted,
  );
  if (!asking) return <DeviceSetup onDone={goHome} />;
  return (
    <InfoWizard
      exit={
        <Button type="button" variant="ghost" onClick={family.signOut}>
          Log ud
        </Button>
      }
      onDone={() => setAsking(false)}
    />
  );
}
