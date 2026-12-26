import {
  getOnlinePosLocationMaster,
  onlinePosCatalogId,
} from "../integrations/onlinepos/lib/connections";
import { ConvexError } from "convex/values";
import type {
  DocumentByInfo,
  GenericTableInfo,
  OrderedQuery,
} from "convex/server";
import { addDays } from "../../lib/date";
import { dashboardDatasets } from "../../lib/dashboard/datasets";
import type {
  CustomMetricDimensionFilter,
  CustomMetricQuerySpec,
  CustomMetricSpec,
  MetricResult,
  MetricUnit,
} from "../../lib/dashboard/types";
import type { DataGranularity } from "../../lib/auth-permissions";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  aggregateLocationLabel,
  cached,
  cachedShared,
  dashboardSummaryRows,
  dateKey,
  getOnlinePosDashboardHealth,
  onlinePosDailyCoverage,
  workfeedMetricCoverage,
  zonedStart,
  type DashboardMetricParams,
} from "./dashboardMetrics";
import { MAX_PRODUCT_CATEGORIES } from "./productCategories";
import { resolveWoltMapping } from "../integrations/wolt/lib/mappings";

const MAX_ROWS = 5_000;
// Rollup rows are small: one per product per location per day.
const MAX_PRODUCT_DAILY_ROWS = 20_000;
const MAX_TRANSFER_DETAILS = 500;
const MAX_PRODUCT_LABELS = 500;
const MAX_DIMENSION_FILTER_VALUES = 500;
const MAX_PRODUCT_OPTIONS = 500;
const MAX_TOP_PRODUCT_OPTIONS = 10;
const READ_BUDGET_CHECK_INTERVAL = 64;
const GET_BATCH_SIZE = 64;
const LOCATION_BATCH_SIZE = 16;
// Leave room for another maximum-size document and the caller's remaining work.
const READ_HEADROOM_BYTES = 2 * 1024 * 1024;

async function readBudget(ctx: QueryCtx) {
  const metrics = await ctx.meta.getTransactionMetrics();
  if (
    metrics.bytesRead.remaining <= READ_HEADROOM_BYTES ||
    metrics.documentsRead.remaining <= 100 ||
    metrics.databaseQueries.remaining <= 100
  ) {
    throw new ConvexError(
      "Målingen indeholder for mange data. Vælg en kortere periode eller færre lokationer.",
    );
  }
}

async function takeRows<Table extends GenericTableInfo>(
  ctx: QueryCtx,
  query: OrderedQuery<Table>,
  count: number,
): Promise<DocumentByInfo<Table>[]> {
  const iterator = query[Symbol.asyncIterator]();
  try {
    return await nextRows(ctx, iterator, count);
  } finally {
    await iterator.return?.();
  }
}

/** Reads on from where the iterator stopped. */
async function nextRows<Row>(
  ctx: QueryCtx,
  iterator: AsyncIterator<Row>,
  count: number,
) {
  const rows: Row[] = [];
  while (rows.length < count) {
    if (rows.length % READ_BUDGET_CHECK_INTERVAL === 0) {
      await readBudget(ctx);
    }
    const next = await iterator.next();
    if (next.done) break;
    rows.push(next.value);
  }
  return rows;
}

async function getRows<Table extends TableNames>(
  ctx: QueryCtx,
  params: DashboardMetricParams,
  ids: Iterable<Id<Table>>,
): Promise<Array<Doc<Table> | null>> {
  const uniqueIds = [...new Set(ids)];
  const results: Array<Doc<Table> | null> = [];
  for (let start = 0; start < uniqueIds.length; start += GET_BATCH_SIZE) {
    const batch = uniqueIds.slice(start, start + GET_BATCH_SIZE);
    await readBudget(ctx);
    const loaded = await Promise.all(
      batch.map((id) =>
        cachedShared(params, `custom-document:${params.organizationId}:${id}`, () =>
          ctx.db.get(id),
        ),
      ),
    );
    results.push(...loaded);
  }
  return results;
}

function rawCacheKey(params: DashboardMetricParams, dataset: string) {
  return JSON.stringify([
    "custom-raw",
    dataset,
    params.organizationId,
    params.locations.map((location) => location.id),
    params.previousFrom,
    params.to,
  ]);
}

type MetricRow = {
  timestamp: number;
  locationId: Id<"locations">;
  value: number;
  dimensionKey: string;
  dimensionLabel: string;
  distinctKey?: string;
};

type RowResult = { rows: MetricRow[]; truncated: boolean };

function rounded(value: number) {
  return Math.round(value * 100) / 100;
}

type FilterValues = Map<string, { label: string; count: number }>;

// Filter suggestions pass an empty filters array registered here, so every
// loader reports the values it would filter on without changing its code.
const filterValueCollectors = new WeakMap<
  CustomMetricQuerySpec["filters"],
  { field: string; values: FilterValues }
>();

function collectFilterValue(
  filters: CustomMetricQuerySpec["filters"],
  fields: Record<string, string>,
  labels: Record<string, string> = {},
) {
  const collector = filterValueCollectors.get(filters);
  if (!collector) return;
  const value = fields[collector.field];
  if (!value) return;
  const current = collector.values.get(value);
  if (current) current.count += 1;
  else
    collector.values.set(value, {
      label: labels[collector.field] ?? value,
      count: 1,
    });
}

function matchesFilters(
  fields: Record<string, string>,
  filters: CustomMetricQuerySpec["filters"],
  labels?: Record<string, string>,
) {
  collectFilterValue(filters, fields, labels);
  return filters.every((filter) => {
    const included = filter.values.includes(fields[filter.field] ?? "");
    return filter.op === "in" ? included : !included;
  });
}

function matchesDimensionFilter(
  key: string,
  label: string,
  filter: CustomMetricDimensionFilter | undefined,
) {
  if (!filter) return true;
  const name = label.toLocaleLowerCase("da");
  const included =
    filter.values.includes(key) ||
    Boolean(
      filter.namePatterns?.some((text) =>
        name.includes(text.toLocaleLowerCase("da")),
      ),
    );
  return filter.op === "in" ? included : !included;
}

function dimension(
  id: string | undefined,
  fields: Record<string, { key: string; label: string }>,
) {
  return id
    ? (fields[id] ?? { key: "unknown", label: "Ukendt" })
    : { key: "all", label: "Alle" };
}

async function locationRows<Table extends GenericTableInfo>(
  ctx: QueryCtx,
  params: DashboardMetricParams,
  dataset: string,
  load: (locationId: Id<"locations">) => OrderedQuery<Table>,
  maxRows = MAX_ROWS,
) {
  return await cached(params, rawCacheKey(params, dataset), async () => {
    const rows: DocumentByInfo<Table>[] = [];
    let truncated = false;
    for (
      let start = 0;
      start < params.locations.length;
      start += LOCATION_BATCH_SIZE
    ) {
      const remaining = maxRows - rows.length;
      if (remaining <= 0) {
        truncated = true;
        break;
      }
      const batch = params.locations.slice(start, start + LOCATION_BATCH_SIZE);
      const cap = Math.ceil((remaining + 1) / batch.length);
      const iterators = batch.map((location) =>
        load(location.id)[Symbol.asyncIterator](),
      );
      const parts = await Promise.all(
        iterators.map((iterator) => nextRows(ctx, iterator, cap)),
      );
      if (batch.length === 1) {
        const part = parts[0];
        rows.push(...part.slice(0, remaining));
        if (part.length > remaining) {
          truncated = true;
          break;
        }
        continue;
      }
      const batchTotal = parts.reduce((sum, part) => sum + part.length, 0);
      if (rows.length + batchTotal > maxRows) {
        for (const part of parts) {
          const left = maxRows - rows.length;
          if (left <= 0) break;
          rows.push(...part.slice(0, left));
        }
        truncated = true;
        break;
      }
      const saturated: number[] = [];
      for (let index = 0; index < batch.length; index += 1) {
        if (parts[index].length >= cap) {
          saturated.push(index);
        } else {
          rows.push(...parts[index]);
        }
      }
      for (const index of saturated) {
        const left = maxRows - rows.length;
        if (left <= 0) {
          truncated = true;
          break;
        }
        const part = parts[index];
        if (part.length <= left) {
          part.push(
            ...(await nextRows(ctx, iterators[index], left + 1 - part.length)),
          );
        }
        rows.push(...part.slice(0, left));
        if (part.length > left) {
          truncated = true;
          break;
        }
      }
      await Promise.all(iterators.map((iterator) => iterator.return?.()));
      if (truncated) break;
    }
    return { rows, truncated };
  });
}

