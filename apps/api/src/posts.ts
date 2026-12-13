import { createHash } from "node:crypto";
import { Prisma, type AuditAction, type PrismaClient } from "@prisma/client";
import type { Brief, ClaimReport, Copy, Platform } from "@social/contracts";
import type { ContentPipeline } from "./ai.js";
import { HttpError } from "./errors.js";
import { normalizePhoto } from "./photo.js";
import { assertApproved, assertEditable, publishKey, reviewTransition } from "./state.js";
import type { Decision } from "./validation.js";

export const jobView = {
  id: true, postId: true, idempotencyKey: true, scheduledAt: true, status: true, attempts: true, attemptLimit: true,
  retryRequested: true, errorStack: true, externalId: true, createdAt: true, updatedAt: true,
  deliveryMode: true, submissionStartedAt: true,
} satisfies Prisma.PublishJobSelect;

export const view = { business: { select: { name: true, description: true } }, job: { select: jobView },
  image: { select: { sha256: true, width: true, height: true, sizeBytes: true } } } satisfies Prisma.PostInclude;
export const pageSize = 20;

type Actor = { id: string; email: string };
type LiveDelivery = { sessionHash: string; seal: (key: string) => string };
type View = Prisma.PostGetPayload<{ include: typeof view }>;

function storedReport(report: ClaimReport): Prisma.InputJsonObject {
  return { ...report, findings: report.findings.map((finding) => ({ ...finding })) };
}

export class Posts {
  constructor(private db: PrismaClient, private pipeline: ContentPipeline) {}

  async get(postId: string, actor: Actor) {
    const post = await this.db.post.findFirst({
      where: { id: postId, ownerId: actor.id },
      include: { ...view, audits: { orderBy: { id: "asc" } } },
    });
    if (!post) throw new HttpError(404, "Post not found.");
    return post;
  }

  async generate(brief: Brief, actor: Actor, pipeline = this.pipeline) {
    const { target, ...context } = brief;
    const platforms: Platform[] = target === "BOTH" ? ["FACEBOOK", "INSTAGRAM"] : [target];
    const outputs = await Promise.all(platforms.map(async (platform) => ({
      platform, ...await pipeline.generate({ ...context, platform }),
    })));
    const fingerprint = createHash("sha256").update(JSON.stringify([brief.name, brief.description])).digest("hex");

    return this.db.$transaction(async (tx) => {
      const business = await tx.businessProfile.upsert({
        where: { ownerId_fingerprint: { ownerId: actor.id, fingerprint } },
        create: { ownerId: actor.id, name: brief.name, description: brief.description, fingerprint },
        update: {},
      });
      return Promise.all(outputs.map(({ platform, copy, report }) => tx.post.create({
        data: {
          ownerId: actor.id, businessId: business.id, platform, ...copy,
          topic: brief.topic, audience: brief.audience, tone: brief.tone,
          validation: storedReport(report),
          audits: { create: [
            { action: "CREATED", actor: actor.email },
            { action: "AI_GENERATED", actor: report.provider, note: report.verdict },
          ] },
        },
        include: view,
      })));
    });
  }

