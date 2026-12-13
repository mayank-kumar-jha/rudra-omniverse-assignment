import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { Prisma, type PrismaClient, type User } from "@prisma/client";
import { ZodError } from "zod";
import type { VolumePoint } from "@social/contracts";
import type { ContentPipeline } from "./ai.js";
import { createAuth, cookieName } from "./auth.js";
import type { Config } from "./config.js";
import { demoBrief } from "./demo.js";
import { HttpError } from "./errors.js";
import { Posts, pageSize, view } from "./posts.js";
import {
  approvalSchema, briefSchema, emptySchema, idSchema, jobQuerySchema, loginSchema,
  overviewQuerySchema, postQuerySchema, publishSchema, regenerateSchema, settingsSchema, updateSchema,
} from "./validation.js";

function pagination(count: number, page: number) {
  return { total: count, page, pages: Math.max(1, Math.ceil(count / pageSize)) };
}

export function createApp(db: PrismaClient, config: Config, pipeline: ContentPipeline) {
  const app = express();
  const auth = createAuth(config);
  const posts = new Posts(db, pipeline);
  const user = (res: Response): User => res.locals.user;
  const postId = (req: Request) => idSchema.parse(req.params.id);
  const session = (owner: User) => ({
    email: owner.email, simulateFailure: owner.simulateFailure, provider: pipeline.provider,
  });
  app.disable("x-powered-by");
  app.use(express.json({ limit: "24kb" }));
  app.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    next();
  });
  app.get("/health", async (_req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ status: "ok" });
  });
  app.use("/api", (req, _res, next) => {
    if (["POST", "PATCH"].includes(req.method) && !req.is("application/json")) {
      return next(new HttpError(415, "Send an application/json request."));
    }
    next();
  });
  app.post("/api/auth/login", rateLimit({
    windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false,
    skipSuccessfulRequests: true, validate: { xForwardedForHeader: false },
    message: { error: "Too many login attempts. Try again in a few minutes." },
  }), async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    if (!auth.matches(email, password)) throw new HttpError(401, "The email or password is incorrect.");
    const demoEmail = config.DEMO_EMAIL.toLowerCase();
    const actor = await db.user.upsert({ where: { email: demoEmail }, create: { email: demoEmail }, update: {} });
    res.cookie(cookieName, auth.sign(actor.id), { ...auth.options, maxAge: auth.lifetime }).json(session(actor));
  });
  app.post("/api/auth/logout", (req, res) => {
    emptySchema.parse(req.body);
    res.clearCookie(cookieName, auth.options).status(204).end();
  });

  app.use("/api", async (req, res, next) => {
    const userId = auth.verify(req);
    const actor = userId ? await db.user.findUnique({ where: { id: userId } }) : null;
    if (!actor) throw new HttpError(401, "Sign in to continue.");
    res.locals.user = actor;
    next();
  });
  const limitAi = rateLimit({
    windowMs: 60000, limit: 12, keyGenerator: (_req, res) => user(res).id,
    standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "Too many content requests. Try again in a minute." },
  });

  app.get("/api/session", (_req, res) => res.json(session(user(res))));
  app.patch("/api/settings", async (req, res) => {
    const settings = settingsSchema.parse(req.body);
    res.json(session(await db.user.update({ where: { id: user(res).id }, data: settings })));
  });
  app.get("/api/demo", (_req, res) => res.json(demoBrief));

  app.get("/api/overview", async (req, res) => {
    const ownerId = user(res).id;
    const { week } = overviewQuerySchema.parse(req.query);
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const offset = week === "previous" ? -7 : week === "next" ? 7 : 0;
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7) + offset);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 7);

    const [total, approved, scheduled, published, failed, featured, volume] = await db.$transaction([
      db.post.count({ where: { ownerId } }),
      db.post.count({ where: { ownerId, status: "APPROVED" } }),
      db.post.count({ where: { ownerId, status: "SCHEDULED" } }),
      db.post.count({ where: { ownerId, status: "PUBLISHED" } }),
      db.publishJob.count({ where: { status: "FAILED", post: { ownerId } } }),
      db.post.findFirst({ where: { ownerId, status: { in: ["DRAFT", "PENDING_APPROVAL", "APPROVED"] } },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }], include: view }),
      db.$queryRaw<VolumePoint[]>
        `WITH activity AS (
          SELECT date_trunc('day', receipt."createdAt") AS day, 'published' AS kind
            FROM "MockPublication" receipt
            JOIN "PublishJob" job USING ("idempotencyKey")
            JOIN "Post" post ON post.id = job."postId"
           WHERE post."ownerId" = ${ownerId} AND job.status = 'PUBLISHED'
             AND receipt."createdAt" >= ${start.toISOString()}::timestamp
             AND receipt."createdAt" < ${end.toISOString()}::timestamp
          UNION ALL
          SELECT date_trunc('day', job."scheduledAt"), 'scheduled'
            FROM "PublishJob" job JOIN "Post" post ON post.id = job."postId"
           WHERE post."ownerId" = ${ownerId} AND job.status = 'SCHEDULED'
             AND job."scheduledAt" >= ${start.toISOString()}::timestamp
             AND job."scheduledAt" < ${end.toISOString()}::timestamp
        )
        SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
               count(*) FILTER (WHERE activity.kind = 'published')::int AS published,
               count(*) FILTER (WHERE activity.kind = 'scheduled')::int AS scheduled
          FROM generate_series(${start.toISOString()}::timestamp,
                               ${end.toISOString()}::timestamp - interval '1 day', interval '1 day') AS days(day)
          LEFT JOIN activity USING (day)
         GROUP BY days.day ORDER BY days.day`,
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    res.json({ total, approved, scheduled, published, failed, featured, volume });
  });
  app.get("/api/posts", async (req, res) => {
    const { page, status, review, q, flagged } = postQuerySchema.parse(req.query);
    const where: Prisma.PostWhereInput = { ownerId: user(res).id, status };
    if (review) where.AND = { status: { in: ["DRAFT", "PENDING_APPROVAL", "REJECTED"] } };
    if (flagged) where.validation = { path: ["verdict"], equals: "FLAGGED" };
    if (q) {
      const matches = { contains: q, mode: "insensitive" as const };
      where.OR = [{ topic: matches }, { caption: matches }, { business: { name: matches } }];
    }
    const [items, count] = await db.$transaction([
      db.post.findMany({ where, include: view, skip: (page - 1) * pageSize, take: pageSize, orderBy: [{ updatedAt: "desc" }, { id: "desc" }] }),
      db.post.count({ where }),
    ]);
    res.json({ items, ...pagination(count, page) });
  });
  app.post("/api/posts/generate", limitAi, async (req, res) => {
    res.status(201).json(await posts.generate(briefSchema.parse(req.body), user(res)));
  });
  app.get("/api/posts/:id", async (req, res) => res.json(await posts.get(postId(req), user(res))));
  app.patch("/api/posts/:id", limitAi, async (req, res) => {
    const { version, ...copy } = updateSchema.parse(req.body);
    res.json(await posts.edit(postId(req), version, copy, user(res)));
  });
  app.post("/api/posts/:id/regenerate", limitAi, async (req, res) => {
    const { version, instruction } = regenerateSchema.parse(req.body);
    res.json(await posts.regenerate(postId(req), version, instruction, user(res)));
  });
  app.post("/api/posts/:id/approval", async (req, res) => {
    res.json(await posts.decision(postId(req), approvalSchema.parse(req.body), user(res)));
  });
  app.post("/api/posts/:id/publish", async (req, res) => {
    const { scheduledAt, version } = publishSchema.parse(req.body);
    const { job, created } = await posts.publish(postId(req), scheduledAt, user(res), version);
    res.status(created ? 202 : 200).json(job);
  });
  app.post("/api/posts/:id/retry", async (req, res) => {
    emptySchema.parse(req.body);
    res.status(202).json(await posts.retry(postId(req), user(res)));
  });
  app.get("/api/jobs", async (req, res) => {
    const { page, status, q } = jobQuerySchema.parse(req.query);
    const where: Prisma.PublishJobWhereInput = { status, post: { ownerId: user(res).id } };
    if (q) {
      const matches = { contains: q, mode: "insensitive" as const };
      where.OR = [{ idempotencyKey: matches }, { externalId: matches }, { post: { topic: matches } }];
    }
    const [items, count] = await db.$transaction([
      db.publishJob.findMany({ where, include: { post: { select: { id: true, topic: true, platform: true } } },
        skip: (page - 1) * pageSize, take: pageSize, orderBy: [{ updatedAt: "desc" }, { id: "desc" }] }),
      db.publishJob.count({ where }),
    ]);
    res.json({ items, ...pagination(count, page) });
  });

  app.use((_req, res) => res.status(404).json({ error: "Route not found." }));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof ZodError) {
      res.status(422).json({ error: "Some inputs are invalid.", details: error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })) });
    } else if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
    } else if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
      res.status(error.status).json({ error: "Invalid or oversized JSON body." });
    } else {
      console.error("API request failed", error);
      res.status(500).json({ error: "The service could not complete this request." });
    }
  };
  app.use(errors);
  return app;
}
