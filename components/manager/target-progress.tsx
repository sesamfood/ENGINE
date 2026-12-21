import { Progress } from "@/components/ui/progress";
import type { MetricDefinition } from "@/lib/dashboard/registry";
import type { TargetPeriod } from "@/lib/dashboard/types";

export const periodTitles: Record<TargetPeriod, string> = { day: "I dag", week: "Denne uge", month: "Denne måned" };

export function isOverLimit(metric: MetricDefinition, current: number | null, goal: number | null) {
  return metric.direction === "down-good" && current !== null && goal !== null && current > goal;
}

export function TargetProgress({ metric, current, goal }: {
  metric: MetricDefinition;
  current: number | null;
  goal: number | null;
}) {
  const ceiling = metric.direction === "down-good";
  const overLimit = isOverLimit(metric, current, goal);
  const ratio = goal !== null && current !== null && goal > 0 ? current / goal : null;
  const reached = goal !== null && current !== null && (ceiling ? current <= goal : current >= goal);
  return (
    <>
      <Progress
        value={ratio === null ? (overLimit ? 100 : 0) : Math.min(100, Math.round(ratio * 100))}
        size="lg"
        tone={reached ? "success" : overLimit ? "destructive" : "default"}
        aria-label={`Fremgang mod målet for ${metric.label}`}
      />
      <p className="text-sm text-muted-foreground">
        {goal === null
          ? "Målet kan ikke beregnes uden data for sammenligningsperioden"
          : ratio === null
            ? overLimit ? "Over loftet" : "Ingen data endnu"
            : ceiling
              ? reached ? `${Math.round(ratio * 100)} % af loftet er brugt` : `${Math.round((ratio - 1) * 100)} % over loftet`
              : reached ? "Målet er nået" : `${Math.round(ratio * 100)} % af målet`}
      </p>
    </>
  );
}
