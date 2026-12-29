import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { requireAllLocationAccess } from "../lib/auth";
import { requireRoomForLesson } from "../lib/courses";
import { requireOrganizationLocation } from "../lib/locations";
import {
  employeeProgram,
  loadModules,
  loadPrograms,
  MAX_PROGRAMS,
  programName,
} from "../lib/programs";
import { listScopedLocationOptions } from "../locations";
import { quizItems, signoffItems, stageLabels, stageProblem, stageShifts } from "../../lib/family/journey";
import { programTemplate, STANDARD_TEMPLATE_NAME } from "../../lib/family/template";
import { requireFamily, requireText } from "./access";
import { syncImages } from "./images";
import { fileUrls } from "./journey";
import {
  moduleBlockValidator,
  moduleContentFields,
  moduleStatusValidator,
  stageValidator,
} from "./schema";

const MAX_STAGES = 40;
export const MAX_BLOCKS = 40;
const MAX_ITEMS = 40;
const MAX_MODULES = 200;
const MAX_CHOICES = 6;

// Plans and modules are shared across locations, so it takes access to all of them.
export async function requireEditor(ctx: MutationCtx) {
  const auth = await requireFamily(ctx, "family.content");
  requireAllLocationAccess(auth);
  return auth;
}

const locationIdsValidator = v.union(v.array(v.id("locations")), v.null());

async function requireProgram(ctx: MutationCtx, programId: Id<"familyPrograms">) {
  const auth = await requireEditor(ctx);
  const program = await ctx.db.get("familyPrograms", programId);
  if (program?.organizationId !== auth.organizationId) {
    throw new ConvexError("Planen blev ikke fundet");
  }
  return { auth, program };
}

const usesModule = (program: Doc<"familyPrograms">, moduleId: Id<"familyModules">) =>
  program.stages.some((stage) => stage.moduleIds.includes(moduleId));

/** null is every location. */
export async function readLocationIds(
  ctx: MutationCtx,
  organizationId: string,
  locationIds: Id<"locations">[] | null,
) {
  if (!locationIds) return null;
  if (!locationIds.length || locationIds.length > 200) {
    throw new ConvexError("Vælg mindst én lokation");
  }
  for (const locationId of locationIds) {
    await requireOrganizationLocation(ctx, organizationId, locationId);
  }
  return [...new Set(locationIds)];
}

/** Everyone who follows a plan now or has been invited to it. */
async function currentEmployees(ctx: QueryCtx | MutationCtx, organizationId: string) {
  const rows = await Promise.all(
    (["invited", "active"] as const).map((status) =>
      ctx.db
        .query("familyEmployees")
        .withIndex("by_organizationId_and_status", (q) =>
          q.eq("organizationId", organizationId).eq("status", status),
        )
        .take(1_000),
    ),
  );
  return rows.flat();
}

