import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PostDetail } from "@social/contracts";
import { createPipeline } from "../src/ai.js";
import { createApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { demoBrief } from "../src/demo.js";
import { startPublishing } from "../src/queue.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
if (!databaseUrl || !redisUrl) throw new Error("Run migrations against TEST_DATABASE_URL and set TEST_REDIS_URL before running integration tests.");

const unique = randomUUID();
const config: Config = {
  DATABASE_URL: databaseUrl, REDIS_URL: redisUrl, PORT: 4000, AUTH_SECRET: "integration-secret-32-characters-minimum",
  COOKIE_SECURE: false, DEMO_EMAIL: "test-" + unique + "@example.com", DEMO_PASSWORD: "Demo@1234",
  AI_PROVIDER: "local", GEMINI_MODEL: "unused-for-local-mode", QUEUE_NAME: "integration-" + unique,
};
const db = new PrismaClient({ datasourceUrl: databaseUrl });
const app = createApp(db, config, createPipeline(config));
const agent = request.agent(app);
let publishing: ReturnType<typeof startPublishing> | undefined;

function detail(id: string): Promise<PostDetail> {
  return agent.get("/api/posts/" + id).expect(200).then((response) => response.body);
}

async function until(id: string, check: (post: PostDetail) => boolean) {
  const deadline = Date.now() + 27000;
  let current = await detail(id);
  while (!check(current) && Date.now() < deadline) {
    await setTimeout(200);
    current = await detail(id);
  }
  expect(check(current), JSON.stringify({ status: current.status, job: current.job })).toBe(true);
  return current;
}

async function createPost() {
  const response = await agent.post("/api/posts/generate").send({ ...demoBrief, target: "FACEBOOK" }).expect(201);
  return detail(response.body[0].id);
}

const postRoute = (id: string, endpoint: string) => "/api/posts/" + id + "/" + endpoint;

beforeAll(async () => {
  await db.$connect();
  publishing = startPublishing(db, config);
  await publishing.worker.waitUntilReady();
  await request(app).get("/api/posts").expect(401);
  await agent.post("/api/auth/login").send({ email: config.DEMO_EMAIL, password: config.DEMO_PASSWORD }).expect(200);
});

afterAll(async () => {
  if (publishing) {
    await publishing.worker.close();
    await publishing.queue.obliterate({ force: true });
    await publishing.close();
  }
  await db.$disconnect();
});

describe.sequential("publishing API with PostgreSQL, Redis and BullMQ", () => {
  it("guards drafts, rechecks edits, de-duplicates concurrent publishes, and writes an immutable audit", async () => {
    const post = await createPost();
    await agent.post(postRoute(post.id, "publish")).send({}).expect(409);
    await agent.post(postRoute(post.id, "approval")).send({ version: post.version, action: "approve" }).expect(200);

    const updated = await agent.patch("/api/posts/" + post.id).send({
      version: post.version + 1, caption: "Take 25% off this weekend.", cta: "Learn more.", hashtags: [],
    }).expect(200);
    expect(updated.body.validation.verdict).toBe("FLAGGED");
    await agent.post(postRoute(post.id, "publish")).send({}).expect(409);
    const filtered = await agent.get("/api/posts?q=weekend&flagged=true").expect(200);
    expect(filtered.body.items.map(({ id }: PostDetail) => id)).toEqual([post.id]);

    await agent.post(postRoute(post.id, "regenerate")).send({ version: updated.body.version, instruction: "Fix flagged claims" }).expect(200);
    const reviewed = await detail(post.id);
    expect(reviewed.validation.verdict).toBe("VERIFIED");
    await agent.post(postRoute(post.id, "approval")).send({ version: reviewed.version, action: "approve" }).expect(200);
    const responses = await Promise.all(Array.from({ length: 5 }, () => agent.post(postRoute(post.id, "publish")).send({})));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 200, 200, 200, 202]);
    const keys = new Set(responses.map((response) => response.body.idempotencyKey));
    expect(keys.size).toBe(1);
    const finished = await until(post.id, (value) => value.status === "PUBLISHED");

    expect(finished.job?.attempts).toBe(1);
    expect(finished.audits.map((event) => event.action)).toEqual([
      "CREATED", "AI_GENERATED", "APPROVED", "EDITED", "REGENERATED", "APPROVED", "QUEUED", "PROCESSING", "PUBLISHED",
    ]);
    expect(await db.mockPublication.count({ where: { idempotencyKey: finished.job!.idempotencyKey } })).toBe(1);
    const overview = await agent.get("/api/overview?week=current").expect(200);
    expect(overview.body.published).toBe(1);
    expect(overview.body.volume).toHaveLength(7);
    expect(overview.body.volume.some((point: { published: number }) => point.published === 1)).toBe(true);
    expect(await publishing!.queue.getJob(finished.job!.idempotencyKey)).toBeDefined();
    await expect(db.auditLog.update({ where: { id: finished.audits[0]!.id }, data: { note: "changed" } })).rejects.toThrow("append-only");
    await agent.post(postRoute(post.id, "publish")).send({ scheduledAt: new Date(Date.now() + 10000).toISOString() }).expect(409);
  }, 35000);

  it("schedules a post, exhausts three attempts, then retries the original job", async () => {
    const post = await createPost();
    await agent.post(postRoute(post.id, "approval")).send({ version: 0, action: "approve" }).expect(200);
    await agent.patch("/api/settings").send({ simulateFailure: true }).expect(200);
    const time = new Date(Date.now() + 4200);
    const queued = await agent.post(postRoute(post.id, "publish")).send({ scheduledAt: time.toISOString() }).expect(202);
    expect(queued.body.status).toBe("SCHEDULED");
    expect((await detail(post.id)).job?.attempts).toBe(0);

    const failed = await until(post.id, (value) => value.status === "FAILED");
    expect(failed.job?.attempts).toBe(3);
    expect(failed.job?.errorStack).toContain("HTTP 503");
    expect(failed.audits.filter((event) => event.action === "ATTEMPT_FAILED")).toHaveLength(2);
    const starts = failed.audits.filter((event) => event.action === "PROCESSING").map((event) => Date.parse(event.createdAt));
    expect(starts[0]).toBeGreaterThanOrEqual(time.getTime() - 100);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(2000);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(4000);
    await agent.patch("/api/settings").send({ simulateFailure: false }).expect(200);
    await agent.post(postRoute(post.id, "retry")).send({}).expect(202);
    const finished = await until(post.id, (value) => value.status === "PUBLISHED");
    expect(finished.job?.attempts).toBe(1);
    expect(finished.job?.idempotencyKey).toBe(queued.body.idempotencyKey);
    expect(finished.job?.errorStack).toBeNull();
    expect(await db.mockPublication.count({ where: { idempotencyKey: queued.body.idempotencyKey } })).toBe(1);
  }, 45000);
});
