"use client";

import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { MessageSquarePlusIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { useShellBoot } from "@/lib/shell-boot";

const FeedbackForm = dynamic(
  () =>
    import("@/components/feedback/feedback-form").then(
      (module) => module.FeedbackForm,
    ),
  {
    loading: () => (
      <div
        className="grid min-h-48 place-items-center"
        aria-label="Indlæser formular"
      >
        <Spinner className="size-5" />
      </div>
    ),
  },
);

export function FeedbackDialog({
  permissions,
  compact = false,
}: {
  permissions: readonly string[] | undefined;
  compact?: boolean;
}) {
  const boot = useShellBoot();
  const { isAuthenticated } = useConvexAuth();
  const standaloneEnabled = useQuery(
    api.feedback.isEnabled,
    !boot && isAuthenticated && permissions ? {} : "skip",
  );
  const enabled = boot
    ? boot.data && (boot.data.organization?.feedbackEnabled ?? false)
    : standaloneEnabled;
  const { setOpenMobile } = useSidebar();
  const [open, setOpen] = useState(false);

  if (!permissions || enabled !== true) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setOpenMobile(false);
      }}
    >
      <DialogTrigger
        render={
          compact ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              aria-label="Giv feedback"
            />
          ) : (
            <SidebarMenuButton
              size="lg"
              aria-label="Giv feedback"
              tooltip="Giv feedback"
              appearance="icon"
              className="group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:justify-center"
            />
          )
        }
      >
        <MessageSquarePlusIcon aria-hidden="true" />
        {!compact ? (
          <span className="group-data-[collapsible=icon]:hidden">
            Giv feedback
          </span>
        ) : null}
      </DialogTrigger>

      <DialogContent className="grid max-h-(--spacing-viewport-inset) min-h-0 grid-rows-(--grid-rows-panel) overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Giv feedback</DialogTitle>
          <DialogDescription>
            Fortæl hvad der driller, eller hvad du savner. Vi læser det hele.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <FeedbackForm permissions={permissions} onDone={() => setOpen(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
