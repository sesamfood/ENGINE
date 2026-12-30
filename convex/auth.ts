import { createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex } from "@convex-dev/better-auth/plugins";
import { requireActionCtx } from "@convex-dev/better-auth/utils";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { betterAuth, type BetterAuthOptions } from "better-auth/minimal";
import { apiKey } from "@better-auth/api-key";
import { oauthProvider } from "@better-auth/oauth-provider";
import { organization, type Invitation } from "better-auth/plugins/organization";
import { username } from "better-auth/plugins/username";
import {
  organizationAccessControl,
  organizationRoles,
} from "../lib/auth-permissions";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import authConfig from "./auth.config";
import authSchema from "./betterAuth/schema";
import { STAFF_ROLE } from "./family/lifecycle";
import { isInvitationKey } from "./lib/invitationKey";
import {
  type AuthEmailBranding,
  createPasswordResetEmail,
  createVerificationEmail,
} from "./lib/authEmail";
import {
  ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS,
  ORGANIZATION_MEMBERSHIP_LIMIT,
  hasAnotherAdminMember,
  sendOrganizationInvitationEmail,
} from "./lib/memberLifecycle";
import { sendResendEmail } from "./lib/resend";
import {
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  MCP_OAUTH_SCOPES,
} from "../lib/mcp/oauth";

const siteUrl = process.env.SITE_URL!;
const localLoopbackOrigin = siteUrl?.startsWith("http://localhost:")
  ? siteUrl.replace("localhost", "127.0.0.1")
  : null;
