export type Platform = "FACEBOOK" | "INSTAGRAM";
export type PlatformTarget = Platform | "BOTH";
export type Tone = "Authoritative" | "Witty" | "Minimalist" | "Empathetic";
export type PostStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "QUEUED" | "SCHEDULED" | "PROCESSING" | "PUBLISHED" | "FAILED";
export type JobStatus = Extract<PostStatus, "QUEUED" | "SCHEDULED" | "PROCESSING" | "PUBLISHED" | "FAILED">;

export interface Brief {
  name: string;
  description: string;
  topic: string;
  audience: string;
  tone: Tone;
  target: PlatformTarget;
}

export interface Copy {
  caption: string;
  hashtags: string[];
  cta: string;
}

export interface Finding {
  claim: string;
  reason: string;
}

export interface ClaimReport {
  verdict: "VERIFIED" | "FLAGGED";
  provider: "gemini" | "local";
  findings: Finding[];
}

export interface PublishJob {
  id: string;
  idempotencyKey: string;
  scheduledAt: string | null;
  status: JobStatus;
  attempts: number;
  attemptLimit: number;
  retryRequested: boolean;
  externalId: string | null;
  deliveryMode: "MOCK" | "LIVE";
  submissionStartedAt: string | null;
  errorStack: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvent {
  id: number;
  action: string;
  actor: string;
  note: string | null;
  createdAt: string;
}

export interface PostPhoto {
  sha256: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface Post extends Copy {
  id: string;
  business: Pick<Brief, "name" | "description">;
  topic: string;
  audience: string;
  tone: Tone;
  platform: Platform;
  status: PostStatus;
  version: number;
  validation: ClaimReport;
  createdAt: string;
  updatedAt: string;
  job: PublishJob | null;
  image: PostPhoto | null;
}

export interface PostDetail extends Post {
  audits: AuditEvent[];
}

export interface Metrics {
  total: number;
  approved: number;
  scheduled: number;
  published: number;
  failed: number;
}

export interface VolumePoint {
  day: string;
  published: number;
  scheduled: number;
}

export interface OverviewData extends Metrics {
  volume: VolumePoint[];
  featured: Post | null;
}

export interface Session {
  email: string;
  simulateFailure: boolean;
  provider: "gemini" | "local";
  deliveryMode: "MOCK" | "LIVE";
}

export interface ConnectionSettings {
  geminiConfigured: boolean;
  deliveryMode: "MOCK" | "LIVE";
  facebookPageId: string | null;
  instagramAccountId: string | null;
  instagramMediaReady: boolean;
}

export interface Page<T> {
  items: T[];
  page: number;
  pages: number;
  total: number;
}

export interface JobItem extends PublishJob {
  post: Pick<Post, "id" | "topic" | "platform">;
}
