"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { MindLogo } from "@/components/mind/brand";
import { emptyInfo, InfoWizard } from "@/components/mind/info-wizard";
import { PageSpinner, useMind } from "@/components/mind/mind-shell";
import { Button } from "@/components/ui/button";

export function MindWelcome() {
  const mind = useMind();
  const router = useRouter();
  // Corrections happen under Profil, which starts from what was sent.
  const finished = !mind.employee || mind.employee.infoSubmitted;
  useEffect(() => {
    if (finished) router.replace("/mind");
  }, [finished, router]);
  if (finished) return <PageSpinner />;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6 sm:px-6 sm:py-10">
      <div className="flex items-center justify-between gap-3">
        <MindLogo />
        <Button type="button" variant="ghost" onClick={mind.signOut}>
          Log ud
        </Button>
      </div>
      <InfoWizard
        initial={emptyInfo}
        withAvatar
        title={`Velkommen, ${mind.employee?.name.split(" ")[0]}`}
        onDone={() => router.replace("/mind")}
      />
    </div>
  );
}
