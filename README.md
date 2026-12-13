# Relay

Relay is a social content and publishing workspace by **Mayank Kumar Jha** for the **Rudra Omniverse** technical assignment. Draft platform-specific copy, check claims against supplied business facts, approve a revision, and publish immediately or schedule it for later.

## Evaluation links

- [Open the live Relay app](https://relay-rudra-evaluator.netlify.app/)
- [Watch or download the 49-second walkthrough (MP4)](https://raw.githubusercontent.com/mayank-kumar-jha/rudra-omniverse-assignment/refs/heads/codex/relay-evaluator/docs/media/relay-demonstration.mp4)

Select **Login as evaluator** to try the publishing workflow. The live evaluation deployment runs `apps/web` on Netlify backed by an isolated Express API, BullMQ worker, PostgreSQL, and Redis stack on Railway (`codex/relay-evaluator`).

## Screenshots

### Overview and publishing workflow

![Relay Overview with sample drafts, photo artwork, and publishing controls](docs/media/relay-overview.png)

### Photo delivery and claim review

![Published photo post with the publishing status and claim review in the post inspector](docs/media/relay-photo-publishing.png)

### Gemini and live publishing settings

![API settings with the live delivery consent clause and Meta credential fields](docs/media/relay-api-settings.png)

## Run locally

Install Docker with Compose, then run from the repository root.

```sh
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000) and select **Login as evaluator**. The login form also comes prefilled with `demo@rudra.ai` and `Demo@1234`.

Select **Guide** to see the publishing workflow without leaving Overview.

1. From **Overview**, select **Load demo data** to generate two drafts and open the first. To start from your own brief, select **Write a post**.
2. In the post panel, review the claim report and use **Add photo** or **Use sample photo**. Images are optional in preview and in live Facebook delivery. Live Instagram requires a photo.
3. Select **Approve**, then **Publish now** or **Schedule**. The same panel shows job progress and opens technical diagnostics when needed.
4. To test a failure, turn on **Failure simulation** before publishing. After three attempts, choose **Turn off simulation & retry** in the failed post panel.
5. **Tools** contains focused approval and job views. **Publishing analytics** on Overview charts scheduled and completed deliveries.

### API settings

- **Gemini** verifies the supplied key for the configured model. Generate content using your own business details. Claim checking covers the text copy.
- **Publishing preview** uses the mock publisher for text and photos.
- **Live delivery** uses a Facebook Page ID and Page access token, or an Instagram professional account ID and access token for the Facebook Login Graph API. Configure the app permissions required by Meta. Provide a publicly reachable HTTPS API URL in `META_PUBLIC_MEDIA_URL` for Instagram photo retrieval. The worker signs expiring image URLs. Every live post requires separate confirmation after approval. If the final provider response is uncertain, Relay blocks automatic and manual replay of that job so the evaluator can check Meta first.

Keys and tokens entered in API settings are encrypted and bound to the current authenticated session. Queued live jobs have encrypted delivery credentials that are cleared when delivery completes or reaches a terminal failure. Keep provider keys and company content in a private evaluation deployment.

The sample photo at `apps/web/public/fieldwork-coffee.jpg` was created with built-in ImageGen. Prompt follows.

> Editorial product photo, landscape framing. A warm terracotta ceramic mug of black coffee and a plain folded kraft bag of coffee beans on a warm cream stone counter, with a few beans and soft side-window shadows. Premium independent coffee roaster campaign, realistic texture, restrained styling, subjects toward the right for a cropped product dashboard image. No text, logos, people, or watermarks.

Local mode uses a deterministic generator and conservative exact-source claim checks. It works without an API key and supports the two regeneration shortcuts. To preconfigure Gemini on a private host, copy `.env.example` to `.env`, set `AI_PROVIDER=gemini` and enter `GEMINI_API_KEY`. Set `GEMINI_MODEL` to a supported JSON-output model available to your Google project if needed. A Gemini error fails the request and leaves the existing draft or revision intact.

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
2. Create a **new** Vercel project from this repository and set its production branch to `codex/relay-evaluator`. Keep other projects linked to their current branches. Configure it with **Next.js** as the framework and `apps/web` as the root directory. Enable access to monorepo source files outside the root directory.
3. Set `API_INTERNAL_URL` in Vercel to the HTTPS URL of the Render API and deploy. Keep the Render cookie setting secure.
4. For live generation, set `AI_PROVIDER=gemini` and `GEMINI_API_KEY` on the Render services through the dashboard. Use the shared demo account for evaluation. Keep the deployment private when working with confidential business descriptions.

Platform references. [Render Blueprint](https://render.com/docs/blueprint-spec) · [Vercel monorepos](https://vercel.com/docs/monorepos) · [BullMQ retries](https://docs.bullmq.io/guide/retrying-failing-jobs) · [Gemini models](https://ai.google.dev/gemini-api/docs/models)
