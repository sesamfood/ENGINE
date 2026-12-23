import type { OptimisticLocalStore } from "convex/browser";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";

/**
 * Changes every loaded result of a query at once, whatever its arguments.
 * Return the same value to leave a result alone.
 */
export function updateLoadedQueries<Query extends FunctionReference<"query">>(
  store: OptimisticLocalStore,
  query: Query,
  change: (
    value: FunctionReturnType<Query>,
    args: FunctionArgs<Query>,
  ) => FunctionReturnType<Query>,
) {
  for (const { args, value } of store.getAllQueries(query)) {
    if (value === undefined) continue;
    const next = change(value, args);
    if (next !== value) store.setQuery(query, args, next);
  }
}
