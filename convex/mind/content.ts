import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { requireAllLocationAccess } from "../lib/auth";
import { requireRoomForLesson } from "../lib/courses";
import { quizItems, signoffItems, stageLabels } from "../../lib/mind/journey";
import { programTemplate } from "../../lib/mind/template";
import { requireMind, requireText } from "./access";
import { syncImages } from "./images";
import { fileUrls, loadProgram } from "./journey";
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

// The plan is shared by all locations, so it takes access to all of them.
export async function requireEditor(ctx: MutationCtx) {
  const auth = await requireMind(ctx, "mind.content");
  requireAllLocationAccess(auth);
  return auth;
}

export const getProgram = query({
  args: {},
  returns: v.object({
    stages: v.array(stageValidator.extend({ label: v.string() })),
    modules: v.array(
      v.object({
        id: v.id("mindModules"),
        title: v.string(),
        minutes: v.number(),
        required: v.boolean(),
        status: moduleContentFields.status,
        // Points for the onboarder, quiz questions and blocks in the module.
        items: v.number(),
        questions: v.number(),
        blocks: v.number(),
      }),
    ),
    canEdit: v.boolean(),
  }),
  handler: async (ctx) => {
    const auth = await requireMind(ctx, "mind.content");
    const { stages, modules } = await loadProgram(ctx, auth.organizationId);
    const labels = stageLabels(stages);
    return {
      stages: stages.map((stage) => ({ ...stage, label: labels.get(stage.id) ?? "" })),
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
        }))
        .sort((a, b) => a.title.localeCompare(b.title, "da")),
      canEdit: auth.locationScope.all,
    };
  },
});

async function writeStages(
  ctx: MutationCtx,
  auth: { organizationId: string; userName: string },
  stages: Infer<typeof stageValidator>[],
) {
  const program = await ctx.db
    .query("mindPrograms")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", auth.organizationId))
    .unique();
  const data = { stages, updatedAt: Date.now(), updatedByName: auth.userName };
  if (program) await ctx.db.patch("mindPrograms", program._id, data);
  else {
    await ctx.db.insert("mindPrograms", {
      organizationId: auth.organizationId,
      ...data,
    });
  }
}

