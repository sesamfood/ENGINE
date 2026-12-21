import { scaleToLargerUnit } from "@/lib/unit-system";

const dkkFormatter = new Intl.NumberFormat("da-DK", {
  style: "currency",
  currency: "DKK",
  maximumFractionDigits: 0,
});

const dkkPreciseFormatter = new Intl.NumberFormat("da-DK", {
  style: "currency",
  currency: "DKK",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const compactQuantityFormatter = new Intl.NumberFormat("da-DK", {
  maximumFractionDigits: 2,
});

export function formatDkkWhole(minorUnits: number) {
  return dkkFormatter.format(minorUnits / 100);
}

export function formatDkkPrecise(minorUnits: number) {
  return dkkPreciseFormatter.format(minorUnits / 100);
}

export function formatCompactQuantity(
  quantity: number,
  defaultUnitName: string,
) {
  const scaled = scaleToLargerUnit(quantity, defaultUnitName);
  return `${compactQuantityFormatter.format(scaled.quantity)} ${scaled.unitName}`.trim();
}

export function formatDaysOfCover(days: number) {
  if (!Number.isFinite(days) || days < 0) return null;
  if (days < 1) return "< 1 dag";
  if (days > 30) return "30+ dage";
  const rounded = days < 10 ? Math.round(days * 10) / 10 : Math.round(days);
  return rounded === 1
    ? "1 dag"
    : `${compactQuantityFormatter.format(rounded)} dage`;
}

export const LOW_COVER_DAYS_THRESHOLD = 3;

export type StockMovementKind =
  | "count"
  | "correction"
  | "sale"
  | "transfer"
  | "goodsReceipt"
  | "waste"
  | "staffFood"
  | "badDelivery"
  | "purchase"
  | "invoice"
  | "recipe";

export const MOVEMENT_KIND_LABEL: Record<StockMovementKind, string> = {
  count: "Count",
  correction: "Manuel rettelse",
  sale: "Salg",
  transfer: "Transfer",
  goodsReceipt: "Varemodtagelse",
  waste: "Waste",
  staffFood: "Staff food",
  badDelivery: "Dårlig levering",
  purchase: "Indkøb",
  invoice: "Faktura",
  recipe: "Opskrift",
};
