import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { employeeProgram, loadPrograms, programName } from "../lib/programs";
import { rateLimiter } from "../lib/rateLimits";
import { DEFAULT_TIME_ZONE, dateKey } from "../../lib/date";
import {
  ageOn,
  contactErrors,
  payrollErrors,
  type ContactInfo,
  type PayrollInfo,
} from "../../lib/family/info";
import { MAX_SIGNOFFS } from "../lib/courses";
import { PRIVACY_NOTICE_VERSION } from "../../lib/family/privacy";
import {
  auditEmployee,
  canManage,
  getEmployee,
  requireFamily,
  requireOwnEmployee,
  type FamilyAuth,
} from "./access";
import { decryptRecord, encryptRecord } from "./crypto";
import { recordGroupValidator } from "./schema";
import { getSignature } from "../signature";

const payrollFields = {
  birthDate: v.string(),
  cpr: v.union(v.string(), v.null()),
  address: v.string(),
  postalCode: v.string(),
  city: v.string(),
  citizenship: v.string(),
  taxCard: v.union(
    v.literal("main"),
    v.literal("secondary"),
    v.literal("free"),
    v.literal("none"),
  ),
  bankName: v.string(),
  bankRegistration: v.string(),
  bankAccount: v.string(),
  signedName: v.string(),
};
const guardianFields = {
  name: v.string(),
  address: v.string(),
  phone: v.string(),
  email: v.string(),
  signedName: v.string(),
};
const contactFields = {
  phone: v.string(),
  emergencyName: v.string(),
  emergencyRelation: v.string(),
  emergencyPhone: v.string(),
};

const payrollValidator = v.object({ ...payrollFields, signedAt: v.number() });
const contactValidator = v.object({
  ...contactFields,
  guardian: v.union(v.object({ ...guardianFields, signedAt: v.number() }), v.null()),
});

type Records = { payroll: PayrollInfo; contact: ContactInfo };
type Group = keyof Records;

async function findRecord(
  ctx: QueryCtx | MutationCtx,
  employee: Doc<"familyEmployees">,
  group: Group,
) {
  return await ctx.db
    .query("familyRecords")
    .withIndex("by_organizationId_and_employeeId_and_group", (q) =>
      q
        .eq("organizationId", employee.organizationId)
        .eq("employeeId", employee._id)
        .eq("group", group),
    )
    .unique();
}

async function readRecord<G extends Group>(
  ctx: QueryCtx | MutationCtx,
  employee: Doc<"familyEmployees">,
  group: G,
): Promise<Records[G] | null> {
  const row = await findRecord(ctx, employee, group);
  if (!row) return null;
  // Written by saveInfo below, after validation.
  return (await decryptRecord(
    { organizationId: employee.organizationId, employeeId: employee._id, group },
    row.payload,
  )) as Records[G];
}

async function writeRecord<G extends Group>(
  ctx: MutationCtx,
  employee: Doc<"familyEmployees">,
  group: G,
  value: Records[G],
) {
  const { organizationId, _id: employeeId } = employee;
  const payload = await encryptRecord({ organizationId, employeeId, group }, value);
  const updatedAt = Date.now();
  const row = await findRecord(ctx, employee, group);
  if (row) await ctx.db.patch("familyRecords", row._id, { payload, updatedAt });
  else {
    await ctx.db.insert("familyRecords", {
      organizationId,
      employeeId,
      group,
      payload,
      updatedAt,
    });
  }
}

function trimmed<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      typeof item === "string" ? item.trim() : item,
    ]),
  ) as T;
}

