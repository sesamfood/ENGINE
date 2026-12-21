import type { Id } from "../convex/_generated/dataModel";
import type {
  CashForecast,
  CashForecastSettings,
  CashItem,
  CashMovement,
  PayoutSchedule,
} from "../convex/lib/cashForecastValidators";
import { addBankingDays, nextBankingDay, previousBankingDay, weekdayOf } from "./bank-days";
import { addDays, daysBetween } from "./date";

export const CASH_FORECAST_DAYS = 28;
/** Payouts and uninvoiced purchases can reach this many days back. */
export const SALES_LOOKBACK_DAYS = 62;
/** A pay period paid within the forecast can start this many days back. */
export const LABOR_LOOKBACK_DAYS = 100;
/** Payment type key for sales from the Wolt integration. */
export const WOLT_SALES = "integration:wolt";
const MIX_DAYS = 28;
const FORECAST_MAX_AGE_HOURS = 26;
// Days without Wolt sales before the data counts as old.
const WOLT_MAX_QUIET_DAYS = 3;
// A payment naming its invoice settles it when the rest is this small, such as an exchange rate difference.
const SETTLED_SHARE = 0.02;

type LocationId = Id<"locations">;

/** What the forecast needs from an accounting system. Amounts in minor units. */
export type AccountingData = {
  // Unpaid supplier invoices. Credit notes are negative.
  bills: Array<{ supplierId: string; supplierName: string; date: string; dueDate: string | null; amount: number; invoiceNumber: string | null }>;
  // Payments already sent to the bank but not booked. Null when no journal is chosen or it cannot be read.
  payments: Array<{ supplierId: string | null; supplierName: string | null; date: string; amount: number; invoiceNumber: string | null }> | null;
  paymentsError: string | null;
  // Unpaid customer invoices. Null when switched off or unreadable.
  receivables: Array<{ customerName: string; dueDate: string | null; amount: number }> | null;
  receivablesError: string | null;
  // Latest invoice date per supplier within the sales lookback.
  lastBillDates: Record<string, string>;
};

export type LocationSales = {
  id: LocationId;
  name: string;
  // Complete days before today.
  sales: Array<{ date: string; revenue: number; paymentTypes: Array<{ paymentType: string; revenue: number }> | null }>;
  // Last day with complete sales, or null without a sales connection.
  salesThrough: string | null;
  forecast: Array<{ date: string; value: number }>;
  forecastAgeHours: number | null;
  woltSales: Array<{ date: string; revenue: number }>;
};

export type LaborData = {
  locations: Array<{ id: LocationId; name: string }>;
  // Null locationId means the department is not linked to a location.
  days: Array<{ date: string; locationId: LocationId | null; amount: number; openShifts: number; unpaidShifts: number }>;
  shiftsAgeHours: number | null;
};

export type CashForecastInput = {
  today: string;
  currency: string;
  balance: { amount: number; enteredOn: string } | null;
  settings: CashForecastSettings;
  locations: LocationSales[];
  otherCurrencyLocations: string[];
  // Null when no payroll system is connected.
  labor: LaborData | null;
  accounting: AccountingData;
};

const shortDate = (date: string) => `${Number(date.slice(8))}/${Number(date.slice(5, 7))}`;
const dateRange = (from: string, to: string) => from === to ? shortDate(from) : `${shortDate(from)}–${shortDate(to)}`;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Day in a month counted from the month of `date`, clamped to the month's length. */
function dayInMonth(date: string, monthOffset: number, day: number) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7)) - 1 + monthOffset;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

/** The day sales from `date` reach the bank account, or null when they never do. */
export function payoutDate(date: string, schedule: PayoutSchedule): string | null {
  switch (schedule.type) {
    case "none":
      return null;
    case "daily":
      return addBankingDays(date, schedule.bankingDays);
    case "weekly": {
      const periodEnd = addDays(date, (schedule.periodEndWeekday - weekdayOf(date) + 7) % 7);
      const wait = (schedule.payoutWeekday - schedule.periodEndWeekday + 7) % 7 || 7;
      return nextBankingDay(addDays(periodEnd, wait));
    }
    case "semiMonthly": {
      const periodEnd = Number(date.slice(8)) <= 15 ? `${date.slice(0, 8)}15` : dayInMonth(date, 0, 31);
      return nextBankingDay(addDays(periodEnd, schedule.delayDays));
    }
  }
}

