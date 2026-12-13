import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);

export const toneSchema = z.enum(["Authoritative", "Witty", "Minimalist", "Empathetic"]);
export const platformSchema = z.enum(["FACEBOOK", "INSTAGRAM"]);
export const briefSchema = z.object({
  name: text(100),
  description: text(4000),
  topic: text(160),
  audience: text(160),
  tone: toneSchema,
  target: z.enum(["FACEBOOK", "INSTAGRAM", "BOTH"]),
}).strict();

export const copySchema = z.object({
  caption: text(1800),
  hashtags: z.array(text(45).regex(/^#[\p{L}\p{M}\p{N}_]+$/u)).max(12)
    .refine((values) => new Set(values.map((value) => value.toLowerCase())).size === values.length, "Hashtags must be unique"),
  cta: text(120),
}).strict();

export const postStatusSchema = z.enum([
  "DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "QUEUED", "SCHEDULED", "PROCESSING", "PUBLISHED", "FAILED",
]);

export const jobStatusSchema = z.enum(["QUEUED", "SCHEDULED", "PROCESSING", "PUBLISHED", "FAILED"]);

export const findingSchema = z.object({ claim: text(1800), reason: text(600) }).strict();
export const reviewSchema = z.object({ findings: z.array(findingSchema).max(20) }).strict();
export const versionSchema = z.object({ version: z.number().int().nonnegative() }).strict();
export const updateSchema = copySchema.merge(versionSchema);
export const approvalSchema = versionSchema.extend({ action: z.enum(["submit", "approve", "reject"]), note: text(500).optional() })
  .refine((input) => input.action === "reject" || input.note === undefined, { path: ["note"], message: "Notes are only accepted on rejection." });
export const regenerateSchema = versionSchema.extend({ instruction: text(400) });
export const publishSchema = versionSchema.partial().extend({ scheduledAt: z.string().datetime({ offset: true }).optional(), confirmLive: z.literal(true).optional() });
export const idSchema = z.string().cuid();
export const loginSchema = z.object({ email: z.string().trim().email().max(254), password: text(128) }).strict();
export const settingsSchema = z.object({ simulateFailure: z.boolean() }).strict();
export const pageSchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();
export const overviewQuerySchema = z.object({ week: z.enum(["previous", "current", "next"]).default("current") }).strict();
const queryText = z.string().trim().max(120).optional();
export const postQuerySchema = pageSchema.extend({ status: postStatusSchema.optional(), review: z.enum(["true"]).optional(), q: queryText, flagged: z.enum(["true"]).optional() });
export const jobQuerySchema = pageSchema.extend({ status: jobStatusSchema.optional(), q: queryText });
export const emptySchema = z.object({}).strict();

export type Decision = z.infer<typeof approvalSchema>;
