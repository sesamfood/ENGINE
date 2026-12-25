import { Clock3Icon } from "lucide-react";
import type { ReactNode } from "react";
import { PixelAvatar } from "@/components/mind/avatar";
import { Progress } from "@/components/ui/progress";
import type { AvatarConfig } from "@/lib/mind/avatar";
import { minutesText } from "@/lib/mind/format";
import { cn } from "@/lib/utils";

export function MindLogo() {
  return (
    <span className="flex items-center gap-2 text-xl leading-none font-extrabold tracking-tight">
      SESAM
      <span className="font-pixel text-sm font-normal text-primary">MIND</span>
    </span>
  );
}

/** The page's name in the brand style, with an optional line in the pixel font. */
export function MindTitle({
  children,
  sub,
  actions,
}: {
  children: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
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

/** Full-width band between black edges, as on the printed timeline. */
export function MindBanner({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "border-y-4 border-foreground bg-primary px-5 py-3 text-center text-xl font-extrabold tracking-tight text-primary-foreground uppercase",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** White card with the title on a blue tab. */
export function MindPanel({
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
    <section className={cn("flex min-w-0 flex-col", className)}>
      <div className="z-10 flex items-center justify-between gap-3">
        <h2 className="rounded-r-full bg-primary py-2 pr-6 pl-4 text-sm font-bold text-primary-foreground uppercase">
          {title}
        </h2>
        {action}
      </div>
      <div className="-mt-3 flex flex-1 flex-col gap-4 rounded-4xl rounded-tl-none bg-card p-4 pt-8 sm:p-6 sm:pt-9">
        {children}
      </div>
    </section>
  );
}

/** Black tag in the pixel font: SHIFT 1, DAG 30. */
export function StageTag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-center rounded-l-full bg-foreground py-2 pr-3 pl-4 font-pixel text-2xs text-background uppercase",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Duration({ minutes, className }: { minutes: number; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-sm font-bold whitespace-nowrap text-primary",
        className,
      )}
    >
      <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <Clock3Icon className="size-4" aria-hidden="true" />
      </span>
      {minutesText(minutes)}
    </span>
  );
}

/** The avatar walks along the bar as modules are approved. */
export function JourneyProgress({
  progress,
  avatar,
}: {
  progress: { done: number; total: number; percent: number };
  avatar: AvatarConfig | null;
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
      <p className="flex justify-between gap-3 text-sm">
        <span>
          {progress.done} af {progress.total} moduler godkendt
        </span>
        <span className="font-pixel text-2xs">{progress.percent}%</span>
      </p>
    </div>
  );
}