async function wasteRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(ctx, params, "wasteRows", (locationId) =>
    ctx.db
      .query("wasteRegistrations")
      .withIndex("by_org_location_time", (q) =>
        q
          .eq("organizationId", params.organizationId)
          .eq("locationId", locationId)
          .gte("registeredAt", params.previousFrom)
          .lt("registeredAt", params.to),
      ),
  );
  const categoryByProduct = new Map<
    Id<"products">,
    { key: string; label: string }
  >();
  if (dimensionId === "category") {
    const products = await getRows(
      ctx,
      params,
      result.rows.map((row) => row.productId),
    );
    const categories = await getRows(
      ctx,
      params,
      products.flatMap((product) => (product?.categoryId ? [product.categoryId] : [])),
    );
    const names = new Map(
      categories.flatMap((category) =>
        category ? [[category._id, category.name] as const] : [],
      ),
    );
    for (const product of products) {
      if (!product) continue;
      categoryByProduct.set(
        product._id,
        product.categoryId
          ? {
              key: product.categoryId,
              label: names.get(product.categoryId) ?? "Ukendt kategori",
            }
          : { key: "uncategorized", label: "Uden kategori" },
      );
    }
  }
  return {
    truncated: result.truncated,
    rows: result.rows.flatMap((row) => {
      if (
        !matchesFilters(
          { status: row.status, source: row.source },
          spec.filters,
        )
      ) {
        return [];
      }
      const selected = dimension(dimensionId, {
        product: { key: row.productId, label: row.productName },
        category:
          categoryByProduct.get(row.productId) ??
          ({ key: "uncategorized", label: "Uden kategori" } as const),
        unit: { key: row.defaultUnitId, label: row.defaultUnitName },
        location: { key: row.locationId, label: row.locationName },
        source: { key: row.source, label: row.source },
        registeredBy: {
          key: row.registeredBy,
          label: row.registeredByName,
        },
      });
      return [
        {
          timestamp: row.registeredAt,
          locationId: row.locationId,
          value: spec.measure === "quantity" ? row.defaultQuantity : 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
        },
      ];
    }),
  };
}

async function badDeliveryRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(
    ctx,
    params,
    "badDeliveryRows",
    (locationId) =>
      ctx.db
        .query("badDeliveries")
        .withIndex("by_organizationId_and_locationId_and_registeredAt", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("locationId", locationId)
            .gte("registeredAt", params.previousFrom)
            .lt("registeredAt", params.to),
        ),
  );
  return {
    truncated: result.truncated,
    rows: result.rows.flatMap((row) => {
      if (
        !matchesFilters(
          {
            status: row.status,
            deductFromStock: String(row.deductFromStock),
          },
          spec.filters,
        )
      ) {
        return [];
      }
      const selected = dimension(dimensionId, {
        location: { key: row.locationId, label: row.locationName },
        registeredBy: {
          key: row.registeredBy,
          label: row.registeredByName,
        },
      });
      return [
        {
          timestamp: row.registeredAt,
          locationId: row.locationId,
          value: spec.measure === "itemCount" ? row.itemCount : 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
        },
      ];
    }),
  };
}

async function transferRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const raw = await cached(
    params,
    rawCacheKey(params, "transfers"),
    async () => {
      const byId = new Map<Id<"transfers">, Doc<"transfers">>();
      let truncated = false;
      let scanned = 0;
      const tasks = params.locations.flatMap((location) => [
        { locationId: location.id, direction: "from" as const },
        { locationId: location.id, direction: "to" as const },
      ]);
      const queryFor = (locationId: Id<"locations">, direction: "from" | "to") =>
        direction === "from"
          ? ctx.db
              .query("transfers")
              .withIndex(
                "by_organizationId_and_fromLocationId_and_transferredAt",
                (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("fromLocationId", locationId)
                    .gte("transferredAt", params.previousFrom)
                    .lt("transferredAt", params.to),
              )
          : ctx.db
              .query("transfers")
              .withIndex(
                "by_organizationId_and_toLocationId_and_transferredAt",
                (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("toLocationId", locationId)
                    .gte("transferredAt", params.previousFrom)
                    .lt("transferredAt", params.to),
              );
      for (let start = 0; start < tasks.length; start += LOCATION_BATCH_SIZE) {
        const remaining = MAX_ROWS - scanned;
        if (remaining <= 0) {
          truncated = true;
          break;
        }
        const batch = tasks.slice(start, start + LOCATION_BATCH_SIZE);
        const cap = Math.ceil((remaining + 1) / batch.length);
        const parts = await Promise.all(
          batch.map((task) =>
            takeRows(ctx, queryFor(task.locationId, task.direction), cap),
          ),
        );
        if (batch.length === 1) {
          const part = parts[0];
          scanned += part.length;
          for (const transfer of part.slice(0, remaining)) {
            byId.set(transfer._id, transfer);
          }
          if (part.length > remaining) {
            truncated = true;
            break;
          }
          continue;
        }
        const batchTotal = parts.reduce((sum, part) => sum + part.length, 0);
        if (scanned + batchTotal > MAX_ROWS) {
          for (const part of parts) {
            const left = MAX_ROWS - scanned;
            if (left <= 0) break;
            for (const transfer of part.slice(0, left)) {
              byId.set(transfer._id, transfer);
            }
            scanned += Math.min(part.length, left);
          }
          truncated = true;
          break;
        }
        const saturated: typeof batch = [];
        for (let index = 0; index < batch.length; index += 1) {
          if (parts[index].length >= cap) {
            saturated.push(batch[index]);
          } else {
            scanned += parts[index].length;
            for (const transfer of parts[index]) {
              byId.set(transfer._id, transfer);
            }
          }
        }
        for (const task of saturated) {
          const left = MAX_ROWS - scanned;
          if (left <= 0) {
            truncated = true;
            break;
          }
          const part = await takeRows(
            ctx,
            queryFor(task.locationId, task.direction),
            left + 1,
          );
          scanned += part.length;
          for (const transfer of part.slice(0, left)) {
            byId.set(transfer._id, transfer);
          }
          if (part.length > left) {
            truncated = true;
            break;
          }
        }
        if (truncated) break;
      }
      return { rows: [...byId.values()], truncated };
    },
  );
  const scoped = raw.rows;
  const truncated = raw.truncated;
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  if (
    spec.measure === "transfers" &&
    dimensionId !== "product" &&
    dimensionId !== "unit"
  ) {
    return {
      truncated,
      rows: scoped.map((row) => {
        const selected = dimension(dimensionId, {
          fromLocation: {
            key: row.fromLocationId,
            label: locationNames.get(row.fromLocationId) ?? "Ukendt lokation",
          },
          toLocation: {
            key: row.toLocationId,
            label: locationNames.get(row.toLocationId) ?? "Ukendt lokation",
          },
          responsible: {
            key: row.responsibleUserId,
            label: row.responsibleName,
          },
        });
        return {
          timestamp: row.transferredAt,
          locationId: row.fromLocationId,
          value: 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
        };
      }),
    };
  }
  const detailedTransfers = scoped.slice(0, MAX_TRANSFER_DETAILS);
  const detail = await cached(
    params,
    rawCacheKey(params, "transfer-items"),
    async () => {
      const items: Doc<"transferItems">[] = [];
      let itemRowsTruncated =
        truncated || detailedTransfers.length < scoped.length;
      const itemsQuery = (transferId: Id<"transfers">) =>
        ctx.db
          .query("transferItems")
          .withIndex("by_organizationId_and_transferId", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("transferId", transferId),
          );
      for (
        let start = 0;
        start < detailedTransfers.length;
        start += LOCATION_BATCH_SIZE
      ) {
        const remaining = MAX_ROWS - items.length;
        if (remaining <= 0) {
          itemRowsTruncated = true;
          break;
        }
        const batch = detailedTransfers.slice(
          start,
          start + LOCATION_BATCH_SIZE,
        );
        const cap = Math.ceil((remaining + 1) / batch.length);
        const parts = await Promise.all(
          batch.map((transfer) => takeRows(ctx, itemsQuery(transfer._id), cap)),
        );
        if (batch.length === 1) {
          const part = parts[0];
          items.push(...part.slice(0, remaining));
          if (part.length > remaining) {
            itemRowsTruncated = true;
            break;
          }
          continue;
        }
        const batchTotal = parts.reduce((sum, part) => sum + part.length, 0);
        if (items.length + batchTotal > MAX_ROWS) {
          for (const part of parts) {
            const left = MAX_ROWS - items.length;
            if (left <= 0) break;
            items.push(...part.slice(0, left));
          }
          itemRowsTruncated = true;
          break;
        }
        const saturated: Id<"transfers">[] = [];
        for (let index = 0; index < batch.length; index += 1) {
          if (parts[index].length >= cap) {
            saturated.push(batch[index]._id);
          } else {
            items.push(...parts[index]);
          }
        }
        for (const transferId of saturated) {
          const left = MAX_ROWS - items.length;
          if (left <= 0) {
            itemRowsTruncated = true;
            break;
          }
          const part = await takeRows(ctx, itemsQuery(transferId), left + 1);
          items.push(...part.slice(0, left));
          if (part.length > left) {
            itemRowsTruncated = true;
            break;
          }
        }
        if (itemRowsTruncated && items.length >= MAX_ROWS) break;
      }
      return { items, truncated: itemRowsTruncated };
    },
  );
  const transferById = new Map(
    detailedTransfers.map((transfer) => [transfer._id, transfer]),
  );
  return {
    truncated: detail.truncated,
    rows: detail.items.flatMap((item) => {
      const transfer = transferById.get(item.transferId);
      if (!transfer) return [];
      const selected = dimension(dimensionId, {
        fromLocation: {
          key: transfer.fromLocationId,
          label:
            locationNames.get(transfer.fromLocationId) ?? "Ukendt lokation",
        },
        toLocation: {
          key: transfer.toLocationId,
          label: locationNames.get(transfer.toLocationId) ?? "Ukendt lokation",
        },
        product: { key: item.productId, label: item.productName },
        unit: { key: item.unitId, label: item.unitName },
        responsible: {
          key: transfer.responsibleUserId,
          label: transfer.responsibleName,
        },
      });
      return [
        {
          timestamp: transfer.transferredAt,
          locationId: transfer.fromLocationId,
          value:
            spec.measure === "transfers"
              ? 1
              : item.quantity * (item.factorToDefault ?? 1),
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
          distinctKey: spec.measure === "transfers" ? transfer._id : undefined,
        },
      ];
    }),
  };
}

async function staffFoodRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(
    ctx,
    params,
    "staffFoodRows",
    (locationId) =>
      ctx.db
        .query("staffFoodRegistrations")
        .withIndex("by_organizationId_and_locationId_and_registeredAt", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("locationId", locationId)
            .gte("registeredAt", params.previousFrom)
            .lt("registeredAt", params.to),
        ),
  );
  return {
    truncated: result.truncated,
    rows: result.rows.flatMap((row) => {
      if (
        !matchesFilters(
          { status: row.status, sessionSource: row.sessionSource },
          spec.filters,
        )
      ) {
        return [];
      }
      const selected = dimension(dimensionId, {
        employee: { key: row.employeeId, label: row.employeeName },
        product: { key: row.productId, label: row.productName },
        category: { key: row.categoryId, label: row.categoryName },
        location: { key: row.locationId, label: row.locationName },
        sessionSource: { key: row.sessionSource, label: row.sessionSource },
      });
      return [
        {
          timestamp: row.registeredAt,
          locationId: row.locationId,
          value: spec.measure === "quantity" ? row.defaultQuantity : 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
          distinctKey:
            spec.measure === "employees" ? row.employeeId : undefined,
        },
      ];
    }),
  };
}

