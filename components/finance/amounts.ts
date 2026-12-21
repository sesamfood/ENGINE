import { useCallback } from "react";

const dateFormatter = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const formatDate = (value: string) => dateFormatter.format(new Date(`${value}T00:00:00Z`));

export function useMoney(currency: string, maximumFractionDigits = 2) {
  return useCallback(
    (minor: number) => new Intl.NumberFormat("da-DK", { style: "currency", currency, maximumFractionDigits }).format(minor / 100),
    [currency, maximumFractionDigits],
  );
}

// Danish format: optional "." thousands groups and "," decimals, for example -1.250.000,50.
export function parseAmount(value: string) {
  const match = /^(-?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const minor = Number(match[2].replaceAll(".", "")) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] ? -minor : minor;
}

export const amountInput = (minor: number) => String(minor / 100).replace(".", ",");
