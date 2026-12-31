"use client";

import { useMutation } from "convex/react";
import { CheckIcon, ChevronsRightIcon } from "lucide-react";
import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/convex/_generated/api";
import { getUserErrorMessage } from "@/lib/user-errors";
import { cn } from "@/lib/utils";

const DEMO_THRESHOLD = 72;
const DEMO_MAX_DRAG = 136;

export function AnnouncementReadIntroDialog({ open }: { open: boolean }) {
  const dismiss = useMutation(api.family.announcements.dismissReadIntro);
  const [closed, setClosed] = useState(false);
  const [interacted, setInteracted] = useState(false);
  const [triedSwipe, setTriedSwipe] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [offset, setOffset] = useState(0);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number } | null>(null);

  const isOpen = open && !closed;

  function resetDrag() {
    dragRef.current = null;
    setDragging(false);
    setOffset(0);
  }

  async function handleConfirm() {
    setClosed(true);
    try {
      await dismiss({});
    } catch (error) {
      setClosed(false);
      toast.error(getUserErrorMessage(error, "Kunne ikke gemme. Prøv igen."));
    }
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    resetDrag();
    if (triedSwipe || event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setInteracted(true);
    setDragging(true);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.pointerType === "mouse" && event.buttons === 0) {
      resetDrag();
      return;
    }
    const dx = event.clientX - drag.startX;
    if (dx <= 0) {
      setOffset(0);
      return;
    }
    const clamped =
      dx <= DEMO_MAX_DRAG ? dx : DEMO_MAX_DRAG + (dx - DEMO_MAX_DRAG) * 0.2;
    setOffset(clamped);
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    resetDrag();
    if (!cancelled && dx >= DEMO_THRESHOLD) {
      setTriedSwipe(true);
    }
  }

  const ready = offset >= DEMO_THRESHOLD;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setClosed(true);
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Markér altid nyheder som læst</DialogTitle>
          <DialogDescription>
            Når du har læst en nyhed på forsiden, skal du altid markere den som læst, så afsenderen og administratorer kan se, hvem der har læst den.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="relative overflow-hidden rounded-xl ring-1 ring-foreground/10">
            <div
              className={cn(
                "pointer-events-none absolute inset-px flex items-center gap-2 rounded-xl bg-success px-4 text-sm font-semibold text-success-foreground transition-opacity",
                triedSwipe && !dragging ? "opacity-0" : "opacity-100",
              )}
              aria-hidden="true"
            >
              <span
                data-ready={ready ? "true" : "false"}
                className={cn(
                  "flex size-8 items-center justify-center rounded-full bg-success-foreground/20",
                  dragging ? "swipe-check-cue" : !triedSwipe && "swipe-demo-badge",
                )}
              >
                <CheckIcon className="size-4" />
              </span>
            </div>

            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={(event) => finishDrag(event, false)}
              onPointerCancel={(event) => finishDrag(event, true)}
              onLostPointerCapture={() => {
                if (dragRef.current) resetDrag();
              }}
              data-dragging={dragging ? "true" : "false"}
              style={
                interacted && !triedSwipe
                  ? ({ "--swipe-x": `${offset}px` } as CSSProperties)
                  : undefined
              }
              className={cn(
                "relative flex touch-pan-y flex-col gap-2 rounded-xl bg-card p-4 text-card-foreground select-none",
                triedSwipe
                  ? "read-card-pulse"
                  : interacted
                    ? "swipe-card cursor-grab"
                    : "swipe-demo-card cursor-grab",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <Badge variant="default">Vigtigt</Badge>
                {triedSwipe ? (
                  <span
                    role="status"
                    className="read-confirm-pop flex items-center gap-1 text-xs font-medium text-success"
                  >
                    <CheckIcon className="size-3.5" aria-hidden="true" />
                    Læst
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    Swipe til højre
                    <ChevronsRightIcon className="swipe-hint-nudge size-3.5" aria-hidden="true" />
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold">Ny sommermenu starter fredag</p>
              <p className="text-xs text-muted-foreground">
                Husk at gennemgå de nye opskrifter inden din næste vagt.
              </p>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {triedSwipe
              ? "Sådan! Du kan altid swipe på en nyhed eller trykke på knappen for at markere den som læst."
              : "Prøv at swipe kortet ovenfor — eller brug knappen \"Markér som læst\" på hver nyhed."}
          </p>
        </div>

        <DialogFooter>
          <Button type="button" size="lg" onClick={() => void handleConfirm()}>
            Forstået
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