async function shiftRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(ctx, params, "shiftRows", (locationId) =>
    ctx.db
      .query("scheduledShifts")
      .withIndex("by_organizationId_and_locationId_and_startsAt", (q) =>
        q
          .eq("organizationId", params.organizationId)
          .eq("locationId", locationId)
          .gte("startsAt", params.previousFrom)
          .lt("startsAt", params.to),
      ),
  );
  const employees =
    dimensionId === "employee"
      ? await getRows(
          ctx,
          params,
          result.rows.map((row) => row.employeeId),
        )
      : [];
  const employeeNames = new Map(
    employees.flatMap((employee) =>
      employee ? [[employee._id, employee.displayName] as const] : [],
    ),
  );
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  return {
    truncated: result.truncated,
    rows: result.rows.flatMap((row) => {
      if (!matchesFilters({ roleName: row.roleName ?? "" }, spec.filters)) {
        return [];
      }
      const selected = dimension(dimensionId, {
        employee: {
          key: row.employeeId,
          label: employeeNames.get(row.employeeId) ?? "Ukendt medarbejder",
        },
        location: {
          key: row.locationId,
          label: locationNames.get(row.locationId) ?? "Ukendt lokation",
        },
        roleName: {
          key: row.roleName ?? "unknown",
          label: row.roleName ?? "Uden rolle",
        },
      });
      return [
        {
          timestamp: row.startsAt,
          locationId: row.locationId,
          value:
            spec.measure === "hours"
              ? Math.max(0, row.endsAt - row.startsAt) / 3_600_000
              : 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
          distinctKey:
            spec.measure === "employees" ? row.employeeId : undefined,
        },
      ];
    }),
  };
}

async function countRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(ctx, params, "countRows", (locationId) =>
    ctx.db
      .query("counts")
      .withIndex("by_organizationId_and_locationId_and_periodKey", (q) =>
        q
          .eq("organizationId", params.organizationId)
          .eq("locationId", locationId),
      )
      .order("desc"),
  );
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  return {
    truncated: result.truncated,
    rows: result.rows.flatMap((row) => {
      const timestamp = row.submittedAt ?? row._creationTime;
      if (
        timestamp < params.previousFrom ||
        timestamp >= params.to ||
        !matchesFilters({ status: row.status }, spec.filters)
      ) {
        return [];
      }
      const selected = dimension(dimensionId, {
        location: {
          key: row.locationId,
          label: locationNames.get(row.locationId) ?? "Ukendt lokation",
        },
        status: { key: row.status, label: row.status },
        periodKey: { key: row.periodKey, label: row.periodKey },
      });
      return [
        {
          timestamp,
          locationId: row.locationId,
          value:
            spec.measure === "submitted" && row.status !== "submitted" ? 0 : 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
        },
      ];
    }),
  };
}

function salesDailyRollupMeasure(
  query: CustomMetricQuerySpec,
  dimensionId: string | undefined,
): "revenue" | "items" | null {
  if (
    query.dataset !== "salesLines" ||
    query.filters.length > 0 ||
    (dimensionId !== undefined && dimensionId !== "location")
  ) {
    return null;
  }
  if (query.measure === "revenue") return "revenue";
  if (query.measure === "quantity") return "items";
  return null;
}

async function salesDailyRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(
    ctx,
    params,
    "salesDailyRows",
    (locationId) =>
      ctx.db
        .query("salesDaily")
        .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("locationId", locationId)
            .gte("dayStart", params.previousFrom)
            .lt("dayStart", params.to),
        ),
  );
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  return {
    truncated: result.truncated,
    rows: result.rows.map((row) => {
      const selected = dimension(dimensionId, {
        location: {
          key: row.locationId,
          label: locationNames.get(row.locationId) ?? "Ukendt lokation",
        },
      });
      return {
        timestamp: row.dayStart,
        locationId: row.locationId,
        value:
          spec.measure === "revenue"
            ? row.revenue / 100
            : spec.measure === "orders"
              ? row.orderCount
              : row.itemCount,
        dimensionKey: selected.key,
        dimensionLabel: selected.label,
      };
    }),
  };
}

