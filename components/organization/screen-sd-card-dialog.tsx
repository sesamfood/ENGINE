"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Spinner } from "@/components/ui/spinner";
import { screenHostname, sdCardFiles } from "@/lib/screens-sd-card";

type DirectoryPicker = (options: {
  id: string;
  mode: "readwrite";
}) => Promise<FileSystemDirectoryHandle>;

// Only Chrome and Edge on a computer can write to a folder.
function directoryPicker() {
  return "showDirectoryPicker" in window
    ? (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker
    : null;
}

async function hasFile(directory: FileSystemDirectoryHandle, name: string) {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
}

export function ScreenSdCardDialog({
  screen,
  link,
  onClose,
}: {
  screen: { name: string };
  link: string;
  onClose: () => void;
}) {
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [sshKey, setSshKey] = useState("");
  const [busy, setBusy] = useState(false);
  const pick = directoryPicker();

  async function buildFiles() {
    const response = await fetch("/screens/raspberry-pi-setup.sh");
    if (!response.ok) throw new Error("setup script");
    return sdCardFiles({
      link,
      setupScript: await response.text(),
      hostname: screenHostname(screen.name),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      wifi: ssid.trim() ? { ssid: ssid.trim(), password } : null,
      sshKey,
    });
  }

  async function writeToCard() {
    if (!pick) return;
    let directory: FileSystemDirectoryHandle;
    try {
      directory = await pick({ id: "screen-sd-card", mode: "readwrite" });
    } catch {
      return; // Cancelled.
    }
    setBusy(true);
    try {
      if (!(await hasFile(directory, "cmdline.txt"))) {
        toast.error("Vælg SD-kortets drev, der hedder bootfs");
        return;
      }
      if (!(await hasFile(directory, "user-data"))) {
        toast.error("Kortet har en for gammel version. Skriv Raspberry Pi OS Lite (64-bit) på kortet igen.");
        return;
      }
      for (const file of await buildFiles()) {
        const writable = await (await directory.getFileHandle(file.name, { create: true })).createWritable();
        await writable.write(file.content);
        await writable.close();
      }
      toast.success("SD-kortet er klar. Skub det ud, og sæt det i skærmen.");
      onClose();
    } catch {
      toast.error("Filerne kunne ikke skrives til kortet. Prøv igen, eller hent filerne.");
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    try {
      for (const file of await buildFiles()) {
        const url = URL.createObjectURL(new Blob([file.content], { type: "application/octet-stream" }));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = file.name;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      toast.success("Filerne er hentet. Kopiér dem til SD-kortets bootfs-drev, og erstat de eksisterende.");
      onClose();
    } catch {
      toast.error("Filerne kunne ikke laves. Prøv igen.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Klargør SD-kort</DialogTitle>
          <DialogDescription>
            {screen.name} sætter sig selv op, første gang den tændes. Der skal ikke bruges tastatur.
          </DialogDescription>
        </DialogHeader>
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
          <li>Skriv Raspberry Pi OS Lite (64-bit) på kortet med Raspberry Pi Imager. Spring tilpasning over.</li>
          <li>Skriv filerne nedenfor til kortets drev, der hedder bootfs.</li>
          <li>Sæt kortet i skærmen, og tænd den. Første opstart tager 10-20 minutter.</li>
        </ol>
        <FieldGroup>
          <Field data-disabled={busy}>
            <FieldLabel htmlFor="sd-wifi">Wi-Fi-netværk</FieldLabel>
            <Input
              id="sd-wifi"
              className="h-11"
              value={ssid}
              disabled={busy}
              autoComplete="off"
              placeholder="Tomt ved netværkskabel"
              onChange={(event) => setSsid(event.target.value)}
            />
          </Field>
          {ssid.trim() ? (
            <Field data-disabled={busy}>
              <FieldLabel htmlFor="sd-wifi-password">Wi-Fi-adgangskode</FieldLabel>
              <PasswordInput
                id="sd-wifi-password"
                className="h-11"
                value={password}
                disabled={busy}
                autoComplete="off"
                onChange={(event) => setPassword(event.target.value)}
              />
              <FieldDescription>Gemmes kun på SD-kortet.</FieldDescription>
            </Field>
          ) : null}
          <Field data-disabled={busy}>
            <div className="flex items-center gap-1">
              <FieldLabel htmlFor="sd-ssh">SSH-nøgle (valgfri)</FieldLabel>
              <HelpTooltip
                label="SSH-nøgle"
                content="Giver fjernadgang til fejlsøgning. Indsæt en offentlig nøgle, fx ssh-ed25519 …. Uden nøgle er fjernadgang slået fra."
              />
            </div>
            <Input
              id="sd-ssh"
              className="h-11"
              value={sshKey}
              disabled={busy}
              autoComplete="off"
              placeholder="ssh-ed25519 …"
              onChange={(event) => setSshKey(event.target.value)}
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="outline" size="lg" disabled={busy} onClick={onClose}>
            Annullér
          </Button>
          <Button
            type="button"
            variant={pick ? "outline" : "default"}
            size="lg"
            disabled={busy}
            onClick={() => void download()}
          >
            Hent filer
          </Button>
          {pick ? (
            <Button type="button" size="lg" disabled={busy} onClick={() => void writeToCard()}>
              {busy ? <Spinner data-icon="inline-start" /> : null}
              Skriv til SD-kort
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
