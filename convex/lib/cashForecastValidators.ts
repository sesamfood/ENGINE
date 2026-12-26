import { v, type Infer } from "convex/values";

// Dates are YYYY-MM-DD, amounts are minor units, weekdays are 0 (Sunday) to 6.
export const payoutScheduleValidator = v.union(
  // Never reaches the bank account as a payout, such as cash.
  v.object({ type: v.literal("none") }),
  v.object({ type: v.literal("daily"), bankingDays: v.number() }),
  v.object({ type: v.literal("weekly"), periodEndWeekday: v.number(), payoutWeekday: v.number() }),
  // Periods end on the 15th and on the last day of the month.
  v.object({ type: v.literal("semiMonthly"), delayDays: v.number() }),
);

export const payoutRuleValidator = v.object({
  id: v.string(),
  name: v.string(),
  paymentTypes: v.array(v.string()),
  // Null applies to every location without its own rule for the payment type.
  locationId: v.union(v.id("locations"), v.null()),
  schedule: payoutScheduleValidator,
  withheldPercent: v.number(),
});

export const purchaseRuleValidator = v.object({
  id: v.string(),
  // The supplier's id in the accounting system.
  supplierId: v.string(),
  supplierName: v.string(),
  salesPercent: v.number(),
  paymentTermDays: v.number(),
});

// A day in the month the pay period ends, or in the month after.
const payrollDateFields = { day: v.number(), nextMonth: v.boolean() };
export const payrollRuleValidator = v.object({
  periodStartDay: v.number(),
  addedPercent: v.number(),
  salary: v.object(payrollDateFields),
  // Shares of the total payroll cost. Net salary is the rest.
  tax: v.object({ percent: v.number(), ...payrollDateFields }),
  holidayPay: v.object({ percent: v.number(), ...payrollDateFields }),
});

export const cashItemValidator = v.object({
  id: v.string(),
  type: v.union(v.literal("fixed"), v.literal("oneOff"), v.literal("vat")),
  label: v.string(),
  amount: v.number(),
  direction: v.union(v.literal("in"), v.literal("out")),
  interval: v.union(v.literal("once"), v.literal("monthly"), v.literal("quarterly"), v.literal("yearly")),
  // The first payment date. Later dates follow the interval.
  date: v.string(),
  // Set when the cost also arrives as an invoice, so it is not counted twice.
  supplierId: v.union(v.string(), v.null()),
  supplierName: v.union(v.string(), v.null()),
  locationId: v.union(v.id("locations"), v.null()),
});

export const cashForecastSettingsValidator = v.object({
  // Null until entered. Zero means there is no credit line.
  creditLimit: v.union(v.number(), v.null()),
  includeCustomerInvoices: v.boolean(),
  payoutRules: v.array(payoutRuleValidator),
  // POS payment types holding the same sales as the Wolt integration. Null until answered.
  woltPosPaymentTypes: v.union(v.array(v.string()), v.null()),
  purchaseRules: v.array(purchaseRuleValidator),
  payroll: v.union(payrollRuleValidator, v.null()),
  cashItems: v.array(cashItemValidator),
});

export type CashForecastSettings = Infer<typeof cashForecastSettingsValidator>;
export type PayoutRule = Infer<typeof payoutRuleValidator>;
export type PayoutSchedule = Infer<typeof payoutScheduleValidator>;
export type PurchaseRule = Infer<typeof purchaseRuleValidator>;
export type PayrollRule = Infer<typeof payrollRuleValidator>;
export type CashItem = Infer<typeof cashItemValidator>;

export const cashMovementKindValidator = v.union(
  v.literal("payout"),
  v.literal("customerInvoice"),
  v.literal("supplierInvoice"),
  v.literal("scheduledPayment"),
  v.literal("purchaseEstimate"),
  v.literal("salary"),
  v.literal("payrollTax"),
  v.literal("holidayPay"),
  v.literal("vat"),
  v.literal("fixedCost"),
  v.literal("oneOff"),
);

const movementValidator = v.object({
  kind: cashMovementKindValidator,
  label: v.string(),
  // Positive in, negative out.
  amount: v.number(),
  source: v.string(),
  detail: v.union(v.string(), v.null()),
  estimate: v.boolean(),
  locationId: v.optional(v.id("locations")),
});

export const cashForecastValidator = v.object({
  days: v.array(v.object({
    date: v.string(),
    inflow: v.number(),
    outflow: v.number(),
    balance: v.union(v.number(), v.null()),
    movements: v.array(movementValidator),
  })),
  lowest: v.union(v.object({ date: v.string(), balance: v.number() }), v.null()),
  headroom: v.union(v.number(), v.null()),
  warnings: v.array(v.object({ level: v.union(v.literal("warning"), v.literal("info")), text: v.string() })),
});

export type CashForecast = Infer<typeof cashForecastValidator>;
export type CashMovement = Infer<typeof movementValidator>;

// A stored forecast keeps totals only. Supplier and customer names stay in the accounting system.
export const cashForecastSnapshotFields = {
  organizationId: v.string(),
  // The day the forecast was made.
  date: v.string(),
  createdAt: v.number(),
  startBalance: v.union(v.number(), v.null()),
  balanceEnteredAt: v.union(v.number(), v.null()),
  creditLimit: v.union(v.number(), v.null()),
  warningCount: v.number(),
  days: v.array(v.object({
    date: v.string(),
    balance: v.union(v.number(), v.null()),
    totals: v.array(v.object({
      kind: cashMovementKindValidator,
      label: v.optional(v.string()),
      amount: v.number(),
      estimate: v.boolean(),
      locationId: v.optional(v.id("locations")),
    })),
  })),
};
