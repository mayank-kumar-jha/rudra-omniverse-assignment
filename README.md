# Relay

Relay is a social content and mock publishing workspace by **Mayank Kumar Jha** for the **Rudra Omniverse** technical assignment. Draft platform-specific copy, check claims against supplied business facts, approve a revision, and publish immediately or schedule it for later.

## Run locally

Install Docker with Compose, then run from the repository root.

```sh
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000) and select **Login as evaluator**. The login form also comes prefilled with `demo@rudra.ai` and `Demo@1234`.

1. Select **Load demo data** on the overview to generate two drafts for Fieldwork Coffee, or select **Load demo business** in Content Studio to review and customize the sample brief first.
2. Open either draft in **Approval Queue**. Add an unsupported discount to the caption and save to see the claim report change. Use **Regenerate** with **Fix flagged claims** and review the new copy.
3. Approve and publish one draft. Approve and schedule the other using your local date and time.
4. Turn on **Simulate API failure** in **Job Logs** before a job runs to exercise all three attempts. Turn it off and select **Retry now** in the failed job inspector.
5. Search by topic, business, copy, job ID or external ID. Use **Flagged** to focus a post list on unresolved claims.
6. Choose a week in **Publishing volume** to compare posted and scheduled activity. The chart uses UTC dates and counts records from the publishing database.

Local mode uses a deterministic generator and conservative exact-source claim checks. It works without an API key and supports the two regeneration shortcuts. To use the two-stage Gemini pipeline, copy `.env.example` to `.env`, set `AI_PROVIDER=gemini` and enter `GEMINI_API_KEY`. Set `GEMINI_MODEL` to a supported JSON-output model available to your Google project if needed. A Gemini error fails the request and leaves the existing draft or revision intact.

### Native development

Use Node.js 22 or 24, PostgreSQL and Redis. You can start only the database services with `docker compose up -d postgres redis` or supply existing local services in the root `.env`.

```sh
npm ci
npm run db:generate
npm run db:deploy
npm run dev
```

The web app serves port 3000 and proxies same-origin API requests to port 4000. Export `API_INTERNAL_URL` when the backend runs elsewhere. Keep `COOKIE_SECURE=false` for HTTP local development and use `true` on HTTPS deployments.

## Architecture

```text
Browser
   |
   v
Next.js App Router ------ same-origin proxy -----> Express API
                                                     |       |
                                                     |       +--> Generator -> Claim validator
                                                     |            Gemini or local demo
                                                     v
                              publish intent <-- PostgreSQL --> audit history
                                     |                  ^
                                     v                  | durable receipts and state
                                 dispatcher             |
                                     |                  |
                                     v                  |
                              Redis / BullMQ ----> Publishing worker
                                                     |
                                                     v
                                              MockSocialPublisher
