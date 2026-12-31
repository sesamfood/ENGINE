import { defineTable } from "convex/server";
import { v } from "convex/values";

const itemValidator = v.object({
  id: v.string(),
  term: v.string(),
  explanation: v.string(),
});

export const imageBlockValidator = v.object({
  id: v.string(),
  type: v.literal("image"),
  storageId: v.id("_storage"),
  alt: v.string(),
  caption: v.string(),
});

const textBlockValidator = v.object({
  id: v.string(),
  type: v.literal("text"),
  heading: v.string(),
  body: v.string(),
});

const videoBlockValidator = v.object({
  id: v.string(),
  type: v.literal("video"),
  storageId: v.id("_storage"),
  caption: v.string(),
});

export const linkBlockValidator = v.object({
  id: v.string(),
  type: v.literal("link"),
  label: v.string(),
  url: v.string(),
});

// The training format. The employee goes through every block alone. Checklists, questions
// and exercises are then signed off by the onboarder.
export const moduleBlockValidator = v.union(
  textBlockValidator,
  v.object({
    id: v.string(),
    type: v.literal("why"),
    body: v.string(),
  }),
  v.object({
    id: v.string(),
    type: v.literal("checklist"),
    heading: v.string(),
    items: v.array(itemValidator),
  }),
  v.object({
    id: v.string(),
    type: v.literal("questions"),
    items: v.array(v.object({ id: v.string(), text: v.string() })),
  }),
  v.object({
    id: v.string(),
    type: v.literal("exercise"),
    title: v.string(),
    instructions: v.string(),
    criteria: v.string(),
  }),
  v.object({
    id: v.string(),
    type: v.literal("quiz"),
    items: v.array(
      v.object({
        id: v.string(),
        text: v.string(),
        choices: v.array(v.object({ id: v.string(), text: v.string() })),
        correctId: v.string(),
        // Shown once the question is answered.
        explanation: v.string(),
      }),
    ),
  }),
  imageBlockValidator,
  videoBlockValidator,
  linkBlockValidator,
);

// The part of a video to show, in seconds. Missing is all of it.
const clipValidator = v.optional(v.object({ start: v.number(), end: v.number() }));

// Ingredients used in a step, besides the one an ingredient step is about.
const stepIngredients = { ingredientIds: v.optional(v.array(v.id("products"))) };

// An ingredient of the recipe's product. Name and amount are read from the product.
export const ingredientBlockValidator = v.object({
  id: v.string(),
  type: v.literal("ingredient"),
  productId: v.id("products"),
  caption: v.string(),
  media: v.array(
    v.object({
      kind: v.union(v.literal("image"), v.literal("video")),
      storageId: v.id("_storage"),
      clip: clipValidator,
    }),
  ),
  ...stepIngredients,
});

// Recipes have no questions or sign-off, only something to read and look at.
export const recipeBlockValidator = v.union(
  ingredientBlockValidator,
  textBlockValidator.extend(stepIngredients),
  imageBlockValidator.extend(stepIngredients),
  videoBlockValidator.extend({ ...stepIngredients, clip: clipValidator }),
);

export const moduleStatusValidator = v.union(
  v.literal("draft"),
  v.literal("published"),
);

export const moduleContentFields = {
  title: v.string(),
  summary: v.string(),
  minutes: v.number(),
  required: v.boolean(),
  status: moduleStatusValidator,
  blocks: v.array(moduleBlockValidator),
};

export const courseFields = {
  title: v.string(),
  summary: v.string(),
  // null reaches the whole organization.
  locationIds: v.union(v.array(v.id("locations")), v.null()),
};

export const stageKindValidator = v.union(
  v.literal("introduction"),
  v.literal("shift"),
  v.literal("checkin"),
);

/** The last shift or day in the employment to finish a stage on. */
export const deadlineValidator = v.object({
  unit: v.union(v.literal("shift"), v.literal("day")),
  count: v.number(),
});

