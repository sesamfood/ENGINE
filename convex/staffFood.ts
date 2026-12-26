import { requireOrganizationLocation as requireLocation } from "./lib/locations";
import { addDays, dateKey as dateInTimeZone, zonedStart } from "../lib/date";
import { swapRemaining, swapRules, swapsCover } from "../lib/staff-food-swaps";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import {
  requireKioskDestination,
  requireLocationAccess,
  requirePermission,
  requireStaffFoodManager,
  requireStaffFoodRegistrar,
  isMultiLocationFilter,
  isSingleLocationFilter,
  resolveLocationFilter,
} from "./lib/auth";
import { requireOtherFeaturesUnlocked } from "./lib/countLock";
import { consumptionStock } from "./lib/productStock";
import { addStock, normalizeStock } from "./lib/stock";
import { DEFAULT_TIME_ZONE, resolveLocationTimeZones, resolveTimeZone } from "./lib/timeZone";
import { recordAudit, requireAuditReason } from "./lib/audit";
import { MAX_CATEGORIES_PER_ORGANIZATION } from "./lib/categoryHierarchy";
import {
  dashboardSummaryTimeZone,
  reconcileDashboardSummaryContributions,
  staffFoodSummaryContribution,
} from "./lib/dashboardSummaries";
import {
  getProductCategoryIds,
  getProductsCategoryIds,
} from "./lib/productCategories";
import { knownRoleNames, requireRoleNames, roleKey } from "./lib/roleNames";

const MAX_TIERS = 10;
const MAX_ALLOWANCES = 20;
const MAX_PRODUCTS_PER_TIER = 100;
const MAX_PICKER_SHIFTS = 500;
const MAX_SESSION_REGISTRATIONS = 500;
const MAX_BASKET_ITEMS = 50;
const MAX_SEARCH_RESULTS = 20;
const MAX_SETTINGS_PRODUCTS = 500;
const MAX_MODIFIER_ROWS = 200;
const MAX_MISSING_SHIFTS = 1000;
const MIN_MISSING_STREAK = 3;
const SHIFT_LOOKBACK_MS = 48 * 60 * 60 * 1000;
// Whole-day mode opens shifts that start later in the day.
const SHIFT_LOOKAHEAD_MS = 30 * 60 * 60 * 1000;
const UNDO_WINDOW_MS = 30_000;
const UNDO_REASON_GRACE_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_AFTER_SHIFT_MINUTES = 60;
const MAX_AFTER_SHIFT_MINUTES = 240;

function categoryIncludes(
  categories: ReadonlyMap<
    Id<"categories">,
    Pick<Doc<"categories">, "_id" | "parentCategoryId">
  >,
  rootCategoryId: Id<"categories">,
  categoryId: Id<"categories">,
) {
  const visited = new Set<Id<"categories">>();
  let currentId: Id<"categories"> | undefined = categoryId;
  while (currentId) {
    if (currentId === rootCategoryId) return true;
    if (visited.has(currentId)) return false;
    visited.add(currentId);
    currentId = categories.get(currentId)?.parentCategoryId;
  }
  return false;
}

async function productCategoryInTrees(
  ctx: QueryCtx | MutationCtx,
  product: Pick<
    Doc<"products">,
    "_id" | "organizationId" | "categoryId"
  >,
  categories: ReadonlyMap<
    Id<"categories">,
    Pick<Doc<"categories">, "_id" | "parentCategoryId">
  >,
  rootCategoryIds: Id<"categories">[],
) {
  const categoryIds = await getProductCategoryIds(ctx, product);
  return (
    categoryIds.find((categoryId) =>
      rootCategoryIds.some((rootCategoryId) =>
        categoryIncludes(categories, rootCategoryId, categoryId),
      ),
    ) ?? null
  );
}

const sessionSourceValidator = v.union(
  v.literal("scheduled"),
  v.literal("manual"),
);

const registrationStatusValidator = v.union(
  v.literal("active"),
  v.literal("voided"),
);

const allowanceInputValidator = v.object({
  categoryId: v.id("categories"),
  categoryIds: v.optional(v.array(v.id("categories"))),
  amount: v.number(),
  swapCategoryIds: v.optional(v.array(v.id("categories"))),
  productIds: v.array(v.id("products")),
});

const pickerShiftValidator = v.object({
  shiftId: v.id("scheduledShifts"),
  employeeId: v.id("employees"),
  displayName: v.string(),
  imageUrl: v.union(v.string(), v.null()),
  startsAt: v.number(),
  endsAt: v.number(),
  durationMinutes: v.number(),
  roleName: v.union(v.string(), v.null()),
});

const registrationRowValidator = v.object({
  id: v.id("staffFoodRegistrations"),
  checkoutId: v.string(),
  registeredAt: v.number(),
  locationId: v.id("locations"),
  locationName: v.string(),
  employeeId: v.id("employees"),
  employeeName: v.string(),
  sessionSource: sessionSourceValidator,
  workDate: v.string(),
  shiftDurationMinutes: v.number(),
  tierMinimumShiftMinutes: v.number(),
  categoryAllowance: v.number(),
  categoryId: v.id("categories"),
  categoryName: v.string(),
  productId: v.id("products"),
  productName: v.string(),
  quantity: v.number(),
  defaultUnitName: v.string(),
  status: registrationStatusValidator,
  registeredByName: v.string(),
  voidedAt: v.union(v.number(), v.null()),
});

type StaffFoodContext = QueryCtx | MutationCtx;

const modifierOptionValidator = v.object({
  id: v.id("products"),
  name: v.string(),
});

// Fravalg and tilvalg a product offers, matching the catalog setup.
async function productModifiers(
  ctx: StaffFoodContext,
  organizationId: string,
  productId: Id<"products">,
) {
  const [ingredients, additionRows] = await Promise.all([
    ctx.db
      .query("productIngredients")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("productId", productId),
      )
      .take(MAX_MODIFIER_ROWS),
    ctx.db
      .query("productIngredientAdditions")
      .withIndex("by_organizationId_and_productId", (q) =>
        q.eq("organizationId", organizationId).eq("productId", productId),
      )
      .take(MAX_MODIFIER_ROWS),
  ]);
  const removable = ingredients.filter((row) => row.removable && !row.packaging);
  const amounts = await Promise.all(
    additionRows.map(async (row) =>
      row.quantity !== undefined && row.unitId !== undefined
        ? { quantity: row.quantity, unitId: row.unitId }
        : await ctx.db
            .query("ingredientAdditionDefaults")
            .withIndex("by_organizationId_and_ingredientProductId", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("ingredientProductId", row.ingredientProductId),
            )
            .first(),
    ),
  );
  const ids = [
    ...new Set([
      ...removable.map((row) => row.ingredientProductId),
      ...additionRows.map((row) => row.ingredientProductId),
    ]),
  ];
  const names = new Map(
    (await Promise.all(ids.map((id) => ctx.db.get("products", id)))).flatMap(
      (row) =>
        row?.organizationId === organizationId && row.status === "active"
          ? [[row._id, row.name] as const]
          : [],
    ),
  );
  const removals = new Map<Id<"products">, { id: Id<"products">; name: string }>();
  for (const row of removable) {
    const name = names.get(row.ingredientProductId);
    if (name) removals.set(row.ingredientProductId, { id: row.ingredientProductId, name });
  }
  return {
    removals: [...removals.values()],
    additions: additionRows.flatMap((row, index) => {
      const name = names.get(row.ingredientProductId);
      const amount = amounts[index];
      return name && amount
        ? [
            {
              id: row.ingredientProductId,
              name,
              quantity: amount.quantity,
              unitId: amount.unitId,
            },
          ]
        : [];
    }),
  };
}

function requireNow(now: number) {
  if (!Number.isFinite(now) || now <= 0) {
    throw new ConvexError("Tidspunktet er ugyldigt");
  }
}

function requireDuration(durationMinutes: number) {
  if (
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 30 ||
    durationMinutes > 24 * 60 ||
    durationMinutes % 30 !== 0
  ) {
    throw new ConvexError(
      "Vagtlængden skal være mellem 30 minutter og 24 timer i halve timer",
    );
  }
}

async function staffFoodSettings(ctx: StaffFoodContext, organizationId: string) {
  const settings = await ctx.db
    .query("staffFoodSettings")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .unique();
  return {
    afterShiftMinutes: settings?.afterShiftMinutes ?? DEFAULT_AFTER_SHIFT_MINUTES,
    wholeDay: settings?.wholeDay ?? false,
  };
}

