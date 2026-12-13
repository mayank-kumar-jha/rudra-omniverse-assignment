import { createHash, randomInt } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { Prisma, type PrismaClient } from "@prisma/client";
import type { Copy, Platform } from "@social/contracts";

export interface PublishPayload extends Copy {
  postId: string;
  platform: Platform;
  ownerId: string;
  idempotencyKey: string;
}

export interface SocialPublisher {
  publish(payload: PublishPayload): Promise<string>;
}

export class MockSocialPublisher implements SocialPublisher {
  constructor(private db: PrismaClient) {}

  async publish(payload: PublishPayload) {
    const { idempotencyKey, ownerId, ...content } = payload;
    const where = { idempotencyKey };
    const existing = await this.db.mockPublication.findUnique({ where });
    if (existing) return existing.externalId;

    await setTimeout(randomInt(1000, 2001));
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ownerId }, select: { simulateFailure: true } });
    if (user.simulateFailure) {
      throw new Error("MockSocialPublisher: simulated " + content.platform + " API failure (HTTP 503).");
    }

    const externalId = "mock_" + content.platform.toLowerCase() + "_" + createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 24);
    try {
      const receipt = await this.db.mockPublication.create({ data: { idempotencyKey, externalId, payload: content } });
      console.info(JSON.stringify({ provider: "MockSocialPublisher", externalId, idempotencyKey, payload: content }));
      return receipt.externalId;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const receipt = await this.db.mockPublication.findUnique({ where });
        if (receipt) return receipt.externalId;
      }
      throw error;
    }
  }
}
