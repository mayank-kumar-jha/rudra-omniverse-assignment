import { createHash } from "node:crypto";
import sharp from "sharp";
import type { PostPhoto } from "@social/contracts";
import { HttpError } from "./errors.js";

export const photoLimit = 3 * 1024 * 1024;
export const photoTypes = ["image/jpeg", "image/png", "image/webp"];
const formats = new Set(["jpeg", "png", "webp"]);

export interface StoredPhoto extends PostPhoto {
  bytes: Uint8Array<ArrayBuffer>;
}

export async function normalizePhoto(input: Buffer): Promise<StoredPhoto> {
  if (!Buffer.isBuffer(input) || !input.length) throw new HttpError(422, "Choose an image to upload.");
  if (input.length > photoLimit) throw new HttpError(413, "Images must be 3 MB or smaller.");
  try {
    const image = sharp(input, { limitInputPixels: 20_000_000, failOn: "warning", sequentialRead: true });
    const { format, pages } = await image.metadata();
    if (!format || !formats.has(format) || (pages ?? 1) > 1) {
      throw new HttpError(422, "Choose a still JPEG, PNG, or WebP image.");
    }
    const { data, info } = await image.rotate().resize({
      width: 1440, height: 1440, withoutEnlargement: true,
    }).flatten({ background: "#ffffff" }).jpeg({ quality: 86 }).toBuffer({ resolveWithObject: true });
    if (data.length > photoLimit) throw new HttpError(413, "The resulting image exceeds 3 MB.");
    return {
      bytes: Uint8Array.from(data),
      width: info.width,
      height: info.height,
      sizeBytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(422, "The image could not be read. Choose a valid photo under 20 megapixels.");
  }
}
