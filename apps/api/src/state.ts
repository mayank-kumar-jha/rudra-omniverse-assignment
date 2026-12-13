import type { PostStatus as Status, Platform } from "@social/contracts";
import { HttpError } from "./errors.js";

const editable: ReadonlySet<Status> = new Set(["DRAFT", "PENDING_APPROVAL", "REJECTED", "APPROVED"]);
const reviewable: ReadonlySet<Status> = new Set(["DRAFT", "PENDING_APPROVAL", "REJECTED"]);

export function assertEditable(status: Status) {
  if (!editable.has(status)) throw new HttpError(409, "This post is already in the publishing workflow.");
}

export function reviewTransition(status: Status, action: "submit" | "approve" | "reject"): Status {
  if (action === "submit" && (status === "DRAFT" || status === "REJECTED")) return "PENDING_APPROVAL";
  if (action === "approve" && reviewable.has(status)) return "APPROVED";
  if (action === "reject" && (status === "DRAFT" || status === "PENDING_APPROVAL" || status === "APPROVED")) return "REJECTED";
  throw new HttpError(409, "This action is unavailable in the current post status.");
}

export function assertApproved(status: Status, approvedAt: Date | null) {
  if (status !== "APPROVED" || !approvedAt) throw new HttpError(409, "Approve this post before publishing.");
}

export function publishKey(postId: string, platform: Platform, scheduledAt: Date | null) {
  return ["post", postId, platform.toLowerCase(), scheduledAt?.getTime() ?? "immediate"].join("_");
}