const configuredTrustedOrigins = (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const trustedOrigins = Array.from(
  new Set([
    siteUrl,
    ...(process.env.FAMILY_SITE_URL ? [process.env.FAMILY_SITE_URL] : []),
    ...(process.env.HQ_SITE_URL ? [process.env.HQ_SITE_URL] : []),
    ...(localLoopbackOrigin ? [localLoopbackOrigin] : []),
    ...configuredTrustedOrigins,
  ]),
);
/** Better Auth links to SITE_URL. Moves the link to the site that asked for it. */
function linkOnRequestingSite(link: string) {
  const url = new URL(link);
  const callback = url.searchParams.get("callbackURL");
  const origin = callback && URL.canParse(callback) ? new URL(callback).origin : null;
  if (!origin || !trustedOrigins.includes(origin)) return link;
  return `${origin}${url.pathname}${url.search}`;
}

type OrganizationMember = {
  id: string;
  organizationId: string;
  role: string;
  userId: string;
  kioskLocationId?: string | null;
};

export function getDatabaseAdapter(
  ctx: GenericCtx<DataModel>,
): ReturnType<ReturnType<typeof authComponent.adapter>> {
  return authComponent.adapter(ctx)(createAuthOptions(ctx));
}

async function requireAllowedOrganizationRole(
  ctx: GenericCtx<DataModel>,
  organizationId: string,
  role: string,
) {
  const allowed = await ctx.runQuery(internal.access.isRoleRegistered, {
    organizationId,
    role,
  });
  if (!allowed) {
    throw new APIError("BAD_REQUEST", {
      message: "Ugyldig organisationsrolle",
    });
  }
}

async function requireAnotherAdmin(
  ctx: GenericCtx<DataModel>,
  member: OrganizationMember,
  newRole: string,
) {
  if (member.role !== "admin" || newRole === "admin") return;
  if (
    !(await hasAnotherAdminMember(
      getDatabaseAdapter(ctx),
      member.organizationId,
      member.id,
    ))
  ) {
    throw new APIError("BAD_REQUEST", {
      message: "Den sidste bruger med rollen Administrator kan ikke skifte rolle",
    });
  }
}

/** Whether the signup comes from the link in an open SESAM FAMILY invitation to the address. */
async function isInvitedSignup(
  ctx: GenericCtx<DataModel>,
  email: string,
  invitationId: string | null | undefined,
  key: string | null | undefined,
) {
  if (!invitationId || !key || !(await isInvitationKey(invitationId, key))) return false;
  const invitation = await getDatabaseAdapter(ctx).findOne<Invitation>({
    model: "invitation",
    where: [{ field: "id", value: invitationId }],
  });
  return (
    invitation?.status === "pending" &&
    invitation.role === STAFF_ROLE &&
    Number(invitation.expiresAt) > Date.now() &&
    invitation.email.toLowerCase() === email.toLowerCase()
  );
}

async function requireActiveOrganization(
  ctx: GenericCtx<DataModel>,
  organizationId: string,
) {
  if (
    await ctx.runQuery(internal.access.isOrganizationSuspended, {
      organizationId,
    })
  ) {
    throw new APIError("FORBIDDEN", {
      message: "Organisationen er suspenderet",
    });
  }
}

async function isTestOrganization(
  ctx: GenericCtx<DataModel>,
  organizationId: string,
) {
  return await ctx.runQuery(internal.testOrganizations.isTestOrganization, {
    organizationId,
  });
}

async function requireNotTestOrganization(
  ctx: GenericCtx<DataModel>,
  organizationId: string,
) {
  if (await isTestOrganization(ctx, organizationId)) {
    throw new APIError("BAD_REQUEST", {
      message: "Brugere får adgang til testorganisationen via kildeorganisationen",
    });
  }
}

async function requireNoOrganizationMembership(
  ctx: GenericCtx<DataModel>,
  userId: string,
) {
  const memberships = await getDatabaseAdapter(ctx).findMany({
    model: "member",
    where: [{ field: "userId", value: userId }],
    limit: 1,
  });
  if (memberships.length) {
    throw new APIError("BAD_REQUEST", {
      message: "Din bruger kan kun tilhøre én organisation",
    });
  }
}

async function requireAccountCanBeDeleted(
  ctx: GenericCtx<DataModel>,
  userId: string,
) {
  const adapter = getDatabaseAdapter(ctx);
  const memberships = await adapter.findMany<OrganizationMember>({
    model: "member",
    where: [{ field: "userId", value: userId }],
    limit: 100,
  });

  for (const membership of memberships) {
    // Test organization access follows the source organization.
    if (await isTestOrganization(ctx, membership.organizationId)) continue;
    const otherAdmins = await adapter.findMany<OrganizationMember>({
      model: "member",
      where: [
        { field: "organizationId", value: membership.organizationId },
        { field: "role", value: "admin" },
      ],
      limit: 2,
    });
    if (!otherAdmins.some((member) => member.userId !== userId)) {
      throw new APIError("BAD_REQUEST", {
        message:
          "Giv en anden bruger rollen Administrator, før du sletter din konto",
      });
    }
  }
}

async function removeDeletedUserMemberships(
  ctx: GenericCtx<DataModel>,
  user: { id: string; email: string },
) {
  const adapter = getDatabaseAdapter(ctx);
  const memberships = await adapter.findMany<OrganizationMember>({
    model: "member",
    where: [{ field: "userId", value: user.id }],
    limit: 100,
  });
  const actionCtx = requireActionCtx(ctx);
  await Promise.all(
    memberships.map((membership) =>
      actionCtx.runMutation(internal.access.removeMemberLocationAccess, {
        organizationId: membership.organizationId,
        userId: membership.userId,
      }),
    ),
  );
  await adapter.deleteMany({
    model: "member",
    where: [{ field: "userId", value: user.id }],
  });
  await adapter.deleteMany({
    model: "invitation",
    where: [{ field: "inviterId", value: user.id }],
  });
  await adapter.deleteMany({
    model: "invitation",
    where: [{ field: "email", value: user.email }],
  });
}

async function sendEmail(
  ctx: GenericCtx<DataModel>,
  message: { to: string; subject: string; html: string; text: string },
) {
  requireActionCtx(ctx);
  await sendResendEmail(message);
}

async function getOrganizationEmailBranding(
  ctx: GenericCtx<DataModel>,
  organizationId: string,
) {
  const actionCtx = requireActionCtx(ctx);
  return await actionCtx.runQuery(
    internal.organization.getBrandingForEmail,
    { organizationId },
  );
}

async function getUserEmailBranding(
  ctx: GenericCtx<DataModel>,
  userId: string,
): Promise<AuthEmailBranding | null> {
  const memberships = await getDatabaseAdapter(ctx).findMany<OrganizationMember>(
    {
      model: "member",
      where: [{ field: "userId", value: userId }],
      limit: 1,
    },
  );
  const organizationId = memberships[0]?.organizationId;
  return organizationId
    ? await getOrganizationEmailBranding(ctx, organizationId)
    : null;
}

export const authComponent = createClient<DataModel, typeof authSchema>(
  components.betterAuth,
  {
    local: { schema: authSchema },
  },
);

export const createAuthOptions = (ctx: GenericCtx<DataModel>) =>
  ({
    baseURL: siteUrl,
    trustedOrigins,
    database: authComponent.adapter(ctx),
    advanced: {
      database: {
        generateId: false,
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 256,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      // Only actions can reach the Node runtime. Elsewhere Better Auth's default runs.
      ...("runAction" in ctx
        ? {
            password: {
              hash: (password: string): Promise<string> =>
                ctx.runAction(internal.passwords.hash, { password }),
              verify: (input: { hash: string; password: string }): Promise<boolean> =>
                ctx.runAction(internal.passwords.verify, input),
            },
          }
        : {}),
      onPasswordReset: async ({ user }) => {
        await requireActionCtx(ctx).runMutation(internal.mcpOAuth.revokeUserGrants, {
          userId: user.id,
        });
      },
      sendResetPassword: async ({ user, url }) => {
        const branding = await getUserEmailBranding(ctx, user.id);
        const email = createPasswordResetEmail(linkOnRequestingSite(url), branding);
        await sendEmail(ctx, {
          to: user.email,
          ...email,
        });
      },
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          await requireAccountCanBeDeleted(ctx, user.id);
        },
        afterDelete: async (user) => {
          await removeDeletedUserMemberships(ctx, user);
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      additionalFields: {
        isKioskAccount: {
          type: "boolean",
          required: false,
          input: false,
        },
        kioskModeEnabled: {
          type: "boolean",
          required: false,
          input: false,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, authCtx) => {
            if (
              authCtx?.path !== "/sign-up/email" ||
              !(await isInvitedSignup(
                ctx,
                user.email,
                authCtx.headers?.get("x-invitation-id"),
                authCtx.headers?.get("x-invitation-key"),
              ))
            ) {
              return;
            }
            return { data: { ...user, emailVerified: true } };
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const memberships = await getDatabaseAdapter(
              ctx,
            ).findMany<OrganizationMember>({
              model: "member",
              where: [{ field: "userId", value: session.userId }],
              limit: 1,
            });
            const membership = memberships[0];
            if (!membership?.kioskLocationId) return;
            return {
              data: {
                ...session,
                activeOrganizationId: membership.organizationId,
                isKioskAccount: true,
                kioskModeEnabled: true,
              },
            };
          },
        },
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }) => {
        // Invited staff are verified by the link in their invitation.
        if (user.emailVerified) return;
        const branding = await getUserEmailBranding(ctx, user.id);
        const email = createVerificationEmail(linkOnRequestingSite(url), branding);
        await sendEmail(ctx, {
          to: user.email,
          ...email,
        });
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/convex/token": false,
        "/get-session": false,
        "/organization/list": false,
        "/organization/get-full-organization": false,
        "/organization/get-active-member": false,
        "/organization/get-active-member-role": false,
      },
    },
    hooks: {
      before: createAuthMiddleware(async (authCtx) => {
        // A kiosk session must not hand an AI assistant the user's access.
        if (authCtx.path?.startsWith("/oauth2/")) {
          const session = await getSessionFromCtx(authCtx).catch(() => null);
          if (session?.session.isKioskAccount || session?.session.kioskModeEnabled) {
            throw new APIError("FORBIDDEN", {
              message: "AI-assistenter kan ikke forbindes fra kiosktilstand",
            });
          }
        }
        // A kiosk account is shared, so only its managers may change it.
        if (
          authCtx.path === "/update-user" ||
          authCtx.path === "/change-password"
        ) {
          const session = await getSessionFromCtx(authCtx).catch(() => null);
          if (session?.session.isKioskAccount) {
            throw new APIError("FORBIDDEN", {
              message: "Kiosk-konti kan ikke ændres her",
            });
          }
        }
        // access.ts coordinates role writes across the app and Better Auth.
        if (
          authCtx.path === "/organization/create-role" ||
          authCtx.path === "/organization/update-role" ||
          authCtx.path === "/organization/delete-role"
        ) {
          throw new APIError("FORBIDDEN", {
            message: "Administrér roller via Administration",
          });
        }
        const roleManagementPaths = new Set([
          "/organization/invite-member",
          "/organization/add-member",
          "/organization/update-member-role",
        ]);
        const memberApiPaths = new Set([
          "/organization/list-members",
          "/organization/list-invitations",
          "/organization/invite-member",
          "/organization/add-member",
          "/organization/update-member-role",
          "/organization/remove-member",
          "/organization/cancel-invitation",
        ]);
        const apiKeyManagementPaths = new Set([
          "/api-key/create",
          "/api-key/get",
          "/api-key/update",
          "/api-key/delete",
          "/api-key/list",
        ]);
        if (
          !authCtx.path ||
          (!memberApiPaths.has(authCtx.path) &&
            !apiKeyManagementPaths.has(authCtx.path) &&
            authCtx.path !== "/organization/update")
        ) {
          return;
        }
        const session = await getSessionFromCtx(authCtx).catch(() => null);
        if (!session) return;
        if (session.session.kioskModeEnabled) {
          throw new APIError("FORBIDDEN", {
            message: "Du har ikke adgang til at administrere brugere",
          });
        }
        const input = (authCtx.body ?? authCtx.query) as
          | { organizationId?: string }
          | undefined;
        const organizationId =
          input?.organizationId ?? session.session.activeOrganizationId;
        if (!organizationId) {
          throw new APIError("FORBIDDEN", {
            message: "Ingen aktiv organisation",
          });
        }
        await requireActiveOrganization(ctx, organizationId);
        const roleContext = await ctx.runQuery(
          internal.access.getMemberPermissionContext,
          { organizationId, userId: session.user.id },
        );
        const needsRoleManagement = roleManagementPaths.has(authCtx.path);
        const requiredPermissions =
          authCtx.path === "/organization/update"
            ? ["organization.settings"]
            : apiKeyManagementPaths.has(authCtx.path)
              ? ["apiKeys.manage"]
              : needsRoleManagement
                ? ["members.manage", "roles.manage"]
                : ["members.manage"];
        if (
          requiredPermissions.some(
            (permission) => !roleContext.permissions.includes(permission),
          )
        ) {
          throw new APIError("FORBIDDEN", {
            message:
              authCtx.path === "/organization/update"
                ? "Du har ikke adgang til at administrere organisationen"
                : apiKeyManagementPaths.has(authCtx.path)
                  ? "Du har ikke adgang til at administrere API-nøgler"
                  : needsRoleManagement
                    ? "Du har ikke adgang til at administrere roller"
                    : "Du har ikke adgang til at administrere brugere",
          });
        }
      }),
      after: createAuthMiddleware(async (authCtx) => {
        // A changed password ends approved MCP connections, like a reset does.
        if (authCtx.path === "/change-password") {
          const session = await getSessionFromCtx(authCtx).catch(() => null);
          if (session) {
            await requireActionCtx(ctx).runMutation(internal.mcpOAuth.revokeUserGrants, {
              userId: session.user.id,
            });
          }
          return;
        }
        if (authCtx.path === "/organization/get-full-organization") {
          const organization: unknown = authCtx.context.returned;
          if (
            !organization ||
            typeof organization !== "object" ||
            !("id" in organization) ||
            typeof organization.id !== "string"
          ) {
            return;
          }
          const session = await getSessionFromCtx(authCtx);
          if (!session) throw new APIError("UNAUTHORIZED");
          const roleContext = await ctx.runQuery(
            internal.access.getMemberPermissionContext,
            { organizationId: organization.id, userId: session.user.id },
          );
          const suspended = await ctx.runQuery(
            internal.access.isOrganizationSuspended,
            { organizationId: organization.id },
          );
          if (
            suspended ||
            session.session.kioskModeEnabled ||
            !roleContext.permissions.includes("members.manage")
          ) {
            return authCtx.json({ ...organization, members: [], invitations: [] });
          }
          return;
        }
        if (authCtx.path !== "/organization/leave") return;
        const member = authCtx.context.returned as
          | { organizationId?: unknown; userId?: unknown }
          | undefined;
        if (
          typeof member?.organizationId !== "string" ||
          typeof member.userId !== "string"
        ) {
          return;
        }
        await requireActionCtx(ctx).runMutation(
          internal.access.removeMemberLocationAccess,
          {
            organizationId: member.organizationId,
            userId: member.userId,
          },
        );
      }),
    },
    plugins: [
      username(),
      organization({
        ac: organizationAccessControl,
        roles: organizationRoles,
        dynamicAccessControl: { enabled: true },
        creatorRole: "admin",
        organizationLimit: 1,
        membershipLimit: ORGANIZATION_MEMBERSHIP_LIMIT,
        invitationExpiresIn: ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS,
        cancelPendingInvitationsOnReInvite: true,
        requireEmailVerificationOnInvitation: true,
        schema: {
          member: {
            additionalFields: {
              kioskLocationId: {
                type: "string",
                required: false,
                input: false,
              },
            },
          },
        },
        organizationHooks: {
          beforeCreateOrganization: async ({ user }) => {
            if (process.env.ALLOW_SELF_SERVE_ORGANIZATIONS === "false") {
              throw new APIError("FORBIDDEN", {
                message: "Organisationer oprettes kun via invitation",
              });
            }
            await requireNoOrganizationMembership(ctx, user.id);
          },
          beforeAddMember: async ({ member }) => {
            await requireNotTestOrganization(ctx, member.organizationId);
            await requireAllowedOrganizationRole(
              ctx,
              member.organizationId,
              member.role,
            );
            await requireNoOrganizationMembership(ctx, member.userId);
          },
          beforeUpdateMemberRole: async ({ member, newRole }) => {
            await requireAllowedOrganizationRole(
              ctx,
              member.organizationId,
              newRole,
            );
            await requireAnotherAdmin(ctx, member, newRole);
          },
          beforeCreateInvitation: async ({ invitation }) => {
            await requireNotTestOrganization(ctx, invitation.organizationId);
            await requireAllowedOrganizationRole(
              ctx,
              invitation.organizationId,
              invitation.role,
            );
          },
          beforeAcceptInvitation: async ({ user, invitation }) => {
            await requireActiveOrganization(ctx, invitation.organizationId);
            await requireNoOrganizationMembership(ctx, user.id);
          },
          afterAcceptInvitation: async ({ invitation, member, user }) => {
            await requireActionCtx(ctx).runMutation(
              internal.family.lifecycle.acceptInvitation,
              {
                invitationId: invitation.id,
                userId: member.userId,
                accountName: user.name,
                accountCreatedAt: new Date(user.createdAt).getTime(),
              },
            );
          },
          afterRemoveMember: async ({ member }) => {
            await requireActionCtx(ctx).runMutation(
              internal.access.removeMemberLocationAccess,
              {
                organizationId: member.organizationId,
                userId: member.userId,
              },
            );
          },
        },
        sendInvitationEmail: async (data) => {
          await sendOrganizationInvitationEmail(ctx, {
            invitationId: data.id,
            email: data.email,
            organizationId: data.organization.id,
            organizationName: data.organization.name,
            inviterName: data.inviter.user.name,
          });
        },
      }),
      apiKey({
        configId: "rest-api-v1",
        references: "organization",
        defaultPrefix: "eng_",
        defaultKeyLength: 64,
        requireName: true,
        minimumNameLength: 1,
        maximumNameLength: 100,
        enableMetadata: false,
        enableSessionForAPIKeys: false,
        startingCharactersConfig: {
          shouldStore: true,
          charactersLength: 12,
        },
        keyExpiration: {
          defaultExpiresIn: 90 * 24 * 60 * 60,
          minExpiresIn: 1,
          maxExpiresIn: 365,
        },
        rateLimit: {
          enabled: true,
          timeWindow: 60_000,
          maxRequests: 120,
        },
      }),
      // OAuth login for MCP clients. Tokens are opaque and verified in mcpOAuth.ts.
      oauthProvider({
        loginPage: "/login",
        consentPage: "/oauth/consent",
        scopes: [...MCP_OAUTH_SCOPES],
        validAudiences: [`${(siteUrl ?? "").replace(/\/$/, "")}/api/mcp`],
        grantTypes: ["authorization_code", "refresh_token"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        disableJwtPlugin: true,
        // Binds the consent and its tokens to the user's organization.
        postLogin: {
          page: "/oauth/consent",
          shouldRedirect: () => false,
          consentReferenceId: async ({ user }): Promise<string> => {
            const organizationId: string | null = await requireActionCtx(ctx).runQuery(
              internal.mcpOAuth.consentOrganizationId,
              { userId: user.id },
            );
            if (!organizationId) {
              throw new APIError("FORBIDDEN", {
                message: "Din bruger skal tilhøre en organisation for at forbinde en AI-assistent",
              });
            }
            return organizationId;
          },
        },
        prefix: {
          opaqueAccessToken: MCP_OAUTH_ACCESS_TOKEN_PREFIX,
          refreshToken: "mcp_rt_",
        },
      }),
      convex({ authConfig }),
    ],
  }) satisfies BetterAuthOptions;

export const createAuth = (ctx: GenericCtx<DataModel>) =>
  betterAuth(createAuthOptions(ctx));

export const { getAuthUser } = authComponent.clientApi();