/** The employee fills in or corrects their own data. Nobody else can. */
export const saveInfo = mutation({
  args: {
    payroll: v.object(payrollFields),
    contact: v.object({
      ...contactFields,
      guardian: v.union(v.object(guardianFields), v.null()),
    }),
    noticeRead: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireOwnEmployee(ctx);
    if (!args.noticeRead) {
      throw new ConvexError("Læs, hvordan vi behandler dine oplysninger, før du fortsætter");
    }
    const now = Date.now();
    const today = dateKey(now, DEFAULT_TIME_ZONE);
    const payroll = trimmed(args.payroll);
    const contact = {
      ...trimmed(args.contact),
      guardian: args.contact.guardian && trimmed(args.contact.guardian),
    };
    const payrollProblem = Object.values(payrollErrors(payroll, today))[0];
    if (payrollProblem) throw new ConvexError(payrollProblem);
    const isMinor = ageOn(payroll.birthDate, today) < 18;
    const contactProblem = Object.values(contactErrors(contact, isMinor))[0];
    if (contactProblem) throw new ConvexError(contactProblem);

    await writeRecord(ctx, employee, "payroll", { ...payroll, signedAt: now });
    await writeRecord(ctx, employee, "contact", {
      ...contact,
      guardian:
        isMinor && contact.guardian ? { ...contact.guardian, signedAt: now } : null,
    });
    await ctx.db.patch("familyEmployees", employee._id, {
      noticeVersion: PRIVACY_NOTICE_VERSION,
      noticeAt: now,
      infoSubmittedAt: employee.infoSubmittedAt ?? now,
    });
    await auditEmployee(
      ctx,
      auth,
      employee._id,
      "infoSaved",
      employee.infoSubmittedAt
        ? "Medarbejderen rettede sine oplysninger"
        : "Medarbejderen indsendte sine oplysninger",
    );
    return null;
  },
});

/** The person themselves, or a manager with access to that kind of data. */
async function requireRecordAccess(
  ctx: MutationCtx,
  employeeId: Id<"familyEmployees">,
  group: Group,
): Promise<{ auth: FamilyAuth; employee: Doc<"familyEmployees">; own: boolean }> {
  const auth = await requireFamily(ctx);
  const employee = await getEmployee(ctx, auth, employeeId);
  if (employee.userId === auth.userId && employee.status === "active") {
    return { auth, employee, own: true };
  }
  const permission = group === "payroll" ? "family.payrollData" : "family.contactData";
  if (!canManage(auth, employee) || !auth.permissions.has(permission)) {
    throw new ConvexError("Du har ikke adgang");
  }
  const rate = await rateLimiter.limit(ctx, "familyRecordView", { key: auth.userId });
  if (!rate.ok) {
    throw new ConvexError("Du har åbnet mange oplysninger på kort tid. Prøv igen om lidt");
  }
  return { auth, employee, own: false };
}

// A mutation, so every view by someone else is logged together with the read.
export const view = mutation({
  args: { employeeId: v.id("familyEmployees"), group: recordGroupValidator },
  returns: v.object({
    payroll: v.union(payrollValidator, v.null()),
    contact: v.union(contactValidator, v.null()),
  }),
  handler: async (ctx, args) => {
    const { auth, employee, own } = await requireRecordAccess(
      ctx,
      args.employeeId,
      args.group,
    );
    if (!own) {
      await auditEmployee(
        ctx,
        auth,
        employee._id,
        "infoViewed",
        args.group === "payroll"
          ? "CPR-, adresse- og lønoplysninger blev vist"
          : "Telefon og pårørende blev vist",
      );
    }
    return {
      payroll:
        args.group === "payroll" ? await readRecord(ctx, employee, "payroll") : null,
      contact:
        args.group === "contact" ? await readRecord(ctx, employee, "contact") : null,
    };
  },
});

async function employeeLog(
  ctx: QueryCtx | MutationCtx,
  employee: Doc<"familyEmployees">,
  limit: number,
) {
  const rows = await ctx.db
    .query("auditLog")
    .withIndex("by_organizationId_and_entityTable_and_entityId", (q) =>
      q
        .eq("organizationId", employee.organizationId)
        .eq("entityTable", "familyEmployees")
        .eq("entityId", employee._id),
    )
    .order("desc")
    .take(limit);
  return rows.map(({ at, actorName, summary }) => ({ at, actorName, summary }));
}

const logEntryValidator = v.object({
  at: v.number(),
  actorName: v.string(),
  summary: v.string(),
});

