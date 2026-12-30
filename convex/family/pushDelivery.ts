"use node";

import { v } from "convex/values";
import { sendNotification, WebPushError } from "web-push";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";

const TTL_SECONDS = 3 * 24 * 60 * 60;

export const send = internalAction({
  args: {
    payload: v.string(),
    devices: v.array(v.object({ endpoint: v.string(), p256dh: v.string(), auth: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const publicKey = process.env.FAMILY_PUSH_PUBLIC_KEY;
    const privateKey = process.env.FAMILY_PUSH_PRIVATE_KEY;
    if (!publicKey || !privateKey) {
      console.error("FAMILY_PUSH_PUBLIC_KEY and FAMILY_PUSH_PRIVATE_KEY must be set");
      return null;
    }
    const site = process.env.FAMILY_SITE_URL ?? process.env.SITE_URL ?? "";
    // Push services want to know who sends. They refuse a local address.
    const subject = site.startsWith("https://") ? site : "mailto:noreply@example.com";
    const expired: string[] = [];
    const failures: Record<string, number> = {};
    await Promise.all(
      args.devices.map(async ({ endpoint, p256dh, auth }) => {
        try {
          await sendNotification({ endpoint, keys: { p256dh, auth } }, args.payload, {
            vapidDetails: { subject, publicKey, privateKey },
            TTL: TTL_SECONDS,
            urgency: "high",
            timeout: 15_000,
          });
        } catch (error) {
          const status = error instanceof WebPushError ? error.statusCode : null;
          if (status === 404 || status === 410) expired.push(endpoint);
          // The error itself holds the device's secret address.
          else failures[status ?? "network"] = (failures[status ?? "network"] ?? 0) + 1;
        }
      }),
    );
    if (Object.keys(failures).length) {
      console.error("Some notifications were not delivered, by status", failures);
    }
    if (expired.length) {
      await ctx.runMutation(internal.family.push.removeExpired, { endpoints: expired });
    }
    return null;
  },
});
