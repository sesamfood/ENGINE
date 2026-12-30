import { defineApp } from "convex/server";
import { v } from "convex/values";
import migrations from "@convex-dev/migrations/convex.config.js";
import presence from "@convex-dev/presence/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import betterAuth from "./betterAuth/convex.config";

const app = defineApp({
  env: {
    BETTER_AUTH_SECRET: v.optional(v.string()),
    GOOGLE_PLACES_API_KEY: v.optional(v.string()),
    OPENWEATHER_API_KEY: v.optional(v.string()),
    NOMINATIM_URL: v.optional(v.string()),
    SITE_URL: v.optional(v.string()),
    // The address of SESAM FAMILY, used in its e-mails and allowed to sign in.
    FAMILY_SITE_URL: v.optional(v.string()),
    // The address of SESAM HQ, allowed to sign in.
    HQ_SITE_URL: v.optional(v.string()),
    FORECAST_DISPATCH_DISABLED: v.optional(v.string()),
    // Set to "1" on preview deployments to let kiosks simulate closing time.
    KIOSK_DAY_SIMULATION: v.optional(v.string()),
    // Encrypts staff data in SESAM FAMILY. Losing or changing it makes stored data unreadable.
    FAMILY_DATA_KEY: v.optional(v.string()),
    // The VAPID key pair for push notifications from SESAM FAMILY. Changing it means everyone
    // has to turn notifications on again.
    FAMILY_PUSH_PUBLIC_KEY: v.optional(v.string()),
    FAMILY_PUSH_PRIVATE_KEY: v.optional(v.string()),
  },
});

app.use(betterAuth);
app.use(migrations);
app.use(presence);
app.use(rateLimiter);

export default app;
