const formatter = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 1 });

export function formatTemperature(value: number) {
  return formatter.format(value);
}

// "4,5" or "-18"; null when empty, undefined when invalid.
export function parseTemperature(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return null;
  if (!/^-?\d+(?:\.\d)?$/u.test(normalized)) return undefined;
  const parsed = Number(normalized);
  return parsed >= -100 && parsed <= 100 ? parsed : undefined;
}
