import type { GenericCtx } from "@convex-dev/better-auth";
import { requireActionCtx } from "@convex-dev/better-auth/utils";
import { internal } from "../_generated/api";
import type { DataModel } from "../_generated/dataModel";
import { createInvitationEmail } from "./authEmail";
import { sendResendEmail } from "./resend";

export const ORGANIZATION_MEMBERSHIP_LIMIT = 500;
export const ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 7;

type AdapterLike = {
  findMany: <T>(args: {
    model: string;
    where?: Array<{ field: string; value: string }>;
    limit?: number;
  }) => Promise<T[]>;
};

export async function hasAnotherAdminMember(
  adapter: AdapterLike,
  organizationId: string,
  excludeMemberId: string,
): Promise<boolean> {
  const admins = await adapter.findMany<{ id: string }>({
    model: "member",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "role", value: "admin" },
    ],
    limit: 2,
  });
  return admins.some((admin) => admin.id !== excludeMemberId);
}

export async function sendOrganizationInvitationEmail(
  ctx: GenericCtx<DataModel>,
  args: {
    invitationId: string;
    email: string;
    organizationId: string;
    organizationName: string;
    inviterName: string;
  },
) {
  const actionCtx = requireActionCtx(ctx);
  const siteUrl = process.env.SITE_URL!;
  const invitationUrl = `${siteUrl}/invitation/${args.invitationId}`;
  const branding = await actionCtx.runQuery(
    internal.organization.getBrandingForEmail,
    { organizationId: args.organizationId },
  );
  const email = createInvitationEmail(
    args.inviterName,
    args.organizationName,
    args.invitationId,
    invitationUrl,
    branding,
  );
  await sendResendEmail({
    to: args.email,
    ...email,
  });
}
