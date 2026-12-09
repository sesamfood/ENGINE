"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

const HelpSearchContent = dynamic(
  () =>
    import("./help-search-content").then((module) => module.HelpSearchContent),
  {
    loading: () => (
      <div className="flex flex-col gap-2 p-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    ),
  },
);

function useShortcutLabel() {
  const [label, setLabel] = useState("Ctrl K");
  useEffect(() => {
    if (!/mac|iphone|ipad/i.test(navigator.userAgent)) return;
    const timeout = window.setTimeout(() => setLabel("⌘ K"));
    return () => window.clearTimeout(timeout);
  }, []);
  return label;
}

export type HelpSearchDocument = {
  href: string;
  feature: string;
  label: string;
  summary: string;
  sections: { id: string; title: string; text: string }[];
};

export function HelpSearch({ documents }: { documents: HelpSearchDocument[] }) {
  const shortcutLabel = useShortcutLabel();
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (document.querySelector('[role="dialog"]') && !open) return;
        event.preventDefault();
        setOpen(!open);
      }
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="lg"
            appearance="spaced"
            className="min-h-11 w-full justify-start"
          />
        }
        aria-label="Søg i hjælpen"
      >
        <SearchIcon aria-hidden="true" />
        <span className="hidden sm:inline">Søg i hjælpen…</span>
        <span className="sm:hidden">Søg</span>
        <kbd className="ml-auto hidden rounded border px-1.5 py-0.5 text-xs text-muted-foreground md:pointer-fine:block">
          {shortcutLabel}
        </kbd>
      </DialogTrigger>
      <DialogContent
        appearance="search"
        className="overflow-hidden sm:max-w-xl [&_[data-slot=dialog-close]]:top-4 [&_[data-slot=dialog-close]]:right-3 [&_[data-slot=dialog-close]]:size-11"
        initialFocus={inputRef}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Søg i hjælpen</DialogTitle>
          <DialogDescription>
            Find funktioner, opsætning og svar på spørgsmål.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <HelpSearchContent
            documents={documents}
            inputRef={inputRef}
            onSelect={() => setOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
