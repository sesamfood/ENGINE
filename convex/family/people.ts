import { ConvexError, v, type Infer } from "convex/values";
import { getDatabaseAdapter } from "../auth";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import {
  requireAllLocationAccess,
  requireLocationAccess,
  resolveStoredLocationScope,
} from "../lib/auth";
import { createFamilyInvitationEmail } from "../lib/authEmail";
import { signInvitation } from "../lib/invitationKey";
import {
  ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS,
  ORGANIZATION_MEMBERSHIP_LIMIT,
} from "../lib/memberLifecycle";
import {
  employeeProgram,
  isProgramOpenAt,
  loadModules,
  loadPrograms,
  programName,
} from "../lib/programs";
import { rateLimiter } from "../lib/rateLimits";
import { sendResendEmail } from "../lib/resend";
import { requireOrganizationLocation } from "../lib/locations";
import { getTestOrganization } from "../lib/testOrganizations";
import { listScopedLocationOptions } from "../locations";
import { journeyProgress, signoffItems, waitingModules } from "../../lib/family/journey";
import {
  auditEmployee,
  canManage,
  canTrain,
  getMembers,
  getSettings,
  getUserAvatar,
  personValidator,
  requireDate,
  requireManagedEmployee,
  requireFamily,
  requireText,
  requireTrainee,
  type FamilyAuth,
  setUserAvatar,
} from "./access";
import { hasDataKey } from "./crypto";
import { isTrainingOpen, loadWaitingLessons } from "../lib/courses";
import {
  STAFF_ROLE,
  cancelInvitation,
  endEmployment,
  eraseEmployee,
  removeStaffMembership,
  setStaffLocation,
} from "./lifecycle";
import { avatarValidator } from "./schema";

const STAFF_ROLE_NAME = "Medarbejder (kun SESAM FAMILY)";
const STAFF_PERMISSIONS = ["family.use"];
const MAX_EMPLOYEES = 1_000;

// Better Auth itself grants these users nothing. Convex checks decide what they can do.
const NO_AUTH_PERMISSIONS = JSON.stringify({
  organization: [],
  member: [],
  invitation: [],
  team: [],
  ac: [],
  apiKey: [],
});

const progressValidator = v.object({
  done: v.number(),
  total: v.number(),
  percent: v.number(),
});

const statusValidator = v.union(
  v.literal("invited"),
  v.literal("active"),
  v.literal("ended"),
);

const employmentFields = {
  name: v.string(),
  title: v.string(),
  locationId: v.id("locations"),
  onboarderUserId: v.union(v.string(), v.null()),
  storeLeadUserId: v.union(v.string(), v.null()),
  startDate: v.string(),
  hoursPerWeek: v.number(),
  // Left out when the location has no plan to choose.
  programId: v.optional(v.id("familyPrograms")),
};
const employmentValidator = v.object(employmentFields);

export const list = query({
  args: {},
  returns: v.object({
    employees: v.array(
      v.object({
        id: v.id("familyEmployees"),
        name: v.string(),
        title: v.string(),
        locationName: v.string(),
        status: statusValidator,
        startDate: v.string(),
        infoSubmitted: v.boolean(),
        onboarderName: v.union(v.string(), v.null()),
        avatar: v.union(avatarValidator, v.null()),
        progress: progressValidator,
        // Modules the employee has gone through that nobody has signed off yet.
        waiting: v.number(),
      }),
    ),
    canInvite: v.boolean(),
    truncated: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx);
    const [rows, programs, modules, locations, members] = await Promise.all([
      ctx.db
        .query("familyEmployees")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", auth.organizationId),
        )
        .order("desc")
        .take(MAX_EMPLOYEES),
      loadPrograms(ctx, auth.organizationId),
      loadModules(ctx, auth.organizationId),
      listScopedLocationOptions(ctx, auth.organizationId, { all: true, ids: new Set() }),
      getMembers(ctx, auth.organizationId),
    ]);
    const waitingLessons = await loadWaitingLessons(ctx, auth.organizationId, rows, modules);
    const locationNames = new Map(locations.map(({ id, name }) => [id, name]));
    return {
      employees: rows
        // Onboarders only follow the people they train now.
        .filter(
          (row) =>
            canTrain(auth, row) && (row.status === "active" || canManage(auth, row)),
        )
        .map((row) => ({ row, stages: employeeProgram(programs, row)?.stages ?? [] }))
        .map(({ row, stages }) => ({
          id: row._id,
          name: row.name,
          title: row.title,
          locationName: locationNames.get(row.locationId) ?? "",
          status: row.status,
          startDate: row.startDate,
          infoSubmitted: row.infoSubmittedAt !== undefined,
          onboarderName: row.onboarderUserId
            ? (members.get(row.onboarderUserId)?.name ?? null)
            : null,
          avatar: row.avatar ?? null,
          progress: journeyProgress(stages, modules, new Set(row.approvedModuleIds)),
          waiting:
            row.status === "active"
              ? waitingModules(stages, modules, row).length + waitingLessons(row)
              : 0,
        })),
      canInvite: auth.permissions.has("family.people"),
      truncated: rows.length === MAX_EMPLOYEES,
    };
  },
});

