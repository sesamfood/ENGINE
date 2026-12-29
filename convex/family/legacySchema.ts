import { defineTable } from "convex/server";
import { v } from "convex/values";
import {
  announcementFields,
  avatarValidator,
  courseFields,
  deadlineValidator,
  mediaKindValidator,
  moduleContentFields,
  moduleStatusValidator,
  recipeBlockValidator,
  recordGroupValidator,
  stageKindValidator,
} from "./schema";

// The tables from when SESAM FAMILY was called SESAM MIND. family/rename.ts empties them.

const legacyStageValidator = v.object({
  id: v.string(),
  kind: stageKindValidator,
  title: v.string(),
  goal: v.string(),
  verify: v.string(),
  shift: v.optional(v.union(v.number(), v.null())),
  day: v.union(v.number(), v.null()),
  deadline: v.optional(v.union(deadlineValidator, v.null())),
  moduleIds: v.array(v.id("mindModules")),
});

export const legacyTables = {
  mindSettings: defineTable({
    organizationId: v.string(),
    controllerName: v.string(),
    privacyContact: v.string(),
    payrollRetentionMonths: v.number(),
    recordRetentionMonths: v.number(),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),
  mindModules: defineTable({
    organizationId: v.string(),
    courseId: v.optional(v.id("mindCourses")),
    ...moduleContentFields,
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_organizationId_and_courseId", ["organizationId", "courseId"]),

  mindCourses: defineTable({
    organizationId: v.string(),
    ...courseFields,
    status: moduleStatusValidator,
    lessonIds: v.array(v.id("mindModules")),
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_organizationId", ["organizationId"]),
  mindRecipes: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    status: moduleStatusValidator,
    blocks: v.array(recipeBlockValidator),
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_organizationId_and_productId", ["organizationId", "productId"]),
  mindPrograms: defineTable({
    organizationId: v.string(),
    name: v.optional(v.string()),
    template: v.optional(v.boolean()),
    locationIds: v.optional(v.union(v.array(v.id("locations")), v.null())),
    stages: v.array(legacyStageValidator),
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_organizationId", ["organizationId"]),

  mindAnnouncements: defineTable({
    organizationId: v.string(),
    ...announcementFields,
    createdByUserId: v.string(),
    createdByName: v.string(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_publishAt", ["organizationId", "publishAt"]),
  mindImages: defineTable({
    organizationId: v.string(),
    ownerId: v.string(),
    storageId: v.id("_storage"),
  })
    .index("by_organizationId_and_ownerId", ["organizationId", "ownerId"])
    .index("by_storageId", ["storageId"]),
  mindMedia: defineTable({
    organizationId: v.string(),
    storageId: v.id("_storage"),
    kind: mediaKindValidator,
    name: v.string(),
    format: v.optional(v.string()),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_storageId", ["storageId"]),
  mindEmployees: defineTable({
    organizationId: v.string(),
    status: v.union(
      v.literal("invited"),
      v.literal("active"),
      v.literal("ended"),
    ),
    name: v.string(),
    email: v.string(),
    userId: v.optional(v.string()),
    invitationId: v.optional(v.string()),
    title: v.string(),
    locationId: v.id("locations"),
    onboarderUserId: v.optional(v.string()),
    storeLeadUserId: v.optional(v.string()),
    programId: v.optional(v.id("mindPrograms")),
    startDate: v.string(),
    hoursPerWeek: v.number(),
    scheduleEmployeeId: v.optional(v.id("employees")),
    avatar: v.optional(avatarValidator),
    noticeVersion: v.optional(v.string()),
    noticeAt: v.optional(v.number()),
    infoSubmittedAt: v.optional(v.number()),
    stageDates: v.array(v.object({ stageId: v.string(), date: v.string() })),
    approvedModuleIds: v.array(v.id("mindModules")),
    studiedModuleIds: v.optional(v.array(v.id("mindModules"))),
    createdAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_status", ["organizationId", "status"])
    .index("by_organizationId_and_userId", ["organizationId", "userId"])
    .index("by_organizationId_and_locationId", ["organizationId", "locationId"])
    .index("by_invitationId", ["invitationId"])
    .index("by_status_and_createdAt", ["status", "createdAt"]),
  mindRecords: defineTable({
    organizationId: v.string(),
    employeeId: v.id("mindEmployees"),
    group: recordGroupValidator,
    payload: v.string(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_employeeId_and_group", [
    "organizationId",
    "employeeId",
    "group",
  ]),

  mindSignoffs: defineTable({
    organizationId: v.string(),
    employeeId: v.id("mindEmployees"),
    moduleId: v.id("mindModules"),
    moduleTitle: v.string(),
    ticks: v.array(
      v.object({
        itemId: v.string(),
        label: v.string(),
        byUserId: v.string(),
        byName: v.string(),
        at: v.number(),
      }),
    ),
    studiedAt: v.optional(v.number()),
    quiz: v.optional(v.object({ total: v.number(), missed: v.array(v.string()) })),
    approvedAt: v.optional(v.number()),
    approvedByUserId: v.optional(v.string()),
    approvedByName: v.optional(v.string()),
  }).index("by_organizationId_and_employeeId_and_moduleId", [
    "organizationId",
    "employeeId",
    "moduleId",
  ]),
  mindAvatars: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    avatar: avatarValidator,
  }).index("by_organizationId_and_userId", ["organizationId", "userId"]),

  mindAnnouncementReads: defineTable({
    organizationId: v.string(),
    announcementId: v.id("mindAnnouncements"),
    userId: v.string(),
    at: v.number(),
  })
    .index("by_organizationId_and_userId", ["organizationId", "userId"])
    .index("by_announcementId_and_userId", ["announcementId", "userId"]),
};