export const saveProgram = mutation({
  args: { stages: v.array(stageValidator) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    if (args.stages.length > MAX_STAGES) {
      throw new ConvexError(`Planen kan højst have ${MAX_STAGES} trin`);
    }
    if (new Set(args.stages.map((stage) => stage.id)).size !== args.stages.length) {
      throw new ConvexError("To trin har samme id. Genindlæs siden, og prøv igen");
    }
    const used = args.stages.flatMap((stage) => stage.moduleIds);
    if (new Set(used).size !== used.length) {
      throw new ConvexError("Et modul kan kun ligge ét sted i planen");
    }
    for (const moduleId of used) {
      const training = await ctx.db.get("mindModules", moduleId);
      if (training?.organizationId !== auth.organizationId || training.courseId) {
        throw new ConvexError("Et modul i planen blev ikke fundet");
      }
    }
    await writeStages(
      ctx,
      auth,
      args.stages.map((stage) => {
        if (
          stage.kind === "checkin" &&
          !(stage.day !== null && Number.isInteger(stage.day) && stage.day >= 1 && stage.day <= 730)
        ) {
          throw new ConvexError("Vælg en dag mellem 1 og 730 for hvert check-in");
        }
        return {
          id: requireText(stage.id, "Id", 60),
          kind: stage.kind,
          title: requireText(stage.title, "Titel på trin", 80),
          goal: requireText(stage.goal, "Mål", 600, false),
          verify: requireText(stage.verify, "Kontrol", 600, false),
          day: stage.kind === "checkin" ? stage.day : null,
          moduleIds: stage.moduleIds,
        };
      }),
    );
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
      if (!/^https:\/\/[^\s]+$/i.test(url) && !/^\/mind(\/[^\s]*)?$/.test(url)) {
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
    throw new ConvexError(`Et modul kan højst have ${MAX_BLOCKS} blokke`);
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
  courseId?: Id<"mindCourses">,
) {
  return await ctx.db.insert("mindModules", {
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

export async function deleteModule(ctx: MutationCtx, row: Doc<"mindModules">) {
  // Sign-offs keep the title and points they were given on, so history survives.
  await syncImages(ctx, row.organizationId, row._id, []);
  await ctx.db.delete("mindModules", row._id);
}

async function syncModuleFiles(
  ctx: MutationCtx,
  organizationId: string,
  moduleId: Id<"mindModules">,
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
  moduleId: Id<"mindModules">,
) {
  const row = await ctx.db.get("mindModules", moduleId);
  if (!row || row.organizationId !== organizationId) {
    throw new ConvexError("Modulet blev ikke fundet");
  }
  return row;
}

export const getModuleForEdit = query({
  args: { moduleId: v.string() },
  returns: v.union(
    v.object({
      ...moduleContentFields,
      id: v.id("mindModules"),
      images: v.array(v.object({ storageId: v.id("_storage"), url: v.string() })),
      updatedAt: v.number(),
      updatedByName: v.string(),
      // Where the module sits in the plan, if it is there.
      stage: v.union(v.object({ id: v.string(), label: v.string() }), v.null()),
      // The course the lesson is in, and its place there.
      course: v.union(
        v.object({ id: v.id("mindCourses"), title: v.string(), position: v.number() }),
        v.null(),
      ),
      canEdit: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const auth = await requireMind(ctx, "mind.content");
    const id = ctx.db.normalizeId("mindModules", args.moduleId);
    const row = id && (await ctx.db.get("mindModules", id));
    if (!row || row.organizationId !== auth.organizationId) return null;
    const course = row.courseId ? await ctx.db.get("mindCourses", row.courseId) : null;
    const { stages } = course ? { stages: [] } : await loadProgram(ctx, auth.organizationId);
    const stage = stages.find((item) => item.moduleIds.includes(row._id));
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
      stage: stage ? { id: stage.id, label: stageLabels(stages).get(stage.id) ?? "" } : null,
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
  args: { title: v.string(), stageId: v.union(v.string(), v.null()) },
  returns: v.id("mindModules"),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const { stages, modules } = await loadProgram(ctx, auth.organizationId);
    if (modules.size >= MAX_MODULES) {
      throw new ConvexError(`Der kan højst være ${MAX_MODULES} moduler`);
    }
    const moduleId = await insertModule(ctx, auth, args.title);
    if (args.stageId) {
      await writeStages(
        ctx,
        auth,
        stages.map((stage) =>
          stage.id === args.stageId
            ? { ...stage, moduleIds: [...stage.moduleIds, moduleId] }
            : stage,
        ),
      );
    }
    return moduleId;
  },
});

/** Copies a module as a draft and puts the copy right after it in the plan or course. */
export const duplicateModule = mutation({
  args: { moduleId: v.id("mindModules") },
  returns: v.id("mindModules"),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnModule(ctx, auth.organizationId, args.moduleId);
    const course = row.courseId ? await ctx.db.get("mindCourses", row.courseId) : null;
    const { stages, modules } = await loadProgram(ctx, auth.organizationId);
    if (course) requireRoomForLesson(course);
    else if (modules.size >= MAX_MODULES) {
      throw new ConvexError(`Der kan højst være ${MAX_MODULES} moduler`);
    }
    const copyId = await ctx.db.insert("mindModules", {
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
    const withCopy = (ids: Id<"mindModules">[]) =>
      ids.flatMap((id) => (id === row._id ? [id, copyId] : [id]));
    if (course) {
      await ctx.db.patch("mindCourses", course._id, { lessonIds: withCopy(course.lessonIds) });
    }
    if (stages.some((stage) => stage.moduleIds.includes(row._id))) {
      await writeStages(
        ctx,
        auth,
        stages.map((stage) => ({ ...stage, moduleIds: withCopy(stage.moduleIds) })),
      );
    }
    return copyId;
  },
});

/** Publishes or hides a module without opening it. Saved content is already checked. */
export const setModuleStatus = mutation({
  args: { moduleId: v.id("mindModules"), status: moduleStatusValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnModule(ctx, auth.organizationId, args.moduleId);
    if (args.status === "published" && !row.blocks.length) {
      throw new ConvexError("Tilføj indhold, før du udgiver");
    }
    await ctx.db.patch("mindModules", row._id, {
      status: args.status,
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
    return null;
  },
});

export const saveModule = mutation({
  args: {
    moduleId: v.id("mindModules"),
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
    await ctx.db.patch("mindModules", row._id, {
      ...content,
      updatedAt: Date.now(),
      updatedByName: auth.userName,
    });
    await syncModuleFiles(ctx, auth.organizationId, row._id, content.blocks);
    return null;
  },
});

export const removeModule = mutation({
  args: { moduleId: v.id("mindModules") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireEditor(ctx);
    const row = await getOwnModule(ctx, auth.organizationId, args.moduleId);
    const course = row.courseId ? await ctx.db.get("mindCourses", row.courseId) : null;
    if (course) {
      await ctx.db.patch("mindCourses", course._id, {
        lessonIds: course.lessonIds.filter((id) => id !== row._id),
      });
    }
    const { stages } = await loadProgram(ctx, auth.organizationId);
    if (stages.some((stage) => stage.moduleIds.includes(row._id))) {
      await writeStages(
        ctx,
        auth,
        stages.map((stage) => ({
          ...stage,
          moduleIds: stage.moduleIds.filter((id) => id !== row._id),
        })),
      );
    }
    await deleteModule(ctx, row);
    return null;
  },
});

export const createFromTemplate = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const auth = await requireEditor(ctx);
    const { stages, modules } = await loadProgram(ctx, auth.organizationId);
    if (stages.length || modules.size) {
      throw new ConvexError("Der findes allerede en onboardingplan");
    }
    const now = Date.now();
    const created = [];
    for (const [stageIndex, stage] of programTemplate.entries()) {
      const moduleIds: Id<"mindModules">[] = [];
      for (const [moduleIndex, training] of stage.modules.entries()) {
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
          await ctx.db.insert("mindModules", {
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
    await writeStages(ctx, auth, created);
    return null;
  },
});
