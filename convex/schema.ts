import { woltTables } from "./integrations/wolt/schema";
import { economicTables } from "./integrations/economic/schema";
import { onlineposTables } from "./integrations/onlinepos/schema";
import { workfeedTables } from "./integrations/workfeed/schema";
import { gssupplyTables } from "./integrations/gssupply/schema";
import { abcateringTables } from "./integrations/abcatering/schema";
import { familyTables } from "./family/schema";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { expiryValidator } from "./lib/expiry";
import { allergenValidator } from "./lib/allergens";
import { foodSafetyPageValidator } from "./lib/foodSafetySettings";
import { dateLabelSelectionFields } from "./lib/dateLabelSettings";
import { storedFeatureIdValidator, unavailableDisplayValidator } from "./lib/features";
import { expenseCategoryOptionValidator, expenseFields } from "./lib/expenseValidators";
import {
  forecastProfileValidator,
  locationForecastValidator,
} from "./lib/forecastValidators";
import {
  openingHoursModeValidator,
  weeklyOpeningHoursValidator,
} from "./lib/openingHours";
import {
  cashReportSalesValidator,
  cashReportValuesValidator,
  storedKioskDayTaskValidator,
} from "./lib/kioskDayValidators";
import { countScheduleValidator } from "./lib/countSettings";

import {
  foodSafetyControlTypeValidator,
  foodSafetyFieldValidator,
  foodSafetyNoteValidator,
  foodSafetyProductTemperatureValidator,
  foodSafetyScheduleValidator,
  foodSafetyValueValidator,
} from "./lib/foodSafetyValidators";
import { organizationThemeValidator } from "./lib/organizationTheme";
import { organizationSignatureValidator } from "./lib/organizationSignature";

import {
  customMetricSpecValidator,
  dashboardSummarySourceValidator,
  locationTargetKindValidator,
  metricIdValidator,
  targetPeriodValidator,
  rangeValidator,
  comparisonPeriodValidator,
  kioskDashboardValidator,
  scopeValidator,
  widgetValidator,
} from "./lib/dashboardValidators";
import { countSalesSourceValidator } from "./lib/salesSources";
import { cashForecastSettingsValidator, cashForecastSnapshotFields } from "./lib/cashForecastValidators";
import { paymentTypeTotalsValidator } from "./lib/salesRollup";

const integrationIdValidator = v.union(
  v.literal("workfeed"),
  v.literal("onlinepos"),
  v.literal("economic"),
  v.literal("wolt"),
  v.literal("gssupply"),
  v.literal("abcatering"),
);