const intervalMonths = { once: 0, monthly: 1, quarterly: 3, yearly: 12 } as const;

function occurrences(item: CashItem, from: string, to: string) {
  const months = intervalMonths[item.interval];
  const dates: Array<{ planned: string; paid: string }> = [];
  for (let index = 0; ; index += 1) {
    const planned = index === 0 ? item.date : dayInMonth(item.date, index * months, Number(item.date.slice(8)));
    if (planned > to) break;
    const paid = nextBankingDay(planned);
    if (paid >= from && paid <= to) dates.push({ planned, paid });
    if (months === 0) break;
  }
  return dates;
}

/**
 * Takes payments already sent to the bank, and credit notes, off the unpaid invoices.
 * Matches invoice number first, then exact amount, then the supplier's oldest invoices.
 */
export function openBillsAfterPayments(bills: AccountingData["bills"], payments: NonNullable<AccountingData["payments"]>) {
  const open = bills
    .filter((bill) => bill.amount > 0)
    .map((bill) => ({ ...bill }))
    .sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
  const unmatched = new Map<string, number>();
  const pay = (bill: (typeof open)[number], amount: number) => {
    const used = Math.min(bill.amount, amount);
    bill.amount -= used;
    return amount - used;
  };
  const supplierPayments = payments.filter((payment) => payment.supplierId !== null && payment.amount > 0);
  const byNumber = supplierPayments.map((payment) => {
    const bill = payment.invoiceNumber === null ? undefined : open.find((entry) =>
      entry.supplierId === payment.supplierId && entry.invoiceNumber === payment.invoiceNumber && entry.amount > 0);
    if (!bill) return payment;
    const rounding = bill.amount * SETTLED_SHARE;
    const rest = pay(bill, payment.amount);
    if (bill.amount <= rounding) bill.amount = 0;
    return { ...payment, amount: rest <= rounding ? 0 : rest };
  });
  for (const payment of byNumber) {
    if (payment.amount <= 0) continue;
    const bill = open.find((entry) => entry.supplierId === payment.supplierId && entry.amount === payment.amount);
    if (bill) bill.amount = 0;
    else unmatched.set(payment.supplierId!, (unmatched.get(payment.supplierId!) ?? 0) + payment.amount);
  }
  let approximate = 0;
  for (const bill of open) {
    const left = unmatched.get(bill.supplierId) ?? 0;
    if (left <= 0) continue;
    const rest = pay(bill, left);
    approximate += left - rest;
    unmatched.set(bill.supplierId, rest);
  }
  const credits = new Map<string, number>();
  for (const bill of bills) if (bill.amount < 0) credits.set(bill.supplierId, (credits.get(bill.supplierId) ?? 0) - bill.amount);
  for (const bill of open) {
    const left = credits.get(bill.supplierId) ?? 0;
    if (left > 0) credits.set(bill.supplierId, pay(bill, left));
  }
  return { open: open.filter((bill) => bill.amount > 0), approximate };
}

