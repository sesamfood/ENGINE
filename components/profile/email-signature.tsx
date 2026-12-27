"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { CopyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { MindPanel } from "@/components/mind/brand";
import { useSave } from "@/components/mind/use-save";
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
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { signatureHtml, signatureText, type Signature } from "@/lib/email-signature";
import { phonePattern } from "@/lib/mind/info";

/**
 * The user's e-mail signature on the profile pages in SESAM MIND and ENGINE. Set `prompting`
 * after saving anything the signature shows, so the user copies the new one.
 */
export function EmailSignature({
  prompting,
  onPrompting,
}: {
  prompting: boolean;
  onPrompting: (prompting: boolean) => void;
}) {
  const signature = useQuery(api.signature.get);
  if (!signature) return null;
  return (
    <MindPanel title="E-mailsignatur">
      <SignatureForm signature={signature} onSaved={() => onPrompting(true)} />
      <Preview signature={signature} />
      <p className="text-sm text-muted-foreground">
        Kopiér signaturen, og indsæt den under signaturer i dit mailprogram.
      </p>
      <CopyButton signature={signature} />
      <Dialog open={prompting} onOpenChange={onPrompting}>
        <DialogContent className="sm:max-w-xl">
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
    </MindPanel>
  );
}

function SignatureForm({ signature, onSaved }: { signature: Signature; onSaved: () => void }) {
  const save = useMutation(api.signature.save);
  const { pending, run } = useSave();
  const [title, setTitle] = useState(signature.title);
  const [phone, setPhone] = useState(signature.phone);
  const invalidPhone = Boolean(phone.trim()) && !phonePattern.test(phone.trim());
  const changed = title.trim() !== signature.title || phone.trim() !== signature.phone;

  return (
    <form
      className="flex flex-col items-start gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const saved = await run(() => save({ title, phone }), {
          success: "Signaturen er gemt",
          failure: "Signaturen kunne ikke gemmes. Prøv igen.",
        });
        if (saved) onSaved();
      }}
    >
      <div className="grid w-full gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="signature-title">Titel</FieldLabel>
          <Input
            id="signature-title"
            autoComplete="organization-title"
            maxLength={80}
            value={title}
            disabled={pending}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <Field data-invalid={invalidPhone}>
          <FieldLabel htmlFor="signature-phone">Telefon</FieldLabel>
          <Input
            id="signature-phone"
            type="tel"
            autoComplete="tel"
            maxLength={21}
            placeholder="+45 12 34 56 78"
            value={phone}
            disabled={pending}
            aria-invalid={invalidPhone}
            aria-describedby={invalidPhone ? "signature-phone-error" : undefined}
            onChange={(event) => setPhone(event.target.value)}
          />
          {invalidPhone ? (
            <FieldError id="signature-phone-error">Angiv et gyldigt telefonnummer</FieldError>
          ) : null}
        </Field>
      </div>
      <Button type="submit" size="lg" disabled={pending || !changed || invalidPhone}>
        {pending ? <Spinner data-icon="inline-start" /> : null}
        Gem titel og telefon
      </Button>
    </form>
  );
}

/** Shown in a frame, so the app's styles can't make it look different from the e-mail. */
function Preview({ signature }: { signature: Signature }) {
  return (
    <iframe
      title="Forhåndsvisning af din e-mailsignatur"
      sandbox=""
      className="h-36 w-full sm:h-54 rounded-lg border"
      srcDoc={`<!doctype html><style>body{margin:0;background:#eaeaea}@media(max-width:480px){body>table{zoom:.55}}</style>${signatureHtml(signature, window.location.origin)}`}
    />
  );
}

function CopyButton({ signature, onCopied }: { signature: Signature; onCopied?: () => void }) {
  async function copy() {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([signatureHtml(signature, window.location.origin)], {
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
    <Button type="button" size="lg" className="self-start" onClick={() => void copy()}>
      <CopyIcon data-icon="inline-start" />
      Kopiér signatur
    </Button>
  );
}
