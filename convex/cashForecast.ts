import { ConvexError, v, type Infer } from "convex/values";
import {
  computeCashForecast,
  LABOR_LOOKBACK_DAYS,
  SALES_LOOKBACK_DAYS,
  type CashForecastInput,
} from "../lib/cash-forecast";
import { hasPermission } from "../lib/auth-permissions";
import { addDays, dateKey, parseDateKey } from "../lib/date";
import { FORECAST_MODEL_VERSION } from "../lib/sales-forecast";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireFinance, requireFinanceReader } from "./integrations/economic/finance";
import { isIntegrationEnabled } from "./integrations/state";
import { getAccountingConnection, listAccountingSuppliers, readAccountingData } from "./lib/accounting";
import { recordAudit } from "./lib/audit";
import {
  cashForecastSettingsValidator,
  cashForecastSnapshotFields,
  cashForecastValidator,
  type CashForecast,
  type CashForecastSettings,
} from "./lib/cashForecastValidators";
import { resolveLocationCurrency } from "./lib/masterData";
import { resolveTimeZone } from "./lib/timeZone";

// Keeps the daily sales and pay rows within what one query may read.
const MAX_LOCATIONS = 120;
const MAX_RULES = 100;
const MAX_CASH_ITEMS = 300;
const HOUR_MS = 3_600_000;
const RECENT_DAYS = 28;

const DEFAULT_SETTINGS: CashForecastSettings = {
  creditLimit: null,
  includeCustomerInvoices: false,
  payoutRules: [],
  woltPosPaymentTypes: null,
  purchaseRules: [],
  payroll: null,
  cashItems: [],
};

function settingsFor(ctx: QueryCtx, organizationId: string) {
  return ctx.db.query("cashForecastSettings").withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId)).unique();
}

function settingsFields(row: Doc<"cashForecastSettings"> | null): CashForecastSettings {
  if (!row) return DEFAULT_SETTINGS;
  const { creditLimit, includeCustomerInvoices, payoutRules, woltPosPaymentTypes, purchaseRules, payroll, cashItems } = row;
  return { creditLimit, includeCustomerInvoices, payoutRules, woltPosPaymentTypes, purchaseRules, payroll, cashItems };
}

async function organizationLocations(ctx: QueryCtx, organizationId: string) {
  const locations = await ctx.db.query("locations")
    .withIndex("by_organizationId_and_normalizedName", (q) => q.eq("organizationId", organizationId))
    .take(MAX_LOCATIONS + 1);
  if (locations.length > MAX_LOCATIONS) throw new ConvexError(`Likviditetsoverblikket kan højst dække ${MAX_LOCATIONS} lokationer`);
  return locations;
}

// Day starts are local midnights, so widen by a day and filter on the stored date.
async function salesSince(ctx: QueryCtx, table: "salesDaily", location: Doc<"locations">, from: string): Promise<Doc<"salesDaily">[]>;
async function salesSince(ctx: QueryCtx, table: "woltSalesDaily", location: Doc<"locations">, from: string): Promise<Doc<"woltSalesDaily">[]>;
async function salesSince(ctx: QueryCtx, table: "salesDaily" | "woltSalesDaily", location: Doc<"locations">, from: string) {
  const rows = await ctx.db.query(table)
    .withIndex("by_organizationId_and_locationId_and_dayStart", (q) =>
      q.eq("organizationId", location.organizationId).eq("locationId", location._id).gte("dayStart", Date.parse(`${addDays(from, -1)}T00:00:00Z`)))
    .take(SALES_LOOKBACK_DAYS + 5);
  return rows.filter((row) => row.date >= from);
}

/** The first day of the pay period in Workfeed's settings, when it is monthly. */
async function payPeriodStartDay(ctx: QueryCtx, organizationId: string) {
  const integration = await ctx.db.query("workfeedIntegrations").withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId)).unique();
  const period = integration?.payPeriod;
  if (period?.frequency !== "monthly") return null;
  return period.monthDay ?? Number(dateKey(period.startsAt, await resolveTimeZone(ctx, organizationId)).slice(8));
}