export const get = query({
  args: { employeeId: v.id("familyEmployees") },
  returns: v.object({
    id: v.id("familyEmployees"),
    name: v.string(),
    // Only for those who manage the person.
    employment: v.union(
      employmentValidator.extend({
        email: v.string(),
        scheduleEmployeeId: v.union(v.id("employees"), v.null()),
        hasEngineAccess: v.boolean(),
        endedAt: v.union(v.number(), v.null()),
      }),
      v.null(),
    ),
    title: v.string(),
    locationName: v.string(),
    status: statusValidator,
    startDate: v.string(),
    infoSubmittedAt: v.union(v.number(), v.null()),
    onboarderName: v.union(v.string(), v.null()),
    storeLeadName: v.union(v.string(), v.null()),
    programName: v.union(v.string(), v.null()),
    avatar: v.union(avatarValidator, v.null()),
    canViewContact: v.boolean(),
    canViewPayroll: v.boolean(),
    canErase: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireTrainee(ctx, args.employeeId);
    const manages = canManage(auth, employee);
    const [location, members, programs] = await Promise.all([
      ctx.db.get("locations", employee.locationId),
      getMembers(ctx, auth.organizationId),
      loadPrograms(ctx, auth.organizationId),
    ]);
    const program = employeeProgram(programs, employee);
    const memberName = (userId: string | undefined) =>
      (userId && members.get(userId)?.name) || null;
    const role = employee.userId ? members.get(employee.userId)?.role : undefined;
    return {
      id: employee._id,
      name: employee.name,
      employment: manages
        ? {
            name: employee.name,
            email: employee.email,
            title: employee.title,
            locationId: employee.locationId,
            onboarderUserId: employee.onboarderUserId ?? null,
            storeLeadUserId: employee.storeLeadUserId ?? null,
            startDate: employee.startDate,
            hoursPerWeek: employee.hoursPerWeek,
            programId: program?._id,
            scheduleEmployeeId: employee.scheduleEmployeeId ?? null,
            hasEngineAccess: role !== undefined && role !== STAFF_ROLE,
            endedAt: employee.endedAt ?? null,
          }
        : null,
      title: employee.title,
      locationName: location?.name ?? "",
      status: employee.status,
      startDate: employee.startDate,
      infoSubmittedAt: employee.infoSubmittedAt ?? null,
      onboarderName: memberName(employee.onboarderUserId),
      storeLeadName: memberName(employee.storeLeadUserId),
      programName: program && programName(program),
      avatar: employee.avatar ?? null,
      canViewContact:
        manages &&
        auth.permissions.has("family.contactData") &&
        employee.status !== "ended",
      canViewPayroll: manages && auth.permissions.has("family.payrollData"),
      canErase: manages && auth.permissions.has("family.settings"),
    };
  },
});

export const formOptions = query({
  args: {},
  returns: v.object({
    ready: v.boolean(),
    canSetUp: v.boolean(),
    locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
    members: v.array(personValidator),
    programs: v.array(
      v.object({
        id: v.id("familyPrograms"),
        name: v.string(),
        locationIds: v.union(v.array(v.id("locations")), v.null()),
      }),
    ),
    scheduleEmployees: v.array(
      v.object({ id: v.id("employees"), name: v.string() }),
    ),
  }),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx, "family.people");
    const [settings, locations, members, programs, scheduleEmployees] = await Promise.all([
      getSettings(ctx, auth.organizationId),
      listScopedLocationOptions(ctx, auth.organizationId, auth.locationScope),
      getMembers(ctx, auth.organizationId),
      loadPrograms(ctx, auth.organizationId),
      ctx.db
        .query("employees")
        .withIndex("by_organizationId_and_active_and_normalizedName", (q) =>
          q.eq("organizationId", auth.organizationId).eq("active", true),
        )
        .take(500),
    ]);
    return {
      ready: settings !== null && hasDataKey(),
      canSetUp: auth.permissions.has("family.settings"),
      locations,
      members: [...members.values()]
        .filter((member) => !member.isKioskAccount)
        .map(({ userId, name }) => ({ userId, name }))
        .sort((a, b) => a.name.localeCompare(b.name, "da")),
      programs: programs
        .filter((row) => !row.template)
        .map((row) => ({
          id: row._id,
          name: programName(row),
          locationIds: row.locationIds ?? null,
        })),
      scheduleEmployees: scheduleEmployees.map(({ _id, displayName }) => ({
        id: _id,
        name: displayName,
      })),
    };
  },
});

