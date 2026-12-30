import type { Invitation } from "better-auth/plugins/organization";
import type { User } from "better-auth";
import { v, type Infer } from "convex/values";
import { getDatabaseAdapter } from "./auth";
import { components, internal } from "./_generated/api";
import { action } from "./_generated/server";
import { isInvitationKey } from "./lib/invitationKey";
import { STAFF_ROLE } from "./family/lifecycle";

const invitationLinkStatusValidator = v.union(
  v.object({
    status: v.literal("pending"),
    email: v.string(),
    hasAccount: v.boolean(),
    // Invites to SESAM FAMILY alone, without ENGINE.
    isFamily: v.boolean(),
    // Only for someone who opened the link in the e-mail.
    name: v.optional(v.string()),
    // Who the invitation is from. Only for invites to SESAM FAMILY.
    organization: v.optional(
      v.object({ name: v.string(), wideLogoUrl: v.union(v.string(), v.null()) }),
    ),
  }),
  v.object({ status: v.literal("expired"), isFamily: v.boolean() }),
  v.object({ status: v.literal("unavailable") }),
);

export const getLinkStatus = action({
  args: {
    invitationId: v.string(),
    key: v.optional(v.string()),
  },
  returns: invitationLinkStatusValidator,
  handler: async (ctx, args): Promise<Infer<typeof invitationLinkStatusValidator>> => {
    const adapter = getDatabaseAdapter(ctx);
    let invitation: Invitation | null;

    try {
      invitation = await adapter.findOne<Invitation>({
        model: "invitation",
        where: [{ field: "id", value: args.invitationId }],
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes("Unable to decode ID")
      ) {
        return { status: "unavailable" as const };
      }
      throw error;
    }

    if (!invitation || invitation.status !== "pending") {
      return { status: "unavailable" as const };
    }

    const isFamily = invitation.role === STAFF_ROLE;
    if (Number(invitation.expiresAt) < Date.now()) {
      return {
        status: "expired" as const,
        isFamily,
      };
    }

    // The invitation link proves the holder received mail at this address.
    const user = await adapter.findOne<User>({
      model: "user",
      where: [{ field: "email", value: invitation.email.toLowerCase() }],
    });

    const { organizationId } = invitation;
    const [organization, branding] = isFamily
      ? await Promise.all([
          ctx.runQuery(components.betterAuth.lookup.organization, { organizationId }),
          ctx.runQuery(internal.organization.getBrandingForEmail, { organizationId }),
        ])
      : [null, null];

    const name: string | null =
      isFamily && args.key && (await isInvitationKey(args.invitationId, args.key))
        ? await ctx.runQuery(internal.family.lifecycle.getInvitedName, {
            invitationId: args.invitationId,
          })
        : null;

    return {
      status: "pending" as const,
      email: invitation.email,
      hasAccount: user !== null,
      isFamily,
      ...(name ? { name } : {}),
      ...(organization
        ? {
            organization: {
              name: organization.name,
              wideLogoUrl: branding?.wideLogoUrl ?? null,
            },
          }
        : {}),
    };
  },
});