```

| Workspace | Responsibility |
| --- | --- |
| `apps/web` | Next.js 15 workspace, editor, approval queue, and live job inspector |
| `apps/api` | Express and Zod API, content pipeline, Prisma migrations, BullMQ dispatcher and worker |
| `packages/contracts` | Shared UI and API types |

### Database

| Model | Responsibility |
| --- | --- |
| `User` | Demo identity, data ownership and simulated failure setting |
| `BusinessProfile` | Source description snapshot, deduplicated per user by a content hash |
| `Post` | One platform per post, current revision, saved validation report, status and approval timestamp |
| `AuditLog` | Ordered history with actor and timestamp. A PostgreSQL trigger rejects updates and deletes |
| `PublishJob` | Durable job intent, schedule, retry request, attempts and latest error. Both post ID and idempotency key are unique |
| `MockPublication` | Durable mock provider receipt, keyed by the same idempotency key |

### Approval and delivery

A draft can be submitted, approved, rejected or edited. Saving or regenerating resets the status to draft and clears its approval timestamp. Flagged claims show their source-check reasoning so the reviewer can correct them or explicitly approve the current copy. Once queued, the approved copy is locked.

Publish requests atomically update the approved post, add its audit event and insert one job row. The key is `post_<postId>_<platform>_<epoch-ms|immediate>`. Identical requests return the existing job. Requests for a different schedule on a post that already has a job receive an HTTP 409.

The dispatcher reconciles outstanding database jobs to BullMQ using the same key as `jobId`. This lets a committed job survive a Redis outage or a restart before dispatch. Immediate jobs use zero delay. Scheduled jobs use the remaining delay. BullMQ uses three attempts and a 2-second exponential backoff. A user-requested retry restarts the same failed job and receives a new three-attempt budget. Status, attempts, errors and timeline events are read from PostgreSQL.

The worker checks the approved revision again before invoking the publisher. The mock adapter waits 1–2 seconds, logs the payload, and writes one unique receipt for the key. A replay after a worker crash returns the existing receipt. A real social adapter would need equivalent idempotency at its provider boundary.

## API

Authentication uses a signed, HTTP-only evaluator session cookie. Writes use JSON. Data endpoints are scoped to the authenticated user.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | API and database health |
| POST | `/api/auth/login` | Sign in with `email` and `password` |
| POST | `/api/auth/logout` | Clear the session |
| GET | `/api/session` | Session and publishing settings |
| PATCH | `/api/settings` | Set `simulateFailure` |
| GET | `/api/demo` | Load the sample brief |
| GET | `/api/overview` | Metrics, recent draft and publishing volume for `week=previous`, `current`, or `next` |
| GET | `/api/posts` | List posts with `page`, `status`, `q`, `review=true`, or `flagged=true` |
| POST | `/api/posts/generate` | Submit a brief and generate one or two drafts |
| GET | `/api/posts/:id` | Read copy, report, audit history and publishing metadata |
| PATCH | `/api/posts/:id` | Update `caption`, `hashtags`, and `cta` using the current `version` |
| POST | `/api/posts/:id/regenerate` | Regenerate using `version` and `instruction` |
| POST | `/api/posts/:id/approval` | Submit, approve or reject using `version`, `action`, and an optional rejection `note` |
| POST | `/api/posts/:id/publish` | Queue an approved post, optionally with a `version` and ISO 8601 `scheduledAt` |
| POST | `/api/posts/:id/retry` | Request a retry of the original failed job |
| GET | `/api/jobs` | List jobs with `page`, `status`, or `q` |

## Verify

```sh
npm run typecheck
npm test
npm run build
```

For integration tests, point `TEST_DATABASE_URL` at a disposable PostgreSQL database and `TEST_REDIS_URL` at a test Redis instance. Run `npm run db:deploy` with `DATABASE_URL` set to that test database, then run `npm run test:integration`. Tests use a unique user and queue per run. Audit records are preserved, so use a disposable database.

The integration suite tests the real API, DB migration, Redis and worker together. It covers approval enforcement, stale approval invalidation, concurrent duplicate publishing, append-only auditing, delayed dispatch, failure backoff and a manual retry.

## Deploy

1. Apply [render.yaml](render.yaml) as a Render Blueprint. It provisions PostgreSQL, persistent Redis with `noeviction`, the API web service, and the long-running worker. The services apply checked-in migrations.
2. Create a Vercel project from this repository with **Next.js** as the framework and `apps/web` as the root directory. Enable access to monorepo source files outside the root directory.
3. Set `API_INTERNAL_URL` in Vercel to the HTTPS URL of the Render API and deploy. Keep the Render cookie setting secure.
4. For live generation, set `AI_PROVIDER=gemini` and `GEMINI_API_KEY` on the Render services through the dashboard. Use the shared demo account for evaluation. Keep the deployment private when working with confidential business descriptions.

Platform references. [Render Blueprint](https://render.com/docs/blueprint-spec) · [Vercel monorepos](https://vercel.com/docs/monorepos) · [BullMQ retries](https://docs.bullmq.io/guide/retrying-failing-jobs) · [Gemini models](https://ai.google.dev/gemini-api/docs/models)