/** Who has viewed or changed my data. */
export const myLog = query({
  args: {},
  returns: v.array(logEntryValidator),
  handler: async (ctx) => {
    const { employee } = await requireOwnEmployee(ctx);
    return await employeeLog(ctx, employee, 50);
  },
});

/** Everything stored about a person, for the right of access and data portability. */
export const exportData = mutation({
  args: { employeeId: v.id("familyEmployees") },
  returns: v.string(),
  handler: async (ctx, args) => {
    const { auth, employee, own } = await requireRecordAccess(
      ctx,
      args.employeeId,
      "payroll",
    );
    // Contact details are gone once the employment has ended.
    if (!own && employee.status !== "ended" && !auth.permissions.has("family.contactData")) {
      throw new ConvexError("Du har ikke adgang");
    }
    const { organizationId, userId } = employee;
    const [location, signoffs, reads, payroll, contact, log, signature, programs, devices] = await Promise.all([
      ctx.db.get("locations", employee.locationId),
      ctx.db
        .query("familySignoffs")
        .withIndex("by_organizationId_and_employeeId_and_moduleId", (q) =>
          q.eq("organizationId", organizationId).eq("employeeId", employee._id),
        )
        .take(MAX_SIGNOFFS),
      userId
        ? ctx.db
            .query("familyAnnouncementReads")
            .withIndex("by_organizationId_and_userId", (q) =>
              q.eq("organizationId", organizationId).eq("userId", userId),
            )
            .take(1_000)
        : [],
      readRecord(ctx, employee, "payroll"),
      readRecord(ctx, employee, "contact"),
      employeeLog(ctx, employee, 500),
      userId ? getSignature(ctx, organizationId, userId) : null,
      loadPrograms(ctx, organizationId),
      userId
        ? ctx.db
            .query("familyPushDevices")
            .withIndex("by_organizationId_and_userId", (q) =>
              q.eq("organizationId", organizationId).eq("userId", userId),
            )
            .take(100)
        : [],
    ]);
    const program = employeeProgram(programs, employee);
    await auditEmployee(ctx, auth, employee._id, "exported", "Oplysningerne blev hentet som fil");
    const date = (at: number | undefined) => (at ? new Date(at).toISOString() : null);
    return JSON.stringify(
      {
        ansaettelse: {
          navn: employee.name,
          email: employee.email,
          titel: employee.title,
          lokation: location?.name ?? null,
          status: employee.status,
          startdato: employee.startDate,
          timerPerUge: employee.hoursPerWeek,
          oprettet: date(employee.createdAt),
          afsluttet: date(employee.endedAt),
          privatlivstekstLaest: date(employee.noticeAt),
          privatlivstekstVersion: employee.noticeVersion ?? null,
          avatar: employee.avatar ?? null,
          onboardingplan: program && programName(program),
          vagtdatoer: employee.stageDates,
        },
        personOgLoenoplysninger: payroll,
        kontaktoplysninger: contact,
        emailsignatur: signature && { titel: signature.title, telefon: signature.phone },
        onboarding: signoffs.map((row) => ({
          lektion: row.moduleTitle,
          gennemgaaet: date(row.studiedAt),
          quiz: row.quiz
            ? { spoergsmaal: row.quiz.total, forkerteSvar: row.quiz.missed }
            : null,
          godkendt: date(row.approvedAt),
          godkendtAf: row.approvedByName ?? null,
          punkter: row.ticks.map((tick) => ({
            punkt: tick.label,
            markeretAf: tick.byName,
            tidspunkt: date(tick.at),
          })),
        })),
        laesteNyheder: reads.map((row) => ({
          nyhed: row.announcementId,
          tidspunkt: date(row.at),
        })),
        enhederMedNotifikationer: devices.map((row) => ({
          adresse: row.endpoint,
          tilfoejet: date(row._creationTime),
        })),
        log: log.map((row) => ({ ...row, at: date(row.at) })),
      },
      null,
      2,
    );
  },
});
