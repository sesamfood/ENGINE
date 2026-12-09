import { entrySummaryObjectValidator, attachmentValidator, revisionValidator, historyPageValidator, revisionBatch, detailRevisionDto, attachmentsForValues } from "./lib/foodSafetyRecords";
import { allowsProductTemperatures, entrySummary, versionMedia } from "./lib/foodSafety";
import {
  type FilterBuilder,
  type GenericTableInfo,
  type PaginationOptions,
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { getDatabaseAdapter } from "./auth";
import {
  isMultiLocationFilter,
  isSingleLocationFilter,
  requireLocationAccess,
  requireFoodSafetyViewer,
  resolveLocationFilter,
} from "./lib/auth";
import {
  dateKeyDifference,
  expandFoodSafetyOccurrences,
  loadTemplateVersionsUntil,
  MAX_OVERVIEW_ROWS,
  occurrenceKey,
  occurrenceForEntry,
  planItem,
  foodSafetyDateContext,
  requireLocation,
  versionInput,
} from "./lib/foodSafety";
import { resolveLocationTimeZones, resolveTimeZone } from "./lib/timeZone";
import { foodSafetyControlTypeValidator, foodSafetyFieldValidator, foodSafetyToolValidator } from "./lib/foodSafetyValidators";
import { addDateKey, foodSafetyStatus, zonedTimestamp } from "../lib/food-safety";

const MAX_OVERVIEW_PAGE_SIZE = 100;

function requirePageSize(numItems: number) {
  if (!Number.isInteger(numItems) || numItems <= 0 || numItems > MAX_OVERVIEW_PAGE_SIZE) {
    throw new ConvexError("Siden er for stor");
  }
}

const overviewRowValidator = v.object({
  locationId: v.id("locations"),
  locationName: v.string(),
  templateId: v.id("foodSafetyTemplates"),
  templateVersionId: v.id("foodSafetyTemplateVersions"),
  templateVersion: v.number(),
  name: v.string(),
  controlType: foodSafetyControlTypeValidator,
  dueDateKey: v.string(),
  startsAt: v.union(v.number(), v.null()),
  dueAt: v.number(),
  timeZone: v.string(),
  status: v.union(v.literal("notCompleted"), v.literal("completed"), v.literal("approved"), v.literal("deviation")),
  entry: v.union(v.object({
    id: v.id("foodSafetyEntries"),
    status: v.union(v.literal("completed"), v.literal("deviation"), v.literal("approved")),
    hasDeviation: v.boolean(),
    followUp: v.union(v.literal("none"), v.literal("open"), v.literal("resolved")),
    performedBy: v.string(),
    performedByName: v.string(),
  }), v.null()),
});

const overviewPlanValidator = v.object({
  rows: v.array(overviewRowValidator),
  truncated: v.boolean(),
});

const overviewEntriesPaginationValidator = v.object({
  ...paginationResultValidator(overviewRowValidator).fields,
  truncated: v.boolean(),
});

const recordEntryValidator = entrySummaryObjectValidator.extend({
  organizationId: v.string(), locationId: v.id("locations"), locationName: v.string(),
  templateId: v.id("foodSafetyTemplates"), templateVersionId: v.id("foodSafetyTemplateVersions"),
  templateVersion: v.number(), name: v.string(), controlType: foodSafetyControlTypeValidator,
  dueDateKey: v.string(), dueAt: v.number(), updatedAt: v.number(),
});

const locationIdsValidator = v.optional(v.id("locations"));

type OverviewFilter = ReturnType<typeof resolveLocationFilter>;
type OverviewEntry = {
  id: Id<"foodSafetyEntries">;
  status: "completed" | "deviation" | "approved";
  hasDeviation: boolean;
  followUp: "none" | "open" | "resolved";
  performedBy: string;
  performedByName: string;
};
type OverviewRow = {
  locationId: Id<"locations">;
  locationName: string;
  templateId: Id<"foodSafetyTemplates">;
  templateVersionId: Id<"foodSafetyTemplateVersions">;
  templateVersion: number;
  name: string;
  controlType: Doc<"foodSafetyTemplateVersions">["controlType"];
  dueDateKey: string;
  startsAt: number | null;
  dueAt: number;
  timeZone: string;
  status: "notCompleted" | "completed" | "approved" | "deviation";
  entry: OverviewEntry | null;
};

const MAX_OVERVIEW_LOCATIONS = 200;

function withinStatus(
  item: ReturnType<typeof planItem>,
  filter: "notCompleted" | "completed" | "approved" | "deviation" | undefined,
) {
  if (!filter) return true;
  if (filter === "notCompleted") return !item.entry;
  if (!item.entry) return false;
  if (filter === "deviation") return item.entry.hasDeviation;
  return foodSafetyStatus(item.entry) === filter;
}

function locationFilter(
  q: FilterBuilder<GenericTableInfo>,
  locationIds: ReadonlySet<Id<"locations">>,
) {
  return q.or(...[...locationIds].map((locationId) => q.eq(q.field("locationId"), locationId)));
}

function overviewEntryKey(locationId: Id<"locations">, templateId: string, dueDateKey: string) {
  return `${locationId}:${occurrenceKey(templateId, dueDateKey)}`;
}

async function resolveOverviewLocations(ctx: QueryCtx, organizationId: string, filter: OverviewFilter) {
  if (isSingleLocationFilter(filter)) {
    return [await requireLocation(ctx, organizationId, filter.locationId)];
  }
  if (isMultiLocationFilter(filter)) {
    const locationIds = [...new Set(filter.locationIds)].slice(0, MAX_OVERVIEW_LOCATIONS);
    return await Promise.all(locationIds.map((locationId) => requireLocation(ctx, organizationId, locationId)));
  }
  return await ctx.db
    .query("locations")
    .withIndex("by_organizationId_and_normalizedName", (q) => q.eq("organizationId", organizationId))
    .take(MAX_OVERVIEW_LOCATIONS);
}

function slimOverviewRow(
  item: ReturnType<typeof planItem>,
  locationId: Id<"locations">,
  locationName: string,
  timeZone: string,
): OverviewRow {
  return {
    locationId,
    locationName,
    templateId: item.templateId as Id<"foodSafetyTemplates">,
    templateVersionId: item.templateVersionId as Id<"foodSafetyTemplateVersions">,
    templateVersion: item.templateVersion,
    name: item.name,
    controlType: item.controlType,
    dueDateKey: item.dueDateKey,
    startsAt: item.startsAt,
    dueAt: item.dueAt,
    timeZone,
    status: item.status,
    entry: item.entry
      ? {
          id: item.entry.id,
          status: item.entry.status,
          hasDeviation: item.entry.hasDeviation,
          followUp: item.entry.followUp,
          performedBy: item.entry.performedBy,
          performedByName: item.entry.performedByName,
        }
      : null,
  };
}

async function resolveOverviewVersion(
  ctx: QueryCtx,
  organizationId: string,
  versionsById: Map<Id<"foodSafetyTemplateVersions">, Doc<"foodSafetyTemplateVersions">>,
  versionId: Id<"foodSafetyTemplateVersions">,
  templateId: Id<"foodSafetyTemplates">,
) {
  let version = versionsById.get(versionId);
  if (!version) {
    version = await ctx.db.get("foodSafetyTemplateVersions", versionId) ?? undefined;
    if (version) versionsById.set(version._id, version);
  }
  if (!version || version.organizationId !== organizationId || version.templateId !== templateId) {
    throw new ConvexError("Kontrolversionen blev ikke fundet");
  }
  return version;
}

async function locationRows(
  ctx: QueryCtx,
  organizationId: string,
  locations: Doc<"locations">[],
  fromDateKey: string,
  toDateKey: string,
  versions: Doc<"foodSafetyTemplateVersions">[],
  timeZones: Map<Id<"locations">, string>,
  entries: Doc<"foodSafetyEntries">[],
  entriesTruncated: boolean,
  controlType: Doc<"foodSafetyTemplateVersions">["controlType"] | undefined,
  status: "notCompleted" | "completed" | "approved" | "deviation" | undefined,
  performedBy: string | undefined,
  performedRole: string | undefined,
) {
  const rows: OverviewRow[] = [];
  let truncated = entriesTruncated;
  const versionsById = new Map(versions.map((version) => [version._id, version]));
  const missingEntryVersionIds = [
    ...new Set(
      entries
        .map((entry) => entry.templateVersionId)
        .filter((versionId) => !versionsById.has(versionId)),
    ),
  ];
  if (missingEntryVersionIds.length) {
    const fetchedVersions = await Promise.all(
      missingEntryVersionIds.map((versionId) => ctx.db.get("foodSafetyTemplateVersions", versionId)),
    );
    for (const version of fetchedVersions) {
      if (version) versionsById.set(version._id, version);
    }
  }
  const locationsById = new Map(locations.map((location) => [location._id, location]));
  const entriesByKey = new Map(entries.map((entry) => [overviewEntryKey(entry.locationId, entry.templateId, entry.dueDateKey), entry]));
  const consumedKeys = new Set<string>();

  for (const location of locations) {
    if (rows.length >= MAX_OVERVIEW_ROWS) {
      truncated = true;
      break;
    }
    const locationId = location._id;
    const timeZone = timeZones.get(locationId);
    if (!timeZone) continue;
    const occurrences = expandFoodSafetyOccurrences({ versions: versions.map(versionInput), locationId, fromDateKey, toDateKey, timeZone });
    for (const occurrence of occurrences) {
      const key = overviewEntryKey(locationId, occurrence.templateId, occurrence.dueDateKey);
      consumedKeys.add(key);
      const entry = entriesByKey.get(key) ?? null;

      const currentVersion = await resolveOverviewVersion(
        ctx,
        organizationId,
        versionsById,
        occurrence.templateVersionId as Id<"foodSafetyTemplateVersions">,
        occurrence.templateId as Id<"foodSafetyTemplates">,
      );
      const version = entry
        ? await resolveOverviewVersion(ctx, organizationId, versionsById, entry.templateVersionId, entry.templateId)
        : currentVersion;
      const rowOccurrence = entry ? occurrenceForEntry(entry, version, timeZone) : occurrence;
      if (controlType && rowOccurrence.controlType !== controlType) continue;
      if (performedBy && entry && entry.performedBy !== performedBy) continue;
      if (performedBy && !entry && (!version.responsibleRole || version.responsibleRole !== performedRole)) continue;
      const item = planItem(rowOccurrence, version, entry);
      if (!withinStatus(item, status)) continue;
      rows.push(slimOverviewRow(item, locationId, location.name, timeZone));
      if (rows.length >= MAX_OVERVIEW_ROWS) {
        truncated = true;
        break;
      }
    }
  }

  if (status !== "notCompleted" && rows.length < MAX_OVERVIEW_ROWS) {
    for (const entry of entries) {
      const key = overviewEntryKey(entry.locationId, entry.templateId, entry.dueDateKey);
      if (consumedKeys.has(key)) continue;
      const location = locationsById.get(entry.locationId);
      const timeZone = timeZones.get(entry.locationId);
      if (!location || !timeZone) continue;
      const version = await resolveOverviewVersion(ctx, organizationId, versionsById, entry.templateVersionId, entry.templateId);
      const occurrence = occurrenceForEntry(entry, version, timeZone);
      if (controlType && occurrence.controlType !== controlType) continue;
      if (performedBy && entry.performedBy !== performedBy) continue;
      const item = planItem(occurrence, version, entry);
      if (!withinStatus(item, status)) continue;
      rows.push(slimOverviewRow(item, entry.locationId, location.name, timeZone));
      if (rows.length >= MAX_OVERVIEW_ROWS) {
        truncated = true;
        break;
      }
    }
  }
  return { rows, truncated };
}

async function entryRows(
  ctx: QueryCtx,
  organizationId: string,
  filter: OverviewFilter,
  locations: Doc<"locations">[],
  fromDateKey: string,
  toDateKey: string,
  controlType: Doc<"foodSafetyTemplateVersions">["controlType"] | undefined,
  status: "completed" | "approved" | "deviation",
  performedBy: string | undefined,
  paginationOpts: PaginationOptions,
) {
  if (!locations.length) return { page: [], isDone: true, continueCursor: "", truncated: false };
  const locationsById = new Map(locations.map((location) => [location._id, location]));
  const allowedLocationIds = new Set(locations.map((location) => location._id));
  const startDate = fromDateKey;
  const endDate = toDateKey;
  const [timeZones, page] = await Promise.all([
    resolveLocationTimeZones(ctx, organizationId, locations),
    isSingleLocationFilter(filter)
      ? status === "deviation"
        ? ctx.db.query("foodSafetyEntries")
          .withIndex("by_org_location_hasDeviation_dueDateKey_dueAt", (q) => q.eq("organizationId", organizationId).eq("locationId", filter.locationId).eq("hasDeviation", true).gte("dueDateKey", startDate).lte("dueDateKey", endDate))
          .filter((q) => q.and(...(controlType ? [q.eq(q.field("controlType"), controlType)] : []), ...(performedBy ? [q.eq(q.field("performedBy"), performedBy)] : [])))
          .paginate(paginationOpts)
        : ctx.db.query("foodSafetyEntries")
          .withIndex("by_org_location_status_dueDateKey_dueAt", (q) => q.eq("organizationId", organizationId).eq("locationId", filter.locationId).eq("status", status).gte("dueDateKey", startDate).lte("dueDateKey", endDate))
          .filter((q) => q.and(...(controlType ? [q.eq(q.field("controlType"), controlType)] : []), ...(performedBy ? [q.eq(q.field("performedBy"), performedBy)] : []), ...(status === "completed" ? [q.eq(q.field("hasDeviation"), false), q.neq(q.field("followUp"), "open")] : [])))
          .paginate(paginationOpts)
      : status === "deviation"
        ? ctx.db.query("foodSafetyEntries")
          .withIndex("by_org_dueDateKey_dueAt", (q) => q.eq("organizationId", organizationId).gte("dueDateKey", startDate).lte("dueDateKey", endDate))
          .filter((q) => q.and(locationFilter(q, allowedLocationIds), q.eq(q.field("hasDeviation"), true), ...(controlType ? [q.eq(q.field("controlType"), controlType)] : []), ...(performedBy ? [q.eq(q.field("performedBy"), performedBy)] : [])))
          .paginate(paginationOpts)
        : ctx.db.query("foodSafetyEntries")
          .withIndex("by_org_dueDateKey_dueAt", (q) => q.eq("organizationId", organizationId).gte("dueDateKey", startDate).lte("dueDateKey", endDate))
          .filter((q) => q.and(locationFilter(q, allowedLocationIds), q.eq(q.field("status"), status), ...(controlType ? [q.eq(q.field("controlType"), controlType)] : []), ...(performedBy ? [q.eq(q.field("performedBy"), performedBy)] : []), ...(status === "completed" ? [q.eq(q.field("hasDeviation"), false), q.neq(q.field("followUp"), "open")] : [])))
          .paginate(paginationOpts),
  ]);
  const versionsById = new Map<Id<"foodSafetyTemplateVersions">, Doc<"foodSafetyTemplateVersions">>();
  const distinctVersionIds = [
    ...new Set(
      page.page
        .filter((entry) => locationsById.has(entry.locationId) && timeZones.has(entry.locationId))
        .map((entry) => entry.templateVersionId),
    ),
  ];
  if (distinctVersionIds.length) {
    const fetchedVersions = await Promise.all(
      distinctVersionIds.map((versionId) => ctx.db.get("foodSafetyTemplateVersions", versionId)),
    );
    for (const version of fetchedVersions) {
      if (version) versionsById.set(version._id, version);
    }
  }
  const rows: OverviewRow[] = [];
  for (const entry of page.page) {
    const location = locationsById.get(entry.locationId);
    const entryTimeZone = timeZones.get(entry.locationId);
    if (!location || !entryTimeZone) continue;
    const version = await resolveOverviewVersion(ctx, organizationId, versionsById, entry.templateVersionId, entry.templateId);
    const occurrence = occurrenceForEntry(entry, version, entryTimeZone);
    rows.push(slimOverviewRow(planItem(occurrence, version, entry), entry.locationId, location.name, entryTimeZone));
  }
  return { ...page, page: rows, truncated: false };
}

export const listFoodSafetyPlan = query({
  args: {
    fromDateKey: v.string(),
    toDateKey: v.string(),
    locationId: locationIdsValidator,
    controlType: v.optional(foodSafetyControlTypeValidator),
    status: v.optional(v.literal("notCompleted")),
    performedBy: v.optional(v.string()),
  },
  returns: overviewPlanValidator,
  handler: async (ctx, args) => {
    const auth = await requireFoodSafetyViewer(ctx);
    const range = dateKeyDifference(args.fromDateKey, args.toDateKey);
    if (range < 0 || range + 1 > 92) throw new ConvexError("Vælg højst 92 dage i oversigten");
    const filter = resolveLocationFilter(auth, args.locationId);
    const locations = await resolveOverviewLocations(ctx, auth.organizationId, filter);
    if (!locations.length) return { rows: [], truncated: false };
    const timeZones = await resolveLocationTimeZones(ctx, auth.organizationId, locations);
    const earliestStartInclusive = Math.min(...locations.map((location) => zonedTimestamp(args.fromDateKey, 0, timeZones.get(location._id)!)));
    const latestEndExclusive = Math.max(...locations.map((location) => zonedTimestamp(addDateKey(args.toDateKey, 1), 0, timeZones.get(location._id)!)));
    const allowedLocationIds = new Set(locations.map((location) => location._id));
    const [versions, performedRole, entries] = await Promise.all([
      loadTemplateVersionsUntil(ctx, auth.organizationId, earliestStartInclusive, latestEndExclusive),
      args.performedBy
        ? getDatabaseAdapter(ctx).findOne<{ role?: string }>({
            model: "member",
            where: [
              { field: "organizationId", value: auth.organizationId },
              { field: "userId", value: args.performedBy },
            ],
          }).then((member) => member?.role)
        : Promise.resolve(undefined),
      isSingleLocationFilter(filter)
        ? ctx.db
            .query("foodSafetyEntries")
            .withIndex("by_organizationId_and_locationId_and_dueDateKey", (q) =>
              q
                .eq("organizationId", auth.organizationId)
                .eq("locationId", filter.locationId)
                .gte("dueDateKey", args.fromDateKey)
                .lte("dueDateKey", args.toDateKey),
            )
            .take(MAX_OVERVIEW_ROWS + 1)
        : ctx.db
            .query("foodSafetyEntries")
            .withIndex("by_org_dueDateKey_dueAt", (q) =>
              q
                .eq("organizationId", auth.organizationId)
                .gte("dueDateKey", args.fromDateKey)
                .lte("dueDateKey", args.toDateKey),
            )
            .filter((q) => locationFilter(q, allowedLocationIds))
            .take(MAX_OVERVIEW_ROWS + 1),
    ]);
    const result = await locationRows(ctx, auth.organizationId, locations, args.fromDateKey, args.toDateKey, versions, timeZones, entries, entries.length > MAX_OVERVIEW_ROWS, args.controlType, args.status, args.performedBy, performedRole);
    const rows = result.rows;
    rows.sort((a, b) => a.dueAt - b.dueAt || Number(Boolean(b.entry?.followUp === "open")) - Number(Boolean(a.entry?.followUp === "open")) || a.name.localeCompare(b.name, "da"));
    return { rows, truncated: result.truncated };
  },
});

export const listFoodSafetyEntries = query({
  args: {
    paginationOpts: paginationOptsValidator,
    fromDateKey: v.string(),
    toDateKey: v.string(),
    locationId: locationIdsValidator,
    controlType: v.optional(foodSafetyControlTypeValidator),
    status: v.union(v.literal("completed"), v.literal("approved"), v.literal("deviation")),
    performedBy: v.optional(v.string()),
  },
  returns: overviewEntriesPaginationValidator,
  handler: async (ctx, args) => {
    const auth = await requireFoodSafetyViewer(ctx);
    requirePageSize(args.paginationOpts.numItems);
    const range = dateKeyDifference(args.fromDateKey, args.toDateKey);
    if (range < 0 || range + 1 > 92) throw new ConvexError("Vælg højst 92 dage i oversigten");
    const filter = resolveLocationFilter(auth, args.locationId);
    const locations = await resolveOverviewLocations(ctx, auth.organizationId, filter);
    if (!locations.length) return { page: [], isDone: true, continueCursor: "", truncated: false };
    return await entryRows(ctx, auth.organizationId, filter, locations, args.fromDateKey, args.toDateKey, args.controlType, args.status, args.performedBy, args.paginationOpts);
  },
});

export const getOverviewDateContext = query({
  args: { locationId: v.id("locations"), now: v.number() },
  returns: v.object({ timeZone: v.string(), todayDateKey: v.string() }),
  handler: async (ctx, args) => {
    const auth = await requireFoodSafetyViewer(ctx);
    requireLocationAccess(auth, args.locationId);
    const location = await requireLocation(ctx, auth.organizationId, args.locationId);
    return await foodSafetyDateContext(ctx, auth.organizationId, location, args.now);
  },
});

export const getFoodSafetyRecord = query({
  args: { entryId: v.id("foodSafetyEntries") },
  returns: v.union(v.object({ entry: recordEntryValidator, productTemperaturesEnabled: v.boolean(), fields: v.array(foodSafetyFieldValidator), description: v.string(), instructions: v.string(), imageUrl: v.union(v.string(), v.null()), videoUrl: v.union(v.string(), v.null()), tools: v.array(foodSafetyToolValidator), attachments: v.array(attachmentValidator), revisions: v.array(revisionValidator), historyNextRevision: v.union(v.number(), v.null()), timeZone: v.string() }), v.null()),
  handler: async (ctx, args) => {
    const auth = await requireFoodSafetyViewer(ctx);
    const entry = await ctx.db.get("foodSafetyEntries", args.entryId);
    if (!entry || entry.organizationId !== auth.organizationId) return null;
    requireLocationAccess(auth, entry.locationId);
    const [version, timeZone, history] = await Promise.all([
      ctx.db.get("foodSafetyTemplateVersions", entry.templateVersionId),
      resolveTimeZone(ctx, auth.organizationId, entry.locationId),
      revisionBatch(ctx, auth.organizationId, entry._id, 0, entry.revision),
    ]);
    if (!version || version.organizationId !== auth.organizationId) throw new ConvexError("Kontrolversionen blev ikke fundet");
    const [attachments, media] = await Promise.all([
      attachmentsForValues(ctx, auth.organizationId, entry._id, [entry.values, ...history.revisions.map((revision) => revision.values)], entry.revision),
      versionMedia(ctx, {
        imageStorageId: version.imageStorageId ?? null,
        videoStorageId: version.videoStorageId ?? null,
        toolProductIds: version.toolProductIds ?? [],
      }),
    ]);
    return {
      entry: {
        ...entrySummary(entry),
        organizationId: entry.organizationId,
        locationId: entry.locationId,
        locationName: entry.locationName,
        templateId: entry.templateId,
        templateVersionId: entry.templateVersionId,
        templateVersion: entry.templateVersion,
        name: entry.name,
        controlType: entry.controlType,
        dueDateKey: entry.dueDateKey,
        dueAt: entry.dueAt,
        updatedAt: entry.updatedAt,
      },
      fields: version.fields,
      productTemperaturesEnabled: allowsProductTemperatures(version),
      description: version.description,
      instructions: version.instructions ?? "",
      ...media,
      attachments,
      revisions: history.revisions.map(detailRevisionDto),
      historyNextRevision: history.nextRevision,
      timeZone,
    };
  },
});

export const listFoodSafetyHistory = query({
  args: { entryId: v.id("foodSafetyEntries"), afterRevision: v.number() },
  returns: historyPageValidator,
  handler: async (ctx, args) => {
    const auth = await requireFoodSafetyViewer(ctx);
    const entry = await ctx.db.get("foodSafetyEntries", args.entryId);
    if (!entry || entry.organizationId !== auth.organizationId) throw new ConvexError("Kontrollen blev ikke fundet");
    requireLocationAccess(auth, entry.locationId);
    const history = await revisionBatch(ctx, auth.organizationId, entry._id, args.afterRevision, entry.revision);
    return {
      revisions: history.revisions.map(detailRevisionDto),
      attachments: await attachmentsForValues(ctx, auth.organizationId, entry._id, history.revisions.map((revision) => revision.values), entry.revision),
      nextRevision: history.nextRevision,
    };
  },
});
