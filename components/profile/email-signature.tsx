"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { FamilyPanel } from "@/components/family/brand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/convex/_generated/api";
import { signatureHtml, signatureText, type Signature } from "@/lib/email-signature";
import { siteUrls } from "@/lib/sites";

/**
 * The user's e-mail signature on the profile pages in SESAM FAMILY and ENGINE. Set `prompting`
 * after saving anything the signature shows, so the user copies the new one.
 */
export function EmailSignature({
  savedName,
  prompting,
  onPrompting,
}: {
  /** A name saved on this page. It reaches the query a moment after the save is done. */
  savedName?: string;
  prompting: boolean;
  onPrompting: (prompting: boolean) => void;
}) {
  const stored = useQuery(api.signature.get);
  if (!stored) return null;
  const signature = { ...stored, name: savedName ?? stored.name };
  return (
    <FamilyPanel title="E-mailsignatur">
      <Preview signature={signature} />
      <p className="text-sm text-muted-foreground">
        Kopiér signaturen, og indsæt den under signaturer i dit mailprogram.
      </p>
      <CopyButton signature={signature} />
      <Dialog open={prompting} onOpenChange={onPrompting}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Din e-mailsignatur er ændret</DialogTitle>
            <DialogDescription>
              Kopiér den nye signatur, og erstat den gamle i dit mailprogram.
            </DialogDescription>
          </DialogHeader>
          <Preview signature={signature} />
          <DialogFooter>
            <DialogClose render={<Button type="button" size="lg" variant="outline" />}>
              Ikke nu
            </DialogClose>
            <CopyButton signature={signature} onCopied={() => onPrompting(false)} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </FamilyPanel>
  );
}

/** Shown in a frame, so the app's styles can't make it look different from the e-mail. */
function Preview({ signature }: { signature: Signature }) {
  return (
    <div className="@container w-full">
      <iframe
        title="Forhåndsvisning af din e-mailsignatur"
        sandbox=""
        className="h-36 w-full rounded-lg border @xl:h-54"
        srcDoc={`<!doctype html><style>body{margin:0;background:#eaeaea}@media(max-width:573px){body>table{zoom:.53}}</style>${signatureHtml(signature, siteUrls.engine)}`}
      />
    </div>
  );
}

function CopyButton({ signature, onCopied }: { signature: Signature; onCopied?: () => void }) {
  async function copy() {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([signatureHtml(signature, siteUrls.engine)], {
            type: "text/html",
          }),
          "text/plain": new Blob([signatureText(signature)], { type: "text/plain" }),
        }),
      ]);
      toast.success("Signaturen er kopieret");
      onCopied?.();
    } catch {
      toast.error("Signaturen kunne ikke kopieres. Prøv igen.");
    }
  }
  return (
    <Button
      type="button"
      size="lg"
      className={onCopied ? undefined : "self-start"}
      onClick={() => void copy()}
    >
      <CopyIcon data-icon="inline-start" />
      Kopiér signatur
    </Button>
  );
}
