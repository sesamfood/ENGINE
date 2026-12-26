"use client";

import { useDeferredValue, type ReactNode } from "react";

/**
 * Shows the first items at once and the rest right after, so a long list never
 * holds up opening the page, typing in its search field, or changing tab.
 * Mount it when the items are loaded.
 */
export function DeferredList<Item>({
  items,
  first = 24,
  children,
}: {
  items: Item[];
  first?: number;
  children: (items: Item[]) => ReactNode;
}) {
  return children(useDeferredValue(items, items.slice(0, first)));
}