async function readEmployment(
  ctx: MutationCtx,
  auth: FamilyAuth,
  args: Infer<typeof employmentValidator>,
  employee?: Doc<"familyEmployees">,
) {
  requireLocationAccess(auth, args.locationId);
  await requireOrganizationLocation(ctx, auth.organizationId, args.locationId);
  if (!(args.hoursPerWeek >= 0 && args.hoursPerWeek <= 48)) {
    throw new ConvexError("Timer om ugen skal være mellem 0 og 48");
  }
  if (args.programId) {
    const programs = await loadPrograms(ctx, auth.organizationId);
    const program = programs.find((row) => row._id === args.programId);
    // An employee can stay on a plan that is no longer offered at the location.
    const kept = employee && employeeProgram(programs, employee) === program;
    if (!program || (!kept && !isProgramOpenAt(program, args.locationId))) {
      throw new ConvexError("Onboardingplanen kan ikke bruges på lokationen. Vælg en anden");
    }
  }
  const members = await getMembers(ctx, auth.organizationId);
  for (const userId of [args.onboarderUserId, args.storeLeadUserId]) {
    if (userId && !members.has(userId)) {
      throw new ConvexError("Brugeren er ikke tilknyttet organisationen");
    }
  }
  return {
    name: requireText(args.name, "Navn", 100).replace(/\s+/g, " "),
    title: requireText(args.title, "Titel", 60),
    locationId: args.locationId,
    onboarderUserId: args.onboarderUserId ?? undefined,
    storeLeadUserId: args.storeLeadUserId ?? undefined,
    startDate: requireDate(args.startDate, "Startdato"),
    hoursPerWeek: args.hoursPerWeek,
    programId: args.programId ?? employee?.programId,
  };
}