export const getStatus = query({
  args: {},
  returns: v.object({
    organizationId: v.string(),
    // Null until the settings have been saved once.
    settingsUpdatedAt: v.union(v.number(), v.null()),
    canManage: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireFinance(ctx);
    const settings = await settingsFor(ctx, auth.organizationId);
    return {
      organizationId: auth.organizationId,
      settingsUpdatedAt: settings?.updatedAt ?? null,
      canManage: hasPermission(auth.role, auth.permissions, "finance.settings"),
    };
  },
});

export const getSettings = query({
  args: {},
  returns: v.object({
    organizationId: v.string(),
    connected: v.boolean(),
    currency: v.union(v.string(), v.null()),
    settings: cashForecastSettingsValidator,
    options: v.object({
      locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
      // POS payment types with sales in the last 28 days.
      paymentTypes: v.array(v.object({ paymentType: v.string(), revenue: v.number(), locationIds: v.array(v.id("locations")) })),
      hasWoltSales: v.boolean(),
      workfeedPeriodStartDay: v.union(v.number(), v.null()),
    }),
  }),
  handler: async (ctx) => {
    const auth = await requireFinanceReader(ctx, "finance.settings");
    const [settings, connection, locations, workfeedPeriodStartDay, timeZone] = await Promise.all([
      settingsFor(ctx, auth.organizationId),
      getAccountingConnection(ctx, auth.organizationId),
      organizationLocations(ctx, auth.organizationId),
      payPeriodStartDay(ctx, auth.organizationId),
      resolveTimeZone(ctx, auth.organizationId),
    ]);
    const from = addDays(dateKey(Date.now(), timeZone), -RECENT_DAYS);
    const recent = await Promise.all(locations.map(async (location) => ({
      location,
      sales: await salesSince(ctx, "salesDaily", location, from),
      wolt: await salesSince(ctx, "woltSalesDaily", location, from),
    })));
    const types = new Map<string, { paymentType: string; revenue: number; locationIds: Array<Doc<"locations">["_id"]> }>();
    for (const { location, sales } of recent) {
      for (const entry of sales.flatMap((row) => row.paymentTypes ?? [])) {
        const type = types.get(entry.paymentType) ?? { paymentType: entry.paymentType, revenue: 0, locationIds: [] };
        type.revenue += entry.revenue;
        if (!type.locationIds.includes(location._id)) type.locationIds.push(location._id);
        types.set(entry.paymentType, type);
      }
    }
    return {
      organizationId: auth.organizationId,
      connected: connection !== null,
      currency: connection?.currency ?? null,
      settings: settingsFields(settings),
      options: {
        locations: locations.map((location) => ({ id: location._id, name: location.name })),
        paymentTypes: [...types.values()].sort((a, b) => b.revenue - a.revenue),
        hasWoltSales: recent.some((entry) => entry.wolt.length > 0),
        workfeedPeriodStartDay,
      },
    };
  },
});

function requireInteger(value: number, min: number, max: number, label: string) {
  if (!Number.isInteger(value) || value < min || value > max) throw new ConvexError(`${label} skal være et helt tal mellem ${min} og ${max}`);
}

function requirePercent(value: number, label: string, max = 100) {
  if (!Number.isFinite(value) || value < 0 || value > max) throw new ConvexError(`${label} skal være mellem 0 og ${max} procent`);
}

function requireText(value: string, label: string) {
  if (!value.trim() || value.length > 200) throw new ConvexError(`${label} skal udfyldes og må højst være 200 tegn`);
}

function requireUniqueIds(rows: Array<{ id: string }>, limit: number, label: string) {
  if (rows.length > limit) throw new ConvexError(`Der kan højst være ${limit} ${label}`);
  for (const row of rows) requireText(row.id, "Id");
  if (new Set(rows.map((row) => row.id)).size !== rows.length) throw new ConvexError("Hvert id må kun bruges én gang");
}

function validateSettings(settings: CashForecastSettings, locationIds: ReadonlySet<string>) {
  const requireLocation = (id: string | null) => {
    if (id !== null && !locationIds.has(id)) throw new ConvexError("Lokationen blev ikke fundet");
  };
  if (settings.creditLimit !== null && (!Number.isSafeInteger(settings.creditLimit) || settings.creditLimit < 0)) {
    throw new ConvexError("Kreditgrænsen skal være 0 eller et positivt beløb");
  }
  if ((settings.woltPosPaymentTypes?.length ?? 0) > MAX_RULES) throw new ConvexError("Vælg færre betalingstyper");

  requireUniqueIds(settings.payoutRules, MAX_RULES, "udbetalingsregler");
  const covered = new Set<string>();
  for (const rule of settings.payoutRules) {
    requireText(rule.name, "Navnet på udbetalingsreglen");
    requireLocation(rule.locationId);
    requirePercent(rule.withheldPercent, "Det tilbageholdte beløb");
    if (!rule.paymentTypes.length || rule.paymentTypes.length > MAX_RULES) throw new ConvexError("Vælg mindst én betalingstype");
    for (const type of rule.paymentTypes) {
      const key = JSON.stringify([type, rule.locationId]);
      if (covered.has(key)) throw new ConvexError(`Betalingstypen ${type} har allerede en regel for samme lokation`);
      covered.add(key);
    }
    const { schedule } = rule;
    if (schedule.type === "daily") requireInteger(schedule.bankingDays, 1, 30, "Antal bankdage");
    if (schedule.type === "semiMonthly") requireInteger(schedule.delayDays, 1, 31, "Antal dage efter perioden");
    if (schedule.type === "weekly") {
      requireInteger(schedule.periodEndWeekday, 0, 6, "Periodens sidste ugedag");
      requireInteger(schedule.payoutWeekday, 0, 6, "Udbetalingsdagen");
    }
  }

  requireUniqueIds(settings.purchaseRules, MAX_RULES, "leverandører");
  if (new Set(settings.purchaseRules.map((rule) => rule.supplierId)).size !== settings.purchaseRules.length) {
    throw new ConvexError("Hver leverandør kan kun have ét skøn for varekøb");
  }
  for (const rule of settings.purchaseRules) {
    requireText(rule.supplierId, "Leverandøren");
    requireText(rule.supplierName, "Leverandørens navn");
    requirePercent(rule.salesPercent, "Andelen af salget");
    requireInteger(rule.paymentTermDays, 0, 120, "Betalingsfristen");
  }

  if (settings.payroll) {
    const { payroll } = settings;
    requireInteger(payroll.periodStartDay, 1, 28, "Lønperiodens første dag");
    requirePercent(payroll.addedPercent, "Tillægget til lønnen", 200);
    requirePercent(payroll.tax.percent, "Skatteandelen");
    requirePercent(payroll.holidayPay.percent, "Feriepengeandelen");
    if (payroll.tax.percent + payroll.holidayPay.percent > 100) throw new ConvexError("Skat og feriepenge må højst udgøre 100 procent af lønnen");
    for (const part of [payroll.salary, payroll.tax, payroll.holidayPay]) requireInteger(part.day, 1, 31, "Betalingsdagen");
  }

  requireUniqueIds(settings.cashItems, MAX_CASH_ITEMS, "udgifter og beløb");
  for (const item of settings.cashItems) {
    requireText(item.label, "Teksten");
    requireLocation(item.locationId);
    if (!Number.isSafeInteger(item.amount) || item.amount <= 0) throw new ConvexError(`${item.label}: Angiv et beløb over 0`);
    try {
      parseDateKey(item.date);
    } catch {
      throw new ConvexError(`${item.label}: Angiv en gyldig dato`);
    }
    if (item.type !== "fixed" && item.interval !== "once") throw new ConvexError(`${item.label}: Kun faste udgifter kan gentages`);
    if (item.type === "fixed" && item.interval === "once") throw new ConvexError(`${item.label}: Vælg, hvor ofte udgiften betales`);
    if (item.type !== "oneOff" && item.direction !== "out") throw new ConvexError(`${item.label}: Kun engangsbeløb kan være indbetalinger`);
  }
}

export const saveSettings = mutation({
  args: { expectedOrganizationId: v.string(), changes: cashForecastSettingsValidator.partial() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireFinanceReader(ctx, "finance.settings");
    if (auth.organizationId !== args.expectedOrganizationId) throw new ConvexError("Organisationen er ændret. Indlæs siden igen");
    const current = await settingsFor(ctx, auth.organizationId);
    const settings = { ...settingsFields(current), ...args.changes };
    const locations = await organizationLocations(ctx, auth.organizationId);
    // Rules for a deleted location have no effect, so they must not block saving other changes.
    const known = new Set<string>([
      ...locations.map((location) => location._id),
      ...[...(current?.payoutRules ?? []), ...(current?.cashItems ?? [])].flatMap((row) => row.locationId ?? []),
    ]);
    validateSettings(settings, known);
    const value = { ...settings, updatedAt: Date.now() };
    const id = current
      ? (await ctx.db.patch("cashForecastSettings", current._id, value), current._id)
      : await ctx.db.insert("cashForecastSettings", { organizationId: auth.organizationId, ...value });
    await recordAudit(ctx, auth, {
      action: "cashForecast.settingsSaved", entityTable: "cashForecastSettings", entityId: id, summary: "Likviditetsindstillingerne er gemt",
    });
    return null;
  },
});

export const authorizeSettings = internalQuery({
  args: {},
  returns: v.string(),
  handler: async (ctx) => (await requireFinanceReader(ctx, "finance.settings")).organizationId,
});

export const listSuppliers = action({
  args: {},
  returns: v.array(v.object({ id: v.string(), name: v.string() })),
  handler: async (ctx): Promise<Array<{ id: string; name: string }>> => {
    const organizationId: string = await ctx.runQuery(internal.cashForecast.authorizeSettings, {});
    return listAccountingSuppliers(ctx, organizationId);
  },
});

const inputsValidator = v.object({
  today: v.string(),
  currency: v.string(),
  balance: v.union(v.object({ amount: v.number(), enteredAt: v.number(), enteredOn: v.string() }), v.null()),
  settings: cashForecastSettingsValidator,
  locations: v.array(v.object({
    id: v.id("locations"),
    name: v.string(),
    sales: v.array(v.object({
      date: v.string(), revenue: v.number(),
      paymentTypes: v.union(v.array(v.object({ paymentType: v.string(), revenue: v.number() })), v.null()),
    })),
    salesThrough: v.union(v.string(), v.null()),
    forecast: v.array(v.object({ date: v.string(), value: v.number() })),
    forecastAgeHours: v.union(v.number(), v.null()),
    woltSales: v.array(v.object({ date: v.string(), revenue: v.number() })),
  })),
  otherCurrencyLocations: v.array(v.string()),
  labor: v.union(v.null(), v.object({
    locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
    days: v.array(v.object({
      date: v.string(), locationId: v.union(v.id("locations"), v.null()),
      amount: v.number(), openShifts: v.number(), unpaidShifts: v.number(),
    })),
    shiftsAgeHours: v.union(v.number(), v.null()),
  })),
});

async function readLabor(ctx: QueryCtx, organizationId: string, locations: Doc<"locations">[], today: string): Promise<CashForecastInput["labor"]> {
  const integration = await ctx.db.query("workfeedIntegrations").withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId)).unique();
  if (!integration || !await isIntegrationEnabled(ctx, organizationId, "workfeed")) return null;
  const from = addDays(today, -LABOR_LOOKBACK_DAYS);
  const [mappings, status, weeks] = await Promise.all([
    ctx.db.query("workfeedLocationMappings").withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId)).take(MAX_LOCATIONS),
    ctx.db.query("workfeedSyncStatus").withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId)).unique(),
    ctx.db.query("workfeedPlannedPay")
      .withIndex("by_organizationId_and_companyId_and_weekStart", (q) =>
        q.eq("organizationId", organizationId).eq("companyId", integration.companyId).gte("weekStart", Date.parse(`${addDays(from, -7)}T00:00:00Z`)))
      .take(60),
  ]);
  const linked = new Set(mappings.map((mapping) => mapping.locationId));
  const locationByDepartment = new Map(mappings.map((mapping) => [mapping.departmentId, mapping.locationId]));
  const laborLocations = locations.filter((location) => linked.has(location._id));
  const laborLocationIds = new Set(laborLocations.map((location) => location._id));
  const worked = await Promise.all(laborLocations.map((location) =>
    ctx.db.query("workfeedLaborDaily")
      .withIndex("by_organizationId_and_locationId_and_date", (q) =>
        q.eq("organizationId", organizationId).eq("locationId", location._id).gte("date", from).lt("date", today))
      .take(LABOR_LOOKBACK_DAYS + 1)));
  return {
    locations: laborLocations.map((location) => ({ id: location._id, name: location.name })),
    days: [
      ...worked.flat().map((row) => ({ date: row.date, locationId: row.locationId, amount: row.laborCostMinor, openShifts: 0, unpaidShifts: 0 })),
      // Past days use Workfeed's daily labor cost, which only covers linked departments.
      ...weeks.flatMap((week) => week.days)
        .map((day) => ({ ...day, locationId: locationByDepartment.get(day.departmentId) ?? null }))
        // Linked locations missing from the list use another currency.
        .filter((day) => day.locationId === null || (day.date >= today && laborLocationIds.has(day.locationId)))
        .map((day) => ({
          date: day.date, locationId: day.locationId, amount: day.payMinor,
          openShifts: day.date >= today ? day.openShifts : 0, unpaidShifts: day.date >= today ? day.unpaidShifts : 0,
        })),
    ],
    shiftsAgeHours: status?.lastShiftSuccessAt === undefined ? null : (Date.now() - status.lastShiftSuccessAt) / HOUR_MS,
  };
}

