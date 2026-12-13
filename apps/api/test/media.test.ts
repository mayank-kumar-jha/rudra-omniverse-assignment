import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createVault, acceptsMediaSignature, mediaSignature } from "../src/integrations.js";
import { normalizePhoto } from "../src/photo.js";
import { MetaPublisher } from "../src/meta-publisher.js";

const secret = "test-authentication-secret-with-at-least-32-characters";
const sample = new URL("../../web/public/fieldwork-coffee.jpg", import.meta.url);

describe("photo and credential boundaries", () => {
  it("normalizes a photo and preserves a stable content digest", async () => {
    const photo = await normalizePhoto(await readFile(sample));
    expect(photo.width).toBe(1280);
    expect(photo.height).toBe(720);
    expect(photo.sizeBytes).toBe(photo.bytes.length);
    expect(photo.sha256).toBe(createHash("sha256").update(photo.bytes).digest("hex"));
    await expect(normalizePhoto(Buffer.from("<svg/>"))).rejects.toMatchObject({ status: 422 });
    await expect(normalizePhoto(Buffer.alloc(3 * 1024 * 1024 + 1))).rejects.toMatchObject({ status: 413 });
  });

  it("binds credentials to the current purpose and limits signed photos to their job", () => {
    const vault = createVault(secret);
    const sealed = vault.seal({ token: "private-token" }, "session-a");
    expect(sealed).not.toContain("private-token");
    expect(vault.open(sealed, "session-b")).toBeNull();
    expect(vault.open(sealed, "session-a")).toEqual({ token: "private-token" });
    const expires = Math.floor(Date.now() / 1000) + 120;
    const signature = mediaSignature(secret, "job-one", expires);
    expect(acceptsMediaSignature(secret, "job-one", expires, signature)).toBe(true);
    expect(acceptsMediaSignature(secret, "job-two", expires, signature)).toBe(false);
    expect(acceptsMediaSignature(secret, "job-one", 2, mediaSignature(secret, "job-one", 2))).toBe(false);
  });

  it("sends a Facebook photo as multipart and refuses to replay an unconfirmed submission", async () => {
    const image = await normalizePhoto(await readFile(sample));
    const where = "post_live_facebook_immediate";
    const liveCredential = createVault(secret).seal({ id: "123456789", token: "test-provider-token" }, "job:" + where);
    let submissionStartedAt: Date | null = null;
    const db = { publishJob: {
      findUniqueOrThrow: vi.fn(() => ({ id: "job", liveCredential, submissionStartedAt })),
      updateMany: vi.fn(() => { submissionStartedAt = new Date(); return { count: 1 }; }),
    } } as unknown as PrismaClient;
    const mocked = vi.fn(async (_url: string, options: RequestInit) => {
      expect(options.headers).toEqual({ Authorization: "Bearer test-provider-token" });
      expect(options.body).toBeInstanceOf(FormData);
      expect((options.body as FormData).get("source")).toBeInstanceOf(Blob);
      return Response.json({ error: { code: 1 } }, { status: 503 });
    });
    vi.stubGlobal("fetch", mocked);
    try {
      const provider = new MetaPublisher(db, { AUTH_SECRET: secret });
      const payload = { postId: "draft", ownerId: "owner", platform: "FACEBOOK" as const, caption: "Copy", cta: "", hashtags: [], idempotencyKey: where, image };
      await expect(provider.publish(payload)).rejects.toThrow("Live delivery is unconfirmed");
      await expect(provider.publish(payload)).rejects.toThrow("Live delivery is unconfirmed");
      expect(mocked).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
