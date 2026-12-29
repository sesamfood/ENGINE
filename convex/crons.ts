import { registerWoltCrons } from "./integrations/wolt/crons";
import { registerOnlinePosCrons } from "./integrations/onlinepos/crons";
import { registerWorkfeedCrons } from "./integrations/workfeed/crons";
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

registerWorkfeedCrons(crons);
registerOnlinePosCrons(crons);
registerWoltCrons(crons);

// Forecasts hide after 26h without an update; check every 6h so day rollovers
// and transient failures recover promptly while dispatch/claim skip locations
// whose 17h weather cache and sales history are still fresh.
crons.interval("refresh weather and holiday forecasts", { hours: 6 }, internal.forecasts.dispatch, { cursor: null });

crons.interval(
  "flush dashboard summary updates",
  { minutes: 5 },
  internal.dashboardSummaries.flushSummaryDeltas,
  {},
);

// After the nightly Workfeed synchronization.
crons.cron("store daily cash forecasts", "30 4 * * *", internal.cashForecast.dispatchDaily, { cursor: null });

// Audit history follows the existing 400-day sales retention window.
crons.interval("prune audit log", { hours: 24 }, internal.audit.prune, {});

crons.interval(
  "prune REST API idempotency records",
  { hours: 1 },
  internal.apiIdempotency.prune,
  {},
);

crons.interval(
  "expire waste popularity stats",
  { hours: 1 },
  internal.waste.expireStaleStatsBatch,
  {},
);

crons.cron(
  "delete orphaned uploads",
  "11 2 * * 0",
  internal.storageCleanup.removeOrphans,
  { cursor: null },
);

crons.cron(
  "delete orphaned member location access",
  "41 2 * * 0",
  internal.access.purgeOrphanedMemberLocationAccess,
  { cursor: null },
);

crons.interval(
  "delete expired staff data",
  { hours: 24 },
  internal.family.lifecycle.applyRetention,
  { status: "ended", cursor: null },
);

export default crons;
