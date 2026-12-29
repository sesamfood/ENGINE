import { ConvexError, v } from "convex/values";
import { isOutsideEngine } from "../lib/auth-permissions";
import { components } from "./_generated/api";
import { query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { getOrganizationFromDatabase, requireFeatureEnabled } from "./lib/auth";
import { isSignedInPerson, type FamilyAuth } from "./family/access";
import { loadBranding, organizationBrandingValidator } from "./organization";

/** Every SESAM HQ function starts here. It only answers a person signed in to the app. */
export async function requireHq(ctx: QueryCtx | MutationCtx): Promise<FamilyAuth> {
  const auth = await getOrganizationFromDatabase(ctx);
  if (!isSignedInPerson(auth)) throw new ConvexError("Du har ikke adgang til SESAM HQ");
  requireFeatureEnabled(auth, "hq");
  if (!auth.permissions.has("hq.use")) throw new ConvexError("Du har ikke adgang");
  return auth;
}

/** What the SESAM HQ frame needs. Never throws, so the page can explain itself. */
export const getContext = query({
  args: {},
  returns: v.union(
    v.object({ status: v.literal("noAccess"), message: v.string() }),
    v.object({
      status: v.literal("ready"),
      organizationName: v.string(),
      branding: organizationBrandingValidator,
      hasEngine: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    let auth: FamilyAuth;
    try {
      auth = await requireHq(ctx);
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      return {
        status: "noAccess" as const,
        message: typeof error.data === "string" ? error.data : "Du har ikke adgang",
      };
    }
    const { organizationId } = auth;
    const [organization, branding] = await Promise.all([
      ctx.runQuery(components.betterAuth.lookup.organization, { organizationId }),
      loadBranding(ctx, organizationId),
    ]);
    return {
      status: "ready" as const,
      organizationName: organization?.name ?? "",
      branding,
      hasEngine: !isOutsideEngine(auth.permissions),
    };
  },
});