export const collectInputs = internalQuery({
  args: { organizationId: v.string() },
  returns: v.union(inputsValidator, v.null()),
  handler: async (ctx, { organizationId }) => {
    const [settings, connection, allLocations, timeZone] = await Promise.all([
      settingsFor(ctx, organizationId),
      getAccountingConnection(ctx, organizationId),
      organizationLocations(ctx, organizationId),
      resolveTimeZone(ctx, organizationId),
    ]);
    if (!settings || !connection || !await isIntegrationEnabled(ctx, organizationId, "economic")) return null;
    const now = Date.now();
    const today = dateKey(now, timeZone);
    const from = addDays(today, -SALES_LOOKBACK_DAYS);
    const currencies = await Promise.all(allLocations.map((location) => resolveLocationCurrency(ctx, organizationId, location)));
    const locations = allLocations.filter((_, index) => currencies[index] === connection.currency);
    const sales = await Promise.all(locations.map(async (location) => {
      const [rows, wolt, forecast, status] = await Promise.all([
        salesSince(ctx, "salesDaily", location, from),
        salesSince(ctx, "woltSalesDaily", location, from),
        ctx.db.query("locationForecasts").withIndex("by_organizationId_and_locationId", (q) =>
          q.eq("organizationId", organizationId).eq("locationId", location._id)).unique(),
        ctx.db.query("onlinePosSyncStatus").withIndex("by_organizationId_and_locationId", (q) =>
          q.eq("organizationId", organizationId).eq("locationId", location._id)).unique(),
      ]);
      const current = forecast?.snapshot?.modelVersion === FORECAST_MODEL_VERSION ? forecast : null;
      return {
        id: location._id,
        name: location.name,
        sales: rows.filter((row) => row.date < today).map((row) => ({
          date: row.date, revenue: row.revenue,
          paymentTypes: row.paymentTypes?.map(({ paymentType, revenue }) => ({ paymentType, revenue })) ?? null,
        })),
        // The day being synced is not complete, so the day before is the last full one.
        salesThrough: status?.syncedThroughAt === undefined ? null : addDays(dateKey(status.syncedThroughAt, timeZone), -1),
        forecast: current?.snapshot?.points.filter((point) => point.date >= today).map(({ date, value }) => ({ date, value })) ?? [],
        forecastAgeHours: current?.updatedAt === undefined ? null : (now - current.updatedAt) / HOUR_MS,
        woltSales: wolt.filter((row) => row.date < today && row.currency === connection.currency).map(({ date, revenue }) => ({ date, revenue })),
        active: location.status === undefined || location.status === "open" || rows.length > 0 || wolt.length > 0,
      };
    }));
    return {
      today,
      currency: connection.currency,
      balance: connection.balance && {
        amount: connection.balance.amount, enteredAt: connection.balance.enteredAt, enteredOn: dateKey(connection.balance.enteredAt, timeZone),
      },
      settings: settingsFields(settings),
      locations: sales.filter((location) => location.active).map(({ id, name, sales, salesThrough, forecast, forecastAgeHours, woltSales }) =>
        ({ id, name, sales, salesThrough, forecast, forecastAgeHours, woltSales })),
      otherCurrencyLocations: allLocations.filter((_, index) => currencies[index] !== connection.currency).map((location) => location.name),
      labor: await readLabor(ctx, organizationId, locations, today),
    };
  },
});

