"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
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

type Question = {
  title: string;
  description: ReactNode;
  confirm: string;
  /** Resolves to true when the dialog may close. */
  onConfirm: () => Promise<boolean>;
};

/** Asks before something is deleted. Opened from a menu, where a button cannot hold it. */
export function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirm,
  onConfirm,
  children,
}: Question & { open: boolean; onClose: () => void; children?: ReactNode }) {
  const [pending, setPending] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Annullér</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              const done = await onConfirm();
              setPending(false);
              if (done) onClose();
            }}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A button that asks first. */
export function ConfirmButton({
  title,
  description,
  confirm,
  onConfirm,
  children,
  ...button
}: Omit<ComponentProps<typeof Button>, "title" | "onClick"> & Question) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="destructive" {...button} onClick={() => setOpen(true)}>
        {children}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        description={description}
        confirm={confirm}
        onConfirm={onConfirm}
      />
    </>
  );
}
