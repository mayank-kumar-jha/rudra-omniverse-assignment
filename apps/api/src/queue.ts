import { Queue, Worker, UnrecoverableError, type Job } from "bullmq";
import { Redis } from "ioredis";
import type { PrismaClient, PublishJob } from "@prisma/client";
import type { Config } from "./config.js";
import type { SocialPublisher } from "./publisher.js";
import { MockSocialPublisher } from "./publisher.js";
import type { MetaPublisher } from "./meta-publisher.js";

interface QueueData {
  publishJobId: string;
  attemptOffset: number;
}

const pendingStatuses = ["QUEUED", "SCHEDULED", "PROCESSING"] as const;
const errorText = (error: unknown) => error instanceof Error ? (error.stack ?? error.message) : String(error);

export function startPublishing(
  db: PrismaClient,
  config: Pick<Config, "REDIS_URL" | "QUEUE_NAME">,
  publisher: SocialPublisher = new MockSocialPublisher(db),
  livePublisher?: MetaPublisher,
) {
  const producer = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  const consumer = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue<QueueData, string, "publish">(config.QUEUE_NAME, { connection: producer });
  const logError = (error: Error) => console.error("Publishing infrastructure error", error.message);
  producer.on("error", logError);
  consumer.on("error", logError);
  queue.on("error", logError);

  async function recordFailure(record: PublishJob, attempt: number, error: string, terminal: boolean) {
    await db.$transaction(async (tx) => {
      const changed = await tx.publishJob.updateMany({
        where: { id: record.id, status: { in: [...pendingStatuses] }, attempts: { lte: attempt }, retryRequested: false },
        data: { attempts: attempt, errorStack: error, status: terminal ? "FAILED" : "QUEUED", ...(terminal ? { liveCredential: null } : {}) },
      });
      if (!changed.count) return;
      await tx.post.update({ where: { id: record.postId }, data: { status: terminal ? "FAILED" : "QUEUED" } });
      await tx.auditLog.create({ data: {
        postId: record.postId, action: terminal ? "FAILED" : "ATTEMPT_FAILED", actor: "worker",
        note: "Attempt " + attempt + ": " + error.split("\n")[0]?.slice(0, 500),
      } });
    });
  }

  async function processJob(job: Job<QueueData, string, "publish">) {
    const record = await db.publishJob.findUnique({
      where: { id: job.data.publishJobId }, include: { post: { include: { image: true } } },
    });
    if (!record || record.idempotencyKey !== job.id) throw new UnrecoverableError("Publishing job has no matching database record.");
    if (record.externalId) return record.externalId;
    if (!record.post.approvedAt || !["QUEUED", "SCHEDULED", "PROCESSING", "FAILED"].includes(record.post.status)) {
      throw new UnrecoverableError("Publishing requires an approved revision and a queued job.");
    }
    const startsNewCycle = record.retryRequested;
    if (record.status === "FAILED" && !startsNewCycle) throw new UnrecoverableError("This failed job needs an explicit retry.");
    const attempt = startsNewCycle ? 1 : (job.data.attemptOffset + job.attemptsMade + 1);
    const terminalAttempt = attempt >= record.attemptLimit || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

    await db.$transaction(async (tx) => {
      const changed = await tx.publishJob.updateMany({
        where: { id: record.id, status: record.status, retryRequested: record.retryRequested, attempts: record.attempts },
        data: { status: "PROCESSING", attempts: attempt, retryRequested: false },
      });
      if (!changed.count) throw new Error("The publishing job changed while being claimed.");
      await tx.post.update({ where: { id: record.postId }, data: { status: "PROCESSING" } });
      await tx.auditLog.create({ data: {
        postId: record.postId, action: "PROCESSING", actor: "worker", note: "Attempt " + attempt,
      } });
    });

    try {
      const { id: postId, ownerId, platform, caption, hashtags, cta, image } = record.post;
      const adapter = record.deliveryMode === "LIVE" ? livePublisher : publisher;
      if (!adapter) throw new UnrecoverableError("Live publishing is not configured on this worker.");
      const externalId = await adapter.publish({
        postId, ownerId, platform, caption, hashtags, cta, idempotencyKey: record.idempotencyKey,
        image: image ?? undefined,
      });
      await db.$transaction(async (tx) => {
        const changed = await tx.publishJob.updateMany({
          where: { id: record.id, status: { not: "PUBLISHED" } },
          data: { status: "PUBLISHED", externalId, errorStack: null, retryRequested: false, liveCredential: null },
        });
        if (!changed.count) return;
        await tx.post.update({ where: { id: postId }, data: { status: "PUBLISHED" } });
        await tx.auditLog.create({ data: { postId, action: "PUBLISHED", actor: "worker", note: externalId } });
      });
      return externalId;
    } catch (error) {
      await recordFailure(record, attempt, errorText(error), terminalAttempt || error instanceof UnrecoverableError);
      if (terminalAttempt) throw new UnrecoverableError(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  const worker = new Worker<QueueData, string, "publish">(config.QUEUE_NAME, processJob, {
    connection: consumer, concurrency: 4,
  });
  worker.on("error", logError);
  worker.on("failed", (job, error) => {
    console.warn("Publishing attempt failed", { jobId: job?.id, attempts: job?.attemptsMade, error: error.message });
  });

  async function dispatch(record: PublishJob) {
    const existing = await queue.getJob(record.idempotencyKey);
    if (!existing) {
      const attemptOffset = record.retryRequested ? 0 : Math.min(record.attempts, record.attemptLimit - 1);
      await queue.add("publish", { publishJobId: record.id, attemptOffset }, {
        jobId: record.idempotencyKey,
        delay: Math.max(0, (record.scheduledAt?.getTime() ?? 0) - Date.now()),
        attempts: record.attemptLimit,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { age: 86400, count: 1000 },
      });
      return;
    }
    const state = await existing.getState();
    if (state !== "failed") return;
    if (record.retryRequested) {
      await existing.updateData({ publishJobId: record.id, attemptOffset: 0 });
      await existing.retry("failed", { resetAttemptsMade: true, resetAttemptsStarted: true });
      return;
    }

    // Covers stalled jobs and a terminal BullMQ failure before the SQL update committed.
    const attempts = Math.max(record.attempts, existing.attemptsMade + existing.data.attemptOffset);
    await recordFailure(record, attempts, existing.stacktrace?.join("\n") || existing.failedReason, true);
  }

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> | undefined;
  async function reconcile() {
    let after: string | undefined;
    while (!stopped) {
      const batch: PublishJob[] = await db.publishJob.findMany({
        where: {
          id: after ? { gt: after } : undefined,
          OR: [{ status: { in: [...pendingStatuses] } }, { retryRequested: true }],
        },
        orderBy: { id: "asc" }, take: 100,
      });
      if (!batch.length) return;
      const results = await Promise.allSettled(batch.map(dispatch));
      for (const result of results) {
        if (result.status === "rejected") console.error("Could not reconcile publishing job", errorText(result.reason).split("\n")[0]);
      }
      after = batch.at(-1)?.id;
    }
  }

  function tick() {
    if (stopped) return;
    pending = reconcile().catch((error: Error) => logError(error)).finally(() => {
      if (!stopped) timer = setTimeout(tick, 1000);
    });
  }

  void queue.waitUntilReady().then(tick).catch(logError);
  return {
    queue,
    worker,
    async close() {
      stopped = true;
      clearTimeout(timer);
      await pending;
      await worker.close();
      await queue.close();
      producer.disconnect();
      consumer.disconnect();
    },
  };
}
