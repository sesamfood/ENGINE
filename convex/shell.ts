import { v } from "convex/values";
import { components } from "./_generated/api";
import { query } from "./_generated/server";
import { getRuntimeContextFor, runtimeContextValidator } from "./access";
import { integrationStateValidator } from "./integrations";
import {
  getIntegrationState,
  getUnavailableIntegrations,
} from "./integrations/state";
import {
  getActiveSupportGrant,
  getSessionMember,
  getSessionOrganization,
  isApiKeyIdentity,
} from "./lib/auth";
import { getCountConfiguration } from "./lib/countWindow";
import { getEmployeeForUser, isSignedInPerson, loadAvatar } from "./family/access";
import { avatarValidator } from "./family/schema";
import { isOutsideEngine } from "../lib/auth-permissions";
import {
  normalizeHiddenSidebarItems,
  normalizeSidebarOrder,
} from "../lib/sidebar-navigation";
import {
  getTestOrganization,
  getTestOrganizationForSource,
} from "./lib/testOrganizations";
import { resolveTimeZone } from "./lib/timeZone";
import { hiddenSidebarItemsValidator, sidebarOrderValidator } from "./navigation";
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
  hiddenSidebarItems: hiddenSidebarItemsValidator,
  feedbackEnabled: v.boolean(),
  countLockEnabled: v.boolean(),
  timeZone: v.string(),
  avatar: v.union(avatarValidator, v.null()),
  canEditAvatar: v.boolean(),
});

// Everything AppShell needs before it can render, in one subscription. It mirrors
// platform.members.me, platform.support.current, organization.getActive,
// testOrganizations.current, access.getRuntimeContext, integrations.getState,
// organization.getBranding, navigation.getSettings, feedback.isEnabled and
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
      // Replaced by otherSite. ENGINE builds from before SESAM HQ still read it.
      familyOnly: v.boolean(),
      // Where people without access to ENGINE belong.
      otherSite: v.union(v.literal("family"), v.literal("hq"), v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || isApiKeyIdentity(identity)) return null;
    const found = await getSessionMember(ctx, identity);
    if (!found || typeof identity.sessionId !== "string") return null;
    const { session, member } = found;
    const { userId } = session;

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
      const [organization, test] = await Promise.all([
        ctx.runQuery(components.betterAuth.lookup.organization, { organizationId }),
        getTestOrganization(ctx, organizationId),
      ]);
      if (member) activeOrganization = organization;
      // Read from the session so users can leave a test organization while it resets.
      if (!session.isKioskAccount) {
        if (test) {
          const source = await ctx.runQuery(
            components.betterAuth.lookup.organization,
            { organizationId: test.sourceOrganizationId },
          );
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
      familyOnly: false,
      otherSite: null,
    };
    if (!activeOrganization) return { ...base, organization: null };

    // One shared authorization pass instead of one per shell query.
    const auth = await getSessionOrganization(ctx, identity, found, grant);
    if (isOutsideEngine(auth.permissions)) {
      return {
        ...base,
        familyOnly: true,
        otherSite: auth.permissions.has("family.use") ? ("family" as const) : ("hq" as const),
        organization: null,
      };
    }
    const { organizationId } = auth;
    const isPerson = isSignedInPerson(auth);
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
      avatar,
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
      isPerson
        ? getEmployeeForUser(ctx, organizationId, userId).then((employee) =>
            loadAvatar(ctx, organizationId, userId, employee),
          )
        : null,
    ]);

    return {
      ...base,
      organization: {
        branding,
        runtimeContext,
        integrations: { organizationId, ...integrationState, unavailable },
        sidebarOrder: normalizeSidebarOrder(sidebarSettings?.itemOrder),
        hiddenSidebarItems: normalizeHiddenSidebarItems(
          sidebarSettings?.hiddenItems,
        ),
        feedbackEnabled: feedbackSettings?.enabled ?? false,
        countLockEnabled: countSettings?.lockOtherFeaturesDuringCount ?? false,
        timeZone,
        avatar,
        canEditAvatar: isPerson,
      },
    };
  },
});
