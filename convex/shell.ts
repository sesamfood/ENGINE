import { v } from "convex/values";
import { query } from "./_generated/server";
import { getRuntimeContextFor, runtimeContextValidator } from "./access";
import { getDatabaseAdapter } from "./auth";
import { integrationStateValidator } from "./integrations";
import {
  getIntegrationState,
  getUnavailableIntegrations,
} from "./integrations/state";
import {
  getActiveSupportGrant,
  getUserSession,
  isApiKeyIdentity,
  requireOrganization,
} from "./lib/auth";
import { getCountConfiguration } from "./lib/countWindow";
import { normalizeSidebarOrder } from "../lib/sidebar-navigation";
import {
  getTestOrganization,
  getTestOrganizationForSource,
} from "./lib/testOrganizations";
import { resolveTimeZone } from "./lib/timeZone";
import { sidebarOrderValidator } from "./navigation";
import { loadBranding, organizationBrandingValidator } from "./organization";
import { requirePlatformOrganization } from "./platform/organizations";

const activeOrganizationValidator = v.object({
  id: v.string(),
  name: v.string(),
  slug: v.string(),
  logo: v.union(v.string(), v.null()),
});

const supportSessionValidator = v.object({
  organizationId: v.string(),
  organizationName: v.string(),
  organizationSlug: v.string(),
  organizationLogo: v.union(v.string(), v.null()),
  mode: v.union(v.literal("view"), v.literal("full")),
  expiresAt: v.number(),
});

const testOrganizationValidator = v.union(
  v.object({
    kind: v.literal("test"),
    sourceOrganizationId: v.string(),
    sourceName: v.string(),
  }),
  v.object({ kind: v.literal("source"), testOrganizationId: v.string() }),
);

const organizationShellValidator = v.object({
  branding: organizationBrandingValidator,
  runtimeContext: runtimeContextValidator,
  integrations: integrationStateValidator,
  sidebarOrder: sidebarOrderValidator,
  feedbackEnabled: v.boolean(),
  countLockEnabled: v.boolean(),
  timeZone: v.string(),
});

// Everything AppShell needs before it can render, in one subscription. It mirrors
// platform.members.me, platform.support.current, organization.getActive,
// testOrganizations.current, access.getRuntimeContext, integrations.getState,
// organization.getBranding, navigation.getOrder, feedback.isEnabled and
// count.getOtherFeaturesLockEnabled, which stay for callers outside AppShell.
// Time-dependent state (count lock state, kiosk day) stays in separate queries.
export const getBootContext = query({
  args: {},
  returns: v.union(
    v.object({
      userId: v.string(),
      sessionId: v.string(),
      platformMember: v.union(
        v.object({ role: v.union(v.literal("owner"), v.literal("support")) }),
        v.null(),
      ),
      support: v.union(supportSessionValidator, v.null()),
      activeOrganization: v.union(activeOrganizationValidator, v.null()),
      testOrganization: v.union(testOrganizationValidator, v.null()),
      organization: v.union(organizationShellValidator, v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || isApiKeyIdentity(identity)) return null;
    const session = await getUserSession(ctx, identity);
    if (!session || typeof identity.sessionId !== "string") return null;
    const { userId } = session;
    const adapter = getDatabaseAdapter(ctx);

    const [platformMemberRow, grant] = await Promise.all([
      ctx.db
        .query("platformMembers")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .unique(),
      getActiveSupportGrant(ctx, userId),
    ]);

    let support = null;
    let activeOrganization = null;
    let testOrganization = null;
    if (grant) {
      const organization = await requirePlatformOrganization(
        ctx,
        grant.organizationId,
      );
      support = {
        organizationId: organization.id,
        organizationName: organization.name,
        organizationSlug: organization.slug,
        organizationLogo: organization.logo ?? null,
        mode: grant.mode,
        expiresAt: grant.expiresAt,
      };
      activeOrganization = {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        logo: organization.logo ?? null,
      };
    } else if (session.activeOrganizationId) {
      const organizationId = session.activeOrganizationId;
      const [member, organization, test] = await Promise.all([
        adapter.findOne<{ id: string }>({
          model: "member",
          where: [
            { field: "organizationId", value: organizationId },
            { field: "userId", value: userId },
          ],
        }),
        adapter.findOne<{
          id: string;
          name: string;
          slug: string;
          logo?: string | null;
        }>({
          model: "organization",
          where: [{ field: "id", value: organizationId }],
        }),
        getTestOrganization(ctx, organizationId),
      ]);
      if (member && organization) {
        activeOrganization = {
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
          logo: organization.logo ?? null,
        };
      }
      // Read from the session so users can leave a test organization while it resets.
      if (!session.isKioskAccount) {
        if (test) {
          const source = await adapter.findOne<{ name: string }>({
            model: "organization",
            where: [{ field: "id", value: test.sourceOrganizationId }],
          });
          testOrganization = {
            kind: "test" as const,
            sourceOrganizationId: test.sourceOrganizationId,
            sourceName: source?.name ?? "",
          };
        } else if (member) {
          const available = await getTestOrganizationForSource(
            ctx,
            organizationId,
          );
          if (available?.status === "ready") {
            testOrganization = {
              kind: "source" as const,
              testOrganizationId: available.organizationId,
            };
          }
        }
      }
    }

    const base = {
      userId,
      sessionId: identity.sessionId,
      platformMember: platformMemberRow
        ? { role: platformMemberRow.role }
        : null,
      support,
      activeOrganization,
      testOrganization,
    };
    if (!activeOrganization) return { ...base, organization: null };

    // One shared authorization pass instead of one per shell query.
    const auth = await requireOrganization(ctx);
    const { organizationId } = auth;
    const countDisabled = auth.disabledFeatures.has("count");
    const [
      branding,
      runtimeContext,
      integrationState,
      unavailable,
      sidebarSettings,
      feedbackSettings,
      countSettings,
      timeZone,
    ] = await Promise.all([
      loadBranding(ctx, organizationId),
      getRuntimeContextFor(ctx, auth),
      getIntegrationState(ctx, organizationId),
      getUnavailableIntegrations(ctx, organizationId),
      ctx.db
        .query("sidebarSettings")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .unique(),
      ctx.db
        .query("feedbackSettings")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .unique(),
      countDisabled ? null : getCountConfiguration(ctx, organizationId),
      resolveTimeZone(ctx, organizationId),
    ]);

    return {
      ...base,
      organization: {
        branding,
        runtimeContext,
        integrations: { organizationId, ...integrationState, unavailable },
        sidebarOrder: normalizeSidebarOrder(sidebarSettings?.itemOrder),
        feedbackEnabled: feedbackSettings?.enabled ?? false,
        countLockEnabled: countSettings?.lockOtherFeaturesDuringCount ?? false,
        timeZone,
      },
    };
  },
});
