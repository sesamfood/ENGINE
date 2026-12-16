import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";

export function transferAggregates(
  items: readonly Pick<
    Doc<"transferItems">,
    "quantity" | "temperatureCelsius" | "maxTemperatureCelsius"
  >[],
) {
  return {
    itemCount: items.length,
    totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
    hasTemperatureDeviation: items.some(
      (item) =>
        item.temperatureCelsius !== undefined &&
        item.maxTemperatureCelsius !== undefined &&
        item.temperatureCelsius > item.maxTemperatureCelsius,
    ),
  };
}

export function requireTemperature(value: number) {
  if (
    !Number.isFinite(value) ||
    value < -100 ||
    value > 100 ||
    !Number.isInteger(value * 10)
  ) {
    throw new ConvexError(
      "Temperaturen skal være mellem -100 og 100 med højst én decimal",
    );
  }
}