function snapshotTotals(day: CashForecast["days"][number]) {
  const totals = new Map<string, Infer<typeof cashForecastSnapshotFields.days>[number]["totals"][number]>();
  for (const { kind, label, amount, estimate, locationId } of day.movements) {
    // These labels come from the organization's own settings.
    const named = kind === "payout" || kind === "fixedCost" || kind === "vat" || kind === "oneOff" ? label : undefined;
    const key = JSON.stringify([kind, named, estimate, locationId]);
    const total = totals.get(key) ?? {
      kind, estimate, amount: 0, ...(named === undefined ? {} : { label: named }), ...(locationId ? { locationId } : {}),
    };
    total.amount += amount;
    totals.set(key, total);
  }
  return [...totals.values()];
}

export const saveSnapshot = internalMutation({
  args: cashForecastSnapshotFields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const current = await ctx.db.query("cashForecastSnapshots")
      .withIndex("by_organizationId_and_date", (q) => q.eq("organizationId", args.organizationId).eq("date", args.date))
      .unique();
    // The day's latest forecast wins, so it carries the newest balance and settings.
    if (current) await ctx.db.replace("cashForecastSnapshots", current._id, args);
    else await ctx.db.insert("cashForecastSnapshots", args);
    return null;
  },
});

const forecastResultValidator = v.object({
  createdAt: v.number(),
  today: v.string(),
  currency: v.string(),
  startBalance: v.union(v.number(), v.null()),
  creditLimit: v.union(v.number(), v.null()),
  locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
  forecast: cashForecastValidator,
});