export default defineSchema({
  ...workfeedTables,
  ...onlineposTables,
  ...economicTables,
  ...woltTables,
  ...gssupplyTables,
  ...abcateringTables,
  ...familyTables,

  cashForecastSettings: defineTable(cashForecastSettingsValidator.extend({
    organizationId: v.string(),
    updatedAt: v.number(),
  })).index("by_organizationId", ["organizationId"]),

  // One forecast per day, kept for comparison with what happened.
  cashForecastSnapshots: defineTable(cashForecastSnapshotFields)
    .index("by_organizationId_and_date", ["organizationId", "date"]),

  integrationSecrets: defineTable({
    organizationId: v.string(),
    key: v.string(),
  }).index("by_organizationId", ["organizationId"]),

  expenseSettings: defineTable({
    organizationId: v.string(),
    categories: v.optional(v.array(expenseCategoryOptionValidator)),
    to: v.array(v.string()),
    cc: v.array(v.string()),
    bcc: v.array(v.string()),
    // Legacy e-conomic export settings. Drop after clearing them from existing rows.
    economicMappings: v.optional(v.array(v.any())),
  }).index("by_organizationId", ["organizationId"]),

  expenses: defineTable(expenseFields)
    .index("by_organizationId_and_requestId", ["organizationId", "requestId"])
    .index("by_organizationId_and_locationId_and_date", ["organizationId", "locationId", "date"])
    .index("by_attachment_storageId", ["attachment.storageId"]),

  platformMembers: defineTable({
    userId: v.string(),
    role: v.union(v.literal("owner"), v.literal("support")),
    createdAt: v.number(),
  }).index("by_userId", ["userId"]),

  organizationEntitlements: defineTable({
    organizationId: v.string(),
    status: v.union(v.literal("active"), v.literal("suspended")),
    // Legacy free-text plan name, replaced by planId.
    plan: v.optional(v.string()),
    // A plan replaces features and integrations below while assigned.
    planId: v.optional(v.id("plans")),
    // Purchased add-ons; only those offered by the assigned plan apply.
    addOnIds: v.optional(v.array(v.id("addOns"))),
    features: v.array(storedFeatureIdValidator),
    integrations: v.array(integrationIdValidator),
    // Missing means the platform default in platformSettings applies.
    unavailableDisplay: v.optional(unavailableDisplayValidator),
    // Grants every feature and integration, including new ones, regardless of plan.
    fullAccess: v.optional(v.boolean()),
    updatedAt: v.number(),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_planId", ["planId"]),

  plans: defineTable({
    name: v.string(),
    features: v.array(storedFeatureIdValidator),
    integrations: v.array(integrationIdValidator),
    // Add-ons organizations on the plan can buy.
    addOnIds: v.optional(v.array(v.id("addOns"))),
    // Deprecated plans stay on their organizations but cannot be assigned again.
    deprecated: v.boolean(),
    createdAt: v.number(),
  }),

  addOns: defineTable({
    name: v.string(),
    features: v.array(storedFeatureIdValidator),
    integrations: v.array(integrationIdValidator),
    // Deprecated add-ons stay where they are but cannot be added again.
    deprecated: v.boolean(),
    createdAt: v.number(),
  }),

  // Single row with platform-wide defaults.
  platformSettings: defineTable({
    unavailableDisplay: unavailableDisplayValidator,
  }),

  platformAuditLog: defineTable({
    actorUserId: v.string(),
    actorName: v.string(),
    organizationId: v.optional(v.string()),
    action: v.string(),
    summary: v.string(),
    reason: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_organizationId_and_at", ["organizationId", "at"]),

  // A test organization is a copy of its source organization. Status "ready" is the only
  // state where users can open it; runId identifies the copy or delete job that owns it.
  testOrganizations: defineTable({
    organizationId: v.string(),
    sourceOrganizationId: v.string(),
    status: v.union(v.literal("copying"), v.literal("ready"), v.literal("deleting")),
    runId: v.number(),
    copiedAt: v.optional(v.number()),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_sourceOrganizationId", ["sourceOrganizationId"]),

  // Maps each copied source document or file to its copy in the test organization.
  testOrganizationCopies: defineTable({
    organizationId: v.string(),
    table: v.string(),
    sourceId: v.string(),
    // Missing until the file has been copied.
    targetId: v.optional(v.string()),
  })
    .index("by_organizationId_and_sourceId", ["organizationId", "sourceId"])
    .index("by_organizationId_and_table_and_targetId", [
      "organizationId",
      "table",
      "targetId",
    ]),

  supportGrants: defineTable({
    organizationId: v.string(),
    platformUserId: v.string(),
    platformUserName: v.string(),
    reason: v.string(),
    mode: v.union(v.literal("view"), v.literal("full")),
    permissions: v.array(v.string()),
    startedAt: v.number(),
    // Ending a grant also moves expiresAt to the end time, so active grants are one index range.
    expiresAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_platformUserId_and_expiresAt", ["platformUserId", "expiresAt"])
    .index("by_organizationId_and_startedAt", ["organizationId", "startedAt"]),

  featureSettings: defineTable({
    organizationId: v.string(),
    disabledFeatures: v.array(storedFeatureIdValidator),
  }).index("by_organizationId", ["organizationId"]),

  addressSearchCache: defineTable({
    organizationId: v.string(),
    query: v.string(),
    results: v.array(forecastProfileValidator),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_query", ["organizationId", "query"])
    .index("by_organizationId_and_updatedAt", ["organizationId", "updatedAt"]),

  locationForecasts: defineTable(locationForecastValidator).index(
    "by_organizationId_and_locationId", ["organizationId", "locationId"],
  ),
  // Week-long copy so dashboard loads do not pay for Place Details reads. Outside Google's caching terms; accepted risk.
  googlePlaceRatings: defineTable({
    organizationId: v.string(),
    placeId: v.string(),
    rating: v.union(v.number(), v.null()),
    attributions: v.array(v.object({ provider: v.string(), providerUri: v.optional(v.string()) })),
    fetchedAt: v.number(),
  }).index("by_organizationId_and_placeId", ["organizationId", "placeId"]),
  rolePermissions: defineTable({
    organizationId: v.string(),
    role: v.string(),
    permissions: v.array(v.string()),
    updatedAt: v.number(),
  }).index("by_organizationId_and_role", ["organizationId", "role"]),

  roles: defineTable({
    organizationId: v.string(),
    key: v.string(),
    name: v.string(),
    isSystem: v.boolean(),
    granularity: v.optional(
      v.union(
        v.literal("detail"),
        v.literal("aggregate"),
        v.literal("anonymous"),
      ),
    ),
    updatedAt: v.number(),
  }).index("by_organizationId_and_key", ["organizationId", "key"]),

  memberLocationAccess: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    scope: v.union(
      v.literal("all"),
      v.literal("selected"),
      v.literal("operator"),
    ),
    locationIds: v.array(v.id("locations")),
    operatorId: v.optional(v.id("operators")),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_userId", ["organizationId", "userId"])
    .index("by_organizationId", ["organizationId"]),

  auditLog: defineTable({
    organizationId: v.string(),
    locationId: v.optional(v.id("locations")),
    actorKind: v.optional(
      v.union(v.literal("user"), v.literal("apiKey"), v.literal("support")),
    ),
    actorUserId: v.optional(v.string()),
    actorApiKeyId: v.optional(v.string()),
    actorName: v.string(),
    action: v.string(),
    entityTable: v.string(),
    entityId: v.string(),
    summary: v.string(),
    reason: v.optional(v.string()),
    requestId: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_organizationId_and_at", ["organizationId", "at"])
    .index("by_organizationId_and_entityTable_and_entityId", [
      "organizationId",
      "entityTable",
      "entityId",
    ]),

  apiKeyPolicies: defineTable({
    apiKeyId: v.string(),
    organizationId: v.string(),
    name: v.string(),
    prefix: v.string(),
    start: v.string(),
    role: v.string(),
    permissions: v.array(v.string()),
    locationPolicy: v.union(
      v.object({ kind: v.literal("all") }),
      v.object({
        kind: v.literal("selected"),
        locationIds: v.array(v.id("locations")),
      }),
      v.object({
        kind: v.literal("operator"),
        operatorId: v.id("operators"),
      }),
    ),
    status: v.union(v.literal("active"), v.literal("revoked")),
    createdByUserId: v.string(),
    createdByName: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    revision: v.number(),
  })
    .index("by_apiKeyId", ["apiKeyId"])
    .index("by_organizationId_and_createdAt", [
      "organizationId",
      "createdAt",
    ])
    .index("by_organizationId_and_status", ["organizationId", "status"])
    .index("by_organizationId_and_status_and_expiresAt", [
      "organizationId",
      "status",
      "expiresAt",
    ])
    .index("by_organizationId_and_role", ["organizationId", "role"]),

  // Kept off apiKeyPolicies, which every API request reads.
  apiKeyUsage: defineTable({
    apiKeyId: v.string(),
    organizationId: v.string(),
    lastUsedAt: v.number(),
  })
    .index("by_apiKeyId", ["apiKeyId"])
    .index("by_organizationId", ["organizationId"]),

  apiRequestIdempotency: defineTable({
    organizationId: v.string(),
    apiKeyId: v.string(),
    operationId: v.string(),
    key: v.string(),
    requestHash: v.string(),
    responseStatus: v.number(),
    responseJson: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_scope", [
      "organizationId",
      "apiKeyId",
      "operationId",
      "key",
    ])
    .index("by_expiresAt", ["expiresAt"]),

  storageOwners: defineTable({
    organizationId: v.string(),
    storageId: v.id("_storage"),
  }).index("by_storageId", ["storageId"]),

  // A screen plays its playlist at a secret link, opened by the screen's player.
  screens: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    name: v.string(),
    // Turned clockwise by 0, 90, 180 or 270 degrees.
    orientation: v.union(
      v.literal("landscape"),
      v.literal("portrait"),
      v.literal("landscape-flipped"),
      v.literal("portrait-flipped"),
    ),
    // Shown on the screen while an administrator picks an orientation; cleared when it expires.
    orientationGuide: v.optional(
      v.object({
        orientation: v.union(
          v.literal("landscape"),
          v.literal("portrait"),
          v.literal("landscape-flipped"),
          v.literal("portrait-flipped"),
        ),
        expiresAt: v.number(),
      }),
    ),
    // The output the prebuilt player switches to. Default 1080p.
    resolution: v.optional(v.union(v.literal("720p"), v.literal("1080p"), v.literal("2160p"))),
    token: v.string(),
    // The link before the last change keeps working until it expires.
    previousToken: v.optional(v.string()),
    previousTokenExpiresAt: v.optional(v.number()),
    playlist: v.array(
      v.object({
        mediaId: v.id("screenMedia"),
        // Overrides the image's own duration on this screen.
        seconds: v.optional(v.number()),
        // How the media is scaled when its shape differs from the screen's. Default contain.
        fit: v.optional(v.union(v.literal("contain"), v.literal("cover"), v.literal("fill"))),
      }),
    ),
    updatedAt: v.number(),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_token", ["token"])
    .index("by_previousToken", ["previousToken"])
    .index("by_organizationId_and_locationId", ["organizationId", "locationId"]),

  // Kept apart from screens, so a heartbeat does not rerun every query that reads the screen.
  screenHeartbeats: defineTable({
    organizationId: v.string(),
    screenId: v.id("screens"),
    lastSeenAt: v.number(),
  })
    .index("by_screenId", ["screenId"])
    .index("by_organizationId", ["organizationId"]),

  // What each screen plays, updated every minute, and with every slide while someone watches.
  screenPlaying: defineTable({
    organizationId: v.string(),
    screenId: v.id("screens"),
    mediaId: v.id("screenMedia"),
  })
    .index("by_screenId", ["screenId"])
    .index("by_organizationId", ["organizationId"]),

  // Exists while someone has the screens page open: players then report every slide.
  screenWatches: defineTable({
    organizationId: v.string(),
    expiresAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  // A box without a link shows a code; an administrator enters it to attach the box to a screen.
  screenPairings: defineTable({
    code: v.string(),
    // The box's secret for reading the result.
    deviceKey: v.string(),
    screenId: v.optional(v.id("screens")),
    expiresAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_deviceKey", ["deviceKey"]),

  // A box with its own key on disk. It keeps one code, which attaches it while it
  // is free, and it follows its screen without the browser remembering anything.
  screenDevices: defineTable({
    deviceKey: v.string(),
    code: v.string(),
    organizationId: v.optional(v.string()),
    screenId: v.optional(v.id("screens")),
    // The connected screen as the box last read it over HDMI.
    display: v.optional(v.object({ name: v.string(), modes: v.array(v.string()) })),
    seenAt: v.number(),
  })
    .index("by_deviceKey", ["deviceKey"])
    .index("by_code", ["code"])
    .index("by_screenId", ["screenId"])
    .index("by_organizationId", ["organizationId"]),

  screenMedia: defineTable({
    organizationId: v.string(),
    storageId: v.id("_storage"),
    kind: v.union(v.literal("image"), v.literal("video")),
    name: v.string(),
    // How long an image shows. Videos play to the end.
    seconds: v.number(),
    createdAt: v.number(),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_storageId", ["storageId"]),

  storageCleanupState: defineTable({
    checkedThroughCreationTime: v.number(),
    updatedAt: v.number(),
  }),

  storageCleanupCandidates: defineTable({
    storageId: v.id("_storage"),
    queuedAt: v.number(),
  })
    .index("by_storageId", ["storageId"])
    .index("by_queuedAt", ["queuedAt"]),

  // What a user adds to their e-mail signature. It goes out with every e-mail they send, so it
  // is not encrypted like the staff file in SESAM FAMILY.
  emailSignatures: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    title: v.string(),
    phone: v.string(),
  }).index("by_organizationId_and_userId", ["organizationId", "userId"]),

  organizationAssets: defineTable({
    organizationId: v.string(),
    logoStorageId: v.optional(v.id("_storage")),
    wideLogoStorageId: v.optional(v.id("_storage")),
    theme: v.optional(organizationThemeValidator),
    signature: v.optional(organizationSignatureValidator),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_logoStorageId", ["logoStorageId"])
    .index("by_wideLogoStorageId", ["wideLogoStorageId"]),

  integrationSettings: defineTable({
    organizationId: v.string(),
    integration: integrationIdValidator,
    enabled: v.boolean(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_integration", ["organizationId", "integration"]),

  organizationSyncActivity: defineTable({
    organizationId: v.string(),
    lastRequestedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  salesStockApplications: defineTable({
    organizationId: v.string(),
    integrationId: v.optional(v.id("onlinePosIntegrations")),
    mappingRevision: v.optional(v.number()),
    locationId: v.id("locations"),
    source: v.literal("onlinePos"),
    connectionId: v.id("onlinePosLocationIntegrations"),
    externalId: v.string(),
    dayStart: v.number(),
    orderNumber: v.number(),
    department: v.string(),
    fingerprint: v.string(),
    activationAt: v.number(),
    unmappedQuantity: v.number(),
    wasteRegistrationIds: v.optional(v.array(v.id("wasteRegistrations"))),
    entries: v.array(v.object({
      isRefund: v.optional(v.boolean()),
      refundToWaste: v.optional(v.boolean()),
      externalId: v.string(),
      occurredAt: v.number(),
      productId: v.id("products"),
      unitId: v.id("units"),
      quantity: v.number(),
      eligible: v.boolean(),
    })),
    applied: v.array(v.object({
      productId: v.id("products"),
      unitId: v.id("units"),
      quantity: v.number(),
      countedAt: v.union(v.number(), v.null()),
    })),
    // Sales written to stockMovements, so a re-application can replace them.
    stockLog: v.optional(v.array(v.object({
      productId: v.id("products"),
      unitId: v.id("units"),
      at: v.number(),
      quantity: v.number(),
    }))),
  })
    .index("by_organizationId_and_locationId_and_externalId", ["organizationId", "locationId", "externalId"])
    .index("by_organizationId_and_locationId_and_dayStart", ["organizationId", "locationId", "dayStart"])
    .index("by_dayStart", ["dayStart"]),

  invoices: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    locationName: v.string(),
    title: v.string(),
    soldAt: v.number(),
    // Minor units in currency.
    price: v.optional(v.number()),
    currency: v.optional(v.string()),
    comment: v.optional(v.string()),
    receiptStorageId: v.optional(v.id("_storage")),
    registeredBy: v.string(),
    registeredByName: v.string(),
    itemCount: v.number(),
    clientRequestId: v.string(),
    requestPayload: v.string(),
  })
    .index("by_organizationId_and_soldAt", ["organizationId", "soldAt"])
    .index("by_organizationId_and_locationId_and_soldAt", [
      "organizationId", "locationId", "soldAt",
    ])
    .index("by_organizationId_and_registeredBy_and_clientRequestId", [
      "organizationId", "registeredBy", "clientRequestId",
    ])
    .index("by_receiptStorageId", ["receiptStorageId"]),

  invoiceItems: defineTable({
    organizationId: v.string(),
    invoiceId: v.id("invoices"),
    productId: v.id("products"),
    productName: v.string(),
    unitId: v.id("units"),
    unitName: v.string(),
    quantity: v.number(),
    menuId: v.optional(v.id("onlinePosMenus")),
    menuName: v.optional(v.string()),
    menuInstanceId: v.optional(v.string()),
    menuGroupId: v.optional(v.string()),
    menuGroupTitle: v.optional(v.string()),
    menuQuantity: v.optional(v.number()),
  }).index("by_organizationId_and_invoiceId", ["organizationId", "invoiceId"]),

  salesOrders: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    occurredAt: v.number(),
    dayStart: v.number(),
    orderNumber: v.number(),
    // Money is stored as integer minor units (øre); readers divide by 100.
    revenue: v.number(),
    itemCount: v.number(),
    paymentType: v.string(),
    department: v.string(),
    source: v.string(),
    // Legacy: derived from locationId/dayStart/orderNumber/department. No longer written.
    externalId: v.optional(v.string()),
    externalClerkId: v.optional(v.string()),
    updatedAt: v.number(),
    stockRevision: v.optional(v.number()),
  })
    .index("by_organizationId_and_locationId_and_stockRevision", [
      "organizationId",
      "locationId",
      "stockRevision",
    ])
    .index("by_organizationId_and_locationId_and_occurredAt", [
      "organizationId",
      "locationId",
      "occurredAt",
    ])
    .index("by_organizationId_and_occurredAt", ["organizationId", "occurredAt"])
    .index("by_org_location_day_order_department", [
      "organizationId",
      "locationId",
      "dayStart",
      "orderNumber",
      "department",
    ])
    .index("by_occurredAt", ["occurredAt"]),

  salesLines: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    orderId: v.id("salesOrders"),
    occurredAt: v.number(),
    externalProductId: v.string(),
    productName: v.string(),
    quantity: v.number(),
    unitPrice: v.number(),
    revenue: v.number(),
    // v1 stores unitPrice per unit and revenue as the full provider line total.
    pricingVersion: v.optional(v.literal(1)),
    source: v.string(),
    externalId: v.string(),
    externalClerkId: v.optional(v.string()),
    clerkName: v.optional(v.string()),
  })
    .index("by_organizationId_and_orderId", ["organizationId", "orderId"])
    .index("by_organizationId_and_source_and_externalId", [
      "organizationId",
      "source",
      "externalId",
    ])
    .index("by_organizationId_and_locationId_and_occurredAt", [
      "organizationId",
      "locationId",
      "occurredAt",
    ]),

  salesDaily: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    dayStart: v.number(),
    date: v.string(),
    revenue: v.number(),
    orderCount: v.number(),
    itemCount: v.number(),
    // Totals per POS payment type. Absent until backfilled from retained orders.
    paymentTypes: v.optional(v.array(paymentTypeTotalsValidator)),
    updatedAt: v.number(),
    financial: v.optional(v.object({
      netRevenue: v.number(),
      transactionCount: v.number(),
      currency: v.string(),
      timeZone: v.string(),
      syncedAt: v.number(),
      sourceKey: v.string(),
      version: v.literal(1),
    })),
  }).index("by_organizationId_and_locationId_and_dayStart", [
    "organizationId",
    "locationId",
    "dayStart",
  ]),

  // Per-product daily rollup of salesLines, maintained by the sales sync
  // alongside salesDaily. Forecasts read this instead of scanning raw lines.
  salesProductDaily: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    dayStart: v.number(),
    date: v.string(),
    source: v.string(),
    externalProductId: v.string(),
    quantity: v.number(),
    revenue: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_locationId_and_dayStart", [
      "organizationId",
      "locationId",
      "dayStart",
    ])
    .index(
      "by_org_location_dayStart_source_externalProductId",
      [
        "organizationId",
        "locationId",
        "dayStart",
        "source",
        "externalProductId",
      ],
    )
    .index("by_dayStart", ["dayStart"]),

  feedbackSettings: defineTable({
    organizationId: v.string(),
    enabled: v.boolean(),
    destination: v.union(
      v.literal("linear"),
      v.literal("notion"),
      v.literal("email"),
    ),
    email: v.optional(v.string()),
    linearApiKey: v.optional(v.string()),
    linearTeamId: v.optional(v.string()),
    linearTeamName: v.optional(v.string()),
    notionToken: v.optional(v.string()),
    notionDatabaseId: v.optional(v.string()),
    notionDatabaseName: v.optional(v.string()),
    notionProjectProperty: v.optional(v.string()),
    notionProjectName: v.optional(v.string()),
    notionProjectPageId: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  feedbackSubmissions: defineTable({
    organizationId: v.string(),
    organizationName: v.string(),
    userId: v.string(),
    userName: v.string(),
    userEmail: v.optional(v.string()),
    area: v.string(),
    type: v.union(v.literal("bug"), v.literal("feature")),
    // Optional so submissions from before titles existed still validate.
    title: v.optional(v.string()),
    description: v.optional(v.string()),
    screenshotStorageId: v.optional(v.id("_storage")),
    sessionReplayUrl: v.optional(v.string()),
    destination: v.union(
      v.literal("linear"),
      v.literal("notion"),
      v.literal("email"),
    ),
    status: v.union(
      v.literal("pending"),
      v.literal("sent"),
      v.literal("failed"),
    ),
    reference: v.optional(v.string()),
    failureMessage: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_organizationId_and_createdAt", ["organizationId", "createdAt"])
    .index("by_screenshotStorageId", ["screenshotStorageId"]),

  monthlyKpiBudgets: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    month: v.string(),
    currency: v.string(),
    sales: v.union(v.number(), v.null()),
    transactions: v.union(v.number(), v.null()),
    labour: v.union(v.number(), v.null()),
    cogs: v.optional(v.union(v.number(), v.null())),
    waste: v.optional(v.union(v.number(), v.null())),
    rent: v.optional(v.union(v.number(), v.null())),
    utilities: v.optional(v.union(v.number(), v.null())),
    other: v.optional(v.union(v.number(), v.null())),
    guestScore: v.optional(v.union(v.number(), v.null())),
    // Legacy e-conomic budget sources. Drop after clearing them from existing rows.
    economicBudgetCategories: v.optional(v.array(v.string())),
    sourceNote: v.optional(v.string()),
    revision: v.number(),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_organizationId_and_locationId_and_month_and_revision", [
    "organizationId", "locationId", "month", "revision",
  ]),

  locationTargets: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    metricId: metricIdValidator,
    kind: locationTargetKindValidator,
    /** A percentage for lastYear and previousPeriod, otherwise the metric's own unit. */
    value: v.number(),
    period: targetPeriodValidator,
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_organizationId_and_locationId_and_metricId", ["organizationId", "locationId", "metricId"]),

  /** One generated target dashboard per location, kept in sync with its location targets. */
  locationTargetDashboards: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    widgets: v.array(widgetValidator),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_organizationId_and_locationId", ["organizationId", "locationId"]),

  managerSettings: defineTable({
    organizationId: v.string(),
    /** Metrics managers can set targets for. No row means every targetable metric. */
    targetMetricIds: v.array(metricIdValidator),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_organizationId", ["organizationId"]),

  monthlyKpiActuals: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    month: v.string(),
    currency: v.string(),
    cogs: v.union(v.number(), v.null()),
    waste: v.union(v.number(), v.null()),
    sourceNote: v.string(),
    revision: v.number(),
    approvedAt: v.number(),
    approvedBy: v.string(),
  }).index("by_organizationId_and_locationId_and_month_and_revision", [
    "organizationId", "locationId", "month", "revision",
  ]),

  organizationScheduleSettings: defineTable({
    organizationId: v.string(),
    timeZone: v.string(),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  employees: defineTable({
    organizationId: v.string(),
    managedLocally: v.optional(v.boolean()),
    firstName: v.string(),
    lastName: v.string(),
    displayName: v.string(),
    normalizedName: v.string(),
    imageUrl: v.union(v.string(), v.null()),
    // Role names from the scheduling provider, unless set in the app.
    roleNames: v.optional(v.array(v.string())),
    roleNamesManaged: v.optional(v.boolean()),
    active: v.boolean(),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_normalizedName", [
      "organizationId",
      "normalizedName",
    ])
    .index("by_organizationId_and_active_and_normalizedName", [
      "organizationId",
      "active",
      "normalizedName",
    ])
    .searchIndex("search_displayName", {
      searchField: "displayName",
      filterFields: ["organizationId", "active"],
    }),

  employeeLocationAssignments: defineTable({
    organizationId: v.string(),
    employeeId: v.id("employees"),
    locationId: v.id("locations"),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_employeeId", ["organizationId", "employeeId"])
    .index("by_organizationId_and_locationId_and_employeeId", [
      "organizationId",
      "locationId",
      "employeeId",
    ]),

  scheduledShifts: defineTable({
    organizationId: v.string(),
    employeeId: v.id("employees"),
    locationId: v.id("locations"),
    startsAt: v.number(),
    endsAt: v.number(),
    roleName: v.union(v.string(), v.null()),
    // Optional for rows created before dashboard summary aggregation.
    dashboardSummaryTimeZone: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_startsAt", ["organizationId", "startsAt"])
    .index("by_organizationId_and_locationId_and_startsAt", [
      "organizationId",
      "locationId",
      "startsAt",
    ])
    .index("by_organizationId_and_employeeId_and_startsAt", [
      "organizationId",
      "employeeId",
      "startsAt",
    ]),

  staffFoodSettings: defineTable({
    organizationId: v.string(),
    afterShiftMinutes: v.number(),
    wholeDay: v.optional(v.boolean()),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  staffFoodRuleTiers: defineTable({
    organizationId: v.string(),
    minimumShiftMinutes: v.number(),
    // Shift role names this tier is limited to. Missing or empty means all roles.
    roleNames: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  }).index("by_organizationId_and_minimumShiftMinutes", [
    "organizationId",
    "minimumShiftMinutes",
  ]),

  staffFoodRuleAllowances: defineTable({
    organizationId: v.string(),
    tierId: v.id("staffFoodRuleTiers"),
    categoryId: v.id("categories"),
    categoryIds: v.optional(v.array(v.id("categories"))),
    amount: v.number(),
    // Primary category ids of other groups in the same tier this group's picks can be spent on.
    swapCategoryIds: v.optional(v.array(v.id("categories"))),
  })
    .index("by_organizationId_and_tierId", ["organizationId", "tierId"])
    .index("by_organizationId_and_tierId_and_categoryId", [
      "organizationId",
      "tierId",
      "categoryId",
    ])
    .index("by_organizationId_and_categoryId", [
      "organizationId",
      "categoryId",
    ]),

  staffFoodRuleProducts: defineTable({
    organizationId: v.string(),
    allowanceId: v.id("staffFoodRuleAllowances"),
    productId: v.id("products"),
  })
    .index("by_organizationId_and_allowanceId", [
      "organizationId",
      "allowanceId",
    ])
    .index("by_organizationId_and_allowanceId_and_productId", [
      "organizationId",
      "allowanceId",
      "productId",
    ])
    .index("by_organizationId_and_productId", ["organizationId", "productId"]),

  staffFoodSessions: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    employeeId: v.id("employees"),
    source: v.union(v.literal("scheduled"), v.literal("manual")),
    scheduledShiftId: v.optional(v.id("scheduledShifts")),
    roleName: v.optional(v.string()),
    workDate: v.string(),
    startsAt: v.optional(v.number()),
    endsAt: v.optional(v.number()),
    durationMinutes: v.number(),
    createdAt: v.number(),
    createdBy: v.string(),
  })
    .index("by_organizationId_and_scheduledShiftId", [
      "organizationId",
      "scheduledShiftId",
    ])
    .index("by_org_location_employee_date_source", [
      "organizationId",
      "locationId",
      "employeeId",
      "workDate",
      "source",
    ]),

  staffFoodRegistrations: defineTable({
    organizationId: v.string(),
    checkoutId: v.string(),
    sessionId: v.id("staffFoodSessions"),
    locationId: v.id("locations"),
    locationName: v.string(),
    employeeId: v.id("employees"),
    employeeName: v.string(),
    sessionSource: v.union(v.literal("scheduled"), v.literal("manual")),
    workDate: v.string(),
    shiftDurationMinutes: v.number(),
    tierMinimumShiftMinutes: v.number(),
    categoryAllowance: v.number(),
    categoryId: v.id("categories"),
    categoryName: v.string(),
    productId: v.id("products"),
    productName: v.string(),
    quantity: v.number(),
    defaultUnitId: v.id("units"),
    defaultUnitName: v.string(),
    defaultQuantity: v.number(),
    removals: v.optional(
      v.array(v.object({ productId: v.id("products"), name: v.string() })),
    ),
    additions: v.optional(
      v.array(v.object({ productId: v.id("products"), name: v.string() })),
    ),
    // Default-unit stock deducted. Missing on older rows, which deducted defaultQuantity of productId.
    stockEntries: v.optional(
      v.array(v.object({ productId: v.id("products"), quantity: v.number() })),
    ),
    registeredAt: v.number(),
    registeredBy: v.string(),
    registeredByName: v.string(),
    status: v.union(v.literal("active"), v.literal("voided")),
    voidedAt: v.optional(v.number()),
    voidedBy: v.optional(v.string()),
    voidedByName: v.optional(v.string()),
    // Optional for rows created before dashboard summary aggregation.
    dashboardSummaryTimeZone: v.optional(v.string()),
  })
    .index("by_organizationId_and_checkoutId", ["organizationId", "checkoutId"])
    .index("by_organizationId_and_sessionId_and_registeredAt", [
      "organizationId",
      "sessionId",
      "registeredAt",
    ])
    .index("by_organizationId_and_sessionId_and_status_and_categoryId", [
      "organizationId",
      "sessionId",
      "status",
      "categoryId",
    ])
    .index("by_organizationId_and_registeredAt", [
      "organizationId",
      "registeredAt",
    ])
    .index("by_organizationId_and_locationId_and_registeredAt", [
      "organizationId",
      "locationId",
      "registeredAt",
    ])
    .index("by_organizationId_and_employeeId_and_registeredAt", [
      "organizationId",
      "employeeId",
      "registeredAt",
    ]),

  categories: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    parentCategoryId: v.optional(v.id("categories")),
  })
    .index("by_organizationId_and_normalizedName", [
      "organizationId",
      "normalizedName",
    ])
    .index("by_organizationId_and_parentCategoryId", [
      "organizationId",
      "parentCategoryId",
    ]),

  units: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    // Shown instead of name for any quantity other than exactly 1.
    pluralName: v.optional(v.string()),
    // Set on built-in standard units, e.g. "dry:g". See lib/unit-system.ts.
    systemKey: v.optional(v.string()),
  }).index("by_organizationId_and_normalizedName", [
    "organizationId",
    "normalizedName",
  ]),

  markets: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    currency: v.optional(v.string()),
    timeZone: v.optional(v.string()),
  }).index("by_organizationId_and_normalizedName", [
    "organizationId",
    "normalizedName",
  ]),

  legalEntities: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    registrationNumber: v.optional(v.string()),
  }).index("by_organizationId_and_normalizedName", [
    "organizationId",
    "normalizedName",
  ]),

  operators: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    legalEntityId: v.optional(v.id("legalEntities")),
    contactEmail: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("inactive")),
  })
    .index("by_organizationId_and_normalizedName", [
      "organizationId",
      "normalizedName",
    ])
    .index("by_organizationId_and_status", ["organizationId", "status"])
    .index("by_organizationId_and_legalEntityId", [
      "organizationId",
      "legalEntityId",
    ]),

  products: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    categoryId: v.id("categories"),
    // Absent on products created before standard units; see unit migration.
    productType: v.optional(
      v.union(v.literal("dry"), v.literal("wet"), v.literal("piece")),
    ),
    defaultUnitId: v.id("units"),
    // Amount the ingredient list produces; absent means one default unit.
    recipeYield: v.optional(
      v.object({ quantity: v.number(), unitId: v.id("units") }),
    ),
    imageStorageId: v.optional(v.id("_storage")),
    maxTemperatureCelsius: v.optional(v.number()),
    // Prepplan: hours of preparation before the Produkt is ready, and how it is made.
    prepLeadTimeHours: v.optional(v.number()),
    // From before productPrepSteps. Shown as the only step until steps are saved.
    prepMethod: v.optional(v.string()),
    // Percent of the ordered amount lost when prepping, e.g. peel and trim.
    prepCutoffPercent: v.optional(v.number()),
    // Unit the Prepplan shows totals in; absent means the largest unit it fills.
    prepDisplayUnitId: v.optional(v.id("units")),
    expiry: v.optional(expiryValidator),
    // Including VAT, in integer minor units.
    salesPrice: v.optional(v.number()),
    // Cost price per default unit, excluding VAT, in integer minor units.
    costPrice: v.optional(v.number()),
    // Own allergens; ingredients add theirs when read.
    allergens: v.optional(v.array(allergenValidator)),
    status: v.union(v.literal("active"), v.literal("archived")),
    createdBy: v.string(),
    updatedAt: v.number(),
    archivedAt: v.optional(v.number()),
  })
    .index("by_imageStorageId", ["imageStorageId"])
    .index("by_organizationId_and_normalizedName", [
      "organizationId",
      "normalizedName",
    ])
    .index("by_organizationId_and_categoryId", ["organizationId", "categoryId"])
    .index("by_organizationId_and_productType", [
      "organizationId",
      "productType",
    ])
    .index("by_organizationId_and_status_and_normalizedName", [
      "organizationId",
      "status",
      "normalizedName",
    ])
    .index("by_organizationId_and_status", ["organizationId", "status"])
    .index("by_organizationId_and_status_and_updatedAt", [
      "organizationId",
      "status",
      "updatedAt",
    ])
    .index("by_organizationId_and_status_and_categoryId_and_normalizedName", [
      "organizationId",
      "status",
      "categoryId",
      "normalizedName",
    ])
    .searchIndex("search_name", {
      searchField: "name",
      filterFields: ["organizationId", "status", "categoryId"],
    }),

  // How a Produkt is made, in creation order. See convex/lib/prepSteps.ts.
  productPrepSteps: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    description: v.string(),
    // Minutes for a whole batch (the recipe yield).
    minutes: v.optional(v.number()),
    videoStorageId: v.optional(v.id("_storage")),
  })
    .index("by_organizationId_and_productId", ["organizationId", "productId"])
    .index("by_videoStorageId", ["videoStorageId"]),

  catalogSettings: defineTable({
    organizationId: v.string(),
    packagingEnabled: v.boolean(),
    unitSystem: v.optional(
      v.object({
        mode: v.union(
          v.literal("metric"),
          v.literal("imperial"),
          v.literal("custom"),
        ),
        drySystem: v.union(v.literal("metric"), v.literal("imperial")),
        wetSystem: v.union(v.literal("metric"), v.literal("imperial")),
      }),
    ),
    disabledProductTypes: v.optional(
      v.array(v.union(v.literal("dry"), v.literal("wet"), v.literal("piece"))),
    ),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  productCategories: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    categoryId: v.id("categories"),
  })
    .index("by_organizationId_and_productId", [
      "organizationId",
      "productId",
    ])
    .index("by_organizationId_and_categoryId", [
      "organizationId",
      "categoryId",
    ]),

  productUnits: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    unitId: v.id("units"),
    factorToDefault: v.number(),
    // Legacy packaging weight in this unit; moved to containers by migration.
    packagingWeight: v.optional(v.number()),
    // Set when the unit is a container, e.g. one bucket.
    containerId: v.optional(v.id("containers")),
  })
    .index("by_organizationId_and_productId", ["organizationId", "productId"])
    .index("by_organizationId_and_productId_and_unitId", [
      "organizationId",
      "productId",
      "unitId",
    ])
    .index("by_organizationId_and_unitId", ["organizationId", "unitId"]),

  containers: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    imageStorageId: v.optional(v.id("_storage")),
    // Empty weight in grams, subtracted from a weighed Count.
    weightGrams: v.number(),
    capacityMilliliters: v.optional(v.number()),
    status: v.union(v.literal("active"), v.literal("archived")),
    createdBy: v.string(),
    updatedAt: v.number(),
  })
    .index("by_imageStorageId", ["imageStorageId"])
    .index("by_organizationId_and_normalizedName", [
      "organizationId",
      "normalizedName",
    ]),

  productIngredients: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    ingredientProductId: v.id("products"),
    quantity: v.number(),
    unitId: v.id("units"),
    removable: v.optional(v.boolean()),
    // Packaging rows are consumed like ingredients but listed separately.
    packaging: v.optional(v.boolean()),
    // "online" limits the row to Wolt orders, "store" to all other orders; absent means all orders.
    salesChannel: v.optional(v.union(v.literal("online"), v.literal("store"))),
    onlinePosRemovalProductId: v.optional(v.number()),
    onlinePosRemovalMappings: v.optional(
      v.array(
        v.object({
          integrationId: v.id("onlinePosIntegrations"),
          onlinePosProductId: v.number(),
        }),
      ),
    ),
    // Bind provider ids to the connection that validated them.
    onlinePosRemovalIntegrationId: v.optional(v.id("onlinePosIntegrations")),
    onlinePosRemovalCompanyId: v.optional(v.number()),
  })
    .index("by_organizationId_and_productId", ["organizationId", "productId"])
    .index("by_organizationId_and_productId_and_ingredientProductId", [
      "organizationId",
      "productId",
      "ingredientProductId",
    ])
    .index("by_organizationId_and_ingredientProductId", [
      "organizationId",
      "ingredientProductId",
    ])
    .index("by_organizationId_and_ingredientProductId_and_unitId", [
      "organizationId",
      "ingredientProductId",
      "unitId",
    ]),

  productIngredientAdditions: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    ingredientProductId: v.id("products"),
    quantity: v.optional(v.number()),
    unitId: v.optional(v.id("units")),
    onlinePosAdditionProductId: v.optional(v.number()),
    onlinePosAdditionMappings: v.optional(
      v.array(
        v.object({
          integrationId: v.id("onlinePosIntegrations"),
          onlinePosProductId: v.number(),
        }),
      ),
    ),
    // Bind provider ids to the connection that validated them.
    onlinePosAdditionIntegrationId: v.optional(v.id("onlinePosIntegrations")),
    onlinePosAdditionCompanyId: v.optional(v.number()),
  })
    .index("by_organizationId_and_ingredientProductId_and_unitId", [
      "organizationId",
      "ingredientProductId",
      "unitId",
    ])
    .index("by_organizationId_and_productId", ["organizationId", "productId"])
    .index("by_organizationId_and_productId_and_ingredientProductId", [
      "organizationId",
      "productId",
      "ingredientProductId",
    ])
    .index("by_organizationId_and_ingredientProductId", [
      "organizationId",
      "ingredientProductId",
    ]),

  // Sold products the missing-ingredients banner should skip.
  missingIngredientIgnores: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
  }).index("by_organizationId_and_productId", ["organizationId", "productId"]),

  // Standard amount for an addable ingredient; product additions without an amount use it.
  ingredientAdditionDefaults: defineTable({
    organizationId: v.string(),
    ingredientProductId: v.id("products"),
    quantity: v.number(),
    unitId: v.id("units"),
    updatedAt: v.number(),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_ingredientProductId", [
      "organizationId",
      "ingredientProductId",
    ]),

  locations: defineTable({
    organizationId: v.string(),
    googlePlaceId: v.optional(v.string()),
    googlePlaceVerifiedAt: v.optional(v.number()),
    name: v.string(),
    normalizedName: v.string(),
    countProductOrder: v.optional(v.array(v.id("products"))),
    // Missing food safety kontroller due on or before this date are hidden from the backlog.
    foodSafetyBacklogClearedThrough: v.optional(v.string()),
    openingHoursMode: v.optional(openingHoursModeValidator),
    weeklyOpeningHours: v.optional(v.array(weeklyOpeningHoursValidator)),
    marketId: v.optional(v.id("markets")),
    legalEntityId: v.optional(v.id("legalEntities")),
    operatorId: v.optional(v.id("operators")),
    ownershipType: v.optional(
      v.union(
        v.literal("owned"),
        v.literal("franchise"),
        v.literal("jointVenture"),
        v.literal("license"),
      ),
    ),
    conceptVersion: v.optional(v.string()),
    openedAt: v.optional(v.number()),
    currency: v.optional(v.string()),
    timeZone: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("planned"),
        v.literal("open"),
        v.literal("temporarilyClosed"),
        v.literal("closed"),
      ),
    ),
    hiddenFromDashboards: v.optional(v.boolean()),
  })
    .index("by_organizationId_and_normalizedName", [
      "organizationId",
      "normalizedName",
    ])
    .index("by_organizationId_and_status", ["organizationId", "status"])
    .index("by_organizationId_and_operatorId", ["organizationId", "operatorId"])
    .index("by_organizationId_and_legalEntityId", [
      "organizationId",
      "legalEntityId",
    ])
    .index("by_organizationId_and_marketId", ["organizationId", "marketId"]),

  locationProducts: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    productId: v.id("products"),
  })
    .index("by_organizationId_and_locationId_and_productId", [
      "organizationId",
      "locationId",
      "productId",
    ])
    .index("by_organizationId_and_productId", [
      "organizationId",
      "productId",
    ]),

  // Produkter left out when a location uses all active Produkter.
  locationUnusedProducts: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    productId: v.id("products"),
  })
    .index("by_organizationId_and_locationId_and_productId", [
      "organizationId",
      "locationId",
      "productId",
    ])
    .index("by_organizationId_and_productId", [
      "organizationId",
      "productId",
    ]),

  // Rows without locationId apply to every location in the organization.
  countExcludedProducts: defineTable({
    organizationId: v.string(),
    locationId: v.optional(v.id("locations")),
    productId: v.id("products"),
  })
    .index("by_organizationId_and_locationId_and_productId", [
      "organizationId",
      "locationId",
      "productId",
    ])
    .index("by_organizationId_and_productId", [
      "organizationId",
      "productId",
    ]),

  countAreas: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    name: v.string(),
    normalizedName: v.string(),
  }).index("by_organizationId_and_locationId_and_normalizedName", [
    "organizationId",
    "locationId",
    "normalizedName",
  ]),

  countAreaProducts: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    countAreaId: v.id("countAreas"),
    productId: v.id("products"),
    position: v.number(),
  })
    .index("by_organizationId_and_countAreaId_and_position", [
      "organizationId",
      "countAreaId",
      "position",
    ])
    .index("by_organizationId_and_countAreaId_and_productId", [
      "organizationId",
      "countAreaId",
      "productId",
    ])
    .index("by_organizationId_and_locationId", [
      "organizationId",
      "locationId",
    ])
    .index("by_organizationId_and_productId", [
      "organizationId",
      "productId",
    ]),

  locationSpecialOpeningHours: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    date: v.string(),
    closed: v.boolean(),
    openMinuteOfDay: v.number(),
    closeMinuteOfDay: v.number(),
  }).index("by_organizationId_and_locationId_and_date", [
    "organizationId",
    "locationId",
    "date",
  ]),

  transfers: defineTable({
    organizationId: v.string(),
    fromLocationId: v.id("locations"),
    toLocationId: v.id("locations"),
    responsibleUserId: v.string(),
    responsibleName: v.string(),
    comment: v.optional(v.string()),
    transferredAt: v.number(),
    createdBy: v.string(),
    stockApplied: v.optional(v.boolean()),
    receiptStatus: v.optional(
      v.union(v.literal("pending"), v.literal("registered")),
    ),
    receiptRegisteredAt: v.optional(v.number()),
    receiptRegisteredBy: v.optional(v.string()),
    receiptRegisteredByName: v.optional(v.string()),
    receiptComment: v.optional(v.string()),
    deliveryNoteStorageId: v.optional(v.id("_storage")),
    // Optional for rows created before dashboard summary aggregation.
    itemCount: v.optional(v.number()),
    totalQuantity: v.optional(v.number()),
    hasTemperatureDeviation: v.optional(v.boolean()),
    dashboardSummaryTimeZone: v.optional(v.string()),
    // Set when the Transfer fulfils an internal order.
    orderId: v.optional(v.id("orders")),
    // Whether the sent quantities differ from the order. Missing without an
    // order, and on transfers from before quantities were compared.
    sentQuantityChanged: v.optional(v.boolean()),
    // Whether the received quantities differ from the sent ones.
    receivedQuantityChanged: v.optional(v.boolean()),
  })
    .index("by_organizationId_and_transferredAt", [
      "organizationId",
      "transferredAt",
    ])
    .index("by_organizationId_and_fromLocationId", [
      "organizationId",
      "fromLocationId",
    ])
    .index("by_organizationId_and_fromLocationId_and_transferredAt", [
      "organizationId",
      "fromLocationId",
      "transferredAt",
    ])
    .index("by_organizationId_and_toLocationId", [
      "organizationId",
      "toLocationId",
    ])
    .index("by_organizationId_and_toLocationId_and_transferredAt", [
      "organizationId",
      "toLocationId",
      "transferredAt",
    ])
    .index("by_organizationId_and_receiptStatus_and_transferredAt", [
      "organizationId",
      "receiptStatus",
      "transferredAt",
    ])
    .index(
      "by_organizationId_toLocationId_receiptStatus_transferredAt",
      [
        "organizationId",
        "toLocationId",
        "receiptStatus",
        "transferredAt",
      ],
    )
    .index("by_deliveryNoteStorageId", ["deliveryNoteStorageId"]),

  transferItems: defineTable({
    organizationId: v.string(),
    transferId: v.id("transfers"),
    productId: v.id("products"),
    productName: v.string(),
    unitId: v.id("units"),
    unitName: v.string(),
    quantity: v.number(),
    factorToDefault: v.optional(v.number()),
    temperatureCelsius: v.optional(v.number()),
    maxTemperatureCelsius: v.optional(v.number()),
    receivedQuantity: v.optional(v.number()),
    receivedUnitId: v.optional(v.id("units")),
    receivedUnitName: v.optional(v.string()),
    receivedFactorToDefault: v.optional(v.number()),
    receivedTemperatureCelsius: v.optional(v.number()),
    // What the internal order asked for, in unitId. Zero for a Produkt that wasn't ordered.
    orderedQuantity: v.optional(v.number()),
    // The receiver added the Produkt; the sender never registered it.
    addedAtReceipt: v.optional(v.boolean()),
  }).index("by_organizationId_and_transferId", [
    "organizationId",
    "transferId",
  ]),

  manualGoodsReceipts: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    locationName: v.string(),
    receivedAt: v.number(),
    registeredAt: v.number(),
    registeredBy: v.string(),
    registeredByName: v.string(),
    comment: v.optional(v.string()),
    deliveryNoteStorageId: v.optional(v.id("_storage")),
    itemCount: v.number(),
    orderId: v.optional(v.id("orders")),
    // Whether the received quantities differ from the order's.
    quantityChanged: v.optional(v.boolean()),
  })
    .index("by_organizationId_and_locationId_and_receivedAt", [
      "organizationId",
      "locationId",
      "receivedAt",
    ])
    .index("by_deliveryNoteStorageId", ["deliveryNoteStorageId"]),

  manualGoodsReceiptItems: defineTable({
    organizationId: v.string(),
    manualGoodsReceiptId: v.id("manualGoodsReceipts"),
    productId: v.id("products"),
    productName: v.string(),
    unitId: v.id("units"),
    unitName: v.string(),
    quantity: v.number(),
    factorToDefault: v.number(),
    defaultQuantity: v.number(),
    orderedQuantity: v.optional(v.number()),
  }).index("by_organizationId_and_manualGoodsReceiptId", [
    "organizationId",
    "manualGoodsReceiptId",
  ]),

  // One row per received Transfer or manual goods receipt. Receipts registered
  // before approval existed have no row and never need one.
  receiptApprovals: defineTable({
    organizationId: v.string(),
    // The receiving location.
    locationId: v.id("locations"),
    // Exactly one of these is set.
    transferId: v.optional(v.id("transfers")),
    manualGoodsReceiptId: v.optional(v.id("manualGoodsReceipts")),
    receivedAt: v.number(),
    status: v.union(v.literal("pending"), v.literal("approved")),
    approvedAt: v.optional(v.number()),
    approvedBy: v.optional(v.string()),
    approvedByName: v.optional(v.string()),
  })
    .index("by_organizationId_and_status_and_locationId_and_receivedAt", [
      "organizationId",
      "status",
      "locationId",
      "receivedAt",
    ])
    .index("by_organizationId_and_locationId_and_receivedAt", [
      "organizationId",
      "locationId",
      "receivedAt",
    ])
    .index("by_transferId", ["transferId"])
    .index("by_manualGoodsReceiptId", ["manualGoodsReceiptId"]),

  dateLabelSettings: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    ...dateLabelSelectionFields,
    includeTime: v.optional(v.boolean()),
    updatedAt: v.number(),
  }).index("by_organizationId_and_locationId", ["organizationId", "locationId"]),

  orderingSettings: defineTable({
    organizationId: v.string(),
    includeRecipes: v.boolean(),
    chooseSupplierFirst: v.optional(v.boolean()),
    // Forecast settings when ordering without a supplier. Missing means the defaults.
    coverageDays: v.optional(v.number()),
    bufferPercent: v.optional(v.number()),
    // Unused. Kept so documents written before internal supplier settings still validate.
    internalOrdersEnabled: v.optional(v.boolean()),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  // A location other locations can order from. Fulfilled with a Transfer.
  internalSuppliers: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    // Missing means true. Inactive suppliers are hidden under Bestilling.
    active: v.optional(v.boolean()),
    // Missing means true. orderingLocationIds is kept for switching back.
    allLocations: v.optional(v.boolean()),
    orderingLocationIds: v.array(v.id("locations")),
    productIds: v.array(v.id("products")),
    // Units locations cannot order in. Missing means none.
    disabledUnitIds: v.optional(v.array(v.id("units"))),
    // Per-Produkt exceptions to disabledUnitIds. See lib/internal-order-units.ts.
    unitOverrides: v.optional(
      v.array(
        v.object({
          productId: v.id("products"),
          unitId: v.id("units"),
          enabled: v.boolean(),
        }),
      ),
    ),
    // Forecast settings under Bestilling. Missing means the defaults.
    coverageDays: v.optional(v.number()),
    bufferPercent: v.optional(v.number()),
    // Weekdays (0 = Sunday) whose orders are for the next day.
    orderWindowWeekdays: v.optional(v.array(v.number())),
    // Minute of the order window's day when its orders close. Missing means DEFAULT_ORDER_DEADLINE_MINUTE.
    orderDeadlineMinute: v.optional(v.number()),
    // Weekdays (0 = Sunday) of the Prepplan and its Levering page. Orders go out on the
    // first delivery day on or after their planDate. Missing means the defaults in lib/prep-days.ts.
    prepWeekdays: v.optional(v.array(v.number())),
    deliveryWeekdays: v.optional(v.array(v.number())),
    // Missing means true. Extra orders stay out of the Prepplan.
    allowExtraOrders: v.optional(v.boolean()),
    // Categories listed last on the order form, with their subcategories.
    bottomCategoryIds: v.optional(v.array(v.id("categories"))),
    // How many upcoming order days an order can be for. Missing means PREP_DAY_CHOICES.
    planDayChoices: v.optional(v.number()),
    // Prepplan delivery order of the ordering locations. Missing ones go last by name.
    deliveryLocationOrder: v.optional(v.array(v.id("locations"))),
    // Standing Prepplan order from drag and drop. Missing means the automatic order.
    prepProductOrder: v.optional(v.array(v.id("products"))),
    updatedAt: v.number(),
  }).index("by_organizationId_and_locationId", ["organizationId", "locationId"]),

  // One packed product for one ordering location on the Prepplan Levering page.
  prepPlanPackings: defineTable({
    organizationId: v.string(),
    // The supplier location and delivery day, as on prepPlanChecks.
    locationId: v.id("locations"),
    planDate: v.string(),
    deliveryLocationId: v.id("locations"),
    productId: v.id("products"),
    unitId: v.id("units"),
    // The quantity it was packed for. A changed quantity reopens it.
    quantity: v.number(),
    // What was loaded, when it deliberately differs from the order.
    packedQuantity: v.optional(v.number()),
    temperatureCelsius: v.optional(v.number()),
    packedAt: v.number(),
    packedBy: v.string(),
    packedByName: v.string(),
  })
    .index("by_organizationId_and_locationId_and_planDate", [
      "organizationId",
      "locationId",
      "planDate",
    ])
    .index("by_org_location_planDate_product_unit_store", [
      "organizationId",
      "locationId",
      "planDate",
      "productId",
      "unitId",
      "deliveryLocationId",
    ]),

  // One checked item in a Prepplan, keyed by the supplier location and the day it is delivered.
  prepPlanChecks: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    planDate: v.string(),
    productId: v.id("products"),
    unitId: v.id("units"),
    // The total the check was made for. A changed total reopens the item.
    total: v.number(),
    checkedAt: v.number(),
    checkedBy: v.string(),
    checkedByName: v.string(),
  })
    .index("by_organizationId_and_locationId_and_planDate", [
      "organizationId",
      "locationId",
      "planDate",
    ])
    .index("by_org_location_planDate_product_unit", [
      "organizationId",
      "locationId",
      "planDate",
      "productId",
      "unitId",
    ]),

  suppliers: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    email: v.optional(v.string()),
    // Forecast settings under Bestilling. Missing means the defaults.
    coverageDays: v.optional(v.number()),
    bufferPercent: v.optional(v.number()),
    // Gross up suggestions by each Produkt's prepCutoffPercent.
    applyPrepCutoff: v.optional(v.boolean()),
    updatedAt: v.number(),
  }).index("by_organizationId_and_normalizedName", [
    "organizationId",
    "normalizedName",
  ]),

  orders: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    locationName: v.string(),
    createdAt: v.number(),
    createdBy: v.string(),
    createdByName: v.string(),
    fromDate: v.string(),
    toDate: v.string(),
    bufferPercent: v.number(),
    itemCount: v.number(),
    supplierId: v.optional(v.id("suppliers")),
    supplierName: v.optional(v.string()),
    email: v.optional(
      v.object({
        to: v.string(),
        status: v.union(
          v.literal("pending"),
          v.literal("sent"),
          v.literal("failed"),
        ),
        failureMessage: v.optional(v.string()),
      }),
    ),
    // Orders sent directly to a supplier's API instead of by e-mail.
    supplierOrder: v.optional(
      v.object({
        provider: v.literal("abcatering"),
        status: v.union(
          v.literal("pending"),
          v.literal("sent"),
          v.literal("failed"),
        ),
        failureMessage: v.optional(v.string()),
        // Missing on orders sent to the AB basket before direct placement.
        deliveryDate: v.optional(v.string()),
        // Warning keys the user accepted before placing the order.
        acceptedWarnings: v.optional(v.array(v.string())),
        orderNumbers: v.optional(v.array(v.number())),
      }),
    ),
    // Missing on orders placed before goods receipt, or without product lines.
    receiptStatus: v.optional(
      v.union(v.literal("pending"), v.literal("registered")),
    ),
    manualGoodsReceiptId: v.optional(v.id("manualGoodsReceipts")),
    // Internal orders: received through the fulfilling Transfer, not receiptStatus.
    fulfillingLocationId: v.optional(v.id("locations")),
    comment: v.optional(v.string()),
    fulfillmentStatus: v.optional(
      v.union(
        v.literal("open"),
        v.literal("transferred"),
        v.literal("cancelled"),
      ),
    ),
    transferId: v.optional(v.id("transfers")),
    // Set when an open internal order is edited. A Transfer must match the latest version.
    editedAt: v.optional(v.number()),
    // Internal orders: the Prepplan day the order is for. Missing means an extra order.
    planDate: v.optional(v.string()),
    // Supermarket purchases recorded directly in Ordering.
    orderType: v.optional(v.literal("supermarket")),
    storeName: v.optional(v.string()),
    purchasedAt: v.optional(v.string()),
    totalPriceMinor: v.optional(v.number()),
    currency: v.optional(v.string()),
    receiptStorageId: v.optional(v.id("_storage")),
    addedToStock: v.optional(v.boolean()),
  })
    .index("by_organizationId_and_locationId_and_createdAt", [
      "organizationId",
      "locationId",
      "createdAt",
    ])
    .index("by_organizationId_locationId_receiptStatus_createdAt", [
      "organizationId",
      "locationId",
      "receiptStatus",
      "createdAt",
    ])
    .index("by_org_fulfillmentStatus_fulfillingLocation_createdAt", [
      "organizationId",
      "fulfillmentStatus",
      "fulfillingLocationId",
      "createdAt",
    ])
    .index("by_org_fulfillingLocation_planDate", [
      "organizationId",
      "fulfillingLocationId",
      "planDate",
    ])
    .index("by_receiptStorageId", ["receiptStorageId"]),

  orderLines: defineTable({
    organizationId: v.string(),
    orderId: v.id("orders"),
    // Missing for supplier catalog items that aren't linked to a product.
    productId: v.optional(v.id("products")),
    productName: v.string(),
    // Missing on lines placed before goods receipt.
    unitId: v.optional(v.id("units")),
    unitName: v.string(),
    quantity: v.number(),
    supplierProductNumber: v.optional(v.string()),
    // Optional price for the line in minor currency units (supermarket purchases).
    linePriceMinor: v.optional(v.number()),
  })
    .index("by_organizationId_and_orderId", ["organizationId", "orderId"])
    .index("by_organizationId_and_orderId_and_productId", [
      "organizationId",
      "orderId",
      "productId",
    ]),

  goodsReceiptSettings: defineTable({
    organizationId: v.string(),
    transferDeliveryNotePhotoEnabled: v.boolean(),
    // Missing means required. Internal-order transfers always need a receipt.
    transferReceiptRequired: v.optional(v.boolean()),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  transferSettings: defineTable({
    organizationId: v.string(),
    maxFutureDays: v.number(),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  wasteSettings: defineTable({
    organizationId: v.string(),
    // Unused. Older rows still carry it.
    inactivitySeconds: v.optional(v.number()),
    popularityPeriod: v.union(
      v.literal("allTime"),
      v.literal("30Days"),
      v.literal("90Days"),
    ),
    historyScope: v.optional(
      v.union(v.literal("location"), v.literal("organization")),
    ),
    badDeliveryDeductFromStock: v.optional(v.boolean()),
    badDeliveryShowStockChoice: v.optional(v.boolean()),
    badDeliveryTo: v.optional(v.array(v.string())),
    badDeliveryCc: v.optional(v.array(v.string())),
    badDeliveryBcc: v.optional(v.array(v.string())),
    badDeliveryEmailSubject: v.optional(v.string()),
    badDeliveryEmailBody: v.optional(v.string()),
  }).index("by_org", ["organizationId"]),

  wasteRegistrations: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    locationName: v.string(),
    productId: v.id("products"),
    productName: v.string(),
    unitId: v.id("units"),
    unitName: v.string(),
    quantity: v.number(),
    quantityKey: v.string(),
    factorToDefault: v.number(),
    defaultUnitId: v.id("units"),
    defaultUnitName: v.string(),
    defaultQuantity: v.number(),
    registeredAt: v.number(),
    registeredBy: v.string(),
    registeredByName: v.string(),
    source: v.union(v.literal("shortcut"), v.literal("custom"), v.literal("onlinePos")),
    status: v.union(v.literal("active"), v.literal("voided")),
    activeIn30Days: v.boolean(),
    activeIn90Days: v.boolean(),
    // Optional for rows created before dashboard summary aggregation.
    reportSummaryApplied: v.optional(v.boolean()),
    voidedAt: v.optional(v.number()),
    voidedBy: v.optional(v.string()),
    voidedByName: v.optional(v.string()),
    dashboardSummaryTimeZone: v.optional(v.string()),
  })
    .index("by_org_location_source_time", ["organizationId", "locationId", "source", "registeredAt"])
    .index("by_org_and_time", ["organizationId", "registeredAt"])
    .index("by_org_location_time", [
      "organizationId",
      "locationId",
      "registeredAt",
    ])
    .index("by_org_status_time", ["organizationId", "status", "registeredAt"])
    .index("by_org_location_status_time", [
      "organizationId",
      "locationId",
      "status",
      "registeredAt",
    ])
    .index("by_org_location_product_status_time", [
      "organizationId",
      "locationId",
      "productId",
      "status",
      "registeredAt",
    ])
    .index("by_org_location_product_unit_qty_status_time", [
      "organizationId",
      "locationId",
      "productId",
      "unitId",
      "quantityKey",
      "status",
      "registeredAt",
    ])
    .index("by_org_product_status_time", [
      "organizationId",
      "productId",
      "status",
      "registeredAt",
    ])
    .index("by_org_product_unit_qty_status_time", [
      "organizationId",
      "productId",
      "unitId",
      "quantityKey",
      "status",
      "registeredAt",
    ])
    .index("by_status_and_activeIn30Days_and_registeredAt", [
      "status",
      "activeIn30Days",
      "registeredAt",
    ])
    .index("by_status_and_activeIn90Days_and_registeredAt", [
      "status",
      "activeIn90Days",
      "registeredAt",
    ]),

  wasteReportDailySummaries: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    locationName: v.string(),
    productId: v.id("products"),
    productName: v.string(),
    defaultUnitId: v.id("units"),
    defaultUnitName: v.string(),
    dayStartAt: v.number(),
    shard: v.optional(v.number()),
    count: v.number(),
    quantity: v.number(),
    latestRegisteredAt: v.number(),
  })
    .index("by_organizationId_and_dayStartAt", [
      "organizationId",
      "dayStartAt",
    ])
    .index("by_organizationId_and_locationId_and_dayStartAt", [
      "organizationId",
      "locationId",
      "dayStartAt",
    ])
    .index(
      "by_org_location_product_defaultUnit_dayStartAt_shard",
      [
        "organizationId",
        "locationId",
        "productId",
        "defaultUnitId",
        "dayStartAt",
        "shard",
      ],
    ),

  wasteReportSummaryStatuses: defineTable({
    organizationId: v.string(),
    state: v.union(v.literal("building"), v.literal("ready")),
    runToken: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  badDeliveries: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    locationName: v.string(),
    registeredAt: v.number(),
    registeredBy: v.string(),
    registeredByName: v.string(),
    comment: v.optional(v.string()),
    deductFromStock: v.boolean(),
    itemCount: v.number(),
    status: v.union(v.literal("active"), v.literal("voided")),
    voidedAt: v.optional(v.number()),
    voidedBy: v.optional(v.string()),
    voidedByName: v.optional(v.string()),
    to: v.array(v.string()),
    cc: v.array(v.string()),
    bcc: v.array(v.string()),
    emailSubject: v.optional(v.string()),
    emailBody: v.optional(v.string()),
    initialNoticeStatus: v.union(
      v.literal("notConfigured"),
      v.literal("pending"),
      v.literal("sent"),
      v.literal("failed"),
      v.literal("skipped"),
    ),
    initialNoticeAttemptedAt: v.optional(v.number()),
    initialNoticeSentAt: v.optional(v.number()),
    initialNoticeProviderId: v.optional(v.string()),
    initialNoticeFailureMessage: v.optional(v.string()),
    initialNoticeInFlight: v.optional(v.boolean()),
    cancellationNoticeStatus: v.union(
      v.literal("notConfigured"),
      v.literal("pending"),
      v.literal("sent"),
      v.literal("failed"),
      v.literal("skipped"),
    ),
    cancellationNoticeAttemptedAt: v.optional(v.number()),
    cancellationNoticeSentAt: v.optional(v.number()),
    cancellationNoticeProviderId: v.optional(v.string()),
    cancellationNoticeFailureMessage: v.optional(v.string()),
    cancellationNoticeInFlight: v.optional(v.boolean()),
    // Optional for rows created before dashboard summary aggregation.
    dashboardSummaryTimeZone: v.optional(v.string()),
  })
    .index("by_organizationId_and_registeredAt", [
      "organizationId",
      "registeredAt",
    ])
    .index("by_organizationId_and_locationId_and_registeredAt", [
      "organizationId",
      "locationId",
      "registeredAt",
    ])
    .index("by_organizationId_and_status_and_registeredAt", [
      "organizationId",
      "status",
      "registeredAt",
    ]),

  badDeliveryItems: defineTable({
    organizationId: v.string(),
    badDeliveryId: v.id("badDeliveries"),
    productId: v.id("products"),
    productName: v.string(),
    unitId: v.id("units"),
    unitName: v.string(),
    quantity: v.number(),
    factorToDefault: v.number(),
    defaultUnitId: v.id("units"),
    defaultUnitName: v.string(),
    defaultQuantity: v.number(),
  }).index("by_organizationId_and_badDeliveryId", [
    "organizationId",
    "badDeliveryId",
  ]),

  badDeliveryAttachments: defineTable({
    organizationId: v.string(),
    badDeliveryId: v.id("badDeliveries"),
    kind: v.union(v.literal("badProducts"), v.literal("deliveryNote")),
    storageId: v.id("_storage"),
    contentType: v.string(),
    fileSize: v.number(),
  })
    .index("by_organizationId_and_badDeliveryId", [
      "organizationId",
      "badDeliveryId",
    ])
    .index("by_storageId", ["storageId"]),

  wasteProductStats: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    productId: v.id("products"),
    allTimeCount: v.number(),
    count30Days: v.number(),
    count90Days: v.number(),
    lastRegisteredAt: v.number(),
    topAllTime: v.array(
      v.object({ unitId: v.id("units"), quantity: v.number() }),
    ),
    top30Days: v.array(
      v.object({ unitId: v.id("units"), quantity: v.number() }),
    ),
    top90Days: v.array(
      v.object({ unitId: v.id("units"), quantity: v.number() }),
    ),
  })
    .index("by_org_product", ["organizationId", "productId"])
    .index("by_org_location_product", [
      "organizationId",
      "locationId",
      "productId",
    ])
    .index("by_org_location_all_count", [
      "organizationId",
      "locationId",
      "allTimeCount",
      "lastRegisteredAt",
    ])
    .index("by_org_location_30_count", [
      "organizationId",
      "locationId",
      "count30Days",
      "lastRegisteredAt",
    ])
    .index("by_org_location_90_count", [
      "organizationId",
      "locationId",
      "count90Days",
      "lastRegisteredAt",
    ]),

  wasteAmountStats: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    productId: v.id("products"),
    unitId: v.id("units"),
    quantity: v.number(),
    quantityKey: v.string(),
    allTimeCount: v.number(),
    count30Days: v.number(),
    count90Days: v.number(),
    lastRegisteredAt: v.number(),
  })
    .index("by_org_product", ["organizationId", "productId"])
    .index("by_org_location_product_unit_qty", [
      "organizationId",
      "locationId",
      "productId",
      "unitId",
      "quantityKey",
    ])
    .index("by_org_location_product_all_count", [
      "organizationId",
      "locationId",
      "productId",
      "allTimeCount",
      "lastRegisteredAt",
    ])
    .index("by_org_location_product_30_count", [
      "organizationId",
      "locationId",
      "productId",
      "count30Days",
      "lastRegisteredAt",
    ])
    .index("by_org_location_product_90_count", [
      "organizationId",
      "locationId",
      "productId",
      "count90Days",
      "lastRegisteredAt",
    ]),

  wasteOrganizationProductStats: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    allTimeCount: v.number(),
    count30Days: v.number(),
    count90Days: v.number(),
    lastRegisteredAt: v.number(),
    topAllTime: v.array(
      v.object({ unitId: v.id("units"), quantity: v.number() }),
    ),
    top30Days: v.array(
      v.object({ unitId: v.id("units"), quantity: v.number() }),
    ),
    top90Days: v.array(
      v.object({ unitId: v.id("units"), quantity: v.number() }),
    ),
  })
    .index("by_org_product", ["organizationId", "productId"])
    .index("by_org_all_count", [
      "organizationId",
      "allTimeCount",
      "lastRegisteredAt",
    ])
    .index("by_org_30_count", [
      "organizationId",
      "count30Days",
      "lastRegisteredAt",
    ])
    .index("by_org_90_count", [
      "organizationId",
      "count90Days",
      "lastRegisteredAt",
    ]),

  wasteOrganizationAmountStats: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    unitId: v.id("units"),
    quantity: v.number(),
    quantityKey: v.string(),
    allTimeCount: v.number(),
    count30Days: v.number(),
    count90Days: v.number(),
    lastRegisteredAt: v.number(),
  })
    .index("by_org_product", ["organizationId", "productId"])
    .index("by_org_product_unit_qty", [
      "organizationId",
      "productId",
      "unitId",
      "quantityKey",
    ])
    .index("by_org_product_all_count", [
      "organizationId",
      "productId",
      "allTimeCount",
      "lastRegisteredAt",
    ])
    .index("by_org_product_30_count", [
      "organizationId",
      "productId",
      "count30Days",
      "lastRegisteredAt",
    ])
    .index("by_org_product_90_count", [
      "organizationId",
      "productId",
      "count90Days",
      "lastRegisteredAt",
    ]),

  wasteProductConfigs: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    productId: v.id("products"),
    pinnedAt: v.optional(v.number()),
    pinnedBy: v.optional(v.string()),
    shortcutOverrides: v.optional(
      v.array(v.object({ unitId: v.id("units"), quantity: v.number() })),
    ),
  })
    .index("by_org_product", ["organizationId", "productId"])
    .index("by_org_location_product", [
      "organizationId",
      "locationId",
      "productId",
    ])
    .index("by_org_location_pinned", [
      "organizationId",
      "locationId",
      "pinnedAt",
    ]),

  countSettings: defineTable({
    organizationId: v.string(),
    closeMinuteOfDay: v.optional(v.number()),
    openMinuteOfDay: v.optional(v.number()),
    allowOutsideWindow: v.optional(v.boolean()),
    lockOtherFeaturesDuringCount: v.optional(v.boolean()),
    requireCountBeforeOpening: v.optional(v.boolean()),
    countSchedule: v.optional(countScheduleValidator),
  }).index("by_organizationId", ["organizationId"]),

  countSalesSourceSettings: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    salesSource: countSalesSourceValidator,
    updatedAt: v.number(),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_locationId", [
      "organizationId",
      "locationId",
    ]),

  counts: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    periodKey: v.string(),
    status: v.union(v.literal("open"), v.literal("submitted")),
    // Extra Count opened outside the schedule; it never fulfils a period.
    adHoc: v.optional(v.boolean()),
    // Scheduled Count a manager opened before its window; it still fulfils its period.
    openedEarly: v.optional(v.boolean()),
    completedCountAreaIds: v.optional(v.array(v.id("countAreas"))),
    submittedAt: v.optional(v.number()),
    submittedByName: v.optional(v.string()),
    createdBy: v.string(),
  })
    .index("by_organizationId_and_locationId_and_periodKey", [
      "organizationId",
      "locationId",
      "periodKey",
    ])
    .index("by_organizationId_and_locationId_and_submittedAt", [
      "organizationId",
      "locationId",
      "submittedAt",
    ])
    .index("by_organizationId_and_locationId_and_status_and_adHoc", [
      "organizationId",
      "locationId",
      "status",
      "adHoc",
    ]),

  countItems: defineTable({
    organizationId: v.string(),
    countId: v.id("counts"),
    countAreaId: v.optional(v.id("countAreas")),
    productId: v.id("products"),
    unitId: v.id("units"),
    quantity: v.number(),
  })
    .index("by_organizationId_and_countId", ["organizationId", "countId"])
    .index("by_organizationId_and_countId_and_productId_and_unitId", [
      "organizationId",
      "countId",
      "productId",
      "unitId",
    ])
    .index("by_organizationId_and_productId", ["organizationId", "productId"]),

  countAreaProgress: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    countId: v.id("counts"),
    countAreaId: v.id("countAreas"),
    countedProductIds: v.array(v.id("products")),
  })
    .index("by_organizationId_and_countId", ["organizationId", "countId"])
    .index("by_organizationId_and_countId_and_countAreaId", [
      "organizationId",
      "countId",
      "countAreaId",
    ]),

  countReconciliationItems: defineTable({
    organizationId: v.string(),
    countId: v.id("counts"),
    productId: v.id("products"),
    productName: v.string(),
    defaultUnitName: v.string(),
    defaultUnitId: v.optional(v.id("units")),
    expectedQuantity: v.number(),
    countedQuantity: v.number(),
    expectedSinceAt: v.number(),
    onlinePosStockAccounting: v.optional(v.boolean()),
    onlinePosAppliedSalesQuantity: v.optional(v.number()),
  }).index("by_organizationId_and_countId", ["organizationId", "countId"]),

  locationStock: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    productId: v.id("products"),
    quantity: v.number(),
    updatedAt: v.number(),
    lastCountedAt: v.optional(v.number()),
    onlinePosSalesQuantity: v.optional(v.number()),
  })
    .index("by_organizationId_and_locationId_and_productId", [
      "organizationId",
      "locationId",
      "productId",
    ])
    .index("by_organizationId_and_locationId_and_lastCountedAt", [
      "organizationId",
      "locationId",
      "lastCountedAt",
    ])
    .index("by_organizationId_and_productId", ["organizationId", "productId"]),

  // Every stock change, dated by its business time. "count" rows are balances
  // (the counted quantity); all other kinds are signed deltas. Quantities are in
  // unitId, the product's default unit when the row was written.
  stockMovements: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    productId: v.id("products"),
    unitId: v.id("units"),
    kind: v.union(
      v.literal("count"),
      v.literal("correction"),
      v.literal("sale"),
      v.literal("transfer"),
      v.literal("goodsReceipt"),
      v.literal("waste"),
      v.literal("staffFood"),
      v.literal("badDelivery"),
      v.literal("purchase"),
      v.literal("invoice"),
      v.literal("recipe"),
    ),
    quantity: v.number(),
    occurredAt: v.number(),
    // Id of the source record. Sales rows are daily totals and have none.
    sourceId: v.optional(v.string()),
    // Count rows: the previous logged count of the product, in unitId.
    previousCountAt: v.optional(v.number()),
    previousCountQuantity: v.optional(v.number()),
    salesDeducted: v.optional(v.boolean()),
  })
    .index("by_organizationId_and_locationId_and_occurredAt", [
      "organizationId",
      "locationId",
      "occurredAt",
    ])
    .index("by_org_location_product_occurredAt", [
      "organizationId",
      "locationId",
      "productId",
      "occurredAt",
    ])
    .index("by_org_location_product_kind_occurredAt", [
      "organizationId",
      "locationId",
      "productId",
      "kind",
      "occurredAt",
    ])
    .index("by_organizationId_and_sourceId", ["organizationId", "sourceId"]),

  kioskSettings: defineTable({
    organizationId: v.string(),
    enabledPages: v.array(v.string()),
    homePage: v.string(),
    inactivitySeconds: v.union(v.number(), v.null()),
    // Lets the kiosk leave a due start of day and use its other pages.
    allowLeavingStartOfDay: v.optional(v.boolean()),
    // Modules whose kiosk pages ask for the location's PIN code.
    pinFeatures: v.optional(v.array(v.string())),
    // Dashboards the kiosk may show. Missing means every dashboard with its own default period.
    dashboards: v.optional(v.array(kioskDashboardValidator)),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  // Pages for one kiosk account, replacing the organization's kiosk pages and start page.
  kioskAccountPages: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    enabledPages: v.array(v.string()),
    homePage: v.string(),
  }).index("by_organizationId_and_userId", ["organizationId", "userId"]),

  kioskPins: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    pinHash: v.string(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_locationId", ["organizationId", "locationId"]),

  // PIN unlock state for one kiosk session; it locks again when the kiosk leaves PIN pages.
  kioskPinUnlocks: defineTable({
    sessionId: v.string(),
    unlocked: v.boolean(),
    failedAttempts: v.number(),
    blockedUntil: v.union(v.number(), v.null()),
  }).index("by_sessionId", ["sessionId"]),

  // Kiosk mode started by a regular user's own session, bound to one location.
  kioskSessions: defineTable({
    sessionId: v.string(),
    organizationId: v.string(),
    locationId: v.id("locations"),
  }).index("by_sessionId", ["sessionId"]),

  kioskDayTasks: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    // Plain strings are tasks saved before descriptions and icons existed.
    endOfDay: v.array(v.union(v.string(), storedKioskDayTaskValidator)),
    startOfDay: v.array(v.union(v.string(), storedKioskDayTaskValidator)),
    updatedAt: v.number(),
  }).index("by_organizationId_and_locationId", ["organizationId", "locationId"]),

  kioskDayRuns: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    phase: v.union(v.literal("endOfDay"), v.literal("startOfDay")),
    tasks: v.array(v.string()),
    completedAt: v.number(),
    completedByUserId: v.string(),
    completedByName: v.string(),
    // The person who approved the run; the kiosk account only records it.
    responsibleEmployeeId: v.optional(v.id("employees")),
    responsibleName: v.optional(v.string()),
    cashReportId: v.optional(v.id("cashReports")),
  }).index("by_organizationId_and_locationId_and_phase", [
    "organizationId",
    "locationId",
    "phase",
  ]),

  // A POS cash report registered at closing, with Engine's sales for the same period when saved.
  cashReports: defineTable({
    organizationId: v.string(),
    locationId: v.id("locations"),
    values: cashReportValuesValidator,
    sales: v.union(cashReportSalesValidator, v.null()),
    createdAt: v.number(),
    createdByUserId: v.string(),
    createdByName: v.string(),
  }).index("by_organizationId_and_locationId_and_createdAt", [
    "organizationId",
    "locationId",
    "createdAt",
  ]),

  dashboardDailySummaries: defineTable({
    organizationId: v.string(),
    source: v.union(
      v.literal("waste"),
      v.literal("badDeliveries"),
      v.literal("staffFood"),
      v.literal("transfers"),
      v.literal("scheduledShifts"),
    ),
    timeZone: v.string(),
    locationId: v.id("locations"),
    counterpartLocationId: v.union(v.id("locations"), v.null()),
    dayStart: v.number(),
    count: v.number(),
    value: v.number(),
    updatedAt: v.number(),
  })
    .index(
      "by_org_source_timeZone_locationId_counterpartLocationId_dayStart",
      [
        "organizationId",
        "source",
        "timeZone",
        "locationId",
        "counterpartLocationId",
        "dayStart",
      ],
    )
    .index("by_org_source_timeZone_dayStart", [
      "organizationId",
      "source",
      "timeZone",
      "dayStart",
    ])
    .index("by_org_source_timeZone_locationId_dayStart", [
      "organizationId",
      "source",
      "timeZone",
      "locationId",
      "dayStart",
    ])
    .index("by_org_source_timeZone_counterpartLocationId_dayStart", [
      "organizationId",
      "source",
      "timeZone",
      "counterpartLocationId",
      "dayStart",
    ]),

  dashboardSummaryDeltas: defineTable({
    deltas: v.array(
      v.object({
        organizationId: v.string(),
        source: dashboardSummarySourceValidator,
        timeZone: v.string(),
        locationId: v.id("locations"),
        counterpartLocationId: v.union(v.id("locations"), v.null()),
        dayStart: v.number(),
        count: v.number(),
        value: v.number(),
      }),
    ),
  }),

  dashboardSummaryStatuses: defineTable({
    organizationId: v.string(),
    source: v.union(
      v.literal("waste"),
      v.literal("badDeliveries"),
      v.literal("staffFood"),
      v.literal("transfers"),
      v.literal("scheduledShifts"),
    ),
    timeZone: v.string(),
    version: v.optional(v.number()),
    state: v.union(
      v.literal("building"),
      v.literal("ready"),
      v.literal("stale"),
    ),
    runToken: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_organizationId_and_source", ["organizationId", "source"]),

  sidebarSettings: defineTable({
    organizationId: v.string(),
    itemOrder: v.array(v.string()),
    hiddenItems: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  dashboards: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    widgets: v.array(widgetValidator),
    defaultScope: scopeValidator,
    defaultRange: rangeValidator,
    defaultComparison: v.optional(comparisonPeriodValidator),
    roleIds: v.array(v.string()),
    defaultForRoleIds: v.array(v.string()),
    defaultForLocationIds: v.array(v.id("locations")),
    isOrganizationDefault: v.boolean(),
    sortOrder: v.number(),
    createdBy: v.string(),
    updatedBy: v.string(),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_normalizedName", [
      "organizationId",
      "normalizedName",
    ])
    .index("by_organizationId_and_sortOrder", [
      "organizationId",
      "sortOrder",
    ]),

  customMetrics: defineTable({
    organizationId: v.string(),
    name: v.string(),
    normalizedName: v.string(),
    description: v.optional(v.string()),
    spec: customMetricSpecValidator,
    createdBy: v.string(),
    updatedBy: v.string(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_normalizedName", [
    "organizationId",
    "normalizedName",
  ]),

  dashboardShares: defineTable({
    organizationId: v.string(),
    dashboardId: v.id("dashboards"),
    token: v.string(),
    unlockKey: v.string(),
    passwordHash: v.optional(v.string()),
    passwordSalt: v.optional(v.string()),
    name: v.string(),
    widgets: v.array(widgetValidator),
    customMetricSnapshots: v.array(
      v.object({
        id: v.id("customMetrics"),
        name: v.string(),
        spec: customMetricSpecValidator,
      }),
    ),
    scope: scopeValidator,
    range: rangeValidator,
    comparison: v.optional(comparisonPeriodValidator),
    createdBy: v.string(),
    granularity: v.optional(
      v.union(
        v.literal("detail"),
        v.literal("aggregate"),
        v.literal("anonymous"),
      ),
    ),
    salesDetailAllowed: v.optional(v.boolean()),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    lastViewedAt: v.optional(v.number()),
  })
    .index("by_token", ["token"])
    .index("by_organizationId", ["organizationId"])
    .index("by_revokedAt_and_expiresAt", ["revokedAt", "expiresAt"]),

  foodSafetyTemplates: defineTable({
    organizationId: v.string(),
    // Source row id from the ownCheck* table this row was copied from.
    legacyId: v.optional(v.string()),
    name: v.string(),
    normalizedName: v.string(),
    currentVersion: v.number(),
    status: v.union(v.literal("active"), v.literal("archived")),
    createdBy: v.string(),
    updatedAt: v.number(),
    archivedAt: v.optional(v.number()),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_organizationId_and_normalizedName", ["organizationId", "normalizedName"])
    .index("by_organizationId_and_status_and_normalizedName", [
      "organizationId", "status", "normalizedName",
    ])
    .index("by_organizationId_and_status_and_archivedAt", [
      "organizationId", "status", "archivedAt",
    ]),

  foodSafetyTemplateVersions: defineTable({
    organizationId: v.string(),
    legacyId: v.optional(v.string()),
    templateId: v.id("foodSafetyTemplates"),
    version: v.number(),
    name: v.string(),
    description: v.string(),
    instructions: v.optional(v.string()),
    // A kontrol shows either a picture or a video.
    imageStorageId: v.optional(v.id("_storage")),
    videoStorageId: v.optional(v.id("_storage")),
    controlType: foodSafetyControlTypeValidator,
    productTemperaturesEnabled: v.optional(v.boolean()),
    // Cleaning products used by a cleaning kontrol.
    toolProductIds: v.optional(v.array(v.id("products"))),
    schedule: foodSafetyScheduleValidator,
    startMinuteOfDay: v.optional(v.number()),
    dueMinuteOfDay: v.optional(v.number()),
    fields: v.array(foodSafetyFieldValidator),
    allLocations: v.boolean(),
    locationIds: v.array(v.id("locations")),
    responsibleRole: v.optional(v.string()),
    validFrom: v.number(),
    validTo: v.optional(v.number()),
    createdAt: v.number(),
    createdBy: v.string(),
    createdByName: v.string(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_imageStorageId", ["imageStorageId"])
    .index("by_videoStorageId", ["videoStorageId"])
    .index("by_organizationId_and_templateId_and_version", [
      "organizationId", "templateId", "version",
    ])
    .index("by_organizationId_and_validFrom", ["organizationId", "validFrom"])
    .index("by_organizationId_and_templateId_and_validFrom", [
      "organizationId", "templateId", "validFrom",
    ]),

  foodSafetyEntries: defineTable({
    organizationId: v.string(),
    legacyId: v.optional(v.string()),
    locationId: v.id("locations"),
    locationName: v.string(),
    templateId: v.id("foodSafetyTemplates"),
    templateVersionId: v.id("foodSafetyTemplateVersions"),
    templateVersion: v.number(),
    name: v.string(),
    controlType: foodSafetyControlTypeValidator,
    dueDateKey: v.string(),
    dueAt: v.number(),
    status: v.union(v.literal("completed"), v.literal("deviation"), v.literal("approved")),
    hasDeviation: v.boolean(),
    followUp: v.union(v.literal("none"), v.literal("open"), v.literal("resolved")),
    compliant: v.boolean(),
    values: v.array(foodSafetyValueValidator),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    productTemperatures: v.optional(v.array(foodSafetyProductTemperatureValidator)),
    note: v.optional(v.string()),
    deviation: v.optional(foodSafetyNoteValidator),
    correctiveAction: v.optional(foodSafetyNoteValidator),
    performedAt: v.number(),
    performedBy: v.string(),
    performedByName: v.string(),
    approvedAt: v.optional(v.number()),
    approvedBy: v.optional(v.string()),
    approvedByName: v.optional(v.string()),
    revision: v.number(),
    updatedAt: v.number(),
    clientRequestId: v.optional(v.string()),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_organizationId_and_locationId_and_dueDateKey", [
      "organizationId", "locationId", "dueDateKey",
    ])
    .index("by_org_location_template_dueDateKey", [
      "organizationId", "locationId", "templateId", "dueDateKey",
    ])
    .index("by_organizationId_and_locationId_and_dueAt", [
      "organizationId", "locationId", "dueAt",
    ])
    .index("by_organizationId_and_dueAt", ["organizationId", "dueAt"])
    .index("by_org_dueDateKey_dueAt", [
      "organizationId", "dueDateKey", "dueAt",
    ])
    .index("by_org_location_status_dueDateKey_dueAt", [
      "organizationId", "locationId", "status", "dueDateKey", "dueAt",
    ])
    .index("by_org_location_hasDeviation_dueDateKey_dueAt", [
      "organizationId", "locationId", "hasDeviation", "dueDateKey", "dueAt",
    ])
    .index("by_organizationId_and_status_and_dueAt", [
      "organizationId", "status", "dueAt",
    ])
    .index("by_organizationId_and_performedBy_and_dueAt", [
      "organizationId", "performedBy", "dueAt",
    ])
    .index("by_organizationId_and_clientRequestId", [
      "organizationId", "clientRequestId",
    ]),

  foodSafetyEntryRevisions: defineTable({
    organizationId: v.string(),
    legacyId: v.optional(v.string()),
    entryId: v.id("foodSafetyEntries"),
    revision: v.number(),
    kind: v.union(
      v.literal("submitted"),
      v.literal("edited"),
      v.literal("deviationRecorded"),
      v.literal("correctiveActionRecorded"),
      v.literal("approved"),
    ),
    values: v.array(foodSafetyValueValidator),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    productTemperatures: v.optional(v.array(foodSafetyProductTemperatureValidator)),
    status: v.union(v.literal("completed"), v.literal("deviation"), v.literal("approved")),
    hasDeviation: v.boolean(),
    followUp: v.union(v.literal("none"), v.literal("open"), v.literal("resolved")),
    compliant: v.boolean(),
    note: v.optional(v.string()),
    deviation: v.optional(foodSafetyNoteValidator),
    correctiveAction: v.optional(foodSafetyNoteValidator),
    changes: v.array(v.object({
      field: v.string(),
      label: v.string(),
      from: v.union(v.string(), v.null()),
      to: v.union(v.string(), v.null()),
    })),
    reason: v.optional(v.string()),
    at: v.number(),
    actorUserId: v.string(),
    actorName: v.string(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_organizationId_and_entryId_and_revision", ["organizationId", "entryId", "revision"])
    .index("by_organizationId_and_entryId_and_at_and_revision", ["organizationId", "entryId", "at", "revision"]),

  foodSafetySettings: defineTable({
    organizationId: v.string(),
    legacyId: v.optional(v.string()),
    lateSubmissionDays: v.optional(v.number()),
    requireSecondPersonApproval: v.optional(v.boolean()),
    blockDuringCount: v.optional(v.boolean()),
    hiddenPages: v.optional(v.array(foodSafetyPageValidator)),
    updatedAt: v.number(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_organizationId", ["organizationId"]),

  foodSafetyAttachments: defineTable({
    organizationId: v.string(),
    legacyId: v.optional(v.string()),
    entryId: v.id("foodSafetyEntries"),
    fieldKey: v.string(),
    storageId: v.id("_storage"),
    contentType: v.string(),
    fileSize: v.number(),
    addedAtRevision: v.number(),
    removedAtRevision: v.optional(v.number()),
    uploadedAt: v.number(),
    uploadedBy: v.string(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_organizationId_and_entryId", ["organizationId", "entryId"])
    .index("by_storageId", ["storageId"]),
});