const woltStatusLabels: Record<string, string> = {
  created: "Oprettet",
  production: "I produktion",
  ready: "Klar",
  delivered: "Leveret",
  canceled: "Annulleret",
  other: "Anden status",
};

const woltOrderTypeLabels: Record<string, string> = {
  instant: "Straksordre",
  preorder: "Forudbestilling",
  other: "Anden ordretype",
};

function woltOrderValue(
  status: string,
  measure: string,
  netRevenue: number,
  itemCount: number,
) {
  if (measure === "revenue")
    return status === "delivered" ? netRevenue / 100 : 0;
  if (measure === "orders") {
    return status === "delivered" ? 1 : 0;
  }
  if (measure === "canceled") {
    return status === "canceled" ? 1 : 0;
  }
  if (measure === "total") {
    return status === "delivered" || status === "canceled" ? 1 : 0;
  }
  return status === "delivered" ? itemCount : 0;
}

async function woltOrderRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(
    ctx,
    params,
    "woltOrderRows",
    (locationId) =>
      ctx.db
        .query("woltOrders")
        .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("locationId", locationId)
            .gte("occurredAt", params.previousFrom)
            .lt("occurredAt", params.to),
        ),
  );
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  const hourFormatter = new Intl.DateTimeFormat("da-DK", {
    timeZone: params.timeZone,
    hour: "2-digit",
    hourCycle: "h23",
  });
  return {
    truncated: result.truncated,
    rows: result.rows.flatMap((row) => {
      if (
        !matchesFilters(
          { status: row.status, orderType: row.orderType },
          spec.filters,
        )
      ) {
        return [];
      }
      const hour = hourFormatter.format(row.occurredAt);
      const selected = dimension(dimensionId, {
        location: {
          key: row.locationId,
          label: locationNames.get(row.locationId) ?? "Ukendt lokation",
        },
        status: {
          key: row.status,
          label: woltStatusLabels[row.status] ?? row.status,
        },
        orderType: {
          key: row.orderType,
          label: woltOrderTypeLabels[row.orderType] ?? row.orderType,
        },
        hourOfDay: { key: hour, label: `${hour}:00` },
      });
      return [
        {
          timestamp: row.occurredAt,
          locationId: row.locationId,
          value: woltOrderValue(
            row.status,
            spec.measure,
            row.netRevenue,
            row.itemCount,
          ),
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
        },
      ];
    }),
  };
}

async function woltOrderItemRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(
    ctx,
    params,
    "woltOrderItemRows",
    (locationId) =>
      ctx.db
        .query("woltOrderItems")
        .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("locationId", locationId)
            .gte("occurredAt", params.previousFrom)
            .lt("occurredAt", params.to),
        ),
  );
  const mappingRows = await cachedShared(
    params,
    `custom-wolt-mappings:${params.organizationId}`,
    () =>
      takeRows(
        ctx,
        ctx.db
          .query("woltProductMappings")
          .withIndex("by_organizationId", (q) =>
            q.eq("organizationId", params.organizationId),
          ),
        MAX_ROWS + 1,
      ),
  );
  const mappingRowsForResolution = mappingRows.slice(0, MAX_ROWS);
  const resolutions = new Map<
    Id<"woltOrderItems">,
    ReturnType<typeof resolveWoltMapping>
  >();
  for (const row of result.rows) {
    resolutions.set(
      row._id,
      resolveWoltMapping(mappingRowsForResolution, row.locationId, {
        gtin: row.gtin,
        posId: row.posId,
        sku: row.sku,
        name: row.name,
      }),
    );
  }
  const productIds = [
    ...new Set(
      [...resolutions.values()].flatMap((resolution) =>
        resolution.kind === "mapped" ? [resolution.mapping.productId] : [],
      ),
    ),
  ];
  const products = await getRows(
    ctx,
    params,
    productIds.slice(0, MAX_PRODUCT_LABELS),
  );
  const productNames = new Map(
    products.flatMap((product) =>
      product ? [[product._id, product.name] as const] : [],
    ),
  );
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  return {
    truncated:
      result.truncated ||
      mappingRows.length > MAX_ROWS ||
      productIds.length > MAX_PRODUCT_LABELS,
    rows: result.rows.flatMap((row) => {
      const resolution = resolutions.get(row._id);
      const productId =
        resolution?.kind === "mapped"
          ? resolution.mapping.productId
          : undefined;
      const productKey = productId ?? row.normalizedName;
      const productLabel = productId
        ? (productNames.get(productId) ?? row.name)
        : row.name;
      if (
        !matchesFilters(
          { product: productKey },
          spec.filters,
          { product: productLabel },
        )
      ) {
        return [];
      }
      const selected = dimension(dimensionId, {
        product: { key: productKey, label: productLabel },
        item: { key: row.normalizedName, label: row.name },
        location: {
          key: row.locationId,
          label: locationNames.get(row.locationId) ?? "Ukendt lokation",
        },
        status: {
          key: row.status,
          label: woltStatusLabels[row.status] ?? row.status,
        },
        orderType: {
          key: row.orderType,
          label: woltOrderTypeLabels[row.orderType] ?? row.orderType,
        },
      });
      return [
        {
          timestamp: row.occurredAt,
          locationId: row.locationId,
          value:
            row.status !== "delivered"
              ? 0
              : spec.measure === "revenue"
                ? row.lineTotal / 100
                : spec.measure === "quantity"
                  ? row.quantity
                  : 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
        },
      ];
    }),
  };
}

async function salesOrderRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const result = await locationRows(
    ctx,
    params,
    "salesOrderRows",
    (locationId) =>
      ctx.db
        .query("salesOrders")
        .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("locationId", locationId)
            .gte("occurredAt", params.previousFrom)
            .lt("occurredAt", params.to),
        ),
  );
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  const hourFormatter = new Intl.DateTimeFormat("da-DK", {
    timeZone: params.timeZone,
    hour: "2-digit",
    hourCycle: "h23",
  });
  return {
    truncated: result.truncated,
    rows: result.rows.flatMap((row) => {
      if (
        !matchesFilters(
          { paymentType: row.paymentType, department: row.department },
          spec.filters,
        )
      ) {
        return [];
      }
      const hour = hourFormatter.format(row.occurredAt);
      const selected = dimension(dimensionId, {
        location: {
          key: row.locationId,
          label: locationNames.get(row.locationId) ?? "Ukendt lokation",
        },
        paymentType: {
          key: row.paymentType || "unknown",
          label: row.paymentType || "Ukendt",
        },
        department: {
          key: row.department || "unknown",
          label: row.department || "Ukendt",
        },
        hourOfDay: {
          key: hour,
          label: `${hour}:00`,
        },
      });
      return [
        {
          timestamp: row.occurredAt,
          locationId: row.locationId,
          value:
            spec.measure === "revenue"
              ? row.revenue / 100
              : spec.measure === "items"
                ? row.itemCount
                : 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
        },
      ];
    }),
  };
}

// salesProductDaily can replace raw lines at locations whose rollup covers the
// whole range. It has no line count, so the lines measure always reads raw lines.
async function productDailyLocations(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  params: DashboardMetricParams,
) {
  if (spec.measure === "lines") return [];
  await readBudget(ctx);
  const statusCache = params.sharedCache ?? params.cache;
  const statuses = await Promise.all(
    params.locations.map((location) =>
      getOnlinePosDashboardHealth(
        ctx,
        params.organizationId,
        location.id,
        statusCache,
      ),
    ),
  );
  return params.locations.filter((_, index) => {
    const from = statuses[index]?.productDailyFrom;
    return from !== undefined && from <= params.previousFrom;
  });
}