export function computeCashForecast(input: CashForecastInput): CashForecast {
  const { today, settings, balance, accounting } = input;
  const end = addDays(today, CASH_FORECAST_DAYS);
  const salesFrom = addDays(today, -SALES_LOOKBACK_DAYS);
  const money = (minor: number) => new Intl.NumberFormat("da-DK", { style: "currency", currency: input.currency, maximumFractionDigits: 0 }).format(minor / 100);
  const warnings: CashForecast["warnings"] = [];
  const warn = (text: string) => { warnings.push({ level: "warning", text }); };
  const inform = (text: string) => { warnings.push({ level: "info", text }); };
  const byDate = new Map<string, CashMovement[]>();
  for (let day = 0; day <= CASH_FORECAST_DAYS; day += 1) byDate.set(addDays(today, day), []);
  const add = (date: string, movement: CashMovement) => {
    const amount = Math.round(movement.amount);
    if (amount !== 0) byDate.get(date)?.push({ ...movement, amount });
  };

  // ── Balance ──────────────────────────────────────────────────────────────
  if (!balance) {
    warn("Der er ikke indtastet en banksaldo. Prognosen viser kun ind- og udbetalinger, ikke saldoen.");
  } else if (balance.enteredOn < today) {
    warn(`Banksaldoen er fra ${shortDate(balance.enteredOn)} og regnes som dagens saldo. Bevægelser siden da er ikke med. Indtast den aktuelle saldo.`);
  }
  if (settings.creditLimit === null) warn("Kreditgrænsen er ikke angivet.");

  // ── Sales and payouts ────────────────────────────────────────────────────
  // Total sales per day across locations, including cash. Purchases are a share of this.
  const totalSales = new Map<string, number>();
  const payouts = new Map<string, { date: string; name: string; locationId: LocationId; amount: number; from: string; to: string; forecast: boolean; actual: boolean }>();
  const withoutRule = new Map<string, number>();
  const withoutSales: string[] = [];
  const withoutForecast: string[] = [];
  const woltPosTypes = new Set(settings.woltPosPaymentTypes ?? []);
  let unansweredWolt = false;

  for (const location of input.locations) {
    if (!location.sales.length && !location.woltSales.length) {
      withoutSales.push(location.name);
      continue;
    }
    const mixFrom = addDays(today, -MIX_DAYS);
    const mix = new Map<string, number>();
    let mixTotal = 0;
    for (const row of location.sales) {
      if (row.date < mixFrom || row.date >= today || !row.paymentTypes) continue;
      for (const entry of row.paymentTypes) {
        const key = woltPosTypes.has(entry.paymentType) ? WOLT_SALES : entry.paymentType;
        mix.set(key, (mix.get(key) ?? 0) + entry.revenue);
        mixTotal += entry.revenue;
      }
    }
    const record = (date: string, key: string, revenue: number, forecast: boolean) => {
      totalSales.set(date, (totalSales.get(date) ?? 0) + revenue);
      const rule = settings.payoutRules.find((entry) => entry.locationId === location.id && entry.paymentTypes.includes(key)) ??
        settings.payoutRules.find((entry) => entry.locationId === null && entry.paymentTypes.includes(key));
      if (!rule) {
        if (date >= mixFrom && date < today) withoutRule.set(key, (withoutRule.get(key) ?? 0) + revenue);
        return;
      }
      const paid = payoutDate(date, rule.schedule);
      if (paid === null || paid < today || paid > end) return;
      // A balance entered today already holds today's payouts, which arrive overnight.
      if (paid === today && balance?.enteredOn === today) return;
      const id = JSON.stringify([paid, rule.id, location.id]);
      const current = payouts.get(id) ?? { date: paid, name: rule.name, locationId: location.id, amount: 0, from: date, to: date, forecast: false, actual: false };
      current.amount += revenue * (1 - rule.withheldPercent / 100);
      if (date < current.from) current.from = date;
      if (date > current.to) current.to = date;
      if (forecast) current.forecast = true;
      else current.actual = true;
      payouts.set(id, current);
    };
    const split = (date: string, revenue: number, forecast: boolean) => {
      // Without payment types the payout day is unknown, but purchases still follow the sales.
      if (mixTotal <= 0) totalSales.set(date, (totalSales.get(date) ?? 0) + revenue);
      else for (const [key, amount] of mix) record(date, key, revenue * amount / mixTotal, forecast);
    };
    const posWoltDates = new Set<string>();

    let unsplitDays = 0;
    for (const row of location.sales) {
      if (row.date < salesFrom || row.date >= today) continue;
      if (row.paymentTypes) {
        for (const entry of row.paymentTypes) {
          const isWolt = woltPosTypes.has(entry.paymentType);
          if (isWolt) posWoltDates.add(row.date);
          record(row.date, isWolt ? WOLT_SALES : entry.paymentType, entry.revenue, false);
        }
      } else {
        split(row.date, row.revenue, true);
        unsplitDays += 1;
      }
    }
    if (location.sales.length && mixTotal <= 0) {
      warn(`${location.name}: Salget de seneste ${MIX_DAYS} dage har ingen fordeling på betalingstyper. Udbetalinger af salget og af det forventede salg kan ikke beregnes og er ikke med.`);
    } else if (unsplitDays) warn(`${location.name}: ${plural(unsplitDays, "dag", "dage")} mangler fordeling på betalingstyper. Fordelingen er skønnet ud fra de seneste ${MIX_DAYS} dage.`);

    if (location.sales.length || location.salesThrough) {
      const yesterday = addDays(today, -1);
      if (location.salesThrough === null || location.salesThrough < yesterday) {
        warn(`${location.name}: Salget er kun hentet til og med ${location.salesThrough ? shortDate(location.salesThrough) : "en ukendt dag"}. Udbetalinger af nyere salg mangler.`);
      }
      const firstSale = location.sales[0]?.date;
      if (!firstSale || firstSale > addDays(today, -MIX_DAYS)) {
        warn(`${location.name}: Der er under ${MIX_DAYS} dages salgshistorik, så fordelingen på betalingstyper er usikker.`);
      }
      let missing = 0;
      for (let day = 0; day < CASH_FORECAST_DAYS; day += 1) {
        const date = addDays(today, day);
        const point = location.forecast.find((entry) => entry.date === date);
        if (point) split(date, point.value, true);
        else missing += 1;
      }
      // The sales forecast ends the day before. Only purchases paid the same day need the last day.
      const last = location.forecast.find((entry) => entry.date === end) ?? location.forecast.find((entry) => entry.date === addDays(end, -7));
      if (last) split(end, last.value, true);
      if (missing === CASH_FORECAST_DAYS) withoutForecast.push(location.name);
      else if (missing) warn(`${location.name}: Salgsprognosen mangler for ${plural(missing, "dag", "dage")}.`);
      if (missing < CASH_FORECAST_DAYS && (location.forecastAgeHours ?? 0) > FORECAST_MAX_AGE_HOURS) {
        warn(`${location.name}: Salgsprognosen er over et døgn gammel.`);
      }
    }

    // The POS forecast already includes Wolt where Wolt is rung up in the POS, so use one source per location.
    if (location.woltSales.length && settings.woltPosPaymentTypes === null) unansweredWolt = true;
    else if (location.woltSales.length && (mix.get(WOLT_SALES) ?? 0) <= 0) {
      const lastWolt = location.woltSales.at(-1)!.date;
      if (daysBetween(lastWolt, today) > WOLT_MAX_QUIET_DAYS) {
        warn(`${location.name}: Seneste salg fra Wolt-integrationen er fra ${shortDate(lastWolt)}. Kontrollér forbindelsen. Kommende Wolt-salg kan være sat for lavt.`);
      }
      const byWeekday = Array.from({ length: 7 }, () => ({ revenue: 0, days: 0 }));
      const revenueByDate = new Map(location.woltSales.map((row) => [row.date, row.revenue]));
      const first = location.woltSales[0].date;
      for (let date = first > mixFrom ? first : mixFrom; date < today; date = addDays(date, 1)) {
        const weekday = byWeekday[weekdayOf(date)];
        weekday.revenue += revenueByDate.get(date) ?? 0;
        weekday.days += 1;
      }
      for (const row of location.woltSales) if (row.date >= salesFrom && row.date < today && !posWoltDates.has(row.date)) record(row.date, WOLT_SALES, row.revenue, false);
      for (let day = 0; day <= CASH_FORECAST_DAYS; day += 1) {
        const date = addDays(today, day);
        const weekday = byWeekday[weekdayOf(date)];
        if (weekday.days) record(date, WOLT_SALES, weekday.revenue / weekday.days, true);
      }
    }
  }
  for (const payout of payouts.values()) {
    add(payout.date, {
      kind: "payout", label: payout.name, amount: payout.amount, locationId: payout.locationId, estimate: payout.forecast,
      source: payout.forecast ? payout.actual ? "Faktisk salg og salgsprognose" : "Salgsprognose" : "Faktisk salg",
      detail: `Salg ${dateRange(payout.from, payout.to)}`,
    });
  }
  if (withoutSales.length) warn(`Ingen salgsdata for ${withoutSales.join(", ")}. Lokationens indbetalinger og varekøb er ikke med.`);
  if (withoutForecast.length) warn(`Ingen salgsprognose for ${withoutForecast.join(", ")}. Kun allerede gennemført salg er med.`);
  if (input.otherCurrencyLocations.length) warn(`${input.otherCurrencyLocations.join(", ")} bruger en anden valuta end regnskabet og er ikke med.`);
  if (unansweredWolt) warn("Salg fra Wolt-integrationen er ikke med. Angiv under Likviditet, om Wolt også slås ind i kassen.");
  for (const [key, revenue] of withoutRule) {
    if (revenue > 0) warn(`Ingen udbetalingsregel for ${key === WOLT_SALES ? "Wolt" : key || "salg uden betalingstype"}. Salget (${money(revenue)} de seneste ${MIX_DAYS} dage) er ikke med som indbetaling.`);
  }

  // ── Supplier invoices and payments sent to the bank ──────────────────────
  const payments = accounting.payments ?? [];
  if (accounting.paymentsError) warn(`Kassekladden kunne ikke hentes: ${accounting.paymentsError} Fakturaer, der allerede er sendt til banken, kan være talt med som ubetalte.`);
  else if (accounting.payments === null) warn("Der er ikke valgt en kassekladde. Fakturaer, der allerede er sendt til banken, kan være talt med som ubetalte.");
  const { open: openBills, approximate } = openBillsAfterPayments(accounting.bills, payments);
  if (approximate > 0) inform(`${money(approximate)} sendt til banken kunne ikke kobles til en bestemt faktura og er trukket fra leverandørens ældste fakturaer.`);
  const firstPaymentDay = nextBankingDay(today);
  let overdueCount = 0;
  let overdueAmount = 0;
  for (const bill of openBills) {
    const due = bill.dueDate ?? bill.date;
    const overdue = due < today && nextBankingDay(due) < today;
    if (overdue) {
      overdueCount += 1;
      overdueAmount += bill.amount;
    }
    add(overdue ? firstPaymentDay : nextBankingDay(due), {
      kind: "supplierInvoice", label: bill.supplierName, amount: -bill.amount, source: "Ubetalt leverandørfaktura", estimate: false,
      detail: bill.dueDate === null ? `Ingen forfaldsdato, dateret ${shortDate(bill.date)}` : `${overdue ? "Forfaldt" : "Forfalder"} ${shortDate(due)}`,
    });
  }
  if (overdueCount) warn(`${plural(overdueCount, "forfalden faktura", "forfaldne fakturaer")} på i alt ${money(overdueAmount)} regnes betalt ${shortDate(firstPaymentDay)}. Er de betalt, mangler betalingen at blive bogført.`);
  let otherPayments = 0;
  let otherPaymentsAmount = 0;
  for (const payment of payments) {
    // Earlier payments have left the bank and are in the typed balance.
    if (nextBankingDay(payment.date) < today || payment.date > end) continue;
    if (payment.supplierId === null || payment.amount <= 0) {
      otherPayments += 1;
      otherPaymentsAmount += payment.amount;
      continue;
    }
    add(nextBankingDay(payment.date), {
      kind: "scheduledPayment", label: payment.supplierName ?? "Leverandør", amount: -payment.amount,
      source: "Sendt til banken", detail: `Betalingsdato ${shortDate(payment.date)}`, estimate: false,
    });
  }
  if (otherPayments) warn(`${plural(otherPayments, "postering", "posteringer")} uden leverandør i kassekladden (${money(otherPaymentsAmount)}) er ikke med. Det kan være løn eller moms, som regnes særskilt. Tilføj ellers beløbet som engangsbeløb.`);

  // ── Purchases not invoiced yet ───────────────────────────────────────────
  if (!settings.purchaseRules.length) warn("Varekøb er ikke sat op. Køb, der ikke er faktureret endnu, er ikke med.");
  for (const rule of settings.purchaseRules) {
    const lastBill = accounting.lastBillDates[rule.supplierId];
    if (!lastBill) warn(`Ingen faktura fra ${rule.supplierName} de seneste ${SALES_LOOKBACK_DAYS} dage. Varekøb er kun skønnet fra i dag.`);
    else if (daysBetween(lastBill, today) > 35) inform(`Seneste faktura fra ${rule.supplierName} er fra ${shortDate(lastBill)}. Alle køb siden da er skønnet.`);
    const estimates = new Map<string, { amount: number; from: string; to: string }>();
    for (let date = lastBill ? addDays(lastBill, 1) : today; date <= end; date = addDays(date, 1)) {
      const sales = totalSales.get(date) ?? 0;
      const due = nextBankingDay(addDays(date, rule.paymentTermDays));
      const paid = due < today ? firstPaymentDay : due;
      if (paid > end) break;
      const current = estimates.get(paid) ?? { amount: 0, from: date, to: date };
      current.amount += sales * rule.salesPercent / 100;
      current.to = date;
      estimates.set(paid, current);
    }
    for (const [date, estimate] of estimates) {
      add(date, {
        kind: "purchaseEstimate", label: rule.supplierName, amount: -estimate.amount, source: `Skøn: ${rule.salesPercent.toLocaleString("da-DK")} % af salget`,
        detail: `Køb ${dateRange(estimate.from, estimate.to)}, ikke faktureret`, estimate: true,
      });
    }
  }

  addPayroll(input, end, { add, warn });

  // ── VAT, fixed costs and one-off items ───────────────────────────────────
  if (!settings.cashItems.some((item) => item.type === "vat" && item.date >= today)) warn("Der er ingen kommende momsbetaling i indstillingerne.");
  if (!settings.cashItems.some((item) => item.type === "fixed")) warn("Der er ingen faste udgifter i indstillingerne.");
  // An invoice already sent to the bank only counts as its payment.
  const invoiced = [
    ...openBills.map((bill) => ({ supplierId: bill.supplierId, date: bill.dueDate ?? bill.date })),
    ...payments.filter((payment) => payment.supplierId !== null && payment.amount > 0 && !openBills.some((bill) =>
      bill.supplierId === payment.supplierId && bill.invoiceNumber !== null && bill.invoiceNumber === payment.invoiceNumber)).map((payment) => ({ supplierId: payment.supplierId!, date: payment.date })),
  ];
  for (const item of settings.cashItems) {
    for (const { planned, paid } of occurrences(item, today, end)) {
      if (item.supplierId !== null) {
        // The invoice or the payment replaces the planned amount.
        const reach = item.interval === "monthly" ? 15 : 45;
        const match = invoiced.findIndex((entry) => entry.supplierId === item.supplierId && Math.abs(daysBetween(entry.date, planned)) <= reach);
        if (match >= 0) {
          invoiced.splice(match, 1);
          continue;
        }
      }
      add(paid, {
        kind: item.type === "vat" ? "vat" : item.type === "fixed" ? "fixedCost" : "oneOff",
        label: item.label, amount: item.direction === "in" ? item.amount : -item.amount, source: "Indstillinger",
        detail: paid === planned ? null : `Planlagt ${shortDate(planned)}`, estimate: false,
        ...(item.locationId ? { locationId: item.locationId } : {}),
      });
    }
  }

  // ── Customer invoices ────────────────────────────────────────────────────
  if (settings.includeCustomerInvoices) {
    if (accounting.receivables === null) warn(`Kundefakturaer kunne ikke hentes.${accounting.receivablesError ? ` ${accounting.receivablesError}` : ""}`);
    let late = 0;
    for (const invoice of accounting.receivables ?? []) {
      if (invoice.dueDate === null || nextBankingDay(invoice.dueDate) < today) {
        late += invoice.amount;
        continue;
      }
      const paid = nextBankingDay(invoice.dueDate);
      add(paid, {
        kind: "customerInvoice", label: invoice.customerName, amount: invoice.amount, source: "Ubetalt kundefaktura",
        detail: `Forfalder ${shortDate(invoice.dueDate)}`, estimate: false,
      });
    }
    if (late > 0) inform(`Forfaldne kundefakturaer på ${money(late)} er ikke med, fordi betalingsdagen er ukendt.`);
  }

  // ── Balances ─────────────────────────────────────────────────────────────
  let running = balance?.amount ?? null;
  const days = [...byDate].map(([date, movements]) => {
    let inflow = 0;
    let outflow = 0;
    for (const movement of movements) {
      if (movement.amount > 0) inflow += movement.amount;
      else outflow -= movement.amount;
    }
    if (running !== null) running += inflow - outflow;
    return { date, inflow, outflow, balance: running, movements: movements.sort((a, b) => Math.sign(b.amount) - Math.sign(a.amount) || Math.abs(b.amount) - Math.abs(a.amount)) };
  });
  let lowest: CashForecast["lowest"] = null;
  for (const day of days) {
    if (day.balance !== null && (lowest === null || day.balance < lowest.balance)) lowest = { date: day.date, balance: day.balance };
  }
  return {
    days,
    lowest,
    headroom: lowest === null || settings.creditLimit === null ? null : lowest.balance + settings.creditLimit,
    warnings,
  };
}

