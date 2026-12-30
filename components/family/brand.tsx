import { Clock3Icon } from "lucide-react";
import type { ReactNode } from "react";
import { PixelAvatar } from "@/components/family/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { StoredAvatar } from "@/lib/family/avatar";
import { minutesText } from "@/lib/family/format";
import { cn } from "@/lib/utils";

export function FamilyLogo() {
  return <span className="text-lg leading-none font-semibold tracking-tight">SESAM FAMILY</span>;
}

/** The page's name in the brand style, with an optional line in the pixel font. */
export function FamilyTitle({
  children,
  sub,
  actions,
}: {
  children: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex min-w-0 flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="text-3xl leading-none font-extrabold tracking-tight wrap-break-word text-primary uppercase sm:text-5xl">
          {children}
        </h1>
        {sub ? (
          <p className="font-pixel text-xs leading-relaxed uppercase sm:text-sm">{sub}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

export function FamilyPanel({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
        {action ? <CardAction>{action}</CardAction> : null}
      </CardHeader>
      <CardContent appearance="stacked">{children}</CardContent>
    </Card>
  );
}

export function StageTag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Badge variant="secondary" className={className}>
      {children}
    </Badge>
  );
}

export function Duration({ minutes, className }: { minutes: number; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap text-muted-foreground",
        className,
      )}
    >
      <Clock3Icon className="size-4" aria-hidden="true" />
      {minutesText(minutes)}
    </span>
  );
}

/** The avatar walks along the bar as modules are approved. */
export function JourneyProgress({
  progress,
  waiting = 0,
  avatar,
}: {
  progress: { done: number; total: number; percent: number };
  /** Modules the onboarder has not signed off yet. */
  waiting?: number;
  avatar: StoredAvatar | null;
}) {
  const steps = [...Array(20).keys()];
  const position = Math.min(19, Math.floor(progress.percent / 5));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex" aria-hidden="true">
        {steps.map((step) => (
          <span
            key={step}
            className={cn(
              "flex w-0 grow",
              step === 0 ? "justify-start" : step === 19 ? "justify-end" : "justify-center",
            )}
          >
            {step === position ? <PixelAvatar config={avatar} className="size-12" /> : null}
          </span>
        ))}
      </div>
      <Progress value={progress.percent} size="lg" aria-label="Fremgang i onboarding" />
      <p className="flex justify-between gap-3 text-sm text-muted-foreground">
        <span>
          {progress.done} af {progress.total} lektioner gennemført
          {waiting ? `, ${waiting} venter på onboarder` : null}
        </span>
        <span className="tabular-nums">{progress.percent}%</span>
      </p>
    </div>
  );
}