export const listPrograms = query({
  args: {},
  returns: v.object({
    programs: v.array(
      v.object({
        id: v.id("familyPrograms"),
        name: v.string(),
        template: v.boolean(),
        locationIds: locationIdsValidator,
        stages: v.number(),
        modules: v.number(),
        employees: v.number(),
      }),
    ),
    locations: v.array(v.object({ id: v.id("locations"), name: v.string() })),
    canEdit: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireFamily(ctx, "family.content");
    const [programs, employees, locations] = await Promise.all([
      loadPrograms(ctx, auth.organizationId),
      currentEmployees(ctx, auth.organizationId),
      listScopedLocationOptions(ctx, auth.organizationId, { all: true, ids: new Set() }),
    ]);
    const known = new Set(locations.map(({ id }) => id));
    const followed = employees.map((row) => employeeProgram(programs, row)?._id);
    return {
      programs: programs.map((row) => ({
        id: row._id,
        name: programName(row),
        template: row.template ?? false,
        // Leaves out locations that were deleted later.
        locationIds: row.locationIds?.filter((id) => known.has(id)) ?? null,
        stages: row.stages.length,
        modules: row.stages.reduce((sum, stage) => sum + stage.moduleIds.length, 0),
        employees: followed.filter((id) => id === row._id).length,
      })),
      locations,
      canEdit: auth.locationScope.all,
    };
  },
});

export const getProgram = query({
  args: { programId: v.string() },
  returns: v.union(
    v.object({
      id: v.id("familyPrograms"),
      name: v.string(),
      template: v.boolean(),
      stages: v.array(stageValidator.extend({ label: v.string() })),
      // Every module in the organization, also the ones only used in other plans.
      modules: v.array(
        v.object({
          id: v.id("familyModules"),
          title: v.string(),
          minutes: v.number(),
          required: v.boolean(),
          status: moduleContentFields.status,
          // Points for the onboarder, quiz questions and blocks in the module.
          items: v.number(),
          questions: v.number(),
          blocks: v.number(),
          // Names of the other plans and templates that use it.
          usedIn: v.array(v.string()),
        }),
      ),
      canEdit: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx, "family.content");
    const id = ctx.db.normalizeId("familyPrograms", args.programId);
    const program = id && (await ctx.db.get("familyPrograms", id));
    if (!program || program.organizationId !== auth.organizationId) return null;
    const [modules, programs] = await Promise.all([
      loadModules(ctx, auth.organizationId),
      loadPrograms(ctx, auth.organizationId),
    ]);
    const others = programs.filter((row) => row._id !== program._id);
    const labels = stageLabels(program.stages);
    const shifts = stageShifts(program.stages);
    return {
      id: program._id,
      name: programName(program),
      template: program.template ?? false,
      stages: program.stages.map((stage) => ({
        ...stage,
        shift: shifts.get(stage.id) ?? null,
        label: labels.get(stage.id) ?? "",
      })),
      modules: [...modules.values()]
        .map((row) => ({
          id: row._id,
          title: row.title,
          minutes: row.minutes,
          required: row.required,
          status: row.status,
          items: signoffItems(row.blocks).length,
          questions: quizItems(row.blocks).length,
          blocks: row.blocks.length,
          usedIn: others.filter((other) => usesModule(other, row._id)).map(programName),
        }))
        .sort((a, b) => a.title.localeCompare(b.title, "da")),
      canEdit: auth.locationScope.all,
    };
  },
});

async function insertProgram(
  ctx: MutationCtx,
  auth: { organizationId: string; userName: string },
  fields: Pick<Doc<"familyPrograms">, "name" | "template" | "locationIds" | "stages">,
) {
  return await ctx.db.insert("familyPrograms", {
    organizationId: auth.organizationId,
    ...fields,
    updatedAt: Date.now(),
    updatedByName: auth.userName,
  });
}

/** Creates a plan or template, either empty or with the steps of another one. */
export const createProgram = mutation({
  args: {
    name: v.string(),
    template: v.boolean(),
    locationIds: locationIdsValidator,
    // "standard" is the template that comes with the app.
    source: v.union(v.id("familyPrograms"), v.literal("standard"), v.null()),
  },
  returns: v.id("familyPrograms"),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const programs = await loadPrograms(ctx, auth.organizationId);
    if (programs.length >= MAX_PROGRAMS) {
      throw new ConvexError(`Der kan højst være ${MAX_PROGRAMS} planer og skabeloner`);
    }
    const source = programs.find((row) => row._id === args.source);
    if (args.source && args.source !== "standard" && !source) {
      throw new ConvexError("Planen, du vil starte fra, blev ikke fundet");
    }
    return await insertProgram(ctx, auth, {
      name: requireText(args.name, "Navn", 80),
      template: args.template,
      locationIds: args.template
        ? null
        : await readLocationIds(ctx, auth.organizationId, args.locationIds),
      stages:
        args.source === "standard" ? await standardStages(ctx, auth) : (source?.stages ?? []),
    });
  },
});

export const updateProgram = mutation({
  args: {
    programId: v.id("familyPrograms"),
    name: v.string(),
    locationIds: locationIdsValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, program } = await requireProgram(ctx, args.programId);
    if (args.locationIds && !program.template) {
      // Those who follow the plan without having chosen it stay on it as well.
      const [programs, employees] = await Promise.all([
        loadPrograms(ctx, auth.organizationId),
        currentEmployees(ctx, auth.organizationId),
      ]);
      for (const row of employees) {
        if (row.programId || employeeProgram(programs, row)?._id !== program._id) continue;
        await ctx.db.patch("familyEmployees", row._id, { programId: program._id });
      }
    }
    await ctx.db.patch("familyPrograms", program._id, {
      name: requireText(args.name, "Navn", 80),
      locationIds: program.template
        ? null
        : await readLocationIds(ctx, auth.organizationId, args.locationIds),
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
    return null;
  },
});

/** The modules stay, since other plans may use them. */
export const removeProgram = mutation({
  args: { programId: v.id("familyPrograms") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, program } = await requireProgram(ctx, args.programId);
    const [programs, employees] = await Promise.all([
      loadPrograms(ctx, auth.organizationId),
      currentEmployees(ctx, auth.organizationId),
    ]);
    if (employees.some((row) => employeeProgram(programs, row)?._id === program._id)) {
      throw new ConvexError(
        "Der er medarbejdere på planen. Vælg en anden plan til dem, før du sletter den",
      );
    }
    await ctx.db.delete("familyPrograms", program._id);
    return null;
  },
});

async function writeStages(
  ctx: MutationCtx,
  auth: { userName: string },
  programId: Id<"familyPrograms">,
  stages: Infer<typeof stageValidator>[],
) {
  await ctx.db.patch("familyPrograms", programId, {
    stages,
    updatedAt: Date.now(),
    updatedByName: auth.userName,
  });
}

export const saveProgram = mutation({
  args: { programId: v.id("familyPrograms"), stages: v.array(stageValidator) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, program } = await requireProgram(ctx, args.programId);
    if (args.stages.length > MAX_STAGES) {
      throw new ConvexError(`Planen kan højst have ${MAX_STAGES} moduler`);
    }
    if (new Set(args.stages.map((stage) => stage.id)).size !== args.stages.length) {
      throw new ConvexError("To moduler har samme id. Genindlæs siden, og prøv igen");
    }
    const used = args.stages.flatMap((stage) => stage.moduleIds);
    if (new Set(used).size !== used.length) {
      throw new ConvexError("En lektion kan kun ligge ét sted i planen");
    }
    for (const moduleId of used) {
      const training = await ctx.db.get("familyModules", moduleId);
      if (training?.organizationId !== auth.organizationId || training.courseId) {
        throw new ConvexError("En lektion i planen blev ikke fundet");
      }
    }
    await writeStages(
      ctx,
      auth,
      program._id,
      args.stages.map((stage) => {
        const problem = stageProblem(stage);
        if (problem) throw new ConvexError(`${stage.title}: ${problem.message}`);
        return {
          id: requireText(stage.id, "Id", 60),
          kind: stage.kind,
          title: requireText(stage.title, "Titel på modul", 80),
          goal: requireText(stage.goal, "Mål", 600, false),
          verify: requireText(stage.verify, "Kontrol", 600, false),
          shift: stage.kind === "shift" ? (stage.shift ?? null) : null,
          day: stage.kind === "checkin" ? stage.day : null,
          deadline: stage.deadline ?? null,
          moduleIds: stage.moduleIds,
        };
      }),
    );
    return null;
  },
});

