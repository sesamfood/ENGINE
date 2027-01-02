"use client"

import { cva, type VariantProps } from "class-variance-authority"
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"

import { cn } from "@/lib/utils"

function Collapsible({ ...props }: CollapsiblePrimitive.Root.Props) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />
}

const collapsibleTriggerAppearance = cva("", {
  variants: {
    appearance: {
      card: "group flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl p-(--card-spacing) text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset",
    },
  },
})

function CollapsibleTrigger({
  className,
  appearance,
  ...props
}: CollapsiblePrimitive.Trigger.Props &
  VariantProps<typeof collapsibleTriggerAppearance>) {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      className={cn(collapsibleTriggerAppearance({ appearance }), className)}
      {...props}
    />
  )
}

const collapsibleContentAppearance = cva("", {
  variants: {
    appearance: {
      inset: "pb-2",
      card: "pb-(--card-spacing)",
    },
  },
})

function CollapsibleContent({
  className,
  appearance,
  ...props
}: CollapsiblePrimitive.Panel.Props &
  VariantProps<typeof collapsibleContentAppearance>) {
  return (
    <CollapsiblePrimitive.Panel
      data-slot="collapsible-content"
      className={cn(collapsibleContentAppearance({ appearance }), className)}
      {...props}
    />
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
