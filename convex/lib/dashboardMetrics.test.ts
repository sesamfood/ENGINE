import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";
import {
  computeWithComparison,
  resolveBuiltinSalesSource,
  salesSourceProviders,
  type DashboardMetricParams,
} from "./dashboardMetrics";

describe("dashboard sales sources", () => {
  test("keeps OnlinePOS as the default for existing sales widgets", () => {
    expect(resolveBuiltinSalesSource("salesRevenue")).toBe("onlinePos");
    expect(resolveBuiltinSalesSource("salesOrderCount")).toBe("onlinePos");
    expect(resolveBuiltinSalesSource("averageBasket")).toBe("onlinePos");
  });

  test("uses only the explicitly selected providers", () => {
    expect(salesSourceProviders("onlinePos")).toEqual(["onlinepos"]);
    expect(salesSourceProviders("wolt")).toEqual(["wolt"]);
    expect(salesSourceProviders("combined")).toEqual(["onlinepos", "wolt"]);
  });

  test("locks Wolt cancellation rate to Wolt", () => {
    expect(resolveBuiltinSalesSource("woltCancellationRate")).toBe("wolt");
    expect(() =>
      resolveBuiltinSalesSource("woltCancellationRate", "combined"),
    ).toThrow(ConvexError);
  });

  test("rejects a sales source on non-sales widgets", () => {
    expect(resolveBuiltinSalesSource("wasteQuantity")).toBeUndefined();
    expect(() =>
      resolveBuiltinSalesSource("wasteQuantity", "wolt"),
    ).toThrow(ConvexError);
  });
});

function makeParams(): DashboardMetricParams {
  const from = Date.UTC(2026, 6, 15);
  const to = Date.UTC(2026, 6, 16);
  const previousFrom = Date.UTC(2026, 6, 14);
  return {
    organizationId: "org-1",
    locations: [],
    scopeSelectsAllLocations: true,
    canUseOrganizationSummaryRange: true,
    compare: false,
    accessGranularity: "detail",
    salesDetailAllowed: true,
    anonymousSeed: "seed",
    ownLocationIds: null,
    from,
    to,
    previousFrom,
    previousTo: from,
    granularity: "day",
    timeZone: "UTC",
    now: to,
    cache: new Map(),
    sharedCache: new Map(),
  };
}

describe("computeWithComparison", () => {
  test("preserves lastYear and previousPeriod comparison when empty previous returns null (e.g. ratios and aggregated Wolt rate)", async () => {
    const base = makeParams();
    const lastYearFrom = Date.UTC(2025, 6, 16);
    const compute = async (params: DashboardMetricParams) => {
      const value =
        params.from === base.from
          ? 50
          : params.from === lastYearFrom
            ? 40
            : params.from === base.previousFrom
              ? 10
              : 0;
      const previousEmpty = params.previousFrom === params.previousTo;
      return {
        unit: "percent" as const,
        series: [
          {
            key: "all",
            label: "Alle lokationer",
            points: [{ t: params.from, value }],
            total: value,
            previousTotal: previousEmpty ? null : 10,
          },
        ],
        headlineTotal: value,
        headlinePrevious: previousEmpty ? null : 10,
      };
    };

    const withLastYear = await computeWithComparison(base, "lastYear", compute);
    expect(withLastYear.comparison).toBe("lastYear");
    expect(withLastYear.series[0].previousTotal).toBe(40);
    expect(withLastYear.headlinePrevious).toBe(40);

    const withoutLastYear = await computeWithComparison(
      base,
      "lastYear",
      async (params) => {
        if (params.from === lastYearFrom) {
          return {
            unit: "percent" as const,
            series: [
              {
                key: "all",
                label: "Alle lokationer",
                points: [{ t: params.from, value: 0 }],
                total: 0,
                previousTotal: null,
              },
            ],
          };
        }
        return compute(params);
      },
    );
    expect(withoutLastYear.comparison).toBe("previousPeriod");
    expect(withoutLastYear.series[0].previousTotal).toBe(10);
    expect(withoutLastYear.headlinePrevious).toBe(10);
  });

  test("skips lastYear when comparable is false", async () => {
    const base = makeParams();
    let calls = 0;
    const result = await computeWithComparison(
      base,
      "lastYear",
      async (params) => {
        calls += 1;
        return {
          unit: "count" as const,
          series: [
            {
              key: "all",
              label: "Alle lokationer",
              points: [{ t: params.from, value: 5 }],
              total: 5,
              previousTotal: null,
            },
          ],
        };
      },
      { comparable: false },
    );
    expect(calls).toBe(1);
    expect(result.comparison).toBe("previousPeriod");
    expect(result.series[0].previousTotal).toBeNull();
  });
});
