import { createHash } from "node:crypto";
import { Prisma, type AuditAction, type PrismaClient } from "@prisma/client";
import type { Brief, ClaimReport, Copy, Platform } from "@social/contracts";
import type { ContentPipeline } from "./ai.js";
import { HttpError } from "./errors.js";
import { assertApproved, assertEditable, publishKey, reviewTransition } from "./state.js";
import type { Decision } from "./validation.js";

export const view = { business: { select: { name: true, description: true } }, job: true } satisfies Prisma.PostInclude;
export const pageSize = 20;

type Actor = { id: string; email: string };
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

  async generate(brief: Brief, actor: Actor) {
    const { target, ...context } = brief;
    const platforms: Platform[] = target === "BOTH" ? ["FACEBOOK", "INSTAGRAM"] : [target];
    const outputs = await Promise.all(platforms.map(async (platform) => ({
      platform, ...await this.pipeline.generate({ ...context, platform }),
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
  ) {
    return this.db.$transaction(async (tx) => {
      const result = await tx.post.updateMany({
        where: { id: post.id, ownerId: actor.id, version },
        data: { ...data, version: { increment: 1 } },
      });
      if (!result.count) throw new HttpError(409, "This post changed. Reload it and try again.");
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

  async edit(postId: string, version: number, copy: Copy, actor: Actor) {
    const post = await this.get(postId, actor);
    this.checkVersion(post, version);
    assertEditable(post.status);
    const report = await this.pipeline.validate(this.context(post), copy);
    return this.write(post, version, actor,
      { ...copy, validation: storedReport(report), status: "DRAFT", approvedAt: null }, "EDITED", report.verdict);
  }

  async regenerate(postId: string, version: number, instruction: string, actor: Actor) {
    const post = await this.get(postId, actor);
    this.checkVersion(post, version);
    assertEditable(post.status);
    const { caption, hashtags, cta } = post;
    const { copy, report } = await this.pipeline.generate(this.context(post), {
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

  async publish(postId: string, requestedTime: string | undefined, actor: Actor, version?: number) {
    const scheduledAt = requestedTime ? new Date(requestedTime) : null;
    const post = await this.get(postId, actor);
    const idempotencyKey = publishKey(post.id, post.platform, scheduledAt);
    const duplicate = (job: View["job"]) => {
      if (job?.idempotencyKey !== idempotencyKey) throw new HttpError(409, "This post already has a publishing job.");
      return { job, created: false };
    };

    if (post.job) return duplicate(post.job);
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
        const existing = await tx.publishJob.findUnique({ where: { postId } });
        if (existing) return duplicate(existing);
        throw new HttpError(409, "The post changed before it could be queued. Reload it and try again.");
      }

      const job = await tx.publishJob.create({ data: { postId, idempotencyKey, scheduledAt, status } });
      await tx.auditLog.create({ data: { postId, action: "QUEUED", actor: actor.email, note: idempotencyKey } });
      if (scheduledAt) {
        await tx.auditLog.create({ data: { postId, action: "SCHEDULED", actor: actor.email, note: scheduledAt.toISOString() } });
      }
      return { job, created: true };
    });
  }

  async retry(postId: string, actor: Actor) {
    const post = await this.get(postId, actor);
    if (post.status !== "FAILED" || !post.approvedAt || !post.job) {
      throw new HttpError(409, "Only failed publishing jobs can be retried.");
    }

    return this.db.$transaction(async (tx) => {
      const updated = await tx.publishJob.updateMany({
        where: { postId, status: "FAILED", retryRequested: false },
        data: { retryRequested: true },
      });
      if (updated.count) await tx.auditLog.create({ data: { postId, action: "RETRY_REQUESTED", actor: actor.email } });
      return tx.publishJob.findUniqueOrThrow({ where: { postId } });
    });
  }
}