// A normal custom role, so it shows up under roles in Administration.
async function ensureStaffRole(ctx: MutationCtx, organizationId: string) {
  const [role, permissions] = await Promise.all([
    ctx.db
      .query("roles")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", organizationId).eq("key", STAFF_ROLE),
      )
      .unique(),
    ctx.db
      .query("rolePermissions")
      .withIndex("by_organizationId_and_role", (q) =>
        q.eq("organizationId", organizationId).eq("role", STAFF_ROLE),
      )
      .unique(),
  ]);
  // Managers may invite to this role without access to roles, so it must stay narrow.
  if (permissions?.permissions.some((id) => !STAFF_PERMISSIONS.includes(id))) {
    throw new ConvexError(
      `Rollen ${role?.name ?? STAFF_ROLE_NAME} giver adgang til mere end SESAM FAMILY. Ret rollen under Administration, før du inviterer`,
    );
  }
  if (role) return;
  const now = new Date();
  await getDatabaseAdapter(ctx).create({
    model: "organizationRole",
    data: {
      organizationId,
      role: STAFF_ROLE,
      permission: NO_AUTH_PERMISSIONS,
      createdAt: now,
      updatedAt: now,
    },
  });
  await ctx.db.insert("roles", {
    organizationId,
    key: STAFF_ROLE,
    name: STAFF_ROLE_NAME,
    isSystem: false,
    granularity: "detail",
    updatedAt: now.getTime(),
  });
  if (!permissions) {
    await ctx.db.insert("rolePermissions", {
      organizationId,
      role: STAFF_ROLE,
      permissions: STAFF_PERMISSIONS,
      updatedAt: now.getTime(),
    });
  }
}

type AuthInvitation = {
  id: string;
  email: string;
  role?: string | null;
  expiresAt: Date | number;
};

async function createInvitation(ctx: MutationCtx, auth: FamilyAuth, email: string) {
  const adapter = getDatabaseAdapter(ctx);
  const [members, pending] = await Promise.all([
    getMembers(ctx, auth.organizationId),
    adapter.findMany<AuthInvitation>({
      model: "invitation",
      where: [
        { field: "organizationId", value: auth.organizationId },
        { field: "email", value: email },
        { field: "status", value: "pending" },
      ],
      limit: 20,
    }),
  ]);
  if (members.size >= ORGANIZATION_MEMBERSHIP_LIMIT) {
    throw new ConvexError(
      `Organisationen kan højst have ${ORGANIZATION_MEMBERSHIP_LIMIT} brugere`,
    );
  }
  if (
    pending.some(
      (row) => row.role !== STAFF_ROLE && Number(row.expiresAt) > Date.now(),
    )
  ) {
    throw new ConvexError(
      "Der er allerede sendt en invitation til e-mailen fra Administration. Vent, til den er accepteret",
    );
  }
  for (const row of pending) await cancelInvitation(ctx, row.id);
  await ensureStaffRole(ctx, auth.organizationId);
  const now = Date.now();
  // Written directly, because Better Auth would require access to all members.
  const invitation = await adapter.create<Record<string, unknown>, { id: string }>({
    model: "invitation",
    data: {
      organizationId: auth.organizationId,
      email,
      role: STAFF_ROLE,
      status: "pending",
      expiresAt: new Date(now + ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS * 1_000),
      createdAt: new Date(now),
      inviterId: auth.userId,
    },
  });
  return invitation.id;
}

async function requireInvitationsOpen(ctx: MutationCtx, auth: FamilyAuth) {
  if (await getTestOrganization(ctx, auth.organizationId)) {
    throw new ConvexError("Du kan ikke invitere medarbejdere til en testorganisation");
  }
  if (!hasDataKey() || !(await getSettings(ctx, auth.organizationId))) {
    throw new ConvexError(
      "Udfyld siden Databeskyttelse, før du inviterer medarbejdere",
    );
  }
  const rate = await rateLimiter.limit(ctx, "familyInvitation", {
    key: auth.organizationId,
  });
  if (!rate.ok) {
    throw new ConvexError(
      "Der er sendt for mange invitationer på kort tid. Prøv igen om lidt",
    );
  }
}

// Links the shift plan when exactly one active person has the same name.
async function findScheduleEmployee(ctx: MutationCtx, organizationId: string, name: string) {
  const matches = await ctx.db
    .query("employees")
    .withIndex("by_organizationId_and_active_and_normalizedName", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("active", true)
        .eq("normalizedName", name.toLocaleLowerCase("da")),
    )
    .take(2);
  return matches.length === 1 ? matches[0]._id : undefined;
}