/** Deletes a step. Its modules can go with it, except those other plans use. */
export const removeStage = mutation({
  args: { programId: v.id("familyPrograms"), stageId: v.string(), removeModules: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { auth, program } = await requireProgram(ctx, args.programId);
    const removed = program.stages.find((stage) => stage.id === args.stageId);
    if (!removed) return null;
    await writeStages(
      ctx,
      auth,
      program._id,
      program.stages.filter((stage) => stage !== removed),
    );
    if (!args.removeModules) return null;
    const others = (await loadPrograms(ctx, auth.organizationId)).filter(
      (row) => row._id !== program._id,
    );
    for (const moduleId of removed.moduleIds) {
      if (others.some((row) => usesModule(row, moduleId))) continue;
      const row = await ctx.db.get("familyModules", moduleId);
      if (row) await deleteModule(ctx, row);
    }
    return null;
  },
});

type Block = Infer<typeof moduleBlockValidator>;

export function cleanBlock(block: Block): Block {
  const id = requireText(block.id, "Id", 60);
  switch (block.type) {
    case "text":
      return {
        id,
        type: block.type,
        heading: requireText(block.heading, "Overskrift", 120, false),
        body: requireText(block.body, "Tekst", 5_000),
      };
    case "why":
      return { id, type: block.type, body: requireText(block.body, "Hvorfor", 2_000) };
    case "checklist":
      return {
        id,
        type: block.type,
        heading: requireText(block.heading, "Overskrift", 120, false),
        items: requireItems(block.items, "Tjeklisten").map((item) => ({
          id: requireText(item.id, "Id", 60),
          term: requireText(item.term, "Punkt", 120),
          explanation: requireText(item.explanation, "Forklaring", 1_000, false),
        })),
      };
    case "questions":
      return {
        id,
        type: block.type,
        items: requireItems(block.items, "Spørgsmålene").map((item) => ({
          id: requireText(item.id, "Id", 60),
          text: requireText(item.text, "Spørgsmål", 500),
        })),
      };
    case "exercise":
      return {
        id,
        type: block.type,
        title: requireText(block.title, "Øvelsens navn", 120),
        instructions: requireText(block.instructions, "Instruktion", 2_000),
        criteria: requireText(block.criteria, "Krav for at bestå", 1_000),
      };
    case "quiz":
      return {
        id,
        type: block.type,
        items: requireItems(block.items, "Quizzen").map((item) => {
          if (item.choices.length < 2 || item.choices.length > MAX_CHOICES) {
            throw new ConvexError(
              `Et quizspørgsmål skal have mellem 2 og ${MAX_CHOICES} svarmuligheder`,
            );
          }
          const choices = item.choices.map((choice) => ({
            id: requireText(choice.id, "Id", 60),
            text: requireText(choice.text, "Svarmulighed", 200),
          }));
          if (new Set(choices.map((choice) => choice.id)).size !== choices.length) {
            throw new ConvexError("To svar har samme id. Genindlæs siden, og prøv igen");
          }
          if (!choices.some((choice) => choice.id === item.correctId)) {
            throw new ConvexError("Markér det rigtige svar på alle quizspørgsmål");
          }
          return {
            id: requireText(item.id, "Id", 60),
            text: requireText(item.text, "Quizspørgsmål", 300),
            choices,
            correctId: item.correctId,
            explanation: requireText(item.explanation, "Forklaring", 500, false),
          };
        }),
      };
    case "video":
      return {
        id,
        type: block.type,
        storageId: block.storageId,
        caption: requireText(block.caption, "Videotekst", 300, false),
      };
    case "image":
      return {
        id,
        type: block.type,
        storageId: block.storageId,
        alt: requireText(block.alt, "Billedbeskrivelse", 200),
        caption: requireText(block.caption, "Billedtekst", 300, false),
      };
    case "link": {
      const url = requireText(block.url, "Link", 500);
      if (!/^https:\/\/[^\s]+$/i.test(url) && !/^\/(?![/\\])[^\s]*$/.test(url)) {
        throw new ConvexError("Et link skal starte med https://");
      }
      return { id, type: block.type, label: requireText(block.label, "Linktekst", 120), url };
    }
  }
}