async function salesProductDailyLines(
  ctx: QueryCtx,
  params: DashboardMetricParams,
  needNames: boolean,
) {
  const result = await locationRows(
    ctx,
    params,
    "salesProductDailyRows",
    (locationId) =>
      ctx.db
        .query("salesProductDaily")
        .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("locationId", locationId)
            .gte("dayStart", params.previousFrom)
            .lt("dayStart", params.to),
        ),
    MAX_PRODUCT_DAILY_ROWS,
  );
  const names = new Map<string, string>();
  if (needNames) {
    const products = new Map(
      result.rows.map((row) => [
        `${row.locationId}:${row.externalProductId}`,
        row,
      ]),
    );
    await readBudget(ctx);
    await Promise.all(
      [...products].map(async ([key, row]) => {
        const productId = Number(row.externalProductId);
        if (!Number.isSafeInteger(productId)) return;
        const master = await cachedShared(
          params,
          `custom-onlinepos-master:${row.locationId}`,
          () =>
            getOnlinePosLocationMaster(
              ctx,
              params.organizationId,
              row.locationId,
            ),
        );
        if (!master) return;
        const sold = await cachedShared(
          params,
          `custom-onlinepos-sold:${master._id}:${productId}`,
          () =>
            ctx.db
              .query("onlinePosSoldProducts")
              .withIndex(
                "by_organizationId_and_integrationId_and_onlinePosProductId",
                (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("integrationId", master._id)
                    .eq("onlinePosProductId", productId),
              )
              .unique(),
        );
        if (sold) names.set(key, sold.name);
      }),
    );
  }
  return {
    truncated: result.truncated,
    rows: result.rows.map((row) => ({
      locationId: row.locationId,
      occurredAt: row.dayStart,
      externalProductId: row.externalProductId,
      productName:
        names.get(`${row.locationId}:${row.externalProductId}`) ??
        row.externalProductId,
      quantity: row.quantity,
      revenue: row.revenue,
    })),
  };
}

async function salesLineRows(
  ctx: QueryCtx,
  spec: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult> {
  const rollupLocations = await productDailyLocations(ctx, spec, params);
  const lineLocations = params.locations.filter(
    (location) => !rollupLocations.includes(location),
  );
  const [rollup, lines] = await Promise.all([
    salesProductDailyLines(
      ctx,
      { ...params, locations: rollupLocations },
      dimensionId === "product" || spec.filters.length > 0,
    ),
    locationRows(
      ctx,
      { ...params, locations: lineLocations },
      "salesLineRows",
      (locationId) =>
        ctx.db
          .query("salesLines")
          .withIndex("by_organizationId_and_locationId_and_occurredAt", (q) =>
            q
              .eq("organizationId", params.organizationId)
              .eq("locationId", locationId)
              .gte("occurredAt", params.previousFrom)
              .lt("occurredAt", params.to),
          ),
    ),
  ]);
  const result = {
    rows: [...rollup.rows, ...lines.rows],
    truncated: rollup.truncated || lines.truncated,
  };
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  const catalogByLocation = new Map<
    Id<"locations">,
    Id<"onlinePosIntegrations"> | undefined
  >();
  const productIdByOnlinePosId = new Map<string, Id<"products">>();
  let mappingsTruncated = false;
  if (dimensionId === "product") {
    const loaded = await Promise.all(
      params.locations.map(async (location) => {
        const master = await cachedShared(
          params,
          `custom-onlinepos-master:${location.id}`,
          () =>
            getOnlinePosLocationMaster(ctx, params.organizationId, location.id),
        );
        const catalogId = onlinePosCatalogId(master);
        const mappings = await cachedShared(
          params,
          `custom-onlinepos-mappings:${catalogId ?? "legacy"}`,
          () =>
            takeRows(
              ctx,
              ctx.db
                .query("onlinePosProductMappings")
                .withIndex("by_organizationId_and_integrationId", (q) =>
                  q
                    .eq("organizationId", params.organizationId)
                    .eq("integrationId", catalogId),
                ),
              MAX_PRODUCT_OPTIONS + 1,
            ),
        );
        return { locationId: location.id, catalogId, mappings };
      }),
    );
    for (const { locationId, catalogId, mappings } of loaded) {
      catalogByLocation.set(locationId, catalogId);
      mappingsTruncated ||= mappings.length > MAX_PRODUCT_OPTIONS;
      for (const mapping of mappings.slice(0, MAX_PRODUCT_OPTIONS)) {
        productIdByOnlinePosId.set(
          `${catalogId ?? "legacy"}:${mapping.onlinePosProductId}`,
          mapping.productId,
        );
      }
    }
  }
  return {
    truncated: result.truncated || mappingsTruncated,
    rows: result.rows.flatMap((row) => {
      // The product filter is typed by hand, so accept the POS name as well as the id.
      collectFilterValue(spec.filters, { product: row.productName });
      const name = row.productName.toLocaleLowerCase("da");
      const matches = spec.filters.every((filter) => {
        const included = filter.values.some(
          (value) =>
            value === row.externalProductId ||
            value.trim().toLocaleLowerCase("da") === name,
        );
        return filter.op === "in" ? included : !included;
      });
      if (!matches) return [];
      const selected = dimension(dimensionId, {
        product: {
          key:
            productIdByOnlinePosId.get(
              `${catalogByLocation.get(row.locationId) ?? "legacy"}:${row.externalProductId}`,
            ) ??
            `${catalogByLocation.get(row.locationId) ?? "legacy"}:${row.externalProductId}`,
          label: row.productName,
        },
        location: {
          key: row.locationId,
          label: locationNames.get(row.locationId) ?? "Ukendt lokation",
        },
      });
      return [
        {
          timestamp: row.occurredAt,
          locationId: row.locationId,
          value:
            spec.measure === "revenue"
              ? row.revenue / 100
              : spec.measure === "quantity"
                ? row.quantity
                : 1,
          dimensionKey: selected.key,
          dimensionLabel: selected.label,
        },
      ];
    }),
  };
}

function bucketStart(
  timestamp: number,
  bucket: CustomMetricSpec["bucket"],
  timeZone: string,
) {
  const key = dateKey(timestamp, timeZone);
  if (bucket === "month") return zonedStart(`${key.slice(0, 7)}-01`, timeZone);
  if (bucket === "week") {
    const [year, month, day] = key.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    const mondayOffset = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - mondayOffset);
    return zonedStart(date.toISOString().slice(0, 10), timeZone);
  }
  return zonedStart(key, timeZone);
}

function sumRows(rows: MetricRow[]) {
  const distinct = rows.some((row) => row.distinctKey !== undefined);
  if (!distinct) return rows.reduce((sum, row) => sum + row.value, 0);
  return new Set(rows.map((row) => row.distinctKey)).size;
}

function isActiveOnlyFilter(filters: CustomMetricQuerySpec["filters"]) {
  return (
    filters.length === 1 &&
    filters[0].field === "status" &&
    filters[0].op === "in" &&
    filters[0].values.length === 1 &&
    filters[0].values[0] === "active"
  );
}

async function summaryCustomRows(
  ctx: QueryCtx,
  query: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
): Promise<RowResult | null> {
  if (
    filterValueCollectors.has(query.filters) ||
    (dimensionId !== undefined && dimensionId !== "location")
  ) {
    return null;
  }
  let source: "waste" | "badDeliveries" | "staffFood" | "transfers" | "scheduledShifts" | null = null;
  let field: "count" | "value" = "count";
  if (query.dataset === "waste" && isActiveOnlyFilter(query.filters)) {
    if (query.measure === "registrations") {
      source = "waste";
      field = "count";
    } else if (query.measure === "quantity") {
      source = "waste";
      field = "value";
    }
  } else if (
    query.dataset === "badDelivery" &&
    isActiveOnlyFilter(query.filters) &&
    query.measure === "deliveries"
  ) {
    source = "badDeliveries";
    field = "count";
  } else if (
    query.dataset === "staffFood" &&
    isActiveOnlyFilter(query.filters) &&
    query.measure === "registrations"
  ) {
    source = "staffFood";
    field = "count";
  } else if (query.dataset === "transfers" && query.filters.length === 0) {
    if (query.measure === "transfers") {
      source = "transfers";
      field = "count";
    } else if (query.measure === "quantity") {
      source = "transfers";
      field = "value";
    }
  } else if (
    query.dataset === "shifts" &&
    query.filters.length === 0 &&
    query.measure === "hours"
  ) {
    source = "scheduledShifts";
    field = "value";
  }
  if (!source) return null;
  const summary = await dashboardSummaryRows(ctx, params, source);
  if (!summary) return null;
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  return {
    truncated: summary.truncated,
    rows: summary.rows.map((row) => {
      const selected = dimension(dimensionId, {
        location: {
          key: row.locationId,
          label: locationNames.get(row.locationId) ?? "Ukendt lokation",
        },
      });
      return {
        timestamp: row.timestamp,
        locationId: row.locationId,
        value: field === "count" ? row.count : row.value,
        dimensionKey: selected.key,
        dimensionLabel: selected.label,
      };
    }),
  };
}

