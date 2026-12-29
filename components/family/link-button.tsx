import type { VariantProps } from "class-variance-authority";
import Link from "next/link";
import type { ComponentProps } from "react";
import { buttonAppearance, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A link that looks like a button, and is still announced as a link. */
export function LinkButton({
  variant,
  size,
  appearance,
  className,
  ...props
}: ComponentProps<typeof Link> &
  VariantProps<typeof buttonVariants> &
  VariantProps<typeof buttonAppearance>) {
  return (
    <Link
      className={cn(buttonVariants({ variant, size }), buttonAppearance({ appearance }), className)}
      {...props}
    />
  );
}