function requireItems<T>(items: T[], label: string) {
  if (!items.length || items.length > MAX_ITEMS) {
    throw new ConvexError(`${label} skal have mellem 1 og ${MAX_ITEMS} punkter`);
  }
  return items;
}

const contentValidator = v.object(moduleContentFields);

function cleanModule(input: Infer<typeof contentValidator>) {
  if (!Number.isInteger(input.minutes) || input.minutes < 0 || input.minutes > 480) {
    throw new ConvexError("Varigheden skal være mellem 0 og 480 minutter");
  }
  if (input.blocks.length > MAX_BLOCKS) {
    throw new ConvexError(`En lektion kan højst have ${MAX_BLOCKS} blokke`);
  }
  const blocks = input.blocks.map(cleanBlock);
  if (input.status === "published" && !blocks.length) {
    throw new ConvexError("Tilføj indhold, før du udgiver");
  }
  const ids = [
    ...blocks.map((block) => block.id),
    ...blocks.flatMap((block) => ("items" in block ? block.items.map(({ id }) => id) : [])),
  ];
  if (new Set(ids).size !== ids.length) {
    throw new ConvexError("To punkter har samme id. Genindlæs siden, og prøv igen");
  }
  return {
    title: requireText(input.title, "Titel", 100),
    summary: requireText(input.summary, "Kort beskrivelse", 300, false),
    minutes: input.minutes,
    required: input.required,
    status: input.status,
    blocks,
  };
}