async function loadRows(
  ctx: QueryCtx,
  query: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
) {
  const rollupMeasure = salesDailyRollupMeasure(query, dimensionId);
  if (rollupMeasure) {
    return await salesDailyRows(
      ctx,
      { dataset: "salesDaily", measure: rollupMeasure, filters: [] },
      dimensionId,
      params,
    );
  }
  const summary = await summaryCustomRows(ctx, query, dimensionId, params);
  if (summary) return summary;
  switch (query.dataset) {
    case "waste":
      return await wasteRows(ctx, query, dimensionId, params);
    case "badDelivery":
      return await badDeliveryRows(ctx, query, dimensionId, params);
    case "transfers":
      return await transferRows(ctx, query, dimensionId, params);
    case "staffFood":
      return await staffFoodRows(ctx, query, dimensionId, params);
    case "shifts":
      return await shiftRows(ctx, query, dimensionId, params);
    case "counts":
      return await countRows(ctx, query, dimensionId, params);
    case "salesDaily":
      return await salesDailyRows(ctx, query, dimensionId, params);
    case "salesOrders":
      return await salesOrderRows(ctx, query, dimensionId, params);
    case "salesLines":
      return await salesLineRows(ctx, query, dimensionId, params);
    case "woltOrders":
      return await woltOrderRows(ctx, query, dimensionId, params);
    case "woltOrderItems":
      return await woltOrderItemRows(ctx, query, dimensionId, params);
    default:
      throw new ConvexError("Datasættet understøttes ikke");
  }
}

function measureUnit(query: CustomMetricQuerySpec) {
  const dataset = dashboardDatasets[query.dataset];
  return dataset.measures.find((measure) => measure.id === query.measure)!.unit;
}

async function availableComparison(
  ctx: QueryCtx,
  query: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
) {
  let from = -Infinity;
  let through = Infinity;
  if (query.dataset === "shifts") {
    const coverage = await cachedShared(
      params,
      `custom-shift-coverage:${params.organizationId}:${params.timeZone}`,
      async () => {
        await readBudget(ctx);
        return await workfeedMetricCoverage(ctx, { ...params, summaryReady: false });
      },
    );
    if (coverage) ({ from, through } = coverage);
  } else if (
    query.dataset === "salesDaily" ||
    salesDailyRollupMeasure(query, dimensionId)
  ) {
    await readBudget(ctx);
    const statusCache = params.sharedCache ?? params.cache;
    const coverages = await Promise.all(
      params.locations.map((location) =>
        onlinePosDailyCoverage(ctx, {
          organizationId: params.organizationId,
          locationId: location.id,
          cache: statusCache,
        }),
      ),
    );
    for (const coverage of coverages) {
      from = Math.max(from, coverage.from);
      through = Math.min(through, coverage.through);
    }
  }
  if (params.from < from || params.to > through) {
    throw new ConvexError(
      "Data for den valgte periode er ikke tilgængelige. Vælg en nyere eller kortere periode.",
    );
  }
  return params.previousFrom >= from && params.previousTo <= through;
}

async function singleResult(
  ctx: QueryCtx,
  query: CustomMetricQuerySpec,
  dimensionId: string | undefined,
  bucket: CustomMetricSpec["bucket"],
  limit: number,
  params: DashboardMetricParams,
  dimensionFilter?: CustomMetricDimensionFilter,
  selectedDimensionKeys?: string[],
): Promise<MetricResult> {
  const previousAvailable = await availableComparison(
    ctx,
    query,
    dimensionId,
    params,
  );
  if (!previousAvailable) {
    params = { ...params, previousFrom: params.from, previousTo: params.from };
  }
  let loaded: RowResult;
  if (dimensionId === "product") {
    const current = await loadRows(ctx, query, dimensionId, {
      ...params,
      previousFrom: params.from,
      previousTo: params.from,
    });
    const previous =
      previousAvailable && params.previousFrom < params.previousTo
        ? await loadRows(ctx, query, dimensionId, {
            ...params,
            from: params.previousFrom,
            to: params.previousTo,
            previousTo: params.previousFrom,
          })
        : { rows: [], truncated: false };
    loaded = {
      rows: [...previous.rows, ...current.rows],
      truncated: current.truncated || previous.truncated,
    };
  } else {
    loaded = await loadRows(ctx, query, dimensionId, params);
  }
  const rows = loaded.rows.filter((row) =>
    matchesDimensionFilter(row.dimensionKey, row.dimensionLabel, dimensionFilter),
  );
  const locationNames = new Map(
    params.locations.map((location) => [location.id, location.name]),
  );
  const current = rows.filter(
    (row) => row.timestamp >= params.from && row.timestamp < params.to,
  );
  const previous = rows.filter(
    (row) =>
      row.timestamp >= params.previousFrom && row.timestamp < params.previousTo,
  );
  const labels = new Map<string, string>();
  for (const row of rows) labels.set(row.dimensionKey, row.dimensionLabel);
  let groupKeys: string[];
  if (dimensionId) {
    if (selectedDimensionKeys) {
      groupKeys = selectedDimensionKeys;
    } else {
      const totals = new Map<string, number>();
      for (const row of current) {
        totals.set(
          row.dimensionKey,
          (totals.get(row.dimensionKey) ?? 0) + row.value,
        );
      }
      groupKeys = [...totals.entries()]
        .sort((left, right) => right[1] - left[1])
        .slice(0, limit)
        .map(([key]) => key);
    }
  } else if (params.compare) {
    groupKeys = params.locations.map((location) => location.id);
    for (const location of params.locations)
      labels.set(location.id, location.name);
  } else {
    groupKeys = ["all"];
    labels.set("all", aggregateLocationLabel(params));
  }
  const topKeys = new Set(groupKeys);
  if (dimensionId && rows.some((row) => !topKeys.has(row.dimensionKey))) {
    groupKeys.push("other");
    labels.set("other", "Andre");
  }
  const groupFor = (row: MetricRow) => {
    if (dimensionId)
      return topKeys.has(row.dimensionKey) ? row.dimensionKey : "other";
    return params.compare ? row.locationId : "all";
  };
  // Time zone lookups are slow, so look each day up once instead of each row.
  const days: { from: number; to: number; bucket: number }[] = [];
  const bucketOf = (timestamp: number) => {
    let day = days.find(({ from, to }) => timestamp >= from && timestamp < to);
    if (!day) {
      const key = dateKey(timestamp, params.timeZone);
      day = {
        from: zonedStart(key, params.timeZone),
        to: zonedStart(addDays(key, 1), params.timeZone),
        bucket: bucketStart(timestamp, bucket, params.timeZone),
      };
      days.push(day);
    }
    return day.bucket;
  };
  const series = groupKeys.map((key) => {
    const currentRows = current.filter((row) => groupFor(row) === key);
    const previousRows = previous.filter((row) => groupFor(row) === key);
    const byBucket = new Map<number, MetricRow[]>();
    for (const row of currentRows) {
      const start = bucketOf(row.timestamp);
      byBucket.set(start, [...(byBucket.get(start) ?? []), row]);
    }
    return {
      key,
      label:
        labels.get(key) ?? locationNames.get(key as Id<"locations">) ?? key,
      points: [...byBucket.entries()]
        .sort(([left], [right]) => left - right)
        .map(([t, rows]) => ({ t, value: rounded(sumRows(rows)) })),
      total: rounded(sumRows(currentRows)),
      previousTotal: previousAvailable ? rounded(sumRows(previousRows)) : null,
    };
  });
  return {
    unit: measureUnit(query),
    series,
    ...(!previousAvailable ? { headlinePrevious: null } : {}),
    ...(dimensionId
      ? {
          breakdown: series.map((item) => ({
            key: item.key,
            label: item.label,
            value: item.total,
          })),
        }
      : {}),
    truncated: loaded.truncated || undefined,
  };
}