// Called a module in the interface, where the modules in it are called lessons.
export const stageValidator = v.object({
  id: v.string(),
  kind: stageKindValidator,
  title: v.string(),
  goal: v.string(),
  // What the onboarder must see before the stage counts as learned.
  verify: v.string(),
  // Shifts only: which of the employee's shifts it is planned for. Without a number, it follows
  // the shift before it in the plan.
  shift: v.optional(v.union(v.number(), v.null())),
  // Check-ins only: day in the employment, where the start date is day 1.
  day: v.union(v.number(), v.null()),
  deadline: v.optional(v.union(deadlineValidator, v.null())),
  moduleIds: v.array(v.id("familyModules")),
});

// The chosen option for each part. saveAvatar checks them against lib/family/avatar.ts, so new
// parts and options need no migration.
export const avatarValidator = v.record(v.string(), v.string());

export const announcementCategoryValidator = v.union(
  v.literal("important"),
  v.literal("news"),
  v.literal("event"),
  v.literal("culture"),
);

export const announcementFields = {
  title: v.string(),
  category: announcementCategoryValidator,
  slides: v.array(
    v.object({
      text: v.string(),
      storageId: v.union(v.id("_storage"), v.null()),
      alt: v.string(),
    }),
  ),
  requireAck: v.boolean(),
  // Missing on announcements from before notifications.
  notify: v.optional(v.boolean()),
  publishAt: v.number(),
  // null reaches the whole organization.
  locationIds: v.union(v.array(v.id("locations")), v.null()),
};

export const recordGroupValidator = v.union(
  v.literal("payroll"),
  v.literal("contact"),
);

export const mediaKindValidator = v.union(
  v.literal("image"),
  v.literal("video"),
  v.literal("audio"),
  v.literal("file"),
);

