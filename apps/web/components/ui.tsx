import { BadgeCheck, CircleAlert, Facebook, Instagram, Hexagon } from "lucide-react";
import type { ClaimReport, Platform, PostStatus } from "@social/contracts";

export const statuses: Record<PostStatus, string> = {
  DRAFT: "Draft", PENDING_APPROVAL: "Pending approval", APPROVED: "Approved",
  REJECTED: "Rejected", QUEUED: "Queued", SCHEDULED: "Scheduled", PROCESSING: "Processing",
  PUBLISHED: "Published", FAILED: "Failed",
};

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function dateLabel(date: string | null) {
  return date ? dateFormatter.format(new Date(date)) : "—";
}

export function Brand() {
  return <div className="brand"><span className="brand-mark"><Hexagon size={22} /><span className="brand-inset" /></span><span>Relay</span></div>;
}

export function Credit() {
  return <p className="credit">Made by <strong>Mayank Kumar Jha</strong><br /> as an assignment for <strong>Rudra Omniverse</strong>.</p>;
}

export function PlatformMark({ platform }: { platform: Platform }) {
  const Icon = platform === "FACEBOOK" ? Facebook : Instagram;
  return <span className="platform"><Icon size={15} /><span>{platform === "FACEBOOK" ? "Facebook" : "Instagram"}</span></span>;
}

export function Status({ value }: { value: PostStatus }) {
  return <span className={"status status-" + value.toLowerCase()}><i />{statuses[value]}</span>;
}

export function Verification({ report }: { report: ClaimReport }) {
  const verified = report.verdict === "VERIFIED";
  const Icon = verified ? BadgeCheck : CircleAlert;
  return <span className={"verification " + (verified ? "verified" : "flagged")}><Icon size={15} />{verified ? "Verified" : "Flagged Claim"}</span>;
}
