import type { FunctionReturnType } from "convex/server";
import { Badge } from "@/components/ui/badge";
import type { api } from "@/convex/_generated/api";
import { countText, minutesText } from "@/lib/family/format";

/** A module or lesson as its editors see it in a list. */
export function ModuleText({
  training,
}: {
  training: NonNullable<
    FunctionReturnType<typeof api.family.courses.getForEdit>
  >["lessons"][number];
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col py-1">
      <span className="font-medium wrap-break-word">{training.title}</span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        {training.blocks
          ? [
              minutesText(training.minutes),
              training.questions && countText(training.questions, "quizspørgsmål", "quizspørgsmål"),
              training.items && `${countText(training.items, "punkt", "punkter")} til onboarderen`,
              !training.required && "Valgfrit",
            ]
              .filter(Boolean)
              .join(" · ")
          : "Intet indhold endnu"}
        {training.status === "draft" ? <Badge variant="paused">Kladde</Badge> : null}
      </span>
    </span>
  );
}