// A manager may only add existing users from their own locations.
async function requireMemberInScope(ctx: MutationCtx, auth: FamilyAuth, userId: string) {
  if (auth.locationScope.all) return;
  const access = await ctx.db
    .query("memberLocationAccess")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", auth.organizationId).eq("userId", userId),
    )
    .unique();
  const scope = await resolveStoredLocationScope(ctx, auth.organizationId, access, null);
  if (scope.all || [...scope.ids].some((id) => !auth.locationScope.ids.has(id))) {
    throw new ConvexError(
      "E-mailen tilhører en bruger med adgang til andre lokationer. Bed en administrator om at oprette medarbejderen",
    );
  }
}

export const invite = mutation({
  args: { ...employmentFields, email: v.string() },
  returns: v.id("familyEmployees"),
  handler: async (ctx, { email: emailInput, ...args }) => {
    const auth = await requireFamily(ctx, "family.people");
    await requireInvitationsOpen(ctx, auth);
    const employment = await readEmployment(ctx, auth, args);
    const email = emailInput.trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ConvexError("Indtast en gyldig e-mailadresse");
    }
    const members = await getMembers(ctx, auth.organizationId);
    const member = [...members.values()].find((row) => row.email.toLowerCase() === email);
    if (member?.userId === auth.userId) {
      throw new ConvexError("Du kan ikke oprette dig selv som medarbejder");
    }
    const current = await ctx.db
      .query("familyEmployees")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
      .take(MAX_EMPLOYEES);
    if (current.some((row) => row.email === email && row.status !== "ended")) {
      throw new ConvexError("Der findes allerede en medarbejder med denne e-mail");
    }
    if (member) await requireMemberInScope(ctx, auth, member.userId);
    // Someone who already uses the app keeps their login, role and avatar.
    const own = member && (await getUserAvatar(ctx, auth.organizationId, member.userId));
    if (own) await ctx.db.delete("familyAvatars", own._id);
    const invitationId = member ? undefined : await createInvitation(ctx, auth, email);
    const employeeId = await ctx.db.insert("familyEmployees", {
      organizationId: auth.organizationId,
      status: member ? "active" : "invited",
      email,
      ...employment,
      ...(member ? { userId: member.userId, avatar: own?.avatar } : { invitationId }),
      scheduleEmployeeId: await findScheduleEmployee(
        ctx,
        auth.organizationId,
        employment.name,
      ),
      stageDates: [],
      approvedModuleIds: [],
      createdAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.family.people.sendInvitation, { employeeId });
    await auditEmployee(ctx, auth, employeeId, "invited", "Medarbejderen blev inviteret");
    return employeeId;
  },
});

export const resendInvitation = mutation({
  args: { employeeId: v.id("familyEmployees") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireManagedEmployee(ctx, args.employeeId);
    if (employee.status !== "invited") {
      throw new ConvexError("Medarbejderen har allerede oprettet sin konto");
    }
    await requireInvitationsOpen(ctx, auth);
    await ctx.db.patch("familyEmployees", employee._id, {
      invitationId: await createInvitation(ctx, auth, employee.email),
    });
    await ctx.scheduler.runAfter(0, internal.family.people.sendInvitation, {
      employeeId: employee._id,
    });
    await auditEmployee(ctx, auth, employee._id, "invited", "Invitationen blev sendt igen");
    return null;
  },
});

