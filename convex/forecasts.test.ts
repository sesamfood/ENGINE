/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { FORECAST_MODEL_VERSION } from "../lib/sales-forecast";
import { FORECAST_WEATHER_PROVIDER } from "./lib/forecastValidators";

const modules = import.meta.glob("./**/*.ts");
const NOW = Date.parse("2026-12-09T11:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

async function seedForecast(t: ReturnType<typeof convexTest>, warning?: string) {
  return await t.run(async (ctx) => {
    const locationId = await ctx.db.insert("locations", {
      organizationId: "org-1",
      name: "Centrum",
      normalizedName: "centrum",
      timeZone: "Europe/Copenhagen",
    });
    await ctx.db.insert("onlinePosSyncStatus", {
      organizationId: "org-1",
      locationId,
      state: "idle",
      runToken: "run-1",
      updatedAt: NOW,
    });
    // Weather and snapshot from 7h ago: past the old 5h cache, before the 6h cron's second tick.
    const fetchedAt = NOW - 7 * 3_600_000;
    return await ctx.db.insert("locationForecasts", {
      organizationId: "org-1",
      locationId,
      profile: { source: "google" },
      timeZone: "Europe/Copenhagen",
      revision: 1,
      conditions: [],
      weatherProvider: FORECAST_WEATHER_PROVIDER,
      weatherUpdatedAt: fetchedAt,
      snapshot: {
        modelVersion: FORECAST_MODEL_VERSION,
        points: [],
        historyDays: 90,
        weatherDays: 0,
        holidayDays: 0,
        weatherLearned: false,
        holidaysLearned: false,
      },
      snapshotSalesRunToken: "run-1",
      updatedAt: fetchedAt,
      ...(warning ? { warning } : {}),
    });
  });
}

test("claim springer over, når vejr er cachet og salg er uændret", async () => {
  const t = convexTest(schema, modules);
  const forecastId = await seedForecast(t);
  expect(await t.mutation(internal.forecasts.claim, { forecastId })).toBeNull();
});

test("claim kører igen efter en fejlet opdatering", async () => {
  const t = convexTest(schema, modules);
  const forecastId = await seedForecast(t, "Prognosen kunne ikke opdateres. Prøv igen senere.");
  expect(await t.mutation(internal.forecasts.claim, { forecastId })).not.toBeNull();
});
