import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { z } from "zod";

export const integrationCookie = "relay_integrations";
export const metaAccount = z.object({
  id: z.string().trim().regex(/^\d{5,32}$/, "Enter a numeric Meta account or Page ID."),
  token: z.string().trim().min(16).max(700),
}).strict();
export type MetaAccount = z.infer<typeof metaAccount>;

export const geminiKeySchema = z.string().trim().min(16).max(200).regex(/^[A-Za-z0-9_-]+$/);
export const integrationsSchema = z.object({
  geminiKey: geminiKeySchema.optional(),
  mode: z.enum(["MOCK", "LIVE"]),
  facebook: metaAccount.optional(),
  instagram: metaAccount.optional(),
}).strict();

export type Integrations = z.infer<typeof integrationsSchema>;
export const previewIntegrations: Integrations = { mode: "MOCK" };

export function readCookie(req: Request, name: string) {
  return req.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(name + "="))?.slice(name.length + 1);
}

export function sessionBinding(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createVault(secret: string) {
  const key = createHmac("sha256", secret).update("relay-credentials-v1").digest();
  return {
    seal(value: object, purpose: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(purpose));
      const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
    },
    open(value: string | undefined | null, purpose: string): unknown {
      if (!value) return null;
      try {
        const packet = Buffer.from(value, "base64url");
        const cipher = createDecipheriv("aes-256-gcm", key, packet.subarray(0, 12));
        cipher.setAAD(Buffer.from(purpose));
        cipher.setAuthTag(packet.subarray(12, 28));
        return JSON.parse(Buffer.concat([cipher.update(packet.subarray(28)), cipher.final()]).toString("utf8"));
      } catch {
        return null;
      }
    },
  };
}

export function mediaSignature(secret: string, jobId: string, expires: number) {
  return createHmac("sha256", secret).update("relay-media-v1:" + jobId + ":" + expires).digest("hex");
}

export function acceptsMediaSignature(secret: string, jobId: string, expires: number, signature: string) {
  const seconds = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expires) || expires < seconds || expires > seconds + 1800 || !/^[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(mediaSignature(secret, jobId, expires), "hex"));
}