export function fileIds(blocks: Block[], type: "image" | "video") {
  return blocks.flatMap((block) => (block.type === type ? [block.storageId] : []));
}

export async function insertModule(
  ctx: MutationCtx,
  auth: { organizationId: string; userName: string },
  title: string,
  courseId?: Id<"familyCourses">,
) {
  return await ctx.db.insert("familyModules", {
    organizationId: auth.organizationId,
    courseId,
    title: requireText(title, "Titel", 100),
    summary: "",
    minutes: 15,
    required: true,
    status: "draft",
    blocks: [],
    updatedAt: Date.now(),
    updatedByName: auth.userName,
  });
}

export async function deleteModule(ctx: MutationCtx, row: Doc<"familyModules">) {
  // Sign-offs keep the title and points they were given on, so history survives.
  await syncImages(ctx, row.organizationId, row._id, []);
  await ctx.db.delete("familyModules", row._id);
}

async function syncModuleFiles(
  ctx: MutationCtx,
  organizationId: string,
  moduleId: Id<"familyModules">,
  blocks: Block[],
) {
  await syncImages(
    ctx,
    organizationId,
    moduleId,
    fileIds(blocks, "image"),
    fileIds(blocks, "video"),
  );
}

async function getOwnModule(
  ctx: MutationCtx,
  organizationId: string,
  moduleId: Id<"familyModules">,
) {
  const row = await ctx.db.get("familyModules", moduleId);
  if (!row || row.organizationId !== organizationId) {
    throw new ConvexError("Lektionen blev ikke fundet");
  }
  return row;
}

