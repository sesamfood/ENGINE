"use client";

import { useState } from "react";
import { getFunctionName, type PaginationResult } from "convex/server";
import { convexToJson, type Value } from "convex/values";
import type {
  PaginatedQueryArgs,
  PaginatedQueryItem,
  PaginatedQueryReference,
} from "convex/react";
import { useQueries } from "convex-helpers/react/cache/hooks";
import { useActiveOrganization } from "@/lib/active-organization";
import { useShellBoot } from "@/lib/shell-boot";

// Each query may return smaller pages than this.
const COMPLETE_CATALOG_PAGE_SIZE = 250;

type ListArgs<Query extends PaginatedQueryReference> =
  PaginatedQueryArgs<Query> & Record<string, Value | undefined>;

// Registration forms need the complete catalog before choosing products or units.
// usePaginatedQuery gives every visit its own arguments. These are the same each
// time, so a catalog that is already loaded shows at once.
export function useCompleteCatalog<Query extends PaginatedQueryReference>(
  query: Query,
  // Several arguments load at the same time and are joined into one list.
  args: ListArgs<Query> | ListArgs<Query>[] | "skip",
  pageSize = COMPLETE_CATALOG_PAGE_SIZE,
) {
  const organizationId = useActiveOrganization().data?.id;
  const userId = useShellBoot()?.data?.userId ?? null;
  const parts = args === "skip" ? [] : Array.isArray(args) ? args : [args];
  const key = args !== "skip" && organizationId
    ? JSON.stringify([
        getFunctionName(query),
        parts.map((part) => convexToJson(part)),
        userId,
        organizationId,
      ])
    : null;
  type Page = PaginatedQueryItem<Query>[];
  type State = {
    key: string | null;
    // Raised when a deploy makes the known cursors invalid.
    attempt: number;
    // The cursors of the pages known so far, for each of the arguments.
    cursors: (string | null)[][];
    // The last complete list, and the pages it was made from.
    pages: Page[];
    products: Page | undefined;
  };
  const empty = (attempt = 0): State => ({
    key,
    attempt,
    cursors: parts.map(() => [null]),
    pages: [],
    products: undefined,
  });
  const [state, setState] = useState<State>(empty);
  const current = state.key === key ? state : empty();

  const results = useQueries(
    key === null
      ? {}
      : Object.fromEntries(
          current.cursors.flatMap((cursors, part) =>
            cursors.map((cursor, index) => [
              `${part}:${index}`,
              {
                query,
                args: {
                  ...parts[part],
                  paginationOpts: {
                    numItems: pageSize,
                    cursor,
                    ...(current.attempt ? { id: current.attempt } : {}),
                  },
                },
              },
            ]),
          ),
        ),
  );

  // Follow each page to the next. A page that changes its end moves the rest.
  const pages: Page[] = [];
  let complete = key !== null;
  let restart = false;
  let moved = false;
  const nextCursors = current.cursors.map((known, part) => {
    const cursors: (string | null)[] = [null];
    for (let index = 0; index < known.length; index += 1) {
      const result = results[`${part}:${index}`] as
        | PaginationResult<PaginatedQueryItem<Query>>
        | Error
        | undefined;
      if (result instanceof Error) {
        if (!result.message.includes("InvalidCursor")) throw result;
        restart = true;
        break;
      }
      if (!result || known[index] !== cursors[index]) break;
      pages.push(result.page);
      if (result.isDone) return known;
      cursors.push(result.continueCursor);
    }
    complete = false;
    if (
      cursors.length <= known.length &&
      cursors.every((cursor, index) => cursor === known[index])
    )
      return known;
    moved = true;
    return cursors;
  });
  const samePages =
    current.products !== undefined &&
    pages.length === current.pages.length &&
    pages.every((page, index) => page === current.pages[index]);
  const products =
    !complete || samePages ? current.products : pages.flat();
  if (restart) {
    setState({ ...empty(current.attempt + 1), products: current.products });
  } else if (current !== state || moved || products !== current.products) {
    setState({
      key,
      attempt: current.attempt,
      cursors: moved ? nextCursors : current.cursors,
      pages: complete ? pages : current.pages,
      products,
    });
  }
  return products;
}