export const familyTables = {
  familySettings: defineTable({
    organizationId: v.string(),
    // Legal name of the data controller, shown in the privacy notice.
    controllerName: v.string(),
    privacyContact: v.string(),
    // From when payroll data was collected. No longer written.
    payrollRetentionMonths: v.optional(v.number()),
    recordRetentionMonths: v.number(),
    updatedAt: v.number(),
  }).index("by_organizationId", ["organizationId"]),

  // A module in the onboarding plans, or a lesson when it belongs to a course.
  familyModules: defineTable({
    organizationId: v.string(),
    courseId: v.optional(v.id("familyCourses")),
    ...moduleContentFields,
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_organizationId_and_courseId", ["organizationId", "courseId"]),

  familyCourses: defineTable({
    organizationId: v.string(),
    ...courseFields,
    status: moduleStatusValidator,
    // The order of the lessons, which point back with courseId.
    lessonIds: v.array(v.id("familyModules")),
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_organizationId", ["organizationId"]),

  // How a product is made, step by step. The name and photo come from the product.
  familyRecipes: defineTable({
    organizationId: v.string(),
    productId: v.id("products"),
    status: moduleStatusValidator,
    blocks: v.array(recipeBlockValidator),
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_organizationId_and_productId", ["organizationId", "productId"]),

  // Onboarding plans, and the templates new plans are copied from. Modules are shared by all.
  familyPrograms: defineTable({
    organizationId: v.string(),
    // Missing on plans from before there could be more than one.
    name: v.optional(v.string()),
    template: v.optional(v.boolean()),
    // Where the plan can be chosen. null or missing is every location.
    locationIds: v.optional(v.union(v.array(v.id("locations")), v.null())),
    stages: v.array(stageValidator),
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_organizationId", ["organizationId"]),

  familyAnnouncements: defineTable({
    organizationId: v.string(),
    ...announcementFields,
    // The scheduled notification, until it is sent.
    notificationId: v.optional(v.id("_scheduled_functions")),
    notifiedAt: v.optional(v.number()),
    createdByUserId: v.string(),
    createdByName: v.string(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_publishAt", ["organizationId", "publishAt"]),

  // One row per image or video in a module, recipe or announcement, so storage cleanup can find it.
  familyImages: defineTable({
    organizationId: v.string(),
    ownerId: v.string(),
    storageId: v.id("_storage"),
  })
    .index("by_organizationId_and_ownerId", ["organizationId", "ownerId"])
    .index("by_storageId", ["storageId"]),

  // The media library. Lessons and recipes that use a file keep it through familyImages.
  familyMedia: defineTable({
    organizationId: v.string(),
    storageId: v.id("_storage"),
    kind: mediaKindValidator,
    name: v.string(),
    // The file extension in capitals, such as PDF. Missing when the file had none.
    format: v.optional(v.string()),
    // Set on files uploaded before the table was renamed. Others use the creation time.
    uploadedAt: v.optional(v.number()),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_storageId", ["storageId"]),

  // Personal data below. Never copied to test organizations.
  familyEmployees: defineTable({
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
    // Null means all locations.
    locationId: v.union(v.id("locations"), v.null()),
    onboarderUserId: v.optional(v.string()),
    storeLeadUserId: v.optional(v.string()),
    // Without it, the employee follows the oldest plan at the location.
    programId: v.optional(v.id("familyPrograms")),
    startDate: v.string(),
    hoursPerWeek: v.number(),
    // The person in the synced shift plan.
    scheduleEmployeeId: v.optional(v.id("employees")),
    avatar: v.optional(avatarValidator),
    noticeVersion: v.optional(v.string()),
    noticeAt: v.optional(v.number()),
    infoSubmittedAt: v.optional(v.number()),
    stageDates: v.array(v.object({ stageId: v.string(), date: v.string() })),
    // Mirrors familySignoffs.approvedAt, so lists can show progress without reading them.
    approvedModuleIds: v.array(v.id("familyModules")),
    // Mirrors familySignoffs.studiedAt in the same way.
    studiedModuleIds: v.optional(v.array(v.id("familyModules"))),
    createdAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_status", ["organizationId", "status"])
    .index("by_organizationId_and_userId", ["organizationId", "userId"])
    .index("by_organizationId_and_locationId", ["organizationId", "locationId"])
    .index("by_invitationId", ["invitationId"])
    .index("by_status_and_createdAt", ["status", "createdAt"]),

  // Kept apart from the training data and encrypted. See family/crypto.ts.
  familyRecords: defineTable({
    organizationId: v.string(),
    employeeId: v.id("familyEmployees"),
    group: recordGroupValidator,
    payload: v.string(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_employeeId_and_group", [
    "organizationId",
    "employeeId",
    "group",
  ]),

  familySignoffs: defineTable({
    organizationId: v.string(),
    employeeId: v.id("familyEmployees"),
    moduleId: v.id("familyModules"),
    // Labels are copied, so later edits to a module do not change what was signed.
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
    // When the employee last went through the module, and the quiz questions that were
    // answered wrong the first time.
    studiedAt: v.optional(v.number()),
    quiz: v.optional(v.object({ total: v.number(), missed: v.array(v.string()) })),
    // Modules without anything to sign off are completed by the employee alone.
    approvedAt: v.optional(v.number()),
    approvedByUserId: v.optional(v.string()),
    approvedByName: v.optional(v.string()),
  }).index("by_organizationId_and_employeeId_and_moduleId", [
    "organizationId",
    "employeeId",
    "moduleId",
  ]),

  // For users without an employment, in both SESAM FAMILY and ENGINE. Employees have theirs above.
  familyAvatars: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    avatar: avatarValidator,
  }).index("by_organizationId_and_userId", ["organizationId", "userId"]),

  // One row per phone or browser with notifications turned on.
  familyPushDevices: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
  })
    .index("by_organizationId_and_userId", ["organizationId", "userId"])
    .index("by_endpoint", ["endpoint"]),

  familyAnnouncementReads: defineTable({
    organizationId: v.string(),
    announcementId: v.id("familyAnnouncements"),
    userId: v.string(),
    at: v.number(),
  })
    .index("by_organizationId_and_userId", ["organizationId", "userId"])
    .index("by_announcementId_and_userId", ["announcementId", "userId"]),

  // Tracks whether a user has seen the home-page intro for marking announcements as read.
  familyAnnouncementIntros: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    seenAt: v.number(),
  }).index("by_organizationId_and_userId", ["organizationId", "userId"]),
};