  private async write(
    post: View,
    version: number,
    actor: Actor,
    data: Prisma.PostUpdateManyMutationInput,
    action: AuditAction,
    note?: string,
    apply?: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ) {
    return this.db.$transaction(async (tx) => {
      const result = await tx.post.updateMany({
        where: { id: post.id, ownerId: actor.id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (!result.count) throw new HttpError(409, "This post changed. Reload it and try again.");
      await apply?.(tx);
      await tx.auditLog.create({ data: { postId: post.id, action, actor: actor.email, note } });
      return tx.post.findUniqueOrThrow({ where: { id: post.id }, include: view });
    });
  }

  private checkVersion(post: View, version: number) {
    if (post.version !== version) throw new HttpError(409, "This post changed. Reload it and try again.");
  }

  private context(post: View) {
    return {
      ...post.business, topic: post.topic, audience: post.audience,
      tone: post.tone as Brief["tone"], platform: post.platform,
    };
  }

  async photo(postId: string, actor: Actor) {
    const image = await this.db.postImage.findFirst({ where: { postId, post: { ownerId: actor.id } }, select: { bytes: true } });
    if (!image) throw new HttpError(404, "This post has no image.");
    return image.bytes;
  }

  async changePhoto(postId: string, version: number, actor: Actor, input?: Buffer) {
    const post = await this.get(postId, actor);
    this.checkVersion(post, version);
    assertEditable(post.status);
    const photo = input ? await normalizePhoto(input) : undefined;
    if (!photo && !post.image) return post;
    return this.write(post, version, actor, { status: "DRAFT", approvedAt: null }, "EDITED",
      photo ? (post.image ? "Image replaced" : "Image added") : "Image removed", (tx) =>
        photo ? tx.postImage.upsert({ where: { postId }, create: { postId, ...photo }, update: photo })
          : tx.postImage.delete({ where: { postId } }));
  }

  async edit(postId: string, version: number, copy: Copy, actor: Actor, pipeline = this.pipeline) {
    const post = await this.get(postId, actor);
    this.checkVersion(post, version);
    assertEditable(post.status);
    const report = await pipeline.validate(this.context(post), copy);
    return this.write(post, version, actor,
      { ...copy, validation: storedReport(report), status: "DRAFT", approvedAt: null }, "EDITED", report.verdict);
  }

  async regenerate(postId: string, version: number, instruction: string, actor: Actor, pipeline = this.pipeline) {
    const post = await this.get(postId, actor);
    this.checkVersion(post, version);
    assertEditable(post.status);
    const { caption, hashtags, cta } = post;
    const { copy, report } = await pipeline.generate(this.context(post), {
      instruction, previous: { caption, hashtags, cta }, report: post.validation as unknown as ClaimReport,
    });
    return this.write(post, version, actor,
      { ...copy, validation: storedReport(report), status: "DRAFT", approvedAt: null }, "REGENERATED", instruction);
  }

  async decision(postId: string, decision: Decision, actor: Actor) {
    const post = await this.get(postId, actor);
    this.checkVersion(post, decision.version);
    const status = reviewTransition(post.status, decision.action);
    const actions = { submit: "SUBMITTED", approve: "APPROVED", reject: "REJECTED" } as const;
    return this.write(post, decision.version, actor,
      { status, approvedAt: status === "APPROVED" ? new Date() : null }, actions[decision.action], decision.note);
  }

  async publish(postId: string, requestedTime: string | undefined, actor: Actor, version?: number, live?: LiveDelivery) {
    const scheduledAt = requestedTime ? new Date(requestedTime) : null;
    const post = await this.get(postId, actor);
    const idempotencyKey = publishKey(post.id, post.platform, scheduledAt);
    const duplicate = (job: View["job"]) => {
      if (job?.idempotencyKey !== idempotencyKey) throw new HttpError(409, "This post already has a publishing job.");
      return { job, created: false };
    };

    if (post.job) return duplicate(post.job);
    if (live && post.platform === "INSTAGRAM" && !post.image) throw new HttpError(422, "Live Instagram publishing requires a photo.");
    if (version !== undefined) this.checkVersion(post, version);
    assertApproved(post.status, post.approvedAt);
    if (scheduledAt && scheduledAt.getTime() <= Date.now()) {
      throw new HttpError(422, "Choose a scheduled time in the future.");
    }

    const status = scheduledAt ? "SCHEDULED" : "QUEUED";
    return this.db.$transaction(async (tx) => {
      const updated = await tx.post.updateMany({
        where: { id: post.id, ownerId: actor.id, version: post.version, status: "APPROVED", approvedAt: { not: null } },
        data: { status, version: { increment: 1 } },
      });
      if (!updated.count) {
        const existing = await tx.publishJob.findUnique({ where: { postId }, select: jobView });
        if (existing) return duplicate(existing);
        throw new HttpError(409, "The post changed before it could be queued. Reload it and try again.");
      }

      const job = await tx.publishJob.create({
        data: {
          postId, idempotencyKey, scheduledAt, status,
          ...(live ? { deliveryMode: "LIVE", liveSessionHash: live.sessionHash, liveCredential: live.seal(idempotencyKey) } : {}),
        },
        select: jobView,
      });
      await tx.auditLog.create({ data: { postId, action: "QUEUED", actor: actor.email, note: idempotencyKey } });
      if (scheduledAt) {
        await tx.auditLog.create({ data: { postId, action: "SCHEDULED", actor: actor.email, note: scheduledAt.toISOString() } });
      }
      return { job, created: true };
    });
  }

  async retry(postId: string, actor: Actor, binding: string, disableSimulation = false, liveCredential?: string) {
    const post = await this.get(postId, actor);
    if (post.status !== "FAILED" || !post.approvedAt || !post.job) {
      throw new HttpError(409, "Only failed publishing jobs can be retried.");
    }

    return this.db.$transaction(async (tx) => {
      if (post.job?.deliveryMode === "LIVE") {
        const original = await tx.publishJob.findUniqueOrThrow({ where: { postId }, select: { liveSessionHash: true, submissionStartedAt: true } });
        if (original.liveSessionHash !== binding) throw new HttpError(403, "Only the session that queued this live post can retry it.");
        if (original.submissionStartedAt) throw new HttpError(409, "Check the connected Meta account before repeating this delivery.");
        if (!liveCredential) throw new HttpError(422, "Confirm live retry and connect the correct Meta account first.");
      } else if (disableSimulation) {
        await tx.user.update({ where: { id: actor.id }, data: { simulateFailure: false } });
      }
      const updated = await tx.publishJob.updateMany({
        where: { postId, status: "FAILED", retryRequested: false },
        data: { retryRequested: true, ...(liveCredential ? { liveCredential } : {}) },
      });
      if (updated.count) await tx.auditLog.create({ data: { postId, action: "RETRY_REQUESTED", actor: actor.email } });
      return tx.publishJob.findUniqueOrThrow({ where: { postId }, select: jobView });
    });
  }
}
