import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { getOrganizationFromDatabase } from "./lib/auth";
import { defaultOrganizationTheme } from "./lib/organizationTheme";
import { getEmployeeForUser, isSignedInPerson, loadAvatar, requireText } from "./family/access";
import { avatarValidator } from "./family/schema";
import { loadBranding } from "./organization";
import { phonePattern } from "../lib/family/info";

export async function getSignature(
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  userId: string,
) {
  return await ctx.db
    .query("emailSignatures")
    .withIndex("by_organizationId_and_userId", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .unique();
}

/** Everything in the user's e-mail signature. Null for kiosks, support and API keys. */
export const get = query({
  args: {},
  returns: v.union(
    v.object({
      name: v.string(),
      email: v.string(),
      title: v.string(),
      phone: v.string(),
      company: v.string(),
      website: v.string(),
      slogan: v.string(),
      brand: v.string(),
      avatar: v.union(avatarValidator, v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const auth = await getOrganizationFromDatabase(ctx);
    if (!isSignedInPerson(auth)) return null;
    const { organizationId, userId } = auth;
    const [user, organization, branding, own, employee] = await Promise.all([
      ctx.runQuery(components.betterAuth.lookup.user, { userId }),
      ctx.runQuery(components.betterAuth.lookup.organization, { organizationId }),
      loadBranding(ctx, organizationId),
      getSignature(ctx, organizationId, userId),
      getEmployeeForUser(ctx, organizationId, userId),
    ]);
    if (!user || !organization) return null;
    return {
      name: user.name,
      email: user.email,
      title: own?.title ?? employee?.title ?? "",
      phone: own?.phone ?? "",
      company: branding.signature.company || organization.name,
      website: branding.signature.website,
      slogan: branding.signature.slogan,
      brand: (branding.theme ?? defaultOrganizationTheme).primary,
      avatar: await loadAvatar(ctx, organizationId, userId, employee),
    };
  },
});

export const save = mutation({
  args: { title: v.string(), phone: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await getOrganizationFromDatabase(ctx);
    if (!isSignedInPerson(auth)) throw new ConvexError("Du har ikke adgang");
    const { organizationId, userId } = auth;
    const title = requireText(args.title, "Titel", 80, false);
    const phone = args.phone.trim();
    if (phone && !phonePattern.test(phone)) {
      throw new ConvexError("Angiv et gyldigt telefonnummer");
    }
    const current = await getSignature(ctx, organizationId, userId);
    if (current) await ctx.db.patch("emailSignatures", current._id, { title, phone });
    else await ctx.db.insert("emailSignatures", { organizationId, userId, title, phone });
    return null;
  },
});
