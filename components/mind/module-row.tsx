import { CheckIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { minutesText } from "@/lib/mind/format";

export type JourneyModule = {
  id: string;
  title: string;
  minutes: number;
  required: boolean;
  approvedAt: number | null;
  ticked: number;
  items: number;
};

export function ModuleRow({
  module,
  href,
  detail,
}: {
  module: JourneyModule;
  href: string;
  detail?: string;
}) {
  const approved = module.approvedAt !== null;
  const facts = [
    detail,
    minutesText(module.minutes),
    module.required ? null : "Valgfrit",
    !approved && module.ticked ? `${module.ticked} af ${module.items} punkter` : null,
  ].filter(Boolean);
  return (
    <Link
      href={href}
      className="group flex min-h-14 items-center gap-3 rounded-xl px-2 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
    >
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-md border-2",
          approved ? "border-success bg-success text-success-foreground" : "border-primary",
        )}
      >
        {approved ? <CheckIcon className="size-5" aria-hidden="true" /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "font-bold wrap-break-word hyphens-auto",
            approved ? "text-muted-foreground" : "text-primary",
          )}
        >
          {module.title}
          {approved ? <span className="sr-only"> (godkendt)</span> : null}
        </span>
        <span className="text-sm text-muted-foreground">{facts.join(" · ")}</span>
      </span>
      <ChevronRightIcon
        className="size-5 shrink-0 text-muted-foreground group-hover:text-foreground"
        aria-hidden="true"
      />
    </Link>
  );
}
