"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { privacyNotice } from "@/lib/family/privacy";

export function PrivacyNotice() {
  const facts = useQuery(api.family.journey.getPrivacyFacts);
  if (facts === undefined) return <Spinner aria-label="Indlæser" />;
  if (!facts) return <p>Teksten er ikke klar endnu. Spørg din leder.</p>;
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      {privacyNotice(facts).map((section) => (
        <section key={section.title} className="flex flex-col gap-1">
          <h3 className="font-semibold">{section.title}</h3>
          <p className="leading-relaxed wrap-break-word">{section.body}</p>
        </section>
      ))}
    </div>
  );
}

/** Opens on top, so the answers so far are still there. */
export function PrivacyLink() {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button type="button" variant="link" appearance="flush" className="self-start" />
        }
      >
        Sådan bruger vi dine oplysninger
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Sådan bruger vi dine oplysninger</DialogTitle>
        </DialogHeader>
        <PrivacyNotice />
      </DialogContent>
    </Dialog>
  );
}
