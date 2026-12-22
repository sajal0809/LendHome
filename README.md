# LendLoop

**Borrow what you need. Lend what you don't.**

A neighbourhood tool-lending board. Neighbours list tools they're willing to lend, request to borrow each other's tools for a date range, and get automated notifications and overdue reminders through n8n.

**Live demo:** https://lendloop-xi-bay.vercel.app (sign in with Google or email; Clerk runs in development mode, so a small "Development mode" badge shows on the sign-in box. The n8n automations run on a self-hosted instance, so notifications and reminders fire only while it is running; if it is offline, the failures appear under Admin → Automation failures.)

**Stack:** Next.js 15 (App Router) · TypeScript · Clerk (auth) · Convex (data + backend logic) · n8n (self-hosted via Docker) · Tailwind CSS

---

## Features

| | |
|---|---|
| **Public page** | Tagline, a read-only list of tools (**name and category only**, no owner details), and "Sign in to lend or borrow" via Clerk |
| **Lending** | List a tool (name, category, condition, description); edit or delete your own listings |
| **Borrowing** | Browse all tools with availability (Available / Reserved / On loan), filter by category, request a date range |
| **Decisions** | Approve or decline requests on your tools (approving auto-declines overlapping requests), mark a loan returned, cancel your own pending request |
| **Views** | All tools · My listings · My requests · Incoming requests · Admin |
| **Roles** | `admin` removes any listing, sees all loans, grants **Trusted Lender**, sees automation failures. `user` acts only on their own tools and their own borrowing. |
| **Automations** | n8n notifies the right person on every request status change, and sends daily overdue reminders. Results are written back to Convex. |
| **Activity** | Each loan shows its automation history, e.g. "⚡ Overdue reminder sent · 2 days ago" |

## Architecture

```
 Browser ──Clerk sign-in──▶ Clerk
    │  (JWT "convex")
    ▼
 Next.js (App Router, client components) ──queries/mutations──▶ Convex
                                                                  │  every function: requireUser / requireAdmin
                                                                  │  + ownership checks on the server
                         signed webhook (HMAC, retries, backoff)  │
 n8n ◀──────────────────────────────────────────────────────────┘
  ├─ 1. Request notifications  (Webhook → verify → notify → signed write-back)
  ├─ 2. Overdue reminders      (daily → signed GET /n8n/overdue-loans → remind → signed write-back)
  └─ 3. Error handler          (any failed run → signed POST /n8n/workflow-errors)
                    │
                    └──── signed HTTP calls ────▶ Convex HTTP actions (convex/http.ts)
```

**Data model** (`convex/schema.ts`): `users` (role, trustedLender), `tools` (soft-deleted), `loans` (pending → approved → returned, or declined / cancelled), `webhookDeliveries` (outbound queue), `automationEvents` (idempotent activity log).

**Where the logic lives**

| File | Responsibility |
|---|---|
| `convex/lib/auth.ts` | `requireUser`, `requireAdmin`: the first line of every protected function |
| `convex/tools.ts`, `convex/loans.ts`, `convex/admin.ts` | Business rules and ownership checks |
| `convex/lib/automation.ts` | Builds the minimal webhook payload and enqueues it with a deterministic event id |
| `convex/notifications.ts` | Signs and delivers webhooks with retries and exponential backoff |
| `convex/http.ts` + `convex/automation.ts` | Signed endpoints n8n calls; idempotent write-backs |
| `n8n/workflows/*.json` | Exported workflows (generated from `n8n/build_workflows.py`) |

## Local setup

**Prerequisites:** Node 20+, Docker Desktop, and free Clerk and Convex accounts.

### 1. App + Convex
```bash
npm install
npx convex dev          # log in, create a project; writes CONVEX_DEPLOYMENT + NEXT_PUBLIC_CONVEX_URL to .env.local
```
Keep `npx convex dev` running in its own terminal.

### 2. Clerk
1. Create a Clerk application.
2. In the Clerk dashboard, open **Integrations → Convex** and activate it. This creates the JWT template named `convex`. Copy the **Frontend API URL**.
3. Add the keys to `.env.local` (see `.env.example`):
   ```
   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_SECRET_KEY=sk_test_...
   ```
4. Tell Convex to trust Clerk and choose your admins:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
   npx convex env set ADMIN_EMAILS you@example.com        # comma-separated; promoted on sign-in
   ```
   You can also promote someone later: `npx convex run users:setRole '{"email":"x@y.com","role":"admin"}'`. This is an internal function, so it can't be called from a browser.

### 3. Run the app
```bash
npm run dev             # http://localhost:3000
```

### 4. n8n (Docker)
```bash
cp n8n/.env.example n8n/.env
openssl rand -hex 32    # run three times: two shared secrets + N8N_ENCRYPTION_KEY
```
Fill in `n8n/.env`: `CONVEX_SITE_URL` (from the Convex dashboard, ends in `.convex.site`), `CONVEX_TO_N8N_SECRET`, `N8N_TO_CONVEX_SECRET` and `N8N_ENCRYPTION_KEY`.

Convex runs in the cloud, so it needs a **public URL** to reach your n8n. Start n8n with the free Cloudflare quick tunnel:
```bash
docker compose --profile tunnel up -d
docker compose logs tunnel | grep trycloudflare.com      # e.g. https://abc-def.trycloudflare.com
./scripts/n8n-setup.sh                                   # imports + publishes all three workflows
```
Then give Convex the same secrets and the webhook URL. The script reads `n8n/.env`, so secrets are never typed or pasted:
```bash
./scripts/connect-convex-to-n8n.sh https://abc-def.trycloudflare.com
```
Open n8n at http://localhost:5678. Notifications appear in the **executions** list and in the container logs (`docker compose logs n8n | grep lendloop`). To try reminders without waiting for 09:00, open **LendLoop: overdue reminders** and click **Test workflow**.

> Using **n8n Cloud** instead? Import the three JSON files, set the same variables in the instance's environment, and publish all three workflows. No tunnel is needed.

## Environment variables

| Where | Variable | Purpose |
|---|---|---|
| `.env.local` | `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_DEPLOYMENT` | Written by `npx convex dev` |
| `.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk keys |
| Convex env | `CLERK_JWT_ISSUER_DOMAIN` | Clerk Frontend API URL; Convex validates JWTs against it |
| Convex env | `ADMIN_EMAILS` | Comma-separated emails that become admins on sign-in |
| Convex env | `N8N_REQUEST_WEBHOOK_URL` | n8n webhook for request notifications (unset means events are skipped and logged) |
| Convex env + n8n | `CONVEX_TO_N8N_SECRET` | HMAC key: Convex signs, n8n verifies |
| Convex env + n8n | `N8N_TO_CONVEX_SECRET` | HMAC key: n8n signs, Convex verifies |
| n8n | `CONVEX_SITE_URL` | Base URL of the Convex HTTP actions |
| n8n | `N8N_ENCRYPTION_KEY` | Encrypts n8n's stored credentials |

