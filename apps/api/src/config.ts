import { fileURLToPath } from "node:url";
import { config as dotenv } from "dotenv";
import { z } from "zod";

dotenv({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });

const environment = z.object({
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  AUTH_SECRET: z.string().min(32),
  COOKIE_SECURE: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  DEMO_EMAIL: z.string().email().default("demo@rudra.ai"),
  DEMO_PASSWORD: z.string().min(8),
  AI_PROVIDER: z.enum(["local", "gemini"]).default("local"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default("gemini-3.6-flash"),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).optional(),
  META_PUBLIC_MEDIA_URL: z.string().url().startsWith("https://").optional(),
  QUEUE_NAME: z.string().regex(/^[a-zA-Z0-9_-]+$/).default("social-publish"),
}).refine((value) => value.AI_PROVIDER !== "gemini" || Boolean(value.GEMINI_API_KEY?.trim()), {
  message: "GEMINI_API_KEY is required in Gemini mode.",
  path: ["GEMINI_API_KEY"],
});

export function readConfig() {
  return environment.parse({ ...process.env, META_PUBLIC_MEDIA_URL: process.env.META_PUBLIC_MEDIA_URL || process.env.RENDER_EXTERNAL_URL });
}

export type Config = ReturnType<typeof readConfig>;