// A shift is selectable from the configured time before it starts until that
// time after it ends, or for its whole work day ± that time in whole-day mode.
async function shiftOpen(
  ctx: StaffFoodContext,
  organizationId: string,
  locationId: Id<"locations">,
) {
  const settings = await staffFoodSettings(ctx, organizationId);
  const margin = settings.afterShiftMinutes * 60_000;
  const timeZone = settings.wholeDay
    ? await resolveTimeZone(ctx, organizationId, locationId)
    : null;
  return (
    shift: Pick<Doc<"scheduledShifts">, "startsAt" | "endsAt">,
    now: number,
  ) => {
    if (!timeZone) {
      return shift.startsAt - margin <= now && shift.endsAt + margin > now;
    }
    const day = dateInTimeZone(shift.startsAt, timeZone);
    return (
      zonedStart(day, timeZone) - margin <= now &&
      zonedStart(addDays(day, 1), timeZone) + margin > now
    );
  };
}

// Rules for the shift's or the employee's roles win over rules for all roles.
async function matchingTier(
  ctx: StaffFoodContext,
  organizationId: string,
  session: Pick<
    Doc<"staffFoodSessions">,
    "durationMinutes" | "roleName" | "employeeId"
  >,
  knownEmployee?: Doc<"employees"> | null,
) {
  const [tiers, employee] = await Promise.all([
    ctx.db
      .query("staffFoodRuleTiers")
      .withIndex("by_organizationId_and_minimumShiftMinutes", (q) =>
        q
          .eq("organizationId", organizationId)
          .lte("minimumShiftMinutes", session.durationMinutes),
      )
      .order("desc")
      .take(MAX_TIERS),
    knownEmployee !== undefined
      ? Promise.resolve(knownEmployee)
      : ctx.db.get("employees", session.employeeId),
  ]);
  return pickTier(tiers, [
    ...(session.roleName ? [session.roleName] : []),
    ...(employee?.organizationId === organizationId
      ? (employee.roleNames ?? [])
      : []),
  ]);
}

// Tiers must be sorted by minimumShiftMinutes descending and already fit the shift.
function pickTier(tiers: Doc<"staffFoodRuleTiers">[], roleNames: string[]) {
  const roles = new Set(roleNames.map(roleKey));
  return (
    tiers.find((tier) =>
      tier.roleNames?.some((name) => roles.has(roleKey(name))),
    ) ??
    tiers.find((tier) => !tier.roleNames?.length) ??
    null
  );
}

async function activeShiftsForEmployee(
  ctx: QueryCtx,
  organizationId: string,
  locationId: Id<"locations">,
  employeeId: Id<"employees">,
  now: number,
) {
  const [shifts, isOpen] = await Promise.all([
    ctx.db
      .query("scheduledShifts")
      .withIndex("by_organizationId_and_employeeId_and_startsAt", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("employeeId", employeeId)
          .gte("startsAt", now - SHIFT_LOOKBACK_MS)
          .lte("startsAt", now + SHIFT_LOOKAHEAD_MS),
      )
      .order("desc")
      .take(20),
    shiftOpen(ctx, organizationId, locationId),
  ]);
  return shifts.filter(
    (shift) => shift.locationId === locationId && isOpen(shift, now),
  );
}

async function requireSession(
  ctx: StaffFoodContext,
  organizationId: string,
  sessionId: Id<"staffFoodSessions">,
) {
  const session = await ctx.db.get("staffFoodSessions", sessionId);
  if (!session || session.organizationId !== organizationId) {
    throw new ConvexError("Staff food-sessionen blev ikke fundet");
  }
  return session;
}

async function sessionActive(
  ctx: StaffFoodContext,
  organizationId: string,
  session: Doc<"staffFoodSessions">,
  now: number,
) {
  if (session.source === "manual") {
    const timeZone = await resolveTimeZone(
      ctx,
      organizationId,
      session.locationId,
    );
    return session.workDate === dateInTimeZone(now, timeZone);
  }
  if (!session.scheduledShiftId) return false;
  const [shift, isOpen] = await Promise.all([
    ctx.db.get("scheduledShifts", session.scheduledShiftId),
    shiftOpen(ctx, organizationId, session.locationId),
  ]);
  return Boolean(
    shift &&
    shift.organizationId === organizationId &&
    shift.locationId === session.locationId &&
    shift.employeeId === session.employeeId &&
    isOpen(shift, now),
  );
}

function registrationRow(row: Doc<"staffFoodRegistrations">) {
  return {
    id: row._id,
    checkoutId: row.checkoutId,
    registeredAt: row.registeredAt,
    locationId: row.locationId,
    locationName: row.locationName,
    employeeId: row.employeeId,
    employeeName: row.employeeName,
    sessionSource: row.sessionSource,
    workDate: row.workDate,
    shiftDurationMinutes: row.shiftDurationMinutes,
    tierMinimumShiftMinutes: row.tierMinimumShiftMinutes,
    categoryAllowance: row.categoryAllowance,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    productId: row.productId,
    productName: row.productName,
    quantity: row.quantity,
    defaultUnitName: row.defaultUnitName,
    status: row.status,
    registeredByName: row.registeredByName,
    voidedAt: row.voidedAt ?? null,
  };
}