export const getModuleForEdit = query({
  args: { moduleId: v.string() },
  returns: v.union(
    v.object({
      ...moduleContentFields,
      id: v.id("familyModules"),
      images: v.array(v.object({ storageId: v.id("_storage"), url: v.string() })),
      updatedAt: v.number(),
      updatedByName: v.string(),
      // The plans and templates that use the module, and where it sits in them.
      programs: v.array(
        v.object({
          id: v.id("familyPrograms"),
          name: v.string(),
          template: v.boolean(),
          stage: v.object({ id: v.string(), label: v.string() }),
        }),
      ),
      // The course the lesson is in, and its place there.
      course: v.union(
        v.object({ id: v.id("familyCourses"), title: v.string(), position: v.number() }),
        v.null(),
      ),
      canEdit: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const auth = await requireFamily(ctx, "family.content");
    const id = ctx.db.normalizeId("familyModules", args.moduleId);
    const row = id && (await ctx.db.get("familyModules", id));
    if (!row || row.organizationId !== auth.organizationId) return null;
    const course = row.courseId ? await ctx.db.get("familyCourses", row.courseId) : null;
    const programs = course ? [] : await loadPrograms(ctx, auth.organizationId);
    return {
      id: row._id,
      title: row.title,
      summary: row.summary,
      minutes: row.minutes,
      required: row.required,
      status: row.status,
      blocks: row.blocks,
      images: await fileUrls(ctx, row.blocks),
      updatedAt: row.updatedAt,
      updatedByName: row.updatedByName,
      programs: programs.flatMap((program) => {
        const stage = program.stages.find((item) => item.moduleIds.includes(row._id));
        if (!stage) return [];
        return [
          {
            id: program._id,
            name: programName(program),
            template: program.template ?? false,
            stage: { id: stage.id, label: stageLabels(program.stages).get(stage.id) ?? "" },
          },
        ];
      }),
      course: course && {
        id: course._id,
        title: course.title,
        position: course.lessonIds.indexOf(row._id) + 1,
      },
      canEdit: auth.locationScope.all,
    };
  },
});

export const createModule = mutation({
  args: { programId: v.id("familyPrograms"), title: v.string(), stageId: v.string() },
  returns: v.id("familyModules"),
  handler: async (ctx, args) => {
    const { auth, program } = await requireProgram(ctx, args.programId);
    if (!program.stages.some((stage) => stage.id === args.stageId)) {
      throw new ConvexError("Modulet findes ikke længere i planen");
    }
    const modules = await loadModules(ctx, auth.organizationId);
    if (modules.size >= MAX_MODULES) {
      throw new ConvexError(`Der kan højst være ${MAX_MODULES} lektioner`);
    }
    const moduleId = await insertModule(ctx, auth, args.title);
    await writeStages(
      ctx,
      auth,
      program._id,
      program.stages.map((stage) =>
        stage.id === args.stageId
          ? { ...stage, moduleIds: [...stage.moduleIds, moduleId] }
          : stage,
      ),
    );
    return moduleId;
  },
});

/** Copies a module as a draft and puts the copy right after it in the given plan or its course. */
export const duplicateModule = mutation({
  args: {
    moduleId: v.id("familyModules"),
    programId: v.optional(v.id("familyPrograms")),
  },
  returns: v.id("familyModules"),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnModule(ctx, auth.organizationId, args.moduleId);
    const course = row.courseId ? await ctx.db.get("familyCourses", row.courseId) : null;
    const { program } = args.programId
      ? await requireProgram(ctx, args.programId)
      : { program: null };
    if (course) requireRoomForLesson(course);
    else if ((await loadModules(ctx, auth.organizationId)).size >= MAX_MODULES) {
      throw new ConvexError(`Der kan højst være ${MAX_MODULES} lektioner`);
    }
    const copyId = await ctx.db.insert("familyModules", {
      organizationId: auth.organizationId,
      courseId: row.courseId,
      title: `${row.title.slice(0, 92)} (kopi)`,
      summary: row.summary,
      minutes: row.minutes,
      required: row.required,
      status: "draft",
      blocks: row.blocks,
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
    await syncModuleFiles(ctx, auth.organizationId, copyId, row.blocks);
    const withCopy = (ids: Id<"familyModules">[]) =>
      ids.flatMap((id) => (id === row._id ? [id, copyId] : [id]));
    if (course) {
      await ctx.db.patch("familyCourses", course._id, { lessonIds: withCopy(course.lessonIds) });
    }
    if (program && usesModule(program, row._id)) {
      await writeStages(
        ctx,
        auth,
        program._id,
        program.stages.map((stage) => ({ ...stage, moduleIds: withCopy(stage.moduleIds) })),
      );
    }
    return copyId;
  },
});

/** Publishes or hides a module without opening it. Saved content is already checked. */
export const setModuleStatus = mutation({
  args: { moduleId: v.id("familyModules"), status: moduleStatusValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnModule(ctx, auth.organizationId, args.moduleId);
    if (args.status === "published" && !row.blocks.length) {
      throw new ConvexError("Tilføj indhold, før du udgiver");
    }
    await ctx.db.patch("familyModules", row._id, {
      status: args.status,
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
    return null;
  },
});

export const saveModule = mutation({
  args: {
    moduleId: v.id("familyModules"),
    // Stops two editors from overwriting each other.
    expectedUpdatedAt: v.number(),
    content: contentValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnModule(ctx, auth.organizationId, args.moduleId);
    if (row.updatedAt !== args.expectedUpdatedAt) {
      throw new ConvexError(
        `${row.updatedByName} har rettet indholdet imens. Genindlæs siden for at se ændringerne`,
      );
    }
    const content = cleanModule(args.content);
    await ctx.db.patch("familyModules", row._id, {
      ...content,
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
    await syncModuleFiles(ctx, auth.organizationId, row._id, content.blocks);
    return null;
  },
});

export const removeModule = mutation({
  args: { moduleId: v.id("familyModules") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnModule(ctx, auth.organizationId, args.moduleId);
    const course = row.courseId ? await ctx.db.get("familyCourses", row.courseId) : null;
    if (course) {
      await ctx.db.patch("familyCourses", course._id, {
        lessonIds: course.lessonIds.filter((id) => id !== row._id),
      });
    }
    for (const program of await loadPrograms(ctx, auth.organizationId)) {
      if (!usesModule(program, row._id)) continue;
      await writeStages(
        ctx,
        auth,
        program._id,
        program.stages.map((stage) => ({
          ...stage,
          moduleIds: stage.moduleIds.filter((id) => id !== row._id),
        })),
      );
    }
    await deleteModule(ctx, row);
    return null;
  },
});

/**
 * The template that comes with the app. Modules that already exist with the same title are
 * used as they are, so nothing is overwritten or made twice.
 */
async function standardStages(
  ctx: MutationCtx,
  auth: { organizationId: string; userName: string },
) {
  const now = Date.now();
  const existing = await loadModules(ctx, auth.organizationId);
  const byTitle = new Map([...existing.values()].map((row) => [row.title, row._id]));
  const missing = programTemplate
    .flatMap((stage) => stage.modules)
    .filter((training) => !byTitle.has(training.title));
  if (existing.size + missing.length > MAX_MODULES) {
    throw new ConvexError(`Der kan højst være ${MAX_MODULES} lektioner`);
  }
  const created = [];
  for (const [stageIndex, stage] of programTemplate.entries()) {
    const moduleIds: Id<"familyModules">[] = [];
    for (const [moduleIndex, training] of stage.modules.entries()) {
      const known = byTitle.get(training.title);
      if (known) {
        moduleIds.push(known);
        continue;
      }
      const content = cleanModule({
        title: training.title,
        summary: training.summary,
        minutes: training.minutes,
        required: true,
        status: training.status,
        blocks: training.blocks.map((block, blockIndex): Block => {
          const id = `s${stageIndex}m${moduleIndex}b${blockIndex}`;
          if (block.type === "checklist") {
            return {
              ...block,
              id,
              items: block.items.map((item, index) => ({ ...item, id: `${id}i${index}` })),
            };
          }
          if (block.type === "questions") {
            return {
              ...block,
              id,
              items: block.items.map((text, index) => ({ text, id: `${id}i${index}` })),
            };
          }
          if (block.type === "quiz") {
            return {
              ...block,
              id,
              items: block.items.map((item, index) => ({
                id: `${id}i${index}`,
                text: item.text,
                choices: item.choices.map((text, choice) => ({
                  id: `${id}i${index}c${choice}`,
                  text,
                })),
                correctId: `${id}i${index}c${item.correct}`,
                explanation: item.explanation,
              })),
            };
          }
          return { ...block, id };
        }),
      });
      moduleIds.push(
        await ctx.db.insert("familyModules", {
          organizationId: auth.organizationId,
          ...content,
          updatedAt: now,
          updatedByName: auth.userName,
        }),
      );
    }
    created.push({
      id: `stage${stageIndex}`,
      kind: stage.kind,
      title: stage.title,
      goal: stage.goal,
      verify: stage.verify,
      day: stage.day,
      moduleIds,
    });
  }
  return created;
}

/** The first plan, together with the template it came from. */
export const createFromTemplate = mutation({
  args: {},
  returns: v.id("familyPrograms"),
  handler: async (ctx) => {
    const auth = await requireEditor(ctx);
    if ((await loadPrograms(ctx, auth.organizationId)).length) {
      throw new ConvexError("Der findes allerede en onboardingplan");
    }
    const stages = await standardStages(ctx, auth);
    const shared = { name: STANDARD_TEMPLATE_NAME, locationIds: null, stages };
    await insertProgram(ctx, auth, { ...shared, template: true });
    return await insertProgram(ctx, auth, { ...shared, template: false });
  },
});