async function runForecast(ctx: ActionCtx, organizationId: string): Promise<Infer<typeof forecastResultValidator> | null> {
  const inputs: Infer<typeof inputsValidator> | null = await ctx.runQuery(internal.cashForecast.collectInputs, { organizationId });
  if (!inputs) return null;
  const accounting = await readAccountingData(ctx, organizationId, {
    today: inputs.today,
    billsFrom: addDays(inputs.today, -SALES_LOOKBACK_DAYS),
    includeReceivables: inputs.settings.includeCustomerInvoices,
  });
  const forecast = computeCashForecast({ ...inputs, accounting });
  const createdAt = Date.now();
  await ctx.runMutation(internal.cashForecast.saveSnapshot, {
    organizationId,
    date: inputs.today,
    createdAt,
    startBalance: inputs.balance?.amount ?? null,
    balanceEnteredAt: inputs.balance?.enteredAt ?? null,
    creditLimit: inputs.settings.creditLimit,
    warningCount: forecast.warnings.filter((warning) => warning.level === "warning").length,
    days: forecast.days.map((day) => ({ date: day.date, balance: day.balance, totals: snapshotTotals(day) })),
  });
  return {
    createdAt,
    today: inputs.today,
    currency: inputs.currency,
    startBalance: inputs.balance?.amount ?? null,
    creditLimit: inputs.settings.creditLimit,
    locations: inputs.locations.map(({ id, name }) => ({ id, name })),
    forecast,
  };
}

