import { z } from "zod";
import { ERROR_CODES } from "./errors";

/* Study context: how the learner studies a subject. Independent learning needs no institution, level or template. */
export const SUBJECT_CONTEXTS = ["school", "tertiary", "independent"] as const;
export const subjectContextSchema = z.enum(SUBJECT_CONTEXTS);
export type SubjectContext = z.infer<typeof subjectContextSchema>;

const label = z.string().trim().min(1).max(60);

export const subjectSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  description: z.string(),
  context: subjectContextSchema,
  levelLabel: z.string().nullable(),
  periodLabel: z.string().nullable(),
  /** Set when the subject was started from a curriculum template (a copy, never a live link). */
  curriculumNodeId: z.string().uuid().nullable(),
  curriculumTemplateTitle: z.string().nullable(),
  status: z.enum(["active", "archived"]),
  materialCount: z.number().int().min(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SubjectDto = z.infer<typeof subjectSchema>;

export const createSubjectSchema = z
  .object({
    title: z.string().trim().min(1, "Give the subject a name.").max(120),
    description: z.string().trim().max(600).default(""),
    /** When omitted: taken from the template if one is chosen, otherwise "independent". */
    context: subjectContextSchema.optional(),
    levelLabel: label.nullish().transform((v) => v ?? null),
    periodLabel: label.nullish().transform((v) => v ?? null),
    /** Start from a template node (a subject, course or module). Title, level and period default from it. */
    curriculumNodeId: z.string().uuid().nullish().transform((v) => v ?? null),
  })
  .strict();
export type CreateSubjectInput = z.infer<typeof createSubjectSchema>;

export const updateSubjectSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(600),
    context: subjectContextSchema,
    levelLabel: label.nullable(),
    periodLabel: label.nullable(),
    status: z.enum(["active", "archived"]),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });
export type UpdateSubjectInput = z.infer<typeof updateSubjectSchema>;

/* Materials */
export const MATERIAL_STATUSES = ["awaiting_upload", "queued", "processing", "ready", "failed", "cancelled"] as const;
export const materialStatusSchema = z.enum(MATERIAL_STATUSES);
export type MaterialStatus = z.infer<typeof materialStatusSchema>;

export const materialSchema = z.object({
  id: z.string().uuid(),
  subjectId: z.string().uuid(),
  kind: z.enum(["file", "pasted_text"]),
  /** synthetic: sample content that ships with the app. learner: the learner's own content. */
  dataSource: z.enum(["learner", "synthetic"]),
  title: z.string(),
  originalFilename: z.string().nullable(),
  format: z.enum(["text", "markdown", "pdf", "docx", "pptx"]).nullable(),
  sizeBytes: z.number().int().nullable(),
  status: materialStatusSchema,
  /** While processing: the stage in progress. After a failure: the stage that failed. */
  stage: z.string().nullable(),
  errorCode: z.enum(ERROR_CODES).nullable(),
  errorMessage: z.string().nullable(),
  pageCount: z.number().int().nullable(),
  charCount: z.number().int().nullable(),
  createdAt: z.string(),
  processedAt: z.string().nullable(),
});
export type MaterialDto = z.infer<typeof materialSchema>;

export const materialListSchema = z.object({
  materials: z.array(materialSchema),
  /** True when a worker has reported recently. A queued material with no worker is waiting, not progressing. */
  workerAlive: z.boolean(),
});
export type MaterialListDto = z.infer<typeof materialListSchema>;

export const addPastedTextSchema = z
  .object({
    title: z.string().trim().min(1, "Give the material a title.").max(200),
    text: z.string().min(20, "Paste a little more content.").max(200_000, "That text is too long. Split it into parts."),
  })
  .strict();
export type AddPastedTextInput = z.infer<typeof addPastedTextSchema>;

export const declareUploadSchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    contentType: z.string().trim().max(150).default(""),
    size: z.number().int().positive(),
    title: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type DeclareUploadInput = z.infer<typeof declareUploadSchema>;

export const uploadIntentSchema = z.object({
  material: materialSchema,
  upload: z.object({ method: z.literal("PUT"), url: z.string(), headers: z.record(z.string(), z.string()) }),
});
export type UploadIntentDto = z.infer<typeof uploadIntentSchema>;

export const materialTextSchema = z.object({
  material: materialSchema,
  sections: z.array(
    z.object({
      id: z.string().uuid(),
      ordinal: z.number().int(),
      heading: z.string().nullable(),
      pageStart: z.number().int().nullable(),
      pageEnd: z.number().int().nullable(),
      text: z.string(),
    }),
  ),
});
export type MaterialTextDto = z.infer<typeof materialTextSchema>;

/* Curriculum (read-only for learners) */
export const curriculumNodeKindSchema = z.enum(["level", "subject", "course", "module", "topic", "objective"]);
export const curriculumTemplateSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  audience: z.enum(["school", "tertiary", "general"]),
  region: z.string().nullable(),
  sourceNote: z.string(),
  version: z.number().int(),
});
export type CurriculumTemplateDto = z.infer<typeof curriculumTemplateSchema>;

export const curriculumNodeSchema = z.object({
  id: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  kind: curriculumNodeKindSchema,
  code: z.string().nullable(),
  title: z.string(),
  description: z.string(),
  levelLabel: z.string().nullable(),
  periodLabel: z.string().nullable(),
  position: z.number().int(),
});
export type CurriculumNodeDto = z.infer<typeof curriculumNodeSchema>;

export const curriculumTreeSchema = z.object({
  template: curriculumTemplateSchema,
  nodes: z.array(curriculumNodeSchema),
});
export type CurriculumTreeDto = z.infer<typeof curriculumTreeSchema>;

/** Everything the library screens need in one call, so polling stays cheap. */
export const librarySnapshotSchema = z.object({
  subjects: z.array(subjectSchema),
  materials: z.array(materialSchema),
  workerAlive: z.boolean(),
});
export type LibrarySnapshotDto = z.infer<typeof librarySnapshotSchema>;
