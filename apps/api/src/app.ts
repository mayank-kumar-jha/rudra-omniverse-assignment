import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { Prisma, type PrismaClient, type User } from "@prisma/client";
import { z, ZodError } from "zod";
import type { VolumePoint } from "@social/contracts";
import { createPipeline, type ContentPipeline } from "./ai.js";
import { createAuth, cookieName } from "./auth.js";
import type { Config } from "./config.js";
import { demoBrief } from "./demo.js";
import { HttpError } from "./errors.js";
import { acceptsMediaSignature, createVault, geminiKeySchema, integrationCookie, integrationsSchema, metaAccount, previewIntegrations, readCookie, sessionBinding, type Integrations } from "./integrations.js";
import { photoLimit, photoTypes } from "./photo.js";
import { Posts, jobView, pageSize, view } from "./posts.js";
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
  const vault = createVault(config.AUTH_SECRET);
  const posts = new Posts(db, pipeline);
  const binding = (req: Request) => sessionBinding(readCookie(req, cookieName) ?? "");
  const connections = (req: Request): Integrations => {
    const value = integrationsSchema.safeParse(vault.open(readCookie(req, integrationCookie), binding(req)));
    return value.success ? value.data : previewIntegrations;
  };
  const connectionView = (value: Integrations) => ({
    geminiConfigured: Boolean(value.geminiKey || config.GEMINI_API_KEY),
    deliveryMode: value.mode,
    facebookPageId: value.facebook?.id ?? null,
    instagramAccountId: value.instagram?.id ?? null,
    instagramMediaReady: Boolean(config.META_PUBLIC_MEDIA_URL),
  });
  const pipelineFor = (req: Request) => {
    const key = connections(req).geminiKey;
    return key ? createPipeline({ ...config, AI_PROVIDER: "gemini", GEMINI_API_KEY: key }) : pipeline;
  };
  const user = (res: Response): User => res.locals.user;
  const postId = (req: Request) => idSchema.parse(req.params.id);
  const session = (owner: User, value: Integrations = previewIntegrations) => ({
    email: owner.email, simulateFailure: owner.simulateFailure,
    provider: value.geminiKey ? "gemini" : pipeline.provider, deliveryMode: value.mode,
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
  app.get("/media/:id", async (req, res) => {
    const params = z.object({ expires: z.string().regex(/^\d+$/).transform(Number), sig: z.string() }).safeParse(req.query);
    const id = idSchema.safeParse(req.params.id);
    if (!id.success || !params.success || !acceptsMediaSignature(config.AUTH_SECRET, id.data, params.data.expires, params.data.sig)) {
      throw new HttpError(404, "Delivery photo not found.");
    }
    const image = await db.publishJob.findFirst({
      where: { id: id.data, deliveryMode: "LIVE" },
      select: { post: { select: { image: { select: { bytes: true } } } } },
    });
    if (!image?.post.image) throw new HttpError(404, "Delivery photo not found.");
    res.type("image/jpeg").send(Buffer.from(image.post.image.bytes));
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
    res.clearCookie(integrationCookie, auth.options).cookie(cookieName, auth.sign(actor.id), { ...auth.options, maxAge: auth.lifetime }).json(session(actor));
  });
  app.post("/api/auth/logout", (req, res) => {
    emptySchema.parse(req.body);
    res.clearCookie(integrationCookie, auth.options).clearCookie(cookieName, auth.options).status(204).end();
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
  const limitPhoto = rateLimit({ windowMs: 60000, limit: 10, keyGenerator: (_req, res) => user(res).id,
    message: { error: "Too many photo uploads. Try again in a minute." } });
  const photoQuery = z.object({ version: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(2147483647)) }).strict();

  app.get("/api/session", (req, res) => res.json(session(user(res), connections(req))));
  app.get("/api/integrations", (req, res) => res.json(connectionView(connections(req))));
  const integrationUpdate = z.object({
    geminiKey: geminiKeySchema.nullable().optional(),
    mode: z.enum(["MOCK", "LIVE"]).optional(), consent: z.literal(true).optional(),
    facebook: metaAccount.nullable().optional(),
    instagram: metaAccount.nullable().optional(),
  }).strict();
  app.patch("/api/integrations", limitAi, async (req, res) => {
    const change = integrationUpdate.parse(req.body);
    const current = connections(req);
    const next: Integrations = {
      geminiKey: change.geminiKey === null ? undefined : change.geminiKey ?? current.geminiKey,
      mode: change.mode ?? current.mode,
      facebook: change.facebook === null ? undefined : change.facebook ?? current.facebook,
      instagram: change.instagram === null ? undefined : change.instagram ?? current.instagram,
    };
    if (next.mode === "LIVE" && (!next.facebook && !next.instagram)) throw new HttpError(422, "Add a Meta connection before selecting live delivery.");
    if (change.mode === "LIVE" && !change.consent) throw new HttpError(422, "Confirm the live delivery clause before enabling it.");
    if (change.geminiKey) {
      const model = encodeURIComponent(config.GEMINI_MODEL.replace(/^models\//, ""));
      try {
        const result = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model, {
          headers: { "x-goog-api-key": change.geminiKey }, signal: AbortSignal.timeout(10000), redirect: "error",
        });
        if (!result.ok) throw new HttpError(422, "Gemini could not verify this key for the configured model.");
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(502, "Could not reach Gemini. Try again.");
      }
    }
    res.cookie(integrationCookie, vault.seal(next, binding(req)), { ...auth.options, maxAge: auth.lifetime })
      .json(connectionView(next));
  });
  app.patch("/api/settings", async (req, res) => {
    const settings = settingsSchema.parse(req.body);
    res.json(session(await db.user.update({ where: { id: user(res).id }, data: settings }), connections(req)));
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
          SELECT date_trunc('day', job."updatedAt") AS day, 'published' AS kind
            FROM "PublishJob" job
            JOIN "Post" post ON post.id = job."postId"
           WHERE post."ownerId" = ${ownerId} AND job.status = 'PUBLISHED'
             AND job."updatedAt" >= ${start.toISOString()}::timestamp
             AND job."updatedAt" < ${end.toISOString()}::timestamp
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
    res.status(201).json(await posts.generate(briefSchema.parse(req.body), user(res), pipelineFor(req)));
  });
  app.get("/api/posts/:id", async (req, res) => res.json(await posts.get(postId(req), user(res))));
  app.get("/api/posts/:id/photo", async (req, res) => {
    res.type("image/jpeg").send(Buffer.from(await posts.photo(postId(req), user(res))));
  });
  app.put("/api/posts/:id/photo", limitPhoto, express.raw({ type: photoTypes, limit: photoLimit }), async (req, res) => {
    if (!req.is(photoTypes)) throw new HttpError(415, "Choose a JPEG, PNG, or WebP image.");
    if (!Buffer.isBuffer(req.body)) throw new HttpError(422, "Choose an image to upload.");
    const { version } = photoQuery.parse(req.query);
    res.json(await posts.changePhoto(postId(req), version, user(res), req.body));
  });
  app.delete("/api/posts/:id/photo", async (req, res) => {
    const { version } = photoQuery.parse(req.query);
    res.json(await posts.changePhoto(postId(req), version, user(res)));
  });
  app.patch("/api/posts/:id", limitAi, async (req, res) => {
    const { version, ...copy } = updateSchema.parse(req.body);
    res.json(await posts.edit(postId(req), version, copy, user(res), pipelineFor(req)));
  });
  app.post("/api/posts/:id/regenerate", limitAi, async (req, res) => {
    const { version, instruction } = regenerateSchema.parse(req.body);
    res.json(await posts.regenerate(postId(req), version, instruction, user(res), pipelineFor(req)));
  });
  app.post("/api/posts/:id/approval", async (req, res) => {
    res.json(await posts.decision(postId(req), approvalSchema.parse(req.body), user(res)));
  });
  app.post("/api/posts/:id/publish", async (req, res) => {
    const { scheduledAt, version, confirmLive } = publishSchema.parse(req.body);
    const id = postId(req);
    const actor = user(res);
    const connection = connections(req);
    let live;
    if (connection.mode === "LIVE") {
      if (!confirmLive) throw new HttpError(422, "Confirm that this action publishes to your connected account.");
      const post = await posts.get(id, actor);
      const account = post.platform === "FACEBOOK" ? connection.facebook : connection.instagram;
      if (!account) throw new HttpError(422, "Add a live connection for this platform in API settings.");
      if (post.platform === "INSTAGRAM" && post.image) {
        const { width, height } = post.image;
        if (width < 320 || width / height < 0.8 || width / height > 1.91) {
          throw new HttpError(422, "Instagram needs a photo at least 320 px wide and between 4:5 and 1.91:1.");
        }
      }
      if (post.platform === "INSTAGRAM" && !config.META_PUBLIC_MEDIA_URL) {
        throw new HttpError(422, "Live Instagram posting needs a deployed HTTPS media URL.");
      }
      live = { sessionHash: binding(req), seal: (key: string) => vault.seal(account, "job:" + key) };
    }
    const { job, created } = await posts.publish(id, scheduledAt, actor, version, live);
    res.status(created ? 202 : 200).json(job);
  });
  app.post("/api/posts/:id/retry", async (req, res) => {
    const { disableSimulation, confirmLive } = z.object({
      disableSimulation: z.boolean().optional(), confirmLive: z.literal(true).optional(),
    }).strict().parse(req.body);
    const actor = user(res);
    const id = postId(req);
    const post = await posts.get(id, actor);
    let credential;
    if (post.job?.deliveryMode === "LIVE") {
      if (!confirmLive) throw new HttpError(422, "Confirm live delivery before retrying.");
      const settings = connections(req);
      const account = post.platform === "FACEBOOK" ? settings.facebook : settings.instagram;
      if (settings.mode === "LIVE" && account) credential = vault.seal(account, "job:" + post.job.idempotencyKey);
    }
    res.status(202).json(await posts.retry(id, actor, binding(req), disableSimulation, credential));
  });
  app.get("/api/jobs", async (req, res) => {
    const { page, status, q } = jobQuerySchema.parse(req.query);
    const where: Prisma.PublishJobWhereInput = { status, post: { ownerId: user(res).id } };
    if (q) {
      const matches = { contains: q, mode: "insensitive" as const };
      where.OR = [{ idempotencyKey: matches }, { externalId: matches }, { post: { topic: matches } }];
    }
    const [items, count] = await db.$transaction([
      db.publishJob.findMany({ where, select: { ...jobView, post: { select: { id: true, topic: true, platform: true } } },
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
