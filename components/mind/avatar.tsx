import { avatarPixels, defaultAvatar, type AvatarConfig } from "@/lib/mind/avatar";
import { cn } from "@/lib/utils";

/** Decorative: always place it next to the person's name. */
export function PixelAvatar({
  config,
  className,
}: {
  config: AvatarConfig | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-end overflow-hidden rounded-xl bg-canvas text-primary",
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges" className="size-full">
        {avatarPixels(config ?? defaultAvatar).map(({ x, y, color, shaded }) => (
          <g key={`${x},${y}`}>
            <rect x={x} y={y} width={1} height={1} fill={color} />
            {shaded ? (
              <rect x={x} y={y} width={1} height={1} className="fill-foreground/25" />
            ) : null}
          </g>
        ))}
      </svg>
    </span>
  );
}
