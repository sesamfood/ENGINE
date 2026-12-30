"use client";

import { useMutation } from "convex/react";
import { LockOpenIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getUserErrorMessage } from "@/lib/user-errors";

export function OpenScheduledCount({
  locationId,
  periodKey,
  periodLabel,
  replacesRegistered,
}: {
  locationId: Id<"locations">;
  periodKey: string;
  periodLabel: string;
  replacesRegistered: boolean;
}) {
  const openScheduledCount = useMutation(api.count.openScheduledCount);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, setPending] = useState(false);

  async function open() {
    setPending(true);
    try {
      await openScheduledCount({ locationId, periodKey });
      toast.success(`Count for ${periodLabel} er åbnet`);
      setConfirmOpen(false);
    } catch (error) {
      toast.error(
        getUserErrorMessage(error, "Count kunne ikke åbnes. Prøv igen."),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="lg"
        className="min-h-11 w-full sm:w-fit"
        onClick={() => setConfirmOpen(true)}
      >
        <LockOpenIcon data-icon="inline-start" />
        Åbn Count for {periodLabel}
      </Button>
      <AlertDialog
        open={confirmOpen}
        onOpenChange={(next) => {
          if (!pending) setConfirmOpen(next);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Åbn Count for {periodLabel}?</AlertDialogTitle>
            <AlertDialogDescription>
              {replacesRegistered
                ? "Den registrerede Count bliver til en ekstra Count og beholder sine mængder. En ny, tom Count åbnes for perioden. Det kan ikke fortrydes."
                : "Count åbnes før Count-vinduet. Når den er registreret, skal lokationen ikke tælle igen for perioden."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Annullér</AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={() => void open()}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Åbn Count
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