const MAX_FILTER_SUGGESTIONS = 50;

export async function listCustomMetricFilterValues(
  ctx: QueryCtx,
  query: CustomMetricQuerySpec,
  field: string,
  params: DashboardMetricParams,
) {
  const filters: CustomMetricQuerySpec["filters"] = [];
  const values: FilterValues = new Map();
  filterValueCollectors.set(filters, { field, values });
  // The field as dimension keeps salesLines off the salesDaily shortcut, which has no products.
  await loadRows(ctx, { ...query, filters }, field, {
    ...params,
    previousFrom: params.from,
    previousTo: params.from,
  });
  return [...values]
    .sort(([, a], [, b]) => b.count - a.count)
    .slice(0, MAX_FILTER_SUGGESTIONS)
    .map(([value, { label }]) => ({ value, label }));
}

export async function listCustomMetricProductOptions(
  ctx: QueryCtx,
  spec: CustomMetricSpec,
  params: DashboardMetricParams,
) {
  const queries =
    spec.kind === "single" ? [spec.query] : [spec.numerator, spec.denominator];
  const observedProducts: Array<{
    value: string;
    label: string;
  }> = [];
  const topProductRows = new Map<string, MetricRow[]>();
  let truncated = false;
  const currentPeriodParams = {
    ...params,
    previousFrom: params.from,
    previousTo: params.from,
  };

  for (const [queryIndex, query] of queries.entries()) {
    await availableComparison(ctx, query, "product", currentPeriodParams);
    const loaded = await loadRows(ctx, query, "product", currentPeriodParams);
    truncated ||= loaded.truncated;
    for (const row of loaded.rows) {
      if (row.timestamp < params.from || row.timestamp >= params.to) continue;
      observedProducts.push({
        value: row.dimensionKey,
        label: row.dimensionLabel,
      });
      if (queryIndex === 0) {
        const productRows = topProductRows.get(row.dimensionKey);
        if (productRows) productRows.push(row);
        else topProductRows.set(row.dimensionKey, [row]);
      }
    }
  }

  const catalogProducts = await takeRows(
    ctx,
    ctx.db
      .query("products")
      .withIndex("by_organizationId_and_status_and_normalizedName", (q) =>
        q.eq("organizationId", params.organizationId).eq("status", "active"),
      ),
    MAX_PRODUCT_OPTIONS + 1,
  );
  const activeCatalogProducts = catalogProducts.slice(0, MAX_PRODUCT_OPTIONS);
  const categoryIdsByProductId = new Map<Id<"products">, Id<"categories">[]>();
  for (const product of activeCatalogProducts) {
    const memberships = await takeRows(
      ctx,
      ctx.db
        .query("productCategories")
        .withIndex("by_organizationId_and_productId", (q) =>
          q
            .eq("organizationId", params.organizationId)
            .eq("productId", product._id),
        ),
      MAX_PRODUCT_CATEGORIES + 1,
    );
    const categoryIds = [
      ...new Set([
        product.categoryId,
        ...memberships.map((membership) => membership.categoryId),
      ]),
    ];
    if (
      memberships.length > MAX_PRODUCT_CATEGORIES ||
      categoryIds.length > MAX_PRODUCT_CATEGORIES
    ) {
      throw new ConvexError("Produktet har for mange kategorier");
    }
    categoryIdsByProductId.set(product._id, categoryIds);
  }
  const productsByValue = new Map(
    activeCatalogProducts.map((product) => [
      String(product._id),
      {
        value: String(product._id),
        label: product.name,
        categoryIds: categoryIdsByProductId.get(product._id) ?? [],
      },
    ]),
  );
  for (const product of observedProducts) {
    const value = product.value;
    if (!productsByValue.has(value)) {
      productsByValue.set(value, {
        value,
        label: product.label,
        categoryIds: [],
      });
    }
  }
  const products = [...productsByValue.values()];
  const returnedProducts = products.slice(0, MAX_PRODUCT_OPTIONS);
  const returnedProductValues = new Set(
    returnedProducts.map((product) => product.value),
  );
  const topProductValues = [...topProductRows]
    .filter(([value]) => returnedProductValues.has(value))
    .map(([value, rows]) => ({
      value,
      label: productsByValue.get(value)?.label ?? value,
      total: sumRows(rows),
    }))
    .sort(
      (left, right) =>
        right.total - left.total || left.label.localeCompare(right.label, "da"),
    )
    .slice(0, MAX_TOP_PRODUCT_OPTIONS)
    .map((product) => product.value);

  return {
    products: returnedProducts,
    topProductValues,
    truncated:
      truncated ||
      products.length > MAX_PRODUCT_OPTIONS ||
      catalogProducts.length > MAX_PRODUCT_OPTIONS,
  };
}

function ratioUnit(numerator: MetricUnit, denominator: MetricUnit): MetricUnit {
  if (
    numerator === "currency" &&
    (denominator === "count" || denominator === "hours")
  ) {
    return "currency";
  }
  return "count";
}

function ratioResult(
  numerator: MetricResult,
  denominator: MetricResult,
): MetricResult {
  const denominatorByKey = new Map(
    denominator.series.map((series) => [series.key, series]),
  );
  const series = numerator.series.map((numeratorSeries) => {
    const denominatorSeries = denominatorByKey.get(numeratorSeries.key);
    const denominatorPoints = new Map(
      denominatorSeries?.points.map((point) => [point.t, point.value]) ?? [],
    );
    return {
      key: numeratorSeries.key,
      label: numeratorSeries.label,
      points: numeratorSeries.points.flatMap((point) => {
        const divisor = denominatorPoints.get(point.t) ?? 0;
        return divisor === 0
          ? []
          : [{ t: point.t, value: rounded(point.value / divisor) }];
      }),
      total:
        denominatorSeries && denominatorSeries.total !== 0
          ? rounded(numeratorSeries.total / denominatorSeries.total)
          : 0,
      previousTotal:
        denominatorSeries?.previousTotal &&
        numeratorSeries.previousTotal !== null
          ? rounded(
              numeratorSeries.previousTotal / denominatorSeries.previousTotal,
            )
          : null,
    };
  });
  const numeratorTotal = numerator.series.reduce(
    (sum, item) => sum + item.total,
    0,
  );
  const denominatorTotal = denominator.series.reduce(
    (sum, item) => sum + item.total,
    0,
  );
  const numeratorPrevious = numerator.series.reduce(
    (sum, item) => sum + (item.previousTotal ?? 0),
    0,
  );
  const denominatorPrevious = denominator.series.reduce(
    (sum, item) => sum + (item.previousTotal ?? 0),
    0,
  );
  return {
    unit: ratioUnit(numerator.unit, denominator.unit),
    series,
    breakdown: numerator.breakdown
      ? series.map((item) => ({
          key: item.key,
          label: item.label,
          value: item.total,
        }))
      : undefined,
    truncated: numerator.truncated || denominator.truncated || undefined,
    headlineTotal:
      denominatorTotal === 0 ? 0 : rounded(numeratorTotal / denominatorTotal),
    headlinePrevious:
      numerator.headlinePrevious === null ||
      denominator.headlinePrevious === null ||
      denominatorPrevious === 0 ||
      [...numerator.series, ...denominator.series].some(
        (series) => series.previousTotal === null,
      )
        ? null
        : rounded(numeratorPrevious / denominatorPrevious),
  };
}

