"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { FileTextIcon } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { HelpSearchDocument } from "./help-search";

function normalizeSearch(value: string) {
  return value
    .toLocaleLowerCase("da")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o");
}

export function HelpSearchContent({
  documents,
  inputRef,
  onSelect,
}: {
  documents: HelpSearchDocument[];
  inputRef: RefObject<HTMLInputElement | null>;
  onSelect: () => void;
}) {
  const [query, setQuery] = useState("");
  const router = useRouter();

  useEffect(() => {
    inputRef.current?.focus();
  }, [inputRef]);

  const normalizedQuery = normalizeSearch(query).trim();
  const words = normalizedQuery.split(/\s+/).filter(Boolean);
  const indexed = useMemo(
    () =>
      documents.map((document) => ({
        ...document,
        titleText: normalizeSearch(`${document.feature} ${document.label}`),
        searchText: normalizeSearch(
          [
            document.feature,
            document.label,
            document.summary,
            ...document.sections.map(
              (section) => `${section.title} ${section.text}`,
            ),
          ].join(" "),
        ),
        normalizedSections: document.sections.map((section) => ({
          ...section,
          normalizedText: normalizeSearch(
            `${document.feature} ${section.title} ${section.text}`,
          ),
        })),
      })),
    [documents],
  );
  const matches = indexed
    .filter((document) =>
      words.every((word) => document.searchText.includes(word)),
    )
    .map((document) => {
      const titleMatch = words.every((word) =>
        document.titleText.includes(word),
      );
      const section =
        words.length && !titleMatch
          ? document.normalizedSections.find((item) =>
              words.every((word) => item.normalizedText.includes(word)),
            )
          : undefined;
      return { ...document, section, score: titleMatch ? 2 : section ? 1 : 0 };
    })
    .sort((a, b) => b.score - a.score);
  const results = normalizedQuery
    ? matches
    : indexed
        .filter((document) => document.label === "Overblik")
        .map((document) => ({ ...document, section: undefined, score: 0 }));

  return (
    <Command
      label="Søgeord"
      shouldFilter={false}
      loop
      appearance="search"
      className="[&_[data-slot=input-group]]:h-12"
    >
      <CommandInput
        ref={inputRef}
        value={query}
        onValueChange={setQuery}
        placeholder="Søg i hjælpen…"
        aria-label="Søgeord"
        className="min-h-11"
      />
      <CommandList
        label="Søgeresultater"
        className="max-h-(--spacing-help-search)"
      >
        <CommandEmpty>
          Ingen resultater. Prøv et andet søgeord.
        </CommandEmpty>
        <CommandGroup heading={normalizedQuery ? "Søgeresultater" : "Emner"}>
          {results.map((result) => (
            <CommandItem
              key={result.href}
              value={result.href}
              onSelect={() => {
                onSelect();
                setQuery("");
                router.push(
                  result.href +
                    (result.section ? `#${result.section.id}` : ""),
                );
              }}
              appearance="search"
              className="min-h-11 cursor-pointer"
            >
              <FileTextIcon aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate">
                  {result.label === "Overblik"
                    ? result.feature
                    : result.label}
                </span>
                {result.label !== "Overblik" && (
                  <span className="truncate text-xs text-muted-foreground">
                    {result.feature}
                    {result.section ? ` › ${result.section.title}` : ""}
                  </span>
                )}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
      <div className="flex items-center justify-between gap-3 border-t px-2 py-2 text-xs text-muted-foreground">
        <p role="status">
          {normalizedQuery
            ? `${results.length} ${results.length === 1 ? "side fundet" : "sider fundet"}`
            : "Søg i alle guider"}
        </p>
        <span className="hidden items-center gap-3 sm:flex" aria-hidden="true">
          <span>
            <kbd>↑↓</kbd> Vælg
          </span>
          <span>
            <kbd>Enter</kbd> Åbn
          </span>
          <span>
            <kbd>Esc</kbd> Luk
          </span>
        </span>
      </div>
    </Command>
  );
}
