import { CheckIcon, ChevronRightIcon, HourglassIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { minutesText } from "@/lib/family/format";

export type JourneyModule = {
  id: string;
  title: string;
  minutes: number;
  required: boolean;
  approvedAt: number | null;
  ticked: number;
  items: number;
  studiedAt: number | null;
  quiz: { correct: number; total: number } | null;
};

export function ModuleRow({
  module,
  href,
  detail,
  deadline,
  waitingLabel = "Venter på din onboarder",
  showQuiz = false,
}: {
  module: JourneyModule;
  href: string;
  detail?: string;
  deadline?: ReactNode;
  /** Shown when the employee is done and the onboarder is not. */
  waitingLabel?: string;
  showQuiz?: boolean;
}) {
  const approved = module.approvedAt !== null;
  const waiting = !approved && module.studiedAt !== null;
  const facts = [
    detail,
    minutesText(module.minutes),
    module.required ? null : "Valgfrit",
    showQuiz && module.quiz ? `Quiz ${module.quiz.correct} af ${module.quiz.total}` : null,
    !approved && module.ticked ? `${module.ticked} af ${module.items} punkter` : null,
  ].filter(Boolean);
  return (
    <Link
      href={href}
      className="group flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
    >
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-md border",
          approved
            ? "border-success bg-success text-success-foreground"
            : waiting
              ? "border-primary text-primary"
              : "border-input",
        )}
      >
        {approved ? (
          <CheckIcon className="size-4" aria-hidden="true" />
        ) : waiting ? (
          <HourglassIcon className="size-4" aria-hidden="true" />
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "font-medium wrap-break-word hyphens-auto",
            approved && "text-muted-foreground",
          )}
        >
          {module.title}
          {approved ? <span className="sr-only"> (gennemført)</span> : null}
        </span>
        <span className="text-sm text-muted-foreground">{facts.join(" · ")}</span>
        {deadline}
        {waiting && waitingLabel ? <span className="text-sm font-medium text-primary">{waitingLabel}</span> : null}
      </span>
      <ChevronRightIcon
        className="size-5 shrink-0 text-muted-foreground group-hover:text-foreground"
        aria-hidden="true"
      />
    </Link>
  );
}