function aggregateLocationSeries(
  result: MetricResult,
  params: DashboardMetricParams,
): MetricResult {
  if (result.series.length <= 1) return result;
  const byTime = new Map<number, number>();
  for (const series of result.series) {
    for (const point of series.points) {
      byTime.set(point.t, (byTime.get(point.t) ?? 0) + point.value);
    }
  }
  const previous = result.series.map((series) => series.previousTotal);
  return {
    ...result,
    breakdown: undefined,
    series: [
      {
        key: "all",
        label: aggregateLocationLabel(params),
        points: [...byTime.entries()]
          .sort(([left], [right]) => left - right)
          .map(([t, value]) => ({ t, value: rounded(value) })),
        total: rounded(
          result.headlineTotal ??
            result.series.reduce((sum, series) => sum + series.total, 0),
        ),
        previousTotal:
          result.headlinePrevious !== undefined
            ? result.headlinePrevious
            : previous.some((value) => value === null)
              ? null
              : rounded(
                  previous.reduce<number>(
                    (sum, value) => sum + (value ?? 0),
                    0,
                  ),
                ),
      },
    ],
  };
}

function restaurantLabel(index: number) {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return `Lokation ${label}`;
}

async function anonymizeLocationSeries(
  result: MetricResult,
  params: DashboardMetricParams,
) {
  if (params.ownLocationIds === null) return result;
  const keys = new Set(
    [
      ...result.series.map((series) => series.key),
      ...(result.breakdown?.map((item) => item.key) ?? []),
    ].filter((key) => !params.ownLocationIds?.has(key as Id<"locations">)),
  );
  const scored = await Promise.all(
    [...keys].map(async (key) => {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`${params.anonymousSeed}:${key}`),
      );
      return { key, score: [...new Uint8Array(digest)].join(":") };
    }),
  );
  scored.sort((left, right) => left.score.localeCompare(right.score));
  const aliases = new Map(
    scored.map(({ key }, index) => [
      key,
      { key: `restaurant-${index + 1}`, label: restaurantLabel(index) },
    ]),
  );
  return {
    ...result,
    series: result.series.map((series) => {
      const alias = aliases.get(series.key);
      return alias ? { ...series, ...alias } : series;
    }),
    breakdown: result.breakdown?.map((item) => {
      const alias = aliases.get(item.key);
      return alias ? { ...item, ...alias } : item;
    }),
  };
}

async function applyCustomMetricGranularity(
  result: MetricResult,
  dimensionId: string | undefined,
  params: DashboardMetricParams,
) {
  const locationSeries =
    !dimensionId ||
    dimensionId === "location" ||
    dimensionId === "fromLocation" ||
    dimensionId === "toLocation";
  if (!locationSeries || params.accessGranularity === "detail") return result;
  if (params.accessGranularity === "aggregate") {
    return aggregateLocationSeries(result, params);
  }
  return await anonymizeLocationSeries(result, params);
}

function assertQuerySpec(query: CustomMetricQuerySpec) {
  const dataset = dashboardDatasets[query.dataset];
  if (!dataset.measures.some((measure) => measure.id === query.measure)) {
    throw new ConvexError("Målingen understøttes ikke af datasættet");
  }
  if (query.filters.length > dataset.filters.length) {
    throw new ConvexError("Filterkombinationen understøttes ikke");
  }
  const seen = new Set<string>();
  for (const filter of query.filters) {
    if (
      seen.has(filter.field) ||
      !dataset.filters.some((field) => field.id === filter.field) ||
      filter.values.length === 0 ||
      filter.values.length > 50 ||
      new Set(filter.values).size !== filter.values.length ||
      filter.values.some((value) => !value.trim() || value.length > 200)
    ) {
      throw new ConvexError("Filteret er ugyldigt");
    }
    seen.add(filter.field);
  }
}

export function validateCustomMetricSpec(
  spec: CustomMetricSpec,
  granularity?: DataGranularity,
) {
  const queries =
    spec.kind === "single" ? [spec.query] : [spec.numerator, spec.denominator];
  queries.forEach(assertQuerySpec);
  if (
    spec.limit !== undefined &&
    (!Number.isInteger(spec.limit) || spec.limit < 1 || spec.limit > 50)
  ) {
    throw new ConvexError("Grænsen skal være mellem 1 og 50");
  }
  if (spec.dimension) {
    const datasets = queries.map((query) => dashboardDatasets[query.dataset]);
    if (
      datasets.some(
        (dataset) =>
          !dataset.dimensions.some(
            (dimension) => dimension.id === spec.dimension,
          ),
      )
    ) {
      throw new ConvexError("Dimensionen understøttes ikke af datasættet");
    }
    if (
      granularity === "anonymous" &&
      datasets.some((dataset) =>
        dataset.dimensions.some(
          (dimension) =>
            dimension.id === spec.dimension && dimension.anonymous === true,
        ),
      )
    ) {
      throw new ConvexError("Dimensionen er ikke tilgængelig for denne rolle");
    }
  }
  if (spec.dimensionFilter) {
    const patterns = spec.dimensionFilter.namePatterns ?? [];
    if (
      spec.dimension !== "product" ||
      (spec.dimensionFilter.values.length === 0 && patterns.length === 0) ||
      patterns.length > 50 ||
      new Set(patterns).size !== patterns.length ||
      patterns.some((pattern) => !pattern.trim() || pattern.length > 200) ||
      spec.dimensionFilter.values.length > MAX_DIMENSION_FILTER_VALUES ||
      new Set(spec.dimensionFilter.values).size !==
        spec.dimensionFilter.values.length ||
      spec.dimensionFilter.values.some(
        (value) => !value.trim() || value.length > 200,
      )
    ) {
      throw new ConvexError("Produktfilteret er ugyldigt");
    }
  }
}

export function customMetricIsSensitive(spec: CustomMetricSpec) {
  const queries =
    spec.kind === "single" ? [spec.query] : [spec.numerator, spec.denominator];
  return queries.some((query) => dashboardDatasets[query.dataset].permission);
}

export async function executeCustomMetric(
  ctx: QueryCtx,
  spec: CustomMetricSpec,
  params: DashboardMetricParams,
) {
  const effectiveParams =
    customMetricIsSensitive(spec) &&
    !params.salesDetailAllowed &&
    params.accessGranularity === "detail"
      ? { ...params, accessGranularity: "aggregate" as const }
      : params;
  validateCustomMetricSpec(spec, effectiveParams.accessGranularity);
  const limit = spec.limit ?? 10;
  if (spec.kind === "single") {
    return await applyCustomMetricGranularity(
      await singleResult(
        ctx,
        spec.query,
        spec.dimension,
        spec.bucket,
        limit,
        effectiveParams,
        spec.dimensionFilter,
      ),
      spec.dimension,
      effectiveParams,
    );
  }
  const numerator = await singleResult(
    ctx,
    spec.numerator,
    spec.dimension,
    spec.bucket,
    limit,
    effectiveParams,
    spec.dimensionFilter,
  );
  const denominator = await singleResult(
    ctx,
    spec.denominator,
    spec.dimension,
    spec.bucket,
    limit,
    effectiveParams,
    spec.dimensionFilter,
    spec.dimension
      ? numerator.series
          .filter((series) => series.key !== "other")
          .map((series) => series.key)
      : undefined,
  );
  const locationSeries =
    !spec.dimension ||
    spec.dimension === "location" ||
    spec.dimension === "fromLocation" ||
    spec.dimension === "toLocation";
  const normalizedNumerator =
    effectiveParams.accessGranularity === "aggregate" && locationSeries
      ? aggregateLocationSeries(numerator, effectiveParams)
      : numerator;
  const normalizedDenominator =
    effectiveParams.accessGranularity === "aggregate" && locationSeries
      ? aggregateLocationSeries(denominator, effectiveParams)
      : denominator;
  return await applyCustomMetricGranularity(
    ratioResult(normalizedNumerator, normalizedDenominator),
    spec.dimension,
    effectiveParams,
  );
}