function addPayroll(
  { today, settings: { payroll }, labor }: CashForecastInput,
  end: string,
  { add, warn }: { add: (date: string, movement: CashMovement) => void; warn: (text: string) => void },
) {
  if (!payroll) return warn("Løn er ikke sat op og er ikke med.");
  if (!labor) return warn("Workfeed er ikke tilsluttet, så løn er ikke med.");

  let openShifts = 0;
  let unpaidShifts = 0;
  let unlinked = false;
  const missingPay = new Map<string, number>();
  const withoutShifts = new Map<string, number>();
  // monthOffset is the month the pay period ends in, counted from this month.
  for (let monthOffset = -2; monthOffset <= 1; monthOffset += 1) {
    const from = payroll.periodStartDay === 1 ? dayInMonth(today, monthOffset, 1) : dayInMonth(today, monthOffset - 1, payroll.periodStartDay);
    const to = payroll.periodStartDay === 1 ? dayInMonth(today, monthOffset, 31) : addDays(dayInMonth(today, monthOffset, payroll.periodStartDay), -1);
    const dayFor = (date: { day: number; nextMonth: boolean }) => dayInMonth(today, monthOffset + (date.nextMonth ? 1 : 0), date.day);
    const parts = [
      // Salaries must arrive before a closing day. Taxes move to the next banking day.
      { kind: "salary" as const, label: "Nettoløn", date: previousBankingDay(dayFor(payroll.salary)), percent: 100 - payroll.tax.percent - payroll.holidayPay.percent },
      { kind: "payrollTax" as const, label: "A-skat og AM-bidrag", date: nextBankingDay(dayFor(payroll.tax)), percent: payroll.tax.percent },
      { kind: "holidayPay" as const, label: "Feriepenge", date: nextBankingDay(dayFor(payroll.holidayPay)), percent: payroll.holidayPay.percent },
    ].filter((part) => part.date >= today && part.date <= end && part.percent > 0);
    if (!parts.length) continue;

    const rows = labor.days.filter((row) => row.date >= from && row.date <= to);
    const costs = new Map<LocationId | null, number>();
    for (const row of rows) {
      costs.set(row.locationId, (costs.get(row.locationId) ?? 0) + row.amount);
      openShifts += row.openShifts;
      unpaidShifts += row.unpaidShifts;
      if (row.locationId === null && row.amount > 0) unlinked = true;
    }
    for (const location of labor.locations) {
      const dates = new Set(rows.filter((row) => row.locationId === location.id && (row.date < today || row.amount > 0)).map((row) => row.date));
      for (let date = from; date <= to; date = addDays(date, 1)) {
        if (dates.has(date)) continue;
        const target = date < today ? missingPay : withoutShifts;
        target.set(location.name, (target.get(location.name) ?? 0) + 1);
      }
    }
    for (const part of parts) {
      for (const [locationId, cost] of costs) {
        add(part.date, {
          kind: part.kind, label: part.label, amount: -cost * (1 + payroll.addedPercent / 100) * part.percent / 100,
          source: "Skøn ud fra Workfeed", detail: `Lønperiode ${dateRange(from, to)}`, estimate: true,
          ...(locationId ? { locationId } : {}),
        });
      }
    }
  }
  const list = (days: Map<string, number>) => [...days].map(([name, count]) => `${name} (${plural(count, "dag", "dage")})`).join(", ");
  if (missingPay.size) warn(`Lønudgiften fra Workfeed mangler for ${list(missingPay)}. Lønnen er sat for lavt.`);
  if (withoutShifts.size) warn(`Ingen løn i vagtplanen for ${list(withoutShifts)}. Dagene tæller 0 kr., også hvis vagtplanen bare ikke er lagt endnu.`);
  if (openShifts) warn(`${plural(openShifts, "vagt", "vagter")} uden medarbejder tæller 0 kr. i lønnen.`);
  if (unpaidShifts) warn(`${plural(unpaidShifts, "vagt", "vagter")} med medarbejder har 0 kr. i løn i Workfeed. Det gælder blandt andet månedslønnede.`);
  if (unlinked) warn("Nogle vagter hører til en Workfeed-afdeling, der ikke er koblet til en lokation. Lønnen er med uden lokation.");
  if (labor.shiftsAgeHours === null || labor.shiftsAgeHours > 36) warn("Vagtplanen fra Workfeed er ikke opdateret det seneste døgn.");
}