export const getInvitationEmail = internalQuery({
  args: { employeeId: v.id("familyEmployees") },
  returns: v.union(
    v.object({
      organizationId: v.string(),
      email: v.string(),
      name: v.string(),
      organizationName: v.string(),
      locationName: v.string(),
      invitationId: v.union(v.string(), v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const employee = await ctx.db.get("familyEmployees", args.employeeId);
    if (!employee || employee.status === "ended") return null;
    const [organization, location] = await Promise.all([
      getDatabaseAdapter(ctx).findOne<{ name: string }>({
        model: "organization",
        where: [{ field: "id", value: employee.organizationId }],
      }),
      ctx.db.get("locations", employee.locationId),
    ]);
    if (!organization) return null;
    return {
      organizationId: employee.organizationId,
      email: employee.email,
      name: employee.name,
      organizationName: organization.name,
      locationName: location?.name ?? "",
      invitationId: employee.invitationId ?? null,
    };
  },
});

export const sendInvitation = internalAction({
  args: { employeeId: v.id("familyEmployees") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const data = await ctx.runQuery(internal.family.people.getInvitationEmail, args);
    if (!data) return null;
    const branding = await ctx.runQuery(internal.organization.getBrandingForEmail, {
      organizationId: data.organizationId,
    });
    // ENGINE forwards /mind to SESAM FAMILY.
    const siteUrl = process.env.FAMILY_SITE_URL ?? `${process.env.SITE_URL}/mind`;
    await sendResendEmail(
      {
        to: data.email,
        ...createFamilyInvitationEmail(
          {
            name: data.name,
            organizationName: data.organizationName,
            locationName: data.locationName,
            url: data.invitationId
              ? `${siteUrl}/invitation/${data.invitationId}?key=${await signInvitation(data.invitationId)}`
              : siteUrl,
            existingUser: data.invitationId === null,
          },
          branding,
        ),
      },
      `family-invitation-${data.invitationId ?? args.employeeId}`,
    );
    return null;
  },
});

function requireNotSelf(auth: FamilyAuth, employee: Doc<"familyEmployees">) {
  if (employee.userId === auth.userId) {
    throw new ConvexError("Du kan ikke ændre din egen ansættelse");
  }
}

export const update = mutation({
  args: {
    employeeId: v.id("familyEmployees"),
    ...employmentFields,
    scheduleEmployeeId: v.union(v.id("employees"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { employeeId, scheduleEmployeeId, ...args }) => {
    const { auth, employee } = await requireManagedEmployee(ctx, employeeId);
    requireNotSelf(auth, employee);
    if (employee.status === "ended") throw new ConvexError("Ansættelsen er afsluttet");
    const employment = await readEmployment(ctx, auth, args, employee);
    if (scheduleEmployeeId) {
      const person = await ctx.db.get("employees", scheduleEmployeeId);
      if (person?.organizationId !== auth.organizationId) {
        throw new ConvexError("Personen i vagtplanen blev ikke fundet");
      }
    }
    await ctx.db.patch("familyEmployees", employee._id, {
      ...employment,
      scheduleEmployeeId: scheduleEmployeeId ?? undefined,
    });
    if (employee.userId && employment.locationId !== employee.locationId) {
      await setStaffLocation(
        ctx,
        auth.organizationId,
        employee.userId,
        employment.locationId,
      );
    }
    await auditEmployee(ctx, auth, employee._id, "updated", "Ansættelsen blev ændret");
    return null;
  },
});

export const setStageDate = mutation({
  args: {
    employeeId: v.id("familyEmployees"),
    stageId: v.string(),
    date: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireTrainee(ctx, args.employeeId);
    if (employee.status === "ended") throw new ConvexError("Ansættelsen er afsluttet");
    const program = employeeProgram(await loadPrograms(ctx, auth.organizationId), employee);
    if (!program?.stages.some((stage) => stage.id === args.stageId)) {
      throw new ConvexError("Modulet findes ikke længere i planen");
    }
    await ctx.db.patch("familyEmployees", employee._id, {
      stageDates: [
        ...employee.stageDates.filter((row) => row.stageId !== args.stageId),
        ...(args.date
          ? [{ stageId: args.stageId, date: requireDate(args.date, "Datoen") }]
          : []),
      ],
    });
    return null;
  },
});

export const end = mutation({
  args: { employeeId: v.id("familyEmployees") },
  returns: v.object({ accountRemoved: v.boolean() }),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireManagedEmployee(ctx, args.employeeId);
    requireNotSelf(auth, employee);
    if (employee.status !== "active") {
      throw new ConvexError("Medarbejderen er ikke aktiv");
    }
    await endEmployment(ctx, employee);
    const accountRemoved = employee.userId
      ? await removeStaffMembership(ctx, auth.organizationId, employee.userId)
      : false;
    // Someone who still uses ENGINE keeps their avatar there.
    if (employee.userId && employee.avatar && !accountRemoved) {
      await setUserAvatar(ctx, auth.organizationId, employee.userId, employee.avatar);
    }
    await auditEmployee(ctx, auth, employee._id, "ended", "Ansættelsen blev afsluttet");
    return { accountRemoved };
  },
});

/** Cancels an unused invitation, or deletes a former employee before the time limit. */
export const erase = mutation({
  args: { employeeId: v.id("familyEmployees") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee } = await requireManagedEmployee(ctx, args.employeeId);
    if (employee.status === "active") {
      throw new ConvexError("Afslut ansættelsen, før du sletter medarbejderen");
    }
    if (employee.status === "invited") {
      if (employee.invitationId) await cancelInvitation(ctx, employee.invitationId);
    } else if (!auth.permissions.has("family.settings")) {
      throw new ConvexError("Du har ikke adgang");
    }
    await auditEmployee(ctx, auth, employee._id, "erased", "Medarbejderens data blev slettet");
    await eraseEmployee(ctx, employee);
    return null;
  },
});

// Training sign-off

async function findSignoff(
  ctx: QueryCtx | MutationCtx,
  employee: Doc<"familyEmployees">,
  moduleId: Id<"familyModules">,
) {
  return await ctx.db
    .query("familySignoffs")
    .withIndex("by_organizationId_and_employeeId_and_moduleId", (q) =>
      q
        .eq("organizationId", employee.organizationId)
        .eq("employeeId", employee._id)
        .eq("moduleId", moduleId),
    )
    .unique();
}

async function requireSignoff(
  ctx: MutationCtx,
  employeeId: Id<"familyEmployees">,
  moduleId: Id<"familyModules">,
) {
  const { auth, employee } = await requireTrainee(ctx, employeeId);
  if (employee.status !== "active") {
    throw new ConvexError("Medarbejderen skal oprette sin konto, før du kan godkende");
  }
  const training = await ctx.db.get("familyModules", moduleId);
  if (
    !training ||
    training.organizationId !== auth.organizationId ||
    training.status !== "published" ||
    !(await isTrainingOpen(ctx, training, employee.locationId))
  ) {
    throw new ConvexError("Lektionen blev ikke fundet");
  }
  return { auth, employee, training, signoff: await findSignoff(ctx, employee, moduleId) };
}

export const setTick = mutation({
  args: {
    employeeId: v.id("familyEmployees"),
    moduleId: v.id("familyModules"),
    itemId: v.string(),
    ticked: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee, training, signoff } = await requireSignoff(
      ctx,
      args.employeeId,
      args.moduleId,
    );
    if (signoff?.approvedAt) throw new ConvexError("Lektionen er allerede godkendt");
    const item = signoffItems(training.blocks).find(({ id }) => id === args.itemId);
    if (!item) throw new ConvexError("Punktet findes ikke længere i lektionen");
    const ticks = (signoff?.ticks ?? []).filter((tick) => tick.itemId !== item.id);
    if (args.ticked) {
      ticks.push({
        itemId: item.id,
        label: item.label,
        byUserId: auth.userId,
        byName: auth.userName,
        at: Date.now(),
      });
    }
    if (signoff) await ctx.db.patch("familySignoffs", signoff._id, { ticks });
    else {
      await ctx.db.insert("familySignoffs", {
        organizationId: auth.organizationId,
        employeeId: employee._id,
        moduleId: training._id,
        moduleTitle: training.title,
        ticks,
      });
    }
    return null;
  },
});

export const approveModule = mutation({
  args: { employeeId: v.id("familyEmployees"), moduleId: v.id("familyModules") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee, training, signoff } = await requireSignoff(
      ctx,
      args.employeeId,
      args.moduleId,
    );
    if (signoff?.approvedAt) return null;
    const ticked = new Set(signoff?.ticks.map((tick) => tick.itemId));
    if (signoffItems(training.blocks).some((item) => !ticked.has(item.id))) {
      throw new ConvexError("Kryds alle punkter af, før du godkender lektionen");
    }
    const approval = {
      moduleTitle: training.title,
      approvedAt: Date.now(),
      approvedByUserId: auth.userId,
      approvedByName: auth.userName,
    };
    if (signoff) await ctx.db.patch("familySignoffs", signoff._id, approval);
    else {
      await ctx.db.insert("familySignoffs", {
        organizationId: auth.organizationId,
        employeeId: employee._id,
        moduleId: training._id,
        ticks: [],
        ...approval,
      });
    }
    await ctx.db.patch("familyEmployees", employee._id, {
      approvedModuleIds: [
        ...employee.approvedModuleIds.filter((id) => id !== training._id),
        training._id,
      ],
    });
    await auditEmployee(
      ctx,
      auth,
      employee._id,
      "moduleApproved",
      `Lektionen "${training.title}" blev godkendt`,
    );
    return null;
  },
});

export const withdrawApproval = mutation({
  args: { employeeId: v.id("familyEmployees"), moduleId: v.id("familyModules") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, employee, training, signoff } = await requireSignoff(
      ctx,
      args.employeeId,
      args.moduleId,
    );
    if (!signoff?.approvedAt) return null;
    // With nothing to sign off, the employee has to go through the module again.
    const restart = signoffItems(training.blocks).length === 0;
    await ctx.db.patch("familySignoffs", signoff._id, {
      approvedAt: undefined,
      approvedByUserId: undefined,
      approvedByName: undefined,
      ...(restart ? { studiedAt: undefined, quiz: undefined } : {}),
    });
    const without = (ids: Id<"familyModules">[] = []) => ids.filter((id) => id !== training._id);
    await ctx.db.patch("familyEmployees", employee._id, {
      approvedModuleIds: without(employee.approvedModuleIds),
      ...(restart ? { studiedModuleIds: without(employee.studiedModuleIds) } : {}),
    });
    // The log keeps who approved it first.
    await auditEmployee(
      ctx,
      auth,
      employee._id,
      "approvalWithdrawn",
      `Godkendelsen af "${training.title}" fra ${signoff.approvedByName ?? "ukendt"} blev trukket tilbage`,
    );
    return null;
  },
});

