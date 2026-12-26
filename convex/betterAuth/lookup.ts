import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";

// Slim reads for the authorization step of every app function. The adapter
// answers the same lookups but loads all of Better Auth for each call.
const memberValidator = v.object({
  id: v.string(),
  organizationId: v.string(),
  userId: v.string(),
  role: v.string(),
  kioskLocationId: v.union(v.string(), v.null()),
});

const sessionValidator = v.object({
  userId: v.string(),
  expiresAt: v.number(),
  activeOrganizationId: v.union(v.string(), v.null()),
  isKioskAccount: v.boolean(),
  kioskModeEnabled: v.boolean(),
});

function toMember(member: Doc<"member"> | null) {
  return member
    ? {
        id: member._id as string,
        organizationId: member.organizationId,
        userId: member.userId,
        role: member.role,
        kioskLocationId: member.kioskLocationId ?? null,
      }
    : null;
}

async function findMember(ctx: QueryCtx, organizationId: string, userId: string) {
  return toMember(
    await ctx.db
      .query("member")
      .withIndex("organizationId_userId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId),
      )
      .first(),
  );
}

// A session with the user's membership of its active organization.
export const sessionMember = query({
  args: { sessionId: v.string() },
  returns: v.union(
    v.object({
      session: sessionValidator,
      member: v.union(memberValidator, v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("session", args.sessionId);
    const session = id && (await ctx.db.get("session", id));
    if (!session) return null;
    return {
      session: {
        userId: session.userId,
        expiresAt: session.expiresAt,
        activeOrganizationId: session.activeOrganizationId ?? null,
        isKioskAccount: session.isKioskAccount === true,
        kioskModeEnabled: session.kioskModeEnabled === true,
      },
      member: session.activeOrganizationId
        ? await findMember(ctx, session.activeOrganizationId, session.userId)
        : null,
    };
  },
});

export const member = query({
  args: { organizationId: v.string(), userId: v.string() },
  returns: v.union(memberValidator, v.null()),
  handler: async (ctx, args) =>
    await findMember(ctx, args.organizationId, args.userId),
});

export const organization = query({
  args: { organizationId: v.string() },
  returns: v.union(
    v.object({
      id: v.string(),
      name: v.string(),
      slug: v.string(),
      logo: v.union(v.string(), v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("organization", args.organizationId);
    const row = id && (await ctx.db.get("organization", id));
    return row
      ? { id: row._id as string, name: row.name, slug: row.slug, logo: row.logo ?? null }
      : null;
  },
});

export const user = query({
  args: { userId: v.string() },
  returns: v.union(v.object({ name: v.string(), email: v.string() }), v.null()),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("user", args.userId);
    const row = id && (await ctx.db.get("user", id));
    return row ? { name: row.name, email: row.email } : null;
  },
});

// Name and e-mail of everyone in an organization, in one call instead of one per user.
export const memberUsers = query({
  args: { organizationId: v.string(), limit: v.number() },
  returns: v.array(
    v.object({
      userId: v.string(),
      name: v.string(),
      email: v.string(),
      role: v.string(),
      isKioskAccount: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const members = await ctx.db
      .query("member")
      .withIndex("organizationId", (q) => q.eq("organizationId", args.organizationId))
      .take(args.limit);
    const users = await Promise.all(
      members.map(async ({ userId, role, kioskLocationId }) => {
        const id = ctx.db.normalizeId("user", userId);
        const row = id && (await ctx.db.get("user", id));
        return row ? [{
              userId,
              name: row.name,
              email: row.email,
              role,
              isKioskAccount: Boolean(kioskLocationId),
            }] : [];
      }),
    );
    return users.flat();
  },
});