export const getPicker = query({
  args: { locationId: v.id("locations"), now: v.number() },
  returns: v.object({
    hasRules: v.boolean(),
    shifts: v.array(pickerShiftValidator),
    limitReached: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireStaffFoodRegistrar(ctx);
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    requireNow(args.now);
    const [, rows, tier, isOpen] = await Promise.all([
      requireLocation(ctx, organizationId, args.locationId),
      ctx.db
        .query("scheduledShifts")
        .withIndex("by_organizationId_and_locationId_and_startsAt", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("locationId", args.locationId)
            .gte("startsAt", args.now - SHIFT_LOOKBACK_MS)
            .lte("startsAt", args.now + SHIFT_LOOKAHEAD_MS),
        )
        .order("desc")
        .take(MAX_PICKER_SHIFTS + 1),
      ctx.db
        .query("staffFoodRuleTiers")
        .withIndex("by_organizationId_and_minimumShiftMinutes", (q) =>
          q.eq("organizationId", organizationId),
        )
        .first(),
      shiftOpen(ctx, organizationId, args.locationId),
    ]);
    const active = rows
      .slice(0, MAX_PICKER_SHIFTS)
      .filter((shift) => isOpen(shift, args.now));
    const employeeIds = [...new Set(active.map((shift) => shift.employeeId))];
    const employees = await Promise.all(
      employeeIds.map((employeeId) => ctx.db.get("employees", employeeId)),
    );
    const employeesById = new Map(
      employees.flatMap((employee) =>
        employee ? [[employee._id, employee] as const] : [],
      ),
    );
    return {
      hasRules: Boolean(tier),
      shifts: active.flatMap((shift) => {
        const employee = employeesById.get(shift.employeeId);
        return employee?.organizationId === organizationId && employee.active
          ? [
              {
                shiftId: shift._id,
                employeeId: employee._id,
                displayName: employee.displayName,
                imageUrl: employee.imageUrl,
                startsAt: shift.startsAt,
                endsAt: shift.endsAt,
                durationMinutes: Math.floor(
                  (shift.endsAt - shift.startsAt) / 60_000,
                ),
                roleName: shift.roleName,
              },
            ]
          : [];
      }),
      limitReached: rows.length > MAX_PICKER_SHIFTS,
    };
  },
});

export const searchEmployees = query({
  args: {
    locationId: v.id("locations"),
    search: v.string(),
    now: v.number(),
  },
  returns: v.array(
    v.object({
      employeeId: v.id("employees"),
      displayName: v.string(),
      imageUrl: v.union(v.string(), v.null()),
      activeShifts: v.array(pickerShiftValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const auth = await requireStaffFoodRegistrar(ctx);
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    requireNow(args.now);
    await requireLocation(ctx, organizationId, args.locationId);
    const search = args.search.trim().slice(0, 100);
    if (!search) return [];
    const employees = await ctx.db
      .query("employees")
      .withSearchIndex("search_displayName", (q) =>
        q
          .search("displayName", search)
          .eq("organizationId", organizationId)
          .eq("active", true),
      )
      .take(MAX_SEARCH_RESULTS);
    return await Promise.all(
      employees.map(async (employee) => {
        const shifts = await activeShiftsForEmployee(
          ctx,
          organizationId,
          args.locationId,
          employee._id,
          args.now,
        );
        return {
          employeeId: employee._id,
          displayName: employee.displayName,
          imageUrl: employee.imageUrl,
          activeShifts: shifts.map((shift) => ({
            shiftId: shift._id,
            employeeId: employee._id,
            displayName: employee.displayName,
            imageUrl: employee.imageUrl,
            startsAt: shift.startsAt,
            endsAt: shift.endsAt,
            durationMinutes: Math.floor(
              (shift.endsAt - shift.startsAt) / 60_000,
            ),
            roleName: shift.roleName,
          })),
        };
      }),
    );
  },
});

export const startSession = mutation({
  args: {
    selection: v.union(
      v.object({
        kind: v.literal("scheduled"),
        locationId: v.id("locations"),
        shiftId: v.id("scheduledShifts"),
      }),
      v.object({
        kind: v.literal("manual"),
        locationId: v.id("locations"),
        employeeId: v.id("employees"),
        durationMinutes: v.number(),
      }),
    ),
  },
  returns: v.id("staffFoodSessions"),
  handler: async (ctx, args) => {
    const auth = await requireStaffFoodRegistrar(ctx);
    const { organizationId, userIdentifier } = auth;
    requireLocationAccess(auth, args.selection.locationId);
    const now = Date.now();
    const location = await requireLocation(
      ctx,
      organizationId,
      args.selection.locationId,
    );
    const timeZone = await resolveTimeZone(
      ctx,
      organizationId,
      args.selection.locationId,
    );
    if (args.selection.kind === "scheduled") {
      const [shift, isOpen] = await Promise.all([
        ctx.db.get("scheduledShifts", args.selection.shiftId),
        shiftOpen(ctx, organizationId, location._id),
      ]);
      if (
        !shift ||
        shift.organizationId !== organizationId ||
        shift.locationId !== location._id ||
        !isOpen(shift, now)
      ) {
        throw new ConvexError("Vagten er ikke aktiv længere");
      }
      const employee = await ctx.db.get("employees", shift.employeeId);
      if (
        !employee ||
        employee.organizationId !== organizationId ||
        !employee.active
      ) {
        throw new ConvexError("Medarbejderen blev ikke fundet");
      }
      const workDate = dateInTimeZone(shift.startsAt, timeZone);
      const sameDayShifts = await ctx.db
        .query("scheduledShifts")
        .withIndex("by_organizationId_and_employeeId_and_startsAt", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("employeeId", shift.employeeId)
            .gte("startsAt", shift.startsAt - 2 * DAY_MS)
            .lte("startsAt", shift.startsAt + 2 * DAY_MS),
        )
        .collect();
      const durationMinutes = sameDayShifts
        .filter(
          (scheduledShift) =>
            dateInTimeZone(scheduledShift.startsAt, timeZone) === workDate,
        )
        .reduce(
          (total, scheduledShift) =>
            total +
            Math.floor(
              (scheduledShift.endsAt - scheduledShift.startsAt) / 60_000,
            ),
          0,
        );
      const existing = await ctx.db
        .query("staffFoodSessions")
        .withIndex("by_organizationId_and_scheduledShiftId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("scheduledShiftId", shift._id),
        )
        .unique();
      if (existing) {
        await ctx.db.patch(existing._id, {
          locationId: shift.locationId,
          employeeId: shift.employeeId,
          roleName: shift.roleName ?? undefined,
          workDate,
          startsAt: shift.startsAt,
          endsAt: shift.endsAt,
          durationMinutes,
        });
        return existing._id;
      }
      return await ctx.db.insert("staffFoodSessions", {
        organizationId,
        locationId: shift.locationId,
        employeeId: shift.employeeId,
        source: "scheduled",
        scheduledShiftId: shift._id,
        roleName: shift.roleName ?? undefined,
        workDate,
        startsAt: shift.startsAt,
        endsAt: shift.endsAt,
        durationMinutes,
        createdAt: now,
        createdBy: userIdentifier,
      });
    }

    requireDuration(args.selection.durationMinutes);
    const employee = await ctx.db.get("employees", args.selection.employeeId);
    if (
      !employee ||
      employee.organizationId !== organizationId ||
      !employee.active
    ) {
      throw new ConvexError("Medarbejderen blev ikke fundet");
    }
    const workDate = dateInTimeZone(now, timeZone);
    const existing = await ctx.db
      .query("staffFoodSessions")
      .withIndex("by_org_location_employee_date_source", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("locationId", location._id)
          .eq("employeeId", employee._id)
          .eq("workDate", workDate)
          .eq("source", "manual"),
      )
      .unique();
    if (existing) return existing._id;
    return await ctx.db.insert("staffFoodSessions", {
      organizationId,
      locationId: location._id,
      employeeId: employee._id,
      source: "manual",
      workDate,
      durationMinutes: args.selection.durationMinutes,
      createdAt: now,
      createdBy: userIdentifier,
    });
  },
});

const sessionInfoValidator = v.object({
  id: v.id("staffFoodSessions"),
  employeeId: v.id("employees"),
  employeeName: v.string(),
  employeeImageUrl: v.union(v.string(), v.null()),
  locationId: v.id("locations"),
  locationName: v.string(),
  source: sessionSourceValidator,
  workDate: v.string(),
  startsAt: v.union(v.number(), v.null()),
  endsAt: v.union(v.number(), v.null()),
  durationMinutes: v.number(),
  active: v.boolean(),
});

const tierMenuProductValidator = v.object({
  id: v.id("products"),
  name: v.string(),
  categoryId: v.id("categories"),
  allowanceCategoryId: v.id("categories"),
  categoryName: v.string(),
  imageUrl: v.union(v.string(), v.null()),
  defaultUnitName: v.string(),
  removals: v.array(modifierOptionValidator),
  additions: v.array(modifierOptionValidator),
});

const tierMenuAllowanceValidator = v.object({
  categoryId: v.id("categories"),
  categoryIds: v.array(v.id("categories")),
  expandedCategoryIds: v.array(v.id("categories")),
  categoryName: v.string(),
  amount: v.number(),
  swapCategoryIds: v.array(v.id("categories")),
});

async function loadSessionSummary(
  ctx: QueryCtx,
  organizationId: string,
  session: Doc<"staffFoodSessions">,
  now: number,
) {
  const [employee, location, rows, active] = await Promise.all([
    ctx.db.get("employees", session.employeeId),
    ctx.db.get("locations", session.locationId),
    ctx.db
      .query("staffFoodRegistrations")
      .withIndex("by_organizationId_and_sessionId_and_registeredAt", (q) =>
        q.eq("organizationId", organizationId).eq("sessionId", session._id),
      )
      .order("desc")
      .take(MAX_SESSION_REGISTRATIONS + 1),
    sessionActive(ctx, organizationId, session, now),
  ]);
  if (
    !employee ||
    employee.organizationId !== organizationId ||
    !location ||
    location.organizationId !== organizationId
  ) {
    throw new ConvexError("Staff food-sessionen er ugyldig");
  }
  const tier = await matchingTier(ctx, organizationId, session, employee);
  const activeRows = rows
    .slice(0, MAX_SESSION_REGISTRATIONS)
    .filter((row) => row.status === "active");
  return {
    session: {
      id: session._id,
      employeeId: employee._id,
      employeeName: employee.displayName,
      employeeImageUrl: employee.imageUrl,
      locationId: location._id,
      locationName: location.name,
      source: session.source,
      workDate: session.workDate,
      startsAt: session.startsAt ?? null,
      endsAt: session.endsAt ?? null,
      durationMinutes: session.durationMinutes,
      active,
    },
    tierId: tier?._id ?? null,
    tierMinimumShiftMinutes: tier?.minimumShiftMinutes ?? null,
    activeRows,
    registrations: activeRows.map(registrationRow),
    limitReached: rows.length > MAX_SESSION_REGISTRATIONS,
  };
}

async function loadTierMenu(
  ctx: QueryCtx,
  organizationId: string,
  tierId: Id<"staffFoodRuleTiers">,
) {
  const [allowanceRows, categoryRows] = await Promise.all([
    ctx.db
      .query("staffFoodRuleAllowances")
      .withIndex("by_organizationId_and_tierId", (q) =>
        q.eq("organizationId", organizationId).eq("tierId", tierId),
      )
      .take(MAX_ALLOWANCES + 1),
    ctx.db
      .query("categories")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_CATEGORIES_PER_ORGANIZATION + 1),
  ]);
  if (allowanceRows.length > MAX_ALLOWANCES) {
    throw new ConvexError("Reglen har for mange kategorier");
  }
  if (categoryRows.length > MAX_CATEGORIES_PER_ORGANIZATION) {
    throw new ConvexError("Organisationen har for mange kategorier");
  }
  const categoriesById = new Map(
    categoryRows.map((category) => [category._id, category]),
  );
  const allowances = allowanceRows.flatMap((allowance) => {
    const categoryIds = allowance.categoryIds ?? [allowance.categoryId];
    const categories = categoryIds.map((id) => categoriesById.get(id));
    if (categories.some((category) => !category)) return [];
    const expandedCategoryIds = categoryRows
      .filter((category) =>
        categoryIds.some((rootId) =>
          categoryIncludes(categoriesById, rootId, category._id),
        ),
      )
      .map((category) => category._id);
    return [
      {
        categoryId: allowance.categoryId,
        categoryIds,
        expandedCategoryIds,
        categoryName: categories.map((category) => category?.name).join(", "),
        amount: allowance.amount,
        swapCategoryIds: allowance.swapCategoryIds ?? [],
      },
    ];
  });

  const productGroups = await Promise.all(
    allowanceRows.map((allowance) =>
      ctx.db
        .query("staffFoodRuleProducts")
        .withIndex("by_organizationId_and_allowanceId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("allowanceId", allowance._id),
        )
        .take(MAX_PRODUCTS_PER_TIER + 1),
    ),
  );
  if (
    productGroups.reduce((total, group) => total + group.length, 0) >
    MAX_PRODUCTS_PER_TIER
  ) {
    throw new ConvexError("Reglen har for mange produkter");
  }
  const allowanceByCategory = new Map(
    allowances.map((allowance) => [allowance.categoryId, allowance]),
  );
  const allowanceByProductId = new Map<
    Id<"products">,
    (typeof allowances)[number]
  >();
  const productIds = [
    ...new Set(
      productGroups.flatMap((group) => group.map((row) => row.productId)),
    ),
  ];
  const productRows = await Promise.all(
    productIds.map((productId) => ctx.db.get("products", productId)),
  );
  const activeProductRows = productRows.filter(
    (product): product is Doc<"products"> =>
      product !== null &&
      product.organizationId === organizationId &&
      product.status === "active",
  );
  const productsById = new Map(
    activeProductRows.map((product) => [product._id, product] as const),
  );
  const defaultUnitIds = [
    ...new Set(activeProductRows.map((product) => product.defaultUnitId)),
  ];
  const [defaultUnitRows, productCategoryIdsList] = await Promise.all([
    Promise.all(defaultUnitIds.map((unitId) => ctx.db.get("units", unitId))),
    getProductsCategoryIds(ctx, organizationId, activeProductRows),
  ]);
  const defaultUnitsById = new Map(
    defaultUnitRows.flatMap((unit) =>
      unit ? [[unit._id, unit] as const] : [],
    ),
  );
  const categoryIdsByProductId = new Map(
    activeProductRows.map(
      (product, index) => [product._id, productCategoryIdsList[index]] as const,
    ),
  );

  const products = (
    await Promise.all(
      productGroups.flatMap((group, index) =>
        group.map(async (row) => {
          const allowance = allowanceByCategory.get(
            allowanceRows[index].categoryId,
          );
          const product = productsById.get(row.productId);
          const productCategoryIds = product
            ? (categoryIdsByProductId.get(product._id) ?? [])
            : [];
          const categoryId =
            product && allowance
              ? (productCategoryIds.find((candidateId) =>
                  allowance.categoryIds.some((rootId) =>
                    categoryIncludes(categoriesById, rootId, candidateId),
                  ),
                ) ?? null)
              : null;
          if (!product || !allowance || !categoryId) {
            return null;
          }
          allowanceByProductId.set(product._id, allowance);
          const unit = defaultUnitsById.get(product.defaultUnitId);
          if (!unit || unit.organizationId !== organizationId) return null;
          const [modifiers, imageUrl] = await Promise.all([
            productModifiers(ctx, organizationId, product._id),
            product.imageStorageId
              ? ctx.storage.getUrl(product.imageStorageId)
              : null,
          ]);
          return {
            id: product._id,
            name: product.name,
            categoryId,
            allowanceCategoryId: allowance.categoryId,
            categoryName: allowance.categoryName,
            imageUrl,
            defaultUnitName: unit.name,
            removals: modifiers.removals,
            additions: modifiers.additions.map(({ id, name }) => ({
              id,
              name,
            })),
          };
        }),
      ),
    )
  )
    .filter((product) => product !== null)
    .sort(
      (left, right) =>
        left.categoryName.localeCompare(right.categoryName, "da") ||
        left.name.localeCompare(right.name, "da"),
    );

  return {
    allowances,
    products,
    allowanceByProductId,
    categoriesById,
  };
}

export const getSessionSummary = query({
  args: { sessionId: v.id("staffFoodSessions"), now: v.number() },
  returns: v.object({
    session: sessionInfoValidator,
    tierId: v.union(v.id("staffFoodRuleTiers"), v.null()),
    tierMinimumShiftMinutes: v.union(v.number(), v.null()),
    registrations: v.array(registrationRowValidator),
    limitReached: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireStaffFoodRegistrar(ctx);
    const { organizationId } = auth;
    requireNow(args.now);
    const session = await requireSession(ctx, organizationId, args.sessionId);
    requireLocationAccess(auth, session.locationId);
    const summary = await loadSessionSummary(
      ctx,
      organizationId,
      session,
      args.now,
    );
    return {
      session: summary.session,
      tierId: summary.tierId,
      tierMinimumShiftMinutes: summary.tierMinimumShiftMinutes,
      registrations: summary.registrations,
      limitReached: summary.limitReached,
    };
  },
});

export const getTierMenu = query({
  args: {
    locationId: v.id("locations"),
    tierId: v.id("staffFoodRuleTiers"),
  },
  returns: v.object({
    allowances: v.array(tierMenuAllowanceValidator),
    products: v.array(tierMenuProductValidator),
  }),
  handler: async (ctx, args) => {
    const auth = await requireStaffFoodRegistrar(ctx);
    const { organizationId } = auth;
    requireLocationAccess(auth, args.locationId);
    const [, tier] = await Promise.all([
      requireLocation(ctx, organizationId, args.locationId),
      ctx.db.get("staffFoodRuleTiers", args.tierId),
    ]);
    if (!tier || tier.organizationId !== organizationId) {
      throw new ConvexError("Staff food-reglen blev ikke fundet");
    }
    const menu = await loadTierMenu(ctx, organizationId, tier._id);
    return {
      allowances: menu.allowances,
      products: menu.products,
    };
  },
});

// Kept exported for deployed clients; new clients subscribe to getSessionSummary
// and getTierMenu separately so clock ticks and registrations do not re-read the menu.
export const getSessionState = query({
  args: { sessionId: v.id("staffFoodSessions"), now: v.number() },
  returns: v.object({
    session: sessionInfoValidator,
    tierMinimumShiftMinutes: v.union(v.number(), v.null()),
    allowances: v.array(
      v.object({
        categoryId: v.id("categories"),
        categoryIds: v.array(v.id("categories")),
        categoryName: v.string(),
        amount: v.number(),
        swapCategoryIds: v.array(v.id("categories")),
        used: v.number(),
        remaining: v.number(),
      }),
    ),
    products: v.array(tierMenuProductValidator),
    registrations: v.array(registrationRowValidator),
    limitReached: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireStaffFoodRegistrar(ctx);
    const { organizationId } = auth;
    requireNow(args.now);
    const session = await requireSession(ctx, organizationId, args.sessionId);
    requireLocationAccess(auth, session.locationId);
    const summary = await loadSessionSummary(
      ctx,
      organizationId,
      session,
      args.now,
    );
    if (!summary.tierId || summary.tierMinimumShiftMinutes === null) {
      return {
        session: summary.session,
        tierMinimumShiftMinutes: null,
        allowances: [],
        products: [],
        registrations: summary.registrations,
        limitReached: summary.limitReached,
      };
    }

    const menu = await loadTierMenu(ctx, organizationId, summary.tierId);
    const used = new Map<Id<"categories">, number>();
    for (const row of summary.activeRows) {
      const allowance =
        menu.allowanceByProductId.get(row.productId) ??
        menu.allowances.find((item) =>
          item.categoryIds.some((categoryId) =>
            categoryIncludes(menu.categoriesById, categoryId, row.categoryId),
          ),
        );
      if (allowance) {
        used.set(
          allowance.categoryId,
          (used.get(allowance.categoryId) ?? 0) + row.quantity,
        );
      }
    }

    const rules = swapRules(menu.allowances);
    return {
      session: summary.session,
      tierMinimumShiftMinutes: summary.tierMinimumShiftMinutes,
      allowances: menu.allowances.map((allowance) => ({
        categoryId: allowance.categoryId,
        categoryIds: allowance.categoryIds,
        categoryName: allowance.categoryName,
        amount: allowance.amount,
        swapCategoryIds: allowance.swapCategoryIds,
        used: used.get(allowance.categoryId) ?? 0,
        remaining: swapRemaining(rules, used, allowance.categoryId),
      })),
      products: menu.products,
      registrations: summary.registrations,
      limitReached: summary.limitReached,
    };
  },
});

export const register = mutation({
  args: {
    sessionId: v.id("staffFoodSessions"),
    items: v.array(
      v.object({
        productId: v.id("products"),
        quantity: v.number(),
        removals: v.optional(v.array(v.id("products"))),
        additions: v.optional(v.array(v.id("products"))),
      }),
    ),
  },
  returns: v.object({
    checkoutId: v.string(),
    registeredAt: v.number(),
    itemCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const auth = await requireStaffFoodRegistrar(ctx);
    const { organizationId, userIdentifier, userName } = auth;
    if (!args.items.length || args.items.length > MAX_BASKET_ITEMS) {
      throw new ConvexError("Vælg mindst ét og højst 50 produkter");
    }
    if (
      new Set(args.items.map((item) => item.productId)).size !==
      args.items.length
    ) {
      throw new ConvexError("Det samme produkt må kun vælges én gang");
    }
    for (const item of args.items) {
      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 20
      ) {
        throw new ConvexError("Antallet skal være mellem 1 og 20");
      }
    }
    const now = Date.now();
    const session = await requireSession(ctx, organizationId, args.sessionId);
    requireLocationAccess(auth, session.locationId);
    await requireOtherFeaturesUnlocked(ctx, organizationId, session.locationId);
    if (!(await sessionActive(ctx, organizationId, session, now))) {
      throw new ConvexError("Vagten er ikke aktiv længere");
    }
    const [tier, location, employee] = await Promise.all([
      matchingTier(ctx, organizationId, session),
      requireLocation(ctx, organizationId, session.locationId),
      ctx.db.get("employees", session.employeeId),
    ]);
    if (!tier) throw new ConvexError("Vagten udløser ingen Staff food-regel");
    if (!employee || employee.organizationId !== organizationId) {
      throw new ConvexError("Medarbejderen blev ikke fundet");
    }
    const allowanceRows = await ctx.db
      .query("staffFoodRuleAllowances")
      .withIndex("by_organizationId_and_tierId", (q) =>
        q.eq("organizationId", organizationId).eq("tierId", tier._id),
      )
      .take(MAX_ALLOWANCES + 1);
    if (allowanceRows.length > MAX_ALLOWANCES) {
      throw new ConvexError("Reglen har for mange kategorier");
    }
    const allowanceById = new Map(
      allowanceRows.map((allowance) => [allowance._id, allowance]),
    );
    const categoryRows = await ctx.db
      .query("categories")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_CATEGORIES_PER_ORGANIZATION + 1);
    if (categoryRows.length > MAX_CATEGORIES_PER_ORGANIZATION) {
      throw new ConvexError("Organisationen har for mange kategorier");
    }
    const categoriesById = new Map(
      categoryRows.map((category) => [category._id, category]),
    );
    const allowedProducts = new Map<
      Id<"products">,
      Doc<"staffFoodRuleAllowances">
    >();
    let configuredProductCount = 0;
    for (const allowance of allowanceRows) {
      const rows = await ctx.db
        .query("staffFoodRuleProducts")
        .withIndex("by_organizationId_and_allowanceId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("allowanceId", allowance._id),
        )
        .take(MAX_PRODUCTS_PER_TIER + 1);
      configuredProductCount += rows.length;
      for (const row of rows) allowedProducts.set(row.productId, allowance);
    }
    if (configuredProductCount > MAX_PRODUCTS_PER_TIER) {
      throw new ConvexError("Reglen har for mange produkter");
    }
    const products = await Promise.all(
      args.items.map((item) => ctx.db.get("products", item.productId)),
    );
    const basketByAllowance = new Map<Id<"staffFoodRuleAllowances">, number>();
    const categoryByProductId = new Map<
      Id<"products">,
      Id<"categories">
    >();
    for (let index = 0; index < args.items.length; index += 1) {
      const item = args.items[index];
      const product = products[index];
      const allowance = allowedProducts.get(item.productId);
      const categoryId =
        product && allowance
          ? await productCategoryInTrees(
              ctx,
              product,
              categoriesById,
              allowance.categoryIds ?? [allowance.categoryId],
            )
          : null;
      if (
        !product ||
        product.organizationId !== organizationId ||
        product.status !== "active" ||
        !allowance ||
        !categoryId
      ) {
        throw new ConvexError("Et valgt produkt er ikke tilladt");
      }
      categoryByProductId.set(product._id, categoryId);
      basketByAllowance.set(
        allowance._id,
        (basketByAllowance.get(allowance._id) ?? 0) + item.quantity,
      );
    }
    const existing = await ctx.db
      .query("staffFoodRegistrations")
      .withIndex("by_organizationId_and_sessionId_and_registeredAt", (q) =>
        q.eq("organizationId", organizationId).eq("sessionId", session._id),
      )
      .take(MAX_SESSION_REGISTRATIONS + 1);
    if (existing.length > MAX_SESSION_REGISTRATIONS) {
      throw new ConvexError("Sessionen har for mange registreringer");
    }
    const demand = new Map<string, number>();
    for (const [allowanceId, basketQuantity] of basketByAllowance) {
      const allowance = allowanceById.get(allowanceId);
      if (!allowance) {
        throw new ConvexError("Et valgt produkt er ikke tilladt");
      }
      demand.set(allowance.categoryId, basketQuantity);
    }
    for (const row of existing) {
      if (row.status !== "active") continue;
      const allowance =
        allowedProducts.get(row.productId) ??
        allowanceRows.find((item) =>
          (item.categoryIds ?? [item.categoryId]).some((categoryId) =>
            categoryIncludes(categoriesById, categoryId, row.categoryId),
          ),
        );
      if (allowance) {
        demand.set(
          allowance.categoryId,
          (demand.get(allowance.categoryId) ?? 0) + row.quantity,
        );
      }
    }
    if (!swapsCover(swapRules(allowanceRows), demand)) {
      throw new ConvexError("Valget overstiger den resterende mængde");
    }

    const checkoutId = crypto.randomUUID();
    const summaryTimeZone = await dashboardSummaryTimeZone(ctx, organizationId);
    const summaryContributions = [] as ReturnType<
      typeof staffFoodSummaryContribution
    >;
    for (let index = 0; index < args.items.length; index += 1) {
      const item = args.items[index];
      const product = products[index]!;
      const allowance = allowedProducts.get(product._id)!;
      const categoryId = categoryByProductId.get(product._id);
      if (!categoryId) {
        throw new ConvexError("Et valgt produkt er ikke tilladt");
      }
      const [category, unit] = await Promise.all([
        ctx.db.get("categories", categoryId),
        ctx.db.get("units", product.defaultUnitId),
      ]);
      if (
        !category ||
        category.organizationId !== organizationId ||
        !unit ||
        unit.organizationId !== organizationId
      ) {
        throw new ConvexError("Produktets kategori eller enhed mangler");
      }
      const defaultQuantity = normalizeStock(item.quantity);
      const modifiers = await productModifiers(ctx, organizationId, product._id);
      const pick = <T extends { id: Id<"products"> }>(
        ids: Id<"products">[] | undefined,
        options: T[],
      ) => {
        if (new Set(ids).size !== (ids ?? []).length) {
          throw new ConvexError("Et tilvalg eller fravalg er valgt flere gange");
        }
        return (ids ?? []).map((id) => {
          const option = options.find((candidate) => candidate.id === id);
          if (!option) {
            throw new ConvexError(
              `Et tilvalg eller fravalg findes ikke længere på ${product.name}`,
            );
          }
          return option;
        });
      };
      const removals = pick(item.removals, modifiers.removals);
      const additions = pick(item.additions, modifiers.additions);
      const stockEntries = await consumptionStock(
        ctx,
        organizationId,
        location._id,
        product,
        defaultQuantity,
        removals.map((row) => row.id),
        additions.map((row) => ({
          productId: row.id,
          unitId: row.unitId,
          quantity: row.quantity * item.quantity,
        })),
      );
      const registrationId = await ctx.db.insert("staffFoodRegistrations", {
        organizationId,
        checkoutId,
        sessionId: session._id,
        locationId: location._id,
        locationName: location.name,
        employeeId: employee._id,
        employeeName: employee.displayName,
        sessionSource: session.source,
        workDate: session.workDate,
        shiftDurationMinutes: session.durationMinutes,
        tierMinimumShiftMinutes: tier.minimumShiftMinutes,
        categoryAllowance: allowance.amount,
        categoryId: category._id,
        categoryName: category.name,
        productId: product._id,
        productName: product.name,
        quantity: item.quantity,
        defaultUnitId: unit._id,
        defaultUnitName: unit.name,
        defaultQuantity,
        removals: removals.length
          ? removals.map((row) => ({ productId: row.id, name: row.name }))
          : undefined,
        additions: additions.length
          ? additions.map((row) => ({ productId: row.id, name: row.name }))
          : undefined,
        stockEntries,
        registeredAt: now,
        registeredBy: userIdentifier,
        registeredByName: userName,
        status: "active",
        dashboardSummaryTimeZone: summaryTimeZone,
      });
      const registration = await ctx.db.get(
        "staffFoodRegistrations",
        registrationId,
      );
      if (registration) {
        summaryContributions.push(
          ...staffFoodSummaryContribution(registration, summaryTimeZone),
        );
      }
      for (const entry of stockEntries) {
        await addStock(
          ctx,
          organizationId,
          location._id,
          entry.productId,
          -entry.quantity,
          { kind: "staffFood", occurredAt: now, sourceId: registrationId },
        );
      }
    }
    await reconcileDashboardSummaryContributions(ctx, [], summaryContributions);
    return {
      checkoutId,
      registeredAt: now,
      itemCount: args.items.reduce((sum, item) => sum + item.quantity, 0),
    };
  },
});

export const voidCheckout = mutation({
  args: {
    checkoutId: v.string(),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireStaffFoodRegistrar(ctx);
    const reason = requireAuditReason(args.reason);
    const { organizationId, userIdentifier, userName } = auth;
    const rows = await ctx.db
      .query("staffFoodRegistrations")
      .withIndex("by_organizationId_and_checkoutId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("checkoutId", args.checkoutId),
      )
      .take(MAX_BASKET_ITEMS + 1);
    if (!rows.length || rows.length > MAX_BASKET_ITEMS) {
      throw new ConvexError("Registreringen blev ikke fundet");
    }
    requireLocationAccess(auth, rows[0]!.locationId);
    await requireOtherFeaturesUnlocked(
      ctx,
      organizationId,
      rows[0]!.locationId,
    );
    const now = Date.now();
    const summaryTimeZone = await dashboardSummaryTimeZone(ctx, organizationId);
    const previousSummaryContributions = rows.flatMap((row) =>
      row.dashboardSummaryTimeZone
        ? staffFoodSummaryContribution(row, row.dashboardSummaryTimeZone)
        : [],
    );
    if (
      rows.some(
        (row) =>
          row.registeredBy !== userIdentifier ||
          now - row.registeredAt > UNDO_WINDOW_MS + UNDO_REASON_GRACE_MS ||
          row.status !== "active",
      )
    ) {
      throw new ConvexError("Registreringen kan ikke længere fortrydes");
    }
    for (const row of rows) {
      await ctx.db.patch(row._id, {
        status: "voided",
        voidedAt: now,
        voidedBy: userIdentifier,
        voidedByName: userName,
        dashboardSummaryTimeZone: summaryTimeZone,
      });
      for (const entry of row.stockEntries ?? [
        { productId: row.productId, quantity: row.defaultQuantity },
      ]) {
        await addStock(
          ctx,
          organizationId,
          row.locationId,
          entry.productId,
          entry.quantity,
          { kind: "staffFood", occurredAt: row.registeredAt, sourceId: row._id },
        );
      }
    }
    await reconcileDashboardSummaryContributions(
      ctx,
      previousSummaryContributions,
      [],
    );
    await recordAudit(ctx, auth, {
      action: "staffFood.void",
      entityTable: "staffFoodRegistrations",
      entityId: args.checkoutId,
      locationId: rows[0]!.locationId,
      summary: "Staff food-registrering annulleret",
      reason,
    });
    return null;
  },
});

export const getSettings = query({
  args: {},
  returns: v.object({
    timeZone: v.string(),
    afterShiftMinutes: v.number(),
    wholeDay: v.boolean(),
    tiers: v.array(
      v.object({
        id: v.id("staffFoodRuleTiers"),
        minimumShiftMinutes: v.number(),
        roleNames: v.array(v.string()),
        allowances: v.array(
          v.object({
            categoryId: v.id("categories"),
            categoryIds: v.array(v.id("categories")),
            categoryName: v.string(),
            amount: v.number(),
            swapCategoryIds: v.array(v.id("categories")),
            products: v.array(
              v.object({
                id: v.id("products"),
                name: v.string(),
                status: v.union(v.literal("active"), v.literal("archived")),
              }),
            ),
          }),
        ),
      }),
    ),
    roleNames: v.array(v.string()),
    categories: v.array(
      v.object({
        id: v.id("categories"),
        name: v.string(),
        parentCategoryId: v.union(v.id("categories"), v.null()),
      }),
    ),
    products: v.array(
      v.object({
        id: v.id("products"),
        name: v.string(),
        categoryIds: v.array(v.id("categories")),
        status: v.union(v.literal("active"), v.literal("archived")),
      }),
    ),
  }),
  handler: async (ctx) => {
    const { organizationId } = await requireStaffFoodManager(ctx);
    const [tiers, roleNames, categories, products, timeZone, staffFood] = await Promise.all([
      ctx.db
        .query("staffFoodRuleTiers")
        .withIndex("by_organizationId_and_minimumShiftMinutes", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_TIERS + 1),
      knownRoleNames(ctx, organizationId),
      ctx.db
        .query("categories")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(500),
      ctx.db
        .query("products")
        .withIndex("by_organizationId_and_normalizedName", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_SETTINGS_PRODUCTS + 1),
      resolveTimeZone(ctx, organizationId),
      staffFoodSettings(ctx, organizationId),
    ]);
    if (tiers.length > MAX_TIERS) {
      throw new ConvexError("Der er for mange regler");
    }
    if (products.length > MAX_SETTINGS_PRODUCTS) {
      throw new ConvexError(
        "Der er over 500 produkter. Slet arkiverede produkter, du ikke længere bruger, eller kontakt en bruger med rollen Administrator",
      );
    }
    const categoriesById = new Map(
      categories.map((category) => [category._id, category]),
    );
    const productsById = new Map(
      products.map((product) => [product._id, product]),
    );
    const [tierResults, productCategoryIds] = await Promise.all([
      Promise.all(tiers.map(async (tier) => {
        const allowances = await ctx.db
          .query("staffFoodRuleAllowances")
          .withIndex("by_organizationId_and_tierId", (q) =>
            q.eq("organizationId", organizationId).eq("tierId", tier._id),
          )
          .take(MAX_ALLOWANCES + 1);
        if (allowances.length > MAX_ALLOWANCES) {
          throw new ConvexError("Reglen har for mange kategorier");
        }
        return {
          id: tier._id,
          minimumShiftMinutes: tier.minimumShiftMinutes,
          roleNames: tier.roleNames ?? [],
          allowances: await Promise.all(
            allowances.map(async (allowance) => {
              const productRows = await ctx.db
                .query("staffFoodRuleProducts")
                .withIndex("by_organizationId_and_allowanceId", (q) =>
                  q
                    .eq("organizationId", organizationId)
                    .eq("allowanceId", allowance._id),
                )
                .take(MAX_PRODUCTS_PER_TIER + 1);
              const categoryIds = allowance.categoryIds ?? [allowance.categoryId];
              const categories = categoryIds.map((id) => categoriesById.get(id));
              if (categories.some((category) => !category)) {
                throw new ConvexError("Reglens kategori blev ikke fundet");
              }
              if (productRows.length > MAX_PRODUCTS_PER_TIER) {
                throw new ConvexError("Reglen har for mange produkter");
              }
              const allowedProducts = productRows.map((row) =>
                productsById.get(row.productId),
              );
              return {
                categoryId: allowance.categoryId,
                categoryIds,
                categoryName: categories.map((category) => category?.name).join(", "),
                amount: allowance.amount,
                swapCategoryIds: allowance.swapCategoryIds ?? [],
                products: allowedProducts.flatMap((product) =>
                  product?.organizationId === organizationId
                    ? [
                        {
                          id: product._id,
                          name: product.name,
                          status: product.status,
                        },
                      ]
                    : [],
                ),
              };
            }),
          ),
        };
      })),
      getProductsCategoryIds(ctx, organizationId, products),
    ]);
    return {
      timeZone,
      ...staffFood,
      tiers: tierResults,
      roleNames,
      categories: categories.map((category) => ({
        id: category._id,
        name: category.name,
        parentCategoryId: category.parentCategoryId ?? null,
      })),
      products: products.map((product, index) => ({
        id: product._id,
        name: product.name,
        categoryIds: productCategoryIds[index],
        status: product.status,
      })),
    };
  },
});

export const setAvailability = mutation({
  args: { afterShiftMinutes: v.number(), wholeDay: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId } = await requireStaffFoodManager(ctx);
    if (
      !Number.isInteger(args.afterShiftMinutes) ||
      args.afterShiftMinutes < 0 ||
      args.afterShiftMinutes > MAX_AFTER_SHIFT_MINUTES
    ) {
      throw new ConvexError("Tiden før og efter vagten skal være mellem 0 og 4 timer");
    }
    const current = await ctx.db
      .query("staffFoodSettings")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .unique();
    const next = {
      afterShiftMinutes: args.afterShiftMinutes,
      wholeDay: args.wholeDay ?? current?.wholeDay,
      updatedAt: Date.now(),
    };
    if (current) {
      await ctx.db.patch("staffFoodSettings", current._id, next);
    } else {
      await ctx.db.insert("staffFoodSettings", { organizationId, ...next });
    }
    return null;
  },
});

// Old address kept for deployed clients.
export const setAfterShiftMinutes = setAvailability;

export const saveTier = mutation({
  args: {
    tierId: v.optional(v.id("staffFoodRuleTiers")),
    minimumShiftMinutes: v.number(),
    roleNames: v.optional(v.array(v.string())),
    allowances: v.array(allowanceInputValidator),
  },
  returns: v.id("staffFoodRuleTiers"),
  handler: async (ctx, args) => {
    const { organizationId } = await requireStaffFoodManager(ctx);
    requireDuration(args.minimumShiftMinutes);
    const roleNames = requireRoleNames(args.roleNames ?? []);
    if (!args.allowances.length || args.allowances.length > MAX_ALLOWANCES) {
      throw new ConvexError("Tilføj mellem 1 og 20 kategori-regler");
    }
    const selectedCategoryIds = args.allowances.flatMap(
      (allowance) => allowance.categoryIds ?? [allowance.categoryId],
    );
    if (new Set(selectedCategoryIds).size !== selectedCategoryIds.length) {
      throw new ConvexError("En kategori må kun bruges én gang pr. regel");
    }
    const productCount = args.allowances.reduce(
      (total, allowance) => total + allowance.productIds.length,
      0,
    );
    if (productCount < 1 || productCount > MAX_PRODUCTS_PER_TIER) {
      throw new ConvexError("Vælg mellem 1 og 100 produkter pr. regel");
    }
    if (
      new Set(args.allowances.flatMap((allowance) => allowance.productIds)).size !==
      productCount
    ) {
      throw new ConvexError("Et produkt må kun bruges i én kategori-regel");
    }
    const categoryRows = await ctx.db
      .query("categories")
      .withIndex("by_organizationId_and_normalizedName", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(MAX_CATEGORIES_PER_ORGANIZATION + 1);
    if (categoryRows.length > MAX_CATEGORIES_PER_ORGANIZATION) {
      throw new ConvexError("Organisationen har for mange kategorier");
    }
    const categoriesById = new Map(
      categoryRows.map((category) => [category._id, category]),
    );
    for (const allowance of args.allowances) {
      const categoryIds = allowance.categoryIds ?? [allowance.categoryId];
      if (
        !categoryIds.length ||
        categoryIds.length > MAX_CATEGORIES_PER_ORGANIZATION ||
        categoryIds[0] !== allowance.categoryId ||
        categoryIds.some((id) => !categoriesById.has(id))
      ) {
        throw new ConvexError("Vælg gyldige kategorier til kategori-reglen");
      }
      if (
        !Number.isInteger(allowance.amount) ||
        allowance.amount < 1 ||
        allowance.amount > 20 ||
        !allowance.productIds.length ||
        new Set(allowance.productIds).size !== allowance.productIds.length
      ) {
        throw new ConvexError("Kategoriens mængde eller produkter er ugyldige");
      }
      const swapCategoryIds = allowance.swapCategoryIds ?? [];
      if (
        new Set(swapCategoryIds).size !== swapCategoryIds.length ||
        swapCategoryIds.some(
          (id) =>
            id === allowance.categoryId ||
            !args.allowances.some((other) => other.categoryId === id),
        )
      ) {
        throw new ConvexError("Vælg gyldige kategorigrupper at bytte til");
      }
    }
    const sameLength = await ctx.db
      .query("staffFoodRuleTiers")
      .withIndex("by_organizationId_and_minimumShiftMinutes", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("minimumShiftMinutes", args.minimumShiftMinutes),
      )
      .take(MAX_TIERS);
    const roleKeys = new Set(roleNames.map(roleKey));
    if (
      sameLength.some(
        (tier) =>
          tier._id !== args.tierId &&
          (tier.roleNames?.length
            ? tier.roleNames.some((name) => roleKeys.has(roleKey(name)))
            : !roleKeys.size),
      )
    ) {
      throw new ConvexError(
        "Der findes allerede en regel for denne vagtlængde og vagtrolle",
      );
    }
    let tierId = args.tierId;
    if (tierId) {
      const tier = await ctx.db.get("staffFoodRuleTiers", tierId);
      if (!tier || tier.organizationId !== organizationId) {
        throw new ConvexError("Reglen blev ikke fundet");
      }
      await ctx.db.patch(tierId, {
        minimumShiftMinutes: args.minimumShiftMinutes,
        roleNames,
        updatedAt: Date.now(),
      });
    } else {
      const tiers = await ctx.db
        .query("staffFoodRuleTiers")
        .withIndex("by_organizationId_and_minimumShiftMinutes", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(MAX_TIERS);
      if (tiers.length >= MAX_TIERS) {
        throw new ConvexError("Der kan højst oprettes 10 regler");
      }
      tierId = await ctx.db.insert("staffFoodRuleTiers", {
        organizationId,
        minimumShiftMinutes: args.minimumShiftMinutes,
        roleNames,
        updatedAt: Date.now(),
      });
    }

    const existingAllowances = await ctx.db
      .query("staffFoodRuleAllowances")
      .withIndex("by_organizationId_and_tierId", (q) =>
        q.eq("organizationId", organizationId).eq("tierId", tierId),
      )
      .take(MAX_ALLOWANCES + 1);
    if (existingAllowances.length > MAX_ALLOWANCES) {
      throw new ConvexError("Reglen har for mange kategorier");
    }
    for (const allowance of existingAllowances) {
      const productRows = await ctx.db
        .query("staffFoodRuleProducts")
        .withIndex("by_organizationId_and_allowanceId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("allowanceId", allowance._id),
        )
        .take(MAX_PRODUCTS_PER_TIER + 1);
      if (productRows.length > MAX_PRODUCTS_PER_TIER) {
        throw new ConvexError("Reglen har for mange produkter");
      }
      for (const row of productRows) await ctx.db.delete(row._id);
      await ctx.db.delete(allowance._id);
    }
    for (const allowance of args.allowances) {
      const categoryIds = allowance.categoryIds ?? [allowance.categoryId];
      const products = await Promise.all(
        allowance.productIds.map((productId) =>
          ctx.db.get("products", productId),
        ),
      );
      const validProducts = await Promise.all(
        products.map(async (product) =>
          product?.organizationId === organizationId
            ? Boolean(
                await productCategoryInTrees(
                  ctx,
                  product,
                  categoriesById,
                  categoryIds,
                ),
              )
            : false,
        ),
      );
      if (validProducts.some((valid) => !valid)) {
        throw new ConvexError(
          "Et produkt tilhører ikke de valgte kategorier eller deres underkategorier",
        );
      }
      const allowanceId = await ctx.db.insert("staffFoodRuleAllowances", {
        organizationId,
        tierId,
        categoryId: allowance.categoryId,
        categoryIds,
        amount: allowance.amount,
        swapCategoryIds: allowance.swapCategoryIds?.length
          ? allowance.swapCategoryIds
          : undefined,
      });
      for (const productId of allowance.productIds) {
        await ctx.db.insert("staffFoodRuleProducts", {
          organizationId,
          allowanceId,
          productId,
        });
      }
    }
    return tierId;
  },
});

export const deleteTier = mutation({
  args: { tierId: v.id("staffFoodRuleTiers") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { organizationId } = await requireStaffFoodManager(ctx);
    const tier = await ctx.db.get("staffFoodRuleTiers", args.tierId);
    if (!tier || tier.organizationId !== organizationId) {
      throw new ConvexError("Reglen blev ikke fundet");
    }
    const allowances = await ctx.db
      .query("staffFoodRuleAllowances")
      .withIndex("by_organizationId_and_tierId", (q) =>
        q.eq("organizationId", organizationId).eq("tierId", tier._id),
      )
      .take(MAX_ALLOWANCES + 1);
    if (allowances.length > MAX_ALLOWANCES) {
      throw new ConvexError("Reglen har for mange kategorier");
    }
    for (const allowance of allowances) {
      const products = await ctx.db
        .query("staffFoodRuleProducts")
        .withIndex("by_organizationId_and_allowanceId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("allowanceId", allowance._id),
        )
        .take(MAX_PRODUCTS_PER_TIER + 1);
      if (products.length > MAX_PRODUCTS_PER_TIER) {
        throw new ConvexError("Reglen har for mange produkter");
      }
      for (const product of products) await ctx.db.delete(product._id);
      await ctx.db.delete(allowance._id);
    }
    await ctx.db.delete(tier._id);
    return null;
  },
});

export const exportRegistrations = query({
  args: {
    paginationOpts: paginationOptsValidator,
    startAt: v.number(),
    endAt: v.number(),
    locationId: v.optional(v.id("locations")),
  },
  returns: paginationResultValidator(registrationRowValidator),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "staffFood.report");
    await requireKioskDestination(ctx, auth, "staffFood.report");
    const { organizationId } = auth;
    const locationFilter = resolveLocationFilter(auth, args.locationId);
    if (
      !Number.isFinite(args.startAt) ||
      !Number.isFinite(args.endAt) ||
      args.startAt > args.endAt ||
      args.endAt - args.startAt > 366 * DAY_MS
    ) {
      throw new ConvexError("Perioden er ugyldig");
    }
    if (args.paginationOpts.numItems > 100) {
      throw new ConvexError("Eksportsiden er for stor");
    }
    if (args.locationId) {
      await requireLocation(ctx, organizationId, args.locationId);
    }
    const result = isSingleLocationFilter(locationFilter)
      ? await ctx.db
          .query("staffFoodRegistrations")
          .withIndex("by_organizationId_and_locationId_and_registeredAt", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("locationId", locationFilter.locationId)
              .gte("registeredAt", args.startAt)
              .lte("registeredAt", args.endAt),
          )
          .order("desc")
          .paginate(args.paginationOpts)
      : isMultiLocationFilter(locationFilter)
        ? await ctx.db
            .query("staffFoodRegistrations")
            .withIndex("by_organizationId_and_registeredAt", (q) =>
              q
                .eq("organizationId", organizationId)
                .gte("registeredAt", args.startAt)
                .lte("registeredAt", args.endAt),
            )
            .filter((q) =>
              q.or(
                ...locationFilter.locationIds.map((locationId) =>
                  q.eq(q.field("locationId"), locationId),
                ),
              ),
            )
            .order("desc")
            .paginate(args.paginationOpts)
        : await ctx.db
            .query("staffFoodRegistrations")
            .withIndex("by_organizationId_and_registeredAt", (q) =>
              q
                .eq("organizationId", organizationId)
                .gte("registeredAt", args.startAt)
                .lte("registeredAt", args.endAt),
            )
            .order("desc")
            .paginate(args.paginationOpts);
    return { ...result, page: result.page.map(registrationRow) };
  },
});

// Ended shifts that qualified for a Staff food rule but have no active registration.
export const missingRegistrations = query({
  args: {
    startAt: v.number(),
    endAt: v.number(),
    now: v.number(),
    locationId: v.optional(v.id("locations")),
  },
  returns: v.object({
    shifts: v.array(
      v.object({
        shiftId: v.id("scheduledShifts"),
        employeeId: v.id("employees"),
        employeeName: v.string(),
        locationId: v.id("locations"),
        locationName: v.string(),
        startsAt: v.number(),
        endsAt: v.number(),
        roleName: v.union(v.string(), v.null()),
      }),
    ),
    // Employees whose latest eligible shifts in the period were all missed.
    streaks: v.array(
      v.object({
        employeeId: v.id("employees"),
        employeeName: v.string(),
        count: v.number(),
        latestStartsAt: v.number(),
      }),
    ),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const auth = await requirePermission(ctx, "staffFood.report");
    await requireKioskDestination(ctx, auth, "staffFood.report");
    const { organizationId } = auth;
    const locationFilter = resolveLocationFilter(auth, args.locationId);
    requireNow(args.now);
    if (
      !Number.isFinite(args.startAt) ||
      !Number.isFinite(args.endAt) ||
      args.startAt > args.endAt ||
      args.endAt - args.startAt > 366 * DAY_MS
    ) {
      throw new ConvexError("Perioden er ugyldig");
    }
    if (args.locationId) {
      await requireLocation(ctx, organizationId, args.locationId);
    }
    const [tiers, settings] = await Promise.all([
      ctx.db
        .query("staffFoodRuleTiers")
        .withIndex("by_organizationId_and_minimumShiftMinutes", (q) =>
          q.eq("organizationId", organizationId),
        )
        .order("desc")
        .take(MAX_TIERS),
      staffFoodSettings(ctx, organizationId),
    ]);
    if (!tiers.length) return { shifts: [], streaks: [], truncated: false };
    // Only shifts whose registration window has closed can be missing.
    const closedBefore = args.now - settings.afterShiftMinutes * 60_000;
    const endAt = Math.min(args.endAt, closedBefore);
    const rows = isSingleLocationFilter(locationFilter)
      ? await ctx.db
          .query("scheduledShifts")
          .withIndex("by_organizationId_and_locationId_and_startsAt", (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("locationId", locationFilter.locationId)
              .gte("startsAt", args.startAt)
              .lte("startsAt", endAt),
          )
          .order("desc")
          .take(MAX_MISSING_SHIFTS + 1)
      : await ctx.db
          .query("scheduledShifts")
          .withIndex("by_organizationId_and_startsAt", (q) =>
            q
              .eq("organizationId", organizationId)
              .gte("startsAt", args.startAt)
              .lte("startsAt", endAt),
          )
          .order("desc")
          .take(MAX_MISSING_SHIFTS + 1);
    const allowed = isMultiLocationFilter(locationFilter)
      ? new Set<Id<"locations">>(locationFilter.locationIds)
      : null;
    const shifts = rows
      .slice(0, MAX_MISSING_SHIFTS)
      .filter(
        (shift) =>
          shift.endsAt <= closedBefore &&
          (!allowed || allowed.has(shift.locationId)),
      );

    const employeeIds = [...new Set(shifts.map((shift) => shift.employeeId))];
    const locationIds = [...new Set(shifts.map((shift) => shift.locationId))];
    const [employeeRows, locationRows] = await Promise.all([
      Promise.all(employeeIds.map((id) => ctx.db.get("employees", id))),
      Promise.all(locationIds.map((id) => ctx.db.get("locations", id))),
    ]);
    const employees = new Map(
      employeeIds.map((id, index) => [id, employeeRows[index]]),
    );
    const locations = new Map(
      locationIds.map((id, index) => [id, locationRows[index]]),
    );
    const timeZones = await resolveLocationTimeZones(
      ctx,
      organizationId,
      locationRows.filter(
        (location): location is Doc<"locations"> =>
          location?.organizationId === organizationId,
      ),
    );

    async function hasActiveRegistration(sessionId: Id<"staffFoodSessions">) {
      const row = await ctx.db
        .query("staffFoodRegistrations")
        .withIndex(
          "by_organizationId_and_sessionId_and_status_and_categoryId",
          (q) =>
            q
              .eq("organizationId", organizationId)
              .eq("sessionId", sessionId)
              .eq("status", "active"),
        )
        .first();
      return row !== null;
    }

    const checked = await Promise.all(
      shifts.map(async (shift) => {
        const employee = employees.get(shift.employeeId);
        const location = locations.get(shift.locationId);
        if (
          employee?.organizationId !== organizationId ||
          location?.organizationId !== organizationId
        ) {
          return null;
        }
        const durationMinutes = Math.floor(
          (shift.endsAt - shift.startsAt) / 60_000,
        );
        const tier = pickTier(
          tiers.filter((tier) => tier.minimumShiftMinutes <= durationMinutes),
          [
            ...(shift.roleName ? [shift.roleName] : []),
            ...(employee.roleNames ?? []),
          ],
        );
        if (!tier) return null;
        const workDate = dateInTimeZone(
          shift.startsAt,
          timeZones.get(shift.locationId) ?? DEFAULT_TIME_ZONE,
        );
        const [shiftSessions, manualSessions] = await Promise.all([
          ctx.db
            .query("staffFoodSessions")
            .withIndex("by_organizationId_and_scheduledShiftId", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("scheduledShiftId", shift._id),
            )
            .take(10),
          // A manual registration the same day also covers the shift.
          ctx.db
            .query("staffFoodSessions")
            .withIndex("by_org_location_employee_date_source", (q) =>
              q
                .eq("organizationId", organizationId)
                .eq("locationId", shift.locationId)
                .eq("employeeId", shift.employeeId)
                .eq("workDate", workDate)
                .eq("source", "manual"),
            )
            .take(10),
        ]);
        const registered = await Promise.all(
          [...shiftSessions, ...manualSessions].map((session) =>
            hasActiveRegistration(session._id),
          ),
        );
        if (registered.some(Boolean)) {
          return { registered: true as const, employeeId: shift.employeeId };
        }
        return {
          registered: false as const,
          employeeId: employee._id,
          row: {
            shiftId: shift._id,
            employeeId: employee._id,
            employeeName: employee.displayName,
            locationId: location._id,
            locationName: location.name,
            startsAt: shift.startsAt,
            endsAt: shift.endsAt,
            roleName: shift.roleName,
          },
        };
      }),
    );
    const eligible = checked.filter((shift) => shift !== null);
    const missing = eligible.flatMap((shift) =>
      shift.registered ? [] : [shift.row],
    );
    // Shifts are newest first, so a streak ends at the first registered shift.
    const ended = new Set<Id<"employees">>();
    const streaks = new Map<
      Id<"employees">,
      {
        employeeId: Id<"employees">;
        employeeName: string;
        count: number;
        latestStartsAt: number;
      }
    >();
    for (const shift of eligible) {
      if (ended.has(shift.employeeId)) continue;
      if (shift.registered) {
        ended.add(shift.employeeId);
        continue;
      }
      const streak = streaks.get(shift.employeeId);
      if (streak) streak.count += 1;
      else
        streaks.set(shift.employeeId, {
          employeeId: shift.employeeId,
          employeeName: shift.row.employeeName,
          count: 1,
          latestStartsAt: shift.row.startsAt,
        });
    }
    return {
      shifts: missing,
      streaks: [...streaks.values()]
        .filter((streak) => streak.count >= MIN_MISSING_STREAK)
        .sort((a, b) => b.count - a.count || b.latestStartsAt - a.latestStartsAt),
      truncated: rows.length > MAX_MISSING_SHIFTS,
    };
  },
});
