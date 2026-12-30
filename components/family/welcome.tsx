"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { FamilyLogo } from "@/components/family/brand";
import { DeviceSetup } from "@/components/family/device-setup";
import { emptyInfo, InfoWizard } from "@/components/family/info-wizard";
import { useFamily } from "@/components/family/family-shell";
import { Button } from "@/components/ui/button";

export function FamilyWelcome() {
  const family = useFamily();
  const router = useRouter();
  const goHome = useCallback(() => router.replace("/"), [router]);
  const { employee } = family;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 sm:px-6 sm:py-10">
      <div className="flex items-center justify-between gap-3">
        <FamilyLogo />
        <Button type="button" variant="ghost" onClick={family.signOut}>
          Log ud
        </Button>
      </div>
      {/* Corrections happen under Profil, which starts from what was sent. */}
      {employee && !employee.infoSubmitted ? (
        <InfoWizard
          initial={emptyInfo}
          withAvatar
          title={`Velkommen, ${employee.name.split(" ")[0]}`}
          // The guide below takes over once the information is in.
          onDone={() => window.scrollTo({ top: 0 })}
        />
      ) : (
        <DeviceSetup onDone={goHome} />
      )}
    </div>
  );
}
