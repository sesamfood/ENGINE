"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { FamilyLogo } from "@/components/family/brand";
import { emptyInfo, InfoWizard } from "@/components/family/info-wizard";
import { PageSpinner, useFamily } from "@/components/family/family-shell";
import { Button } from "@/components/ui/button";

export function FamilyWelcome() {
  const family = useFamily();
  const router = useRouter();
  // Corrections happen under Profil, which starts from what was sent.
  const finished = !family.employee || family.employee.infoSubmitted;
  useEffect(() => {
    if (finished) router.replace("/");
  }, [finished, router]);
  if (finished) return <PageSpinner />;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 sm:px-6 sm:py-10">
      <div className="flex items-center justify-between gap-3">
        <FamilyLogo />
        <Button type="button" variant="ghost" onClick={family.signOut}>
          Log ud
        </Button>
      </div>
      <InfoWizard
        initial={emptyInfo}
        withAvatar
        title={`Velkommen, ${family.employee?.name.split(" ")[0]}`}
        onDone={() => router.replace("/")}
      />
    </div>
  );
}
