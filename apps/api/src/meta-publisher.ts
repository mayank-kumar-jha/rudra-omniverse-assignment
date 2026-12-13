import { UnrecoverableError } from "bullmq";
import { setTimeout } from "node:timers/promises";
import type { PrismaClient } from "@prisma/client";
import type { Config } from "./config.js";
import { createVault, mediaSignature, metaAccount } from "./integrations.js";
import type { PublishPayload, SocialPublisher } from "./publisher.js";

type MetaConfig = Pick<Config, "AUTH_SECRET" | "META_GRAPH_VERSION" | "META_PUBLIC_MEDIA_URL">;
type GraphResponse = { id?: string; post_id?: string; status_code?: string; error?: { code?: number; is_transient?: boolean } };

class MetaRejection extends Error {
  constructor(status: number, code: number | undefined, readonly retryable: boolean) {
    super("Meta rejected publishing (HTTP " + status + (code === undefined ? "" : ", code " + code) + "). Check the account permissions and post requirements.");
  }
}

export class MetaPublisher implements SocialPublisher {
  constructor(private db: PrismaClient, private config: MetaConfig) {}

  private async graph(path: string, token: string, form?: FormData): Promise<GraphResponse> {
    const url = "https://graph.facebook.com/" + (this.config.META_GRAPH_VERSION ?? "v25.0") + "/" + path;
    const response = await fetch(url, {
      method: form ? "POST" : "GET", headers: { Authorization: "Bearer " + token },
      body: form, redirect: "error", signal: AbortSignal.timeout(12000),
    });
    const body = await response.json() as GraphResponse;
    if (response.ok && !body.error) return body;
    if (response.status >= 500) throw new Error("Meta returned an upstream error.");
    throw new MetaRejection(response.status, body.error?.code, response.status === 429 || body.error?.is_transient === true);
  }

  async publish(content: PublishPayload): Promise<string> {
    const where = { idempotencyKey: content.idempotencyKey };
    const job = await this.db.publishJob.findUniqueOrThrow({ where });
    if (job.submissionStartedAt) throw new UnrecoverableError("Live delivery is unconfirmed. Check the connected Meta account before posting again.");

    const secret = createVault(this.config.AUTH_SECRET).open(job.liveCredential, "job:" + content.idempotencyKey);
    const account = metaAccount.safeParse(secret);
    if (!account.success) throw new UnrecoverableError("Live credentials are unavailable. Set up the connection again.");
    const { id, token } = account.data;
    const caption = [content.caption, content.cta, content.hashtags.join(" ")].filter(Boolean).join("\n\n");

    let path: string;
    let data = new FormData();
    if (content.platform === "INSTAGRAM") {
      const base = this.config.META_PUBLIC_MEDIA_URL;
      if (!base || !content.image) throw new UnrecoverableError("Live Instagram delivery requires a photo and an HTTPS media URL.");
      let containerId = job.remoteContainerId ?? undefined;
      if (!containerId) {
        const expires = Math.floor(Date.now() / 1000) + 900;
        const media = new URL("/media/" + job.id, base);
        media.searchParams.set("expires", String(expires));
        media.searchParams.set("sig", mediaSignature(this.config.AUTH_SECRET, job.id, expires));
        data.set("image_url", media.toString());
        data.set("caption", caption);
        const response = await this.graph(id + "/media", token, data);
        if (!response.id) throw new Error("Meta did not return an Instagram media container.");
        await this.db.publishJob.update({ where, data: { remoteContainerId: response.id } });
        containerId = response.id;
      }
      let ready = false;
      for (let index = 0; index < 4; index++) {
        const { status_code: status } = await this.graph(containerId + "?fields=status_code", token);
        if (status === "FINISHED") {
          ready = true;
          break;
        }
        if (status === "ERROR" || status === "EXPIRED") {
          await this.db.publishJob.update({ where, data: { remoteContainerId: null } });
          throw new Error("The Instagram media container expired or could not be processed.");
        }
        await setTimeout(1500);
      }
      if (!ready) throw new Error("Instagram is still preparing the photo.");
      path = id + "/media_publish";
      data = new FormData();
      data.set("creation_id", containerId);
    } else {
      path = id + (content.image ? "/photos" : "/feed");
      data.set("message", caption);
      if (content.image) data.set("source", new Blob([Uint8Array.from(content.image.bytes)], { type: "image/jpeg" }), "post.jpg");
    }

    const claim = await this.db.publishJob.updateMany({
      where: { ...where, submissionStartedAt: null, status: "PROCESSING" },
      data: { submissionStartedAt: new Date() },
    });
    if (!claim.count) throw new UnrecoverableError("A live submission has already started. Check the connected account.");

    try {
      const response = await this.graph(path, token, data);
      const externalId = response.post_id ?? response.id;
      if (externalId) return externalId;
    } catch (error) {
      if (error instanceof MetaRejection) {
        await this.db.publishJob.update({ where, data: { submissionStartedAt: null } });
        if (error.retryable) throw error;
        throw new UnrecoverableError(error.message);
      }
    }
    throw new UnrecoverableError("Live delivery is unconfirmed. Check the connected Meta account before posting again.");
  }
}
