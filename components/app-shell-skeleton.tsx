import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The shell's outline, shown until the signed-in shell can render. */
export function AppShellSkeleton({ label }: { label: string }) {
  return (
    <div className="flex min-h-svh w-full" role="status" aria-label={label}>
      <div className="hidden w-62 shrink-0 flex-col gap-1 border-r bg-sidebar p-2 md:flex [[data-sidebar=collapsed]_&]:w-16">
        <div className="mb-2 flex h-14 items-center justify-center">
          <Skeleton className="size-11" />
        </div>
        {Array.from({ length: 9 }, (_, index) => (
          <div key={index} className="flex h-12 items-center gap-3 px-3">
            <Skeleton className="size-5 shrink-0" />
            <Skeleton
              className={cn(
                "h-4 [[data-sidebar=collapsed]_&]:hidden",
                index % 3 === 0 ? "w-24" : index % 3 === 1 ? "w-32" : "w-20",
              )}
            />
          </div>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-16 items-center gap-3 border-b px-4 md:h-18 md:border-b-0">
          <Skeleton className="size-9" />
          <Skeleton className="h-6 w-40" />
        </div>
        <div className="flex flex-col gap-5 px-4 pt-4">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      </div>
    </div>
  );
}