// Data protection settings

const settingsFields = {
  controllerName: v.string(),
  privacyContact: v.string(),
  payrollRetentionMonths: v.number(),
  recordRetentionMonths: v.number(),
};

export const getDataSettings = query({
  args: {},
  returns: v.object({
    encryptionReady: v.boolean(),
    settings: v.union(v.object(settingsFields), v.null()),
  }),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx, "family.settings");
    const row = await getSettings(ctx, auth.organizationId);
    return {
      encryptionReady: hasDataKey(),
      settings: row && {
        controllerName: row.controllerName,
        privacyContact: row.privacyContact,
        payrollRetentionMonths: row.payrollRetentionMonths,
        recordRetentionMonths: row.recordRetentionMonths,
      },
    };
  },
});

export const saveDataSettings = mutation({
  args: settingsFields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx, "family.settings");
    requireAllLocationAccess(auth);
    for (const [label, months] of [
      ["Løn- og CPR-oplysninger", args.payrollRetentionMonths],
      ["Øvrige oplysninger", args.recordRetentionMonths],
    ] as const) {
      if (!Number.isInteger(months) || months < 1 || months > 120) {
        throw new ConvexError(`${label} skal gemmes mellem 1 og 120 måneder`);
      }
    }
    if (args.payrollRetentionMonths > args.recordRetentionMonths) {
      throw new ConvexError(
        "Løn- og CPR-oplysninger kan ikke gemmes længere end de øvrige oplysninger",
      );
    }
    const data = {
      controllerName: requireText(args.controllerName, "Dataansvarlig", 200),
      privacyContact: requireText(args.privacyContact, "Kontakt", 200),
      payrollRetentionMonths: args.payrollRetentionMonths,
      recordRetentionMonths: args.recordRetentionMonths,
      updatedAt: Date.now(),
    };
    const current = await getSettings(ctx, auth.organizationId);
    if (current) await ctx.db.patch("familySettings", current._id, data);
    else {
      await ctx.db.insert("familySettings", {
        organizationId: auth.organizationId,
        ...data,
      });
    }
    return null;
  },
});
