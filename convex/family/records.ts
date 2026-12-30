import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { employeeProgram, loadPrograms, programName } from "../lib/programs";
import { rateLimiter } from "../lib/rateLimits";
import { DEFAULT_TIME_ZONE, dateKey } from "../../lib/date";
import { infoErrors, isMinor, type StaffInfo } from "../../lib/family/info";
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
import { getSignature } from "../signature";

const infoValidator = v.object({
  birthDate: v.string(),
  phone: v.string(),
  emergencyName: v.string(),
  emergencyRelation: v.string(),
  emergencyPhone: v.string(),
  guardian: v.union(v.object({ name: v.string(), phone: v.string() }), v.null()),
});

async function findRecord(ctx: QueryCtx | MutationCtx, employee: Doc<"familyEmployees">) {
  return await ctx.db
    .query("familyRecords")
    .withIndex("by_organizationId_and_employeeId_and_group", (q) =>
      q
        .eq("organizationId", employee.organizationId)
        .eq("employeeId", employee._id)
        .eq("group", "contact"),
    )
    .unique();
}

async function readInfo(
  ctx: QueryCtx | MutationCtx,
  employee: Doc<"familyEmployees">,
): Promise<StaffInfo | null> {
  const row = await findRecord(ctx, employee);
  if (!row) return null;
  // Written by saveInfo below, after validation.
  return (await decryptRecord(
    { organizationId: employee.organizationId, employeeId: employee._id, group: "contact" },
    row.payload,
  )) as StaffInfo;
}

async function writeInfo(ctx: MutationCtx, employee: Doc<"familyEmployees">, info: StaffInfo) {
  const { organizationId, _id: employeeId } = employee;
  const group = "contact";
  const payload = await encryptRecord({ organizationId, employeeId, group }, info);
  const updatedAt = Date.now();
  const row = await findRecord(ctx, employee);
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
    info: infoValidator,
    // False when correcting something, because the text was read the first time.
    noticeRead: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireOwnEmployee(ctx);
    if (!args.noticeRead && !employee.noticeAt) {
      throw new ConvexError("Læs, hvordan vi behandler dine oplysninger, før du fortsætter");
    }
    const now = Date.now();
    const today = dateKey(now, DEFAULT_TIME_ZONE);
    const info = {
      ...trimmed(args.info),
      guardian:
        args.info.guardian && isMinor(args.info.birthDate, today)
          ? trimmed(args.info.guardian)
          : null,
    };
    const problem = Object.values(infoErrors(info, today))[0];
    if (problem) throw new ConvexError(problem);

    await writeInfo(ctx, employee, info);
    await ctx.db.patch("familyEmployees", employee._id, {
      ...(args.noticeRead ? { noticeVersion: PRIVACY_NOTICE_VERSION, noticeAt: now } : {}),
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

/** The person themselves, or a manager with the permission. */
async function requireRecordAccess(
  ctx: MutationCtx,
  employeeId: Id<"familyEmployees">,
  permission: "family.contactData" | "family.settings",
): Promise<{ auth: FamilyAuth; employee: Doc<"familyEmployees">; own: boolean }> {
  const auth = await requireFamily(ctx);
  const employee = await getEmployee(ctx, auth, employeeId);
  if (employee.userId === auth.userId && employee.status === "active") {
    return { auth, employee, own: true };
  }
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
  args: { employeeId: v.id("familyEmployees") },
  returns: v.union(infoValidator, v.null()),
  handler: async (ctx, args) => {
    const { auth, employee, own } = await requireRecordAccess(
      ctx,
      args.employeeId,
      "family.contactData",
    );
    if (!own) {
      await auditEmployee(
        ctx,
        auth,
        employee._id,
        "infoViewed",
        "Fødselsdato, telefon og pårørende blev vist",
      );
    }
    return await readInfo(ctx, employee);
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
      "family.settings",
    );
    // Contact details are gone once the employment has ended.
    if (!own && employee.status !== "ended" && !auth.permissions.has("family.contactData")) {
      throw new ConvexError("Du har ikke adgang");
    }
    const { organizationId, userId } = employee;
    const [location, signoffs, reads, info, log, signature, programs, devices] = await Promise.all([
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
      readInfo(ctx, employee),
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
        personoplysninger: info,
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