export const authorizeView = internalQuery({
  args: {},
  returns: v.string(),
  handler: async (ctx) => (await requireFinance(ctx)).organizationId,
});

// Null until the settings have been saved.
export const getForecast = action({
  args: {},
  returns: v.union(forecastResultValidator, v.null()),
  handler: async (ctx): Promise<Infer<typeof forecastResultValidator> | null> => {
    const organizationId: string = await ctx.runQuery(internal.cashForecast.authorizeView, {});
    return runForecast(ctx, organizationId);
  },
});

const MAX_DAILY_ATTEMPTS = 3;

// Stores the day's forecast even when nobody opens Økonomi.
export const dispatchDaily = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("cashForecastSettings").withIndex("by_organizationId").paginate({ cursor, numItems: 50 });
    for (const { organizationId } of page.page) {
      if (!await isIntegrationEnabled(ctx, organizationId, "economic")) continue;
      await ctx.scheduler.runAfter(0, internal.cashForecast.storeDaily, { organizationId, attempt: 1 });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.cashForecast.dispatchDaily, { cursor: page.continueCursor });
    return null;
  },
});

export const retryDaily = internalMutation({
  args: { organizationId: v.string(), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.scheduler.runAfter(HOUR_MS, internal.cashForecast.storeDaily, args);
    return null;
  },
});

export const storeDaily = internalAction({
  args: { organizationId: v.string(), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { organizationId, attempt }) => {
    try {
      await runForecast(ctx, organizationId);
    } catch (error) {
      if (attempt >= MAX_DAILY_ATTEMPTS) throw error;
      await ctx.runMutation(internal.cashForecast.retryDaily, { organizationId, attempt: attempt + 1 });
    }
    return null;
  },
});