No secret appears in the code or in the exported workflow JSON. The Code nodes read secrets from `$env` at runtime.

## Security and data-minimisation decisions

**Access control is enforced in Convex, not the UI.**
- Every query and mutation starts with `requireUser` or `requireAdmin`, which resolve the caller from the **verified Clerk JWT**, never from arguments.
- Ownership is checked against the database row: users can only edit or delete tools whose `ownerId` is theirs, and can only approve, decline or return loans on their tools or cancel their own requests.
- Roles live in Convex. They can only change through the `ADMIN_EMAILS` env var (verified emails only) or an internal function, so a user can't make themselves an admin. Tests cover this.
- The Next.js middleware also protects `/app`, but that's a convenience. The server checks are what matter.

**Data minimisation**
- The public list returns only `name` and `category`: no ids, owners, descriptions or conditions.
- Signed-in users see other people's **first name only**. Emails are never sent to other users' browsers; only admins see member emails.
- Webhook payloads to n8n contain exactly what one notification needs: the recipient's first name and email, the other party's first name, the tool name, the dates and the event. No descriptions, no internal user ids, no second email address. The overdue endpoint returns only the reminder fields.

**Integration security (both directions)**
- Each request is signed with HMAC-SHA256 over `timestamp.rawBody`, using **separate secrets per direction**, so a leaked n8n secret can't be used to impersonate Convex and vice versa.
- Verification checks the timestamp (±5 minutes, which limits replay), uses a **constant-time comparison**, and checks the signature over the **raw** bytes. n8n reads the raw body, not re-serialised JSON.
- Unsigned, tampered or stale requests are rejected with `401` before any data is read or written. Bodies are size-limited and validated, and ids are checked with `normalizeId`.

**Reliability**
- **Idempotency:**
  - Event ids are deterministic (`<loanId>:<status>`), so the same status change is never queued twice.
  - Write-backs are keyed: `notification:<eventId>`, `reminder:<loanId>:<date>` and `workflow_error:<executionId>`. Retries are no-ops, and a failed reminder can be upgraded to sent without creating a duplicate.
  - The overdue endpoint skips loans already reminded today, so re-running the daily workflow can't double-remind anyone.
- **Retries:**
  - Convex → n8n retries 5 times with exponential backoff (10 s to 270 s).
  - n8n → Convex HTTP nodes retry 4 times.
- **No silent failures:**
  - When Convex runs out of retries, it records a `delivery_failed` event.
  - Any failed n8n run triggers the error workflow, which reports a `workflow_error` to Convex.
  - Both appear in **Admin → Automation failures** and in the loan's activity.

## Tests

```bash
npm test          # 21 unit tests: convex-test running the real Convex functions in memory
npm run typecheck
```
The tests cover:
- the role and ownership matrix (including that the tests fail if an ownership check is removed)
- public data exposure
- date validation and overlap rules
- webhook payload minimisation and signatures (including the RFC 4231 HMAC test vector)
- retry, backoff and failure surfacing
- 401s on unsigned, tampered, stale and wrong-key requests
- idempotent write-backs and same-day re-run safety

The n8n workflows were also run in a real n8n 2.50 instance against a signature-checking mock of the Convex endpoints:
- valid signed events: 202
- tampered, unsigned, stale and wrong-secret events: 401
- duplicate events: stored once
- reminders: one per overdue loan, with signed write-backs
- a simulated outage: 4 retries, then the error workflow reported the failure to Convex

### Live end-to-end check (real deployment + Docker n8n)
```bash
node scripts/live-check.mjs
```
This runs 36 checks against the **real** Convex dev deployment, acting as test users (`@lendloop.test`) through `npx convex run --identity`. It covers:
- the role and ownership rules
- the loan lifecycle, overlaps, availability and the category filter
- public data exposure and webhook payload minimisation
- the n8n loop, when Convex is connected to it: signed webhook → n8n verifies → notification → signed write-back, then a real overdue-reminder run inside the Docker n8n, the write-back, and no duplicate on a same-day re-run

It deletes its own test data afterwards. The helpers it uses live in `convex/testing.ts` and are internal functions, so browsers can't call them.

## Running in production

See [PRODUCTION.md](PRODUCTION.md).
