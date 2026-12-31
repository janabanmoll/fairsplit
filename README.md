# FairSplit — split expenses, not friendships

A full-stack, multi-tenant app for shared expenses. Friends, roommates and teams add costs, FairSplit computes exact balances and suggests the **fewest payments needed to settle up** — with workspaces, roles, an append-only ledger, an audit trail and notifications underneath.

Built using **HTML, CSS, JavaScript, React, Node.js and Express**: a real relational schema, migrations, authentication, tenant isolation, validation, automated tests and a production build.

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Run locally](#run-locally)
- [Scripts](#scripts)
- [Cloudflare Workers deployment](#cloudflare-workers-deployment)
- [Project structure](#project-structure)
- [API overview](#api-overview)
- [How it works](#how-it-works)
- [Architecture deep dive](#architecture-deep-dive)
- [Security and authorization](#security-and-authorization)
- [Scaling and multi-tenant strategy](#scaling-and-multi-tenant-strategy)
- [API contract and error model](#api-contract-and-error-model)
- [Operations runbook](#operations-runbook)
- [Demo walkthrough](#demo-walkthrough)
- [Environment variables](#environment-variables)
- [Talking points for a CV / interview](#talking-points-for-a-cv--interview)
- [Scope boundaries & next steps](#scope-boundaries--next-steps)

## Features

### Expense product

- Email-verified JWT authentication with hashed passwords, password recovery, TOTP two-factor authentication with one-time recovery codes, and revocable sessions
- Groups with registered members or guests, invite codes and join-by-code
- **Balance-safe member removal** — remove members only after settling their balance; expense/payment history stays intact
- **Shared group archive and restore** — owners/admins can archive groups for everyone; archived groups remain viewable but become read-only and stay out of active dashboards
- Expenses with **equal**, **exact amount**, **percentage**, and **itemized** splits; assign line items to members and allocate tax/tip proportionally
- **Monthly group budgets** — total or category limits with live progress and one-time alerts at 80% and 100%
- **Receipt photos** — one compressed JPEG per expense, private to group members and capped at 900 KB per image / 20 MB per group
- **Recurring expenses** — weekly/monthly/yearly schedules that materialise exact-split expenses idempotently, with pause/resume and catch-up runs
- **Recurring suggestions** — spot recent repeated expenses and review an editable schedule suggestion
- Live per-member and per-group balances, expense search and category filters
- **Expense editing** — update expense details, payer and equal/exact/percentage/itemized splits while appending ledger reversals and replacements for audit integrity
- **Browser push notifications** — opt in from Notifications settings and receive Web Push alerts from the existing notification system through VAPID credentials
- **Greedy debt simplification** — settlements in at most `n − 1` transfers
- **UPI settlement links** — save your UPI ID and let debtors open their UPI app with the creditor, INR amount and settlement note prefilled; payments are recorded manually in FairSplit
- **Group CSV export** — download expenses and settlements with member share columns, notes and item details
- **Group CSV import** — review exported expense rows, validate members and splits, flag likely duplicates, and import selected records while skipping settlements
- **Account data export and deletion** — download account and shared-group data as JSON; permanently delete an account after password and optional 2FA confirmation while transferring shared ownership and anonymizing its member identity
- **Offline support** — the PWA caches app/API responses; installed Android and Windows apps cache recently viewed workspace data and queue supported expense/payment changes until connectivity returns
- Record payments ("settle up"), send a rate-limited reminder to a member who owes you, view history, and **reverse** expenses/payments without destroying history
- Dashboard with summary cards, category chart and recent activity
- Responsive UI (desktop sidebar → mobile drawer), loading/empty/error states, toasts

### SaaS foundation

- **Multiple workspaces per account** with a switcher in the sidebar; every group, ledger entry and notification is tenant-scoped
- **RBAC**: `owner`, `admin`, `member`, `viewer` — enforced in middleware and route helpers (viewers are read-only)
- **Invitations**: expiring tokens, assigned roles and copyable invite links, with no seat limits
- **Free for everyone**: all app features are available to every user, with no paid tiers, quotas or billing
- **Append-only double-entry ledger**: every expense and payment writes balancing credit/debit rows; reversals append mirrored rows instead of deleting history
- **Audit log** of important workspace actions (actor, target, metadata, IP)
- **Notifications** with read/unread state plus an outbox that really delivers email through Resend (or a console transport in development), retries transient failures and queues weekly digests
- Numbered SQL migrations with an applied-migration tracker, so an existing database upgrades safely
- Local-only seed data for development and demos

### Production hardening

- **Rate limiting** — SQLite-backed fixed windows: 10/min on auth routes and 120/min on the rest of the API, with `X-RateLimit-*` headers and a `429` / `rate_limited` error
- **Cursor pagination** — `?limit=` and `?cursor=` on list endpoints, with `has_more` and `next_cursor` while keeping the original array shape for existing clients
- **Idempotency keys** — `Idempotency-Key` on expense creation, groups and settlements replays the first response instead of duplicating writes; keys are workspace-scoped and stored atomically
- **Token revocation** — a `token_version` column in the JWT lets `POST /api/auth/revoke-all` invalidate every session instantly
- **Account recovery** — password reset uses one-use, expiring tokens stored only as SHA-256 hashes
- **TOTP 2FA** — HMAC-SHA1 authenticator secrets, ±1-step clock drift tolerance and hashed single-use recovery codes
- **OpenAPI contract** — a checked-in contract validated in CI on every push
- Automated tests covering balances, splits, budgets, reminders, receipt access, recurring schedules, full API flows, workspaces, recovery, hardening, outbox delivery and 2FA

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 7, React Router, plain CSS (no UI framework), lucide-react icons |
| Backend | Node.js, Express 5, REST JSON API; same API also ported to a Cloudflare Worker |
| Database | SQLite via Node's built-in `node:sqlite`; on Workers, a SQLite-backed Durable Object with embedded migrations |
| Auth | JWT (`jsonwebtoken` locally, Web Crypto HMAC on Workers) + bcrypt password hashing |
| Tests | Node's built-in test runner + `fetch` integration tests |
| Tooling | `concurrently` to run API and client together |

Each group uses one ISO 4217 currency. Amounts are stored as integer minor units at that currency's precision (for example, cents for USD, whole units for JPY, and fils for KWD). Different currencies are never added together or automatically converted; the dashboard keeps their totals separate. Split amounts use a largest-remainder method so they always total the expense exactly — no floating-point drift.

## Run locally

Requires **Node.js 22.5+** (for `node:sqlite`).

```powershell
cd D:\codesss\fairsplit

# 1. Install dependencies and generate strong local secrets
npm run setup

# 2. Load a realistic demo group
npm run seed

# 3. Start API (port 5000) and React dev server (port 5173) together
npm run dev
```

Open **http://localhost:5173** (Vite proxies `/api` to the Express server).
In local development, password-reset links are printed to the API console.

Local demo login:

```text
demo@fairsplit.app
Demo1234!
```

Seeded group invite code: `GOA202`. All features are available to every account. The seed command refuses to run in production.

### One-server production mode

```powershell
npm run build     # creates client/dist
npm start         # Express serves both /api and the React app
```

Open **http://localhost:5000**. After a rebuild, refresh the page to pick up new assets.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run setup` | Installs root, server and client dependencies |
| `npm run dev` | Runs the Express API and Vite dev server |
| `npm run dev:api` / `npm run dev:web` | Runs either side alone |
| `npm run build` | Production build of the React app |
| `npm start` | Starts the production-style single server; also runs recurring/outbox/digest jobs every 15 minutes |
| `npm run seed` | Creates the demo account and group (idempotent) |
| `npm test` | Runs the API and unit test suites |
| `npm run check:openapi` | Validates `openapi.json` structure and internal `$ref`s |
| `npm run smoke:hardening` | Checks the hardening endpoints against `BASE_URL` (defaults to local Worker) |

## Cloudflare Workers deployment

Live deployment:

| Part | URL |
| --- | --- |
| Frontend (Cloudflare Pages) | https://fairsplit-e3w.pages.dev |
| API (Cloudflare Worker) | https://fairstack-api.anmolsikri20022.workers.dev |
| Worker-served SPA | https://fairstack-api.anmolsikri20022.workers.dev |

Demo account (created on the deployed Worker, not the local database):

```text
demo@fairsplit.app / Demo1234!
```

The API lives in a separate `worker/` folder, and the same Worker also serves the built React app. The Pages frontend is built with `VITE_API_URL` pointing at the Worker, so it talks to the API cross-origin; the Worker allows `*.pages.dev`, `*.netlify.app`, `*.workers.dev` and localhost origins.

> **Email delivery:** Password-reset and notification emails use Resend. Registration creates an account and signs the user in immediately without sending email. For password-reset and notification emails, verify a sender domain in Resend and set encrypted Worker secrets `RESEND_API_KEY` and `EMAIL_FROM` (see below); local development can use `DEV_EMAIL_MODE=console`.

Google sign-in is optional. Create a Google OAuth **Web application** client ID, add each frontend origin (including localhost during development) to its authorized JavaScript origins, then set the same ID as `GOOGLE_CLIENT_ID` on the API and `VITE_GOOGLE_CLIENT_ID` in the frontend build environment. The Google button is hidden until the frontend value is configured. Google-verified email addresses can sign in or create accounts; existing 2FA accounts still need their authenticator or recovery code.

| Path | Purpose |
| --- | --- |
| `worker/src/index.js` | Worker entry point, CORS, and the `FairStackAPI` Durable Object |
| `worker/src/http/router.js` | Small Express-compatible router (params, nested routers, middleware, errors) |
| `worker/src/db.js` | Adapts Cloudflare's synchronous SQL API to the app's `prepare/get/all/run` calls |
| `worker/src/db-sql.js` | Generated copy of `schema.sql` and migrations, bundled into the Worker |
| `worker/src/jwt.js` | Web Crypto HS256 JWT signing/verification |
| `worker/wrangler.toml` | Worker name, Durable Object binding and migration |

> **Rename note:** the local project is now `fairsplit`, but the deployed Worker name, public `workers.dev` URL, Durable Object class and object id keep their original identifiers. Changing those would create a new Worker namespace and lose access to the existing encrypted secrets and SQLite data. They are infrastructure identifiers, not product branding.

### Deploy / update

Pushing or merging into `main` runs the CI workflow. After tests and the client build pass, CI automatically deploys both the Worker (including its SPA assets) and the standalone Pages site.

Configure these GitHub Actions repository secrets once:

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | API token with permission to edit the Worker and deploy Pages |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account that owns the Worker and Pages project |

The existing `JWT_SECRET` and `JOBS_TOKEN` remain Cloudflare Worker secrets and do not need to be added to GitHub.

```powershell
cd D:\codesss\fairsplit\worker
npm install
npx wrangler secret put JWT_SECRET      # only once, unless rotating the secret
npx wrangler secret put JOBS_TOKEN      # authorises POST /api/internal/jobs from the cron trigger
npm run deploy
npx wrangler tail                        # live logs
```

The deploy command builds `client/dist` first; Cloudflare serves the SPA and routes `/api/*` to the Worker. Set `APP_URL` and `ALLOWED_ORIGINS` in `worker/wrangler.toml` to the production origin before deploying a custom domain. `wrangler.toml` schedules `*/15 * * * *`; the cron calls `POST /api/internal/jobs` with `JOBS_TOKEN`, which runs due recurring expenses, queue-eligible weekly digests and outbox delivery inside the Durable Object. Secrets are encrypted and intentionally not stored in the repository. If Wrangler reports that the binding name is already in use, run `npx wrangler versions secret put JWT_SECRET`, then deploy the returned version with `npx wrangler versions deploy <version-id>@100 -y`.

Before deploying production email, verify your sending domain in Resend, then configure the API key and a sender address on that verified domain as encrypted Worker secrets:

```powershell
cd worker
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM
```

The same Resend configuration sends password-reset emails and queued notification emails; it is not required for registration or sign-in.

### Deploy the Pages frontend

Pages is deployed automatically by CI on pushes to `main`. For a manual deployment:

```powershell
cd D:\codesss\fairsplit
$env:VITE_API_URL='https://fairstack-api.anmolsikri20022.workers.dev'
npm --prefix client run build
npx wrangler pages deploy client/dist --project-name fairsplit --branch main
```

The production alias is `https://fairsplit-e3w.pages.dev`. `client/public/_redirects` must stay absent: the Worker already uses `not_found_handling = "single-page-application"`, and a `/* /index.html 200` rule makes Workers asset deploys fail with an infinite-redirect error. Cloudflare Pages also falls back to `index.html` automatically when no `404.html` is present.

The Android APK and Windows installer are published as assets on version-tagged releases in [`janabanmoll/fairsplit`](https://github.com/janabanmoll/fairsplit/releases). The website's downloads page is currently paused; `/downloads` redirects to the home page and the website no longer promotes app downloads. Keep the release asset names `fairsplit-android.apk` and `FairSplit-Setup.exe`; Windows updater metadata (`latest.yml` and the installer blockmap) is published with them.

For local Worker testing:

```powershell
cd D:\codesss\fairsplit\worker
npm run dev
# http://127.0.0.1:8787/api/health
```

For local Worker development, the checked-in ignored `worker/.dev.vars` should contain a generated `JWT_SECRET`, a `JOBS_TOKEN`, `DEV_EMAIL_MODE=console` and `APP_URL=http://127.0.0.1:8787`. To use the hosted API from a separately deployed client, create `client/.env`:

```text
VITE_API_URL=https://fairstack-api.anmolsikri20022.workers.dev
```

Then run `npm run build`. The Worker allows localhost, `*.netlify.app`, `*.pages.dev` and `*.workers.dev` origins by default; edit `ALLOWED_ORIGINS` in `wrangler.toml` for a custom domain.

**Architecture note:** D1's binding API is asynchronous, while this codebase's business logic is synchronous. I used Cloudflare's SQLite-backed Durable Object (still native Workers) so the router, transactions and services could be reused without an async rewrite. One named object owns the database and serializes writes — ideal for a demo/small deployment, but a high-scale version would shard tenants across objects or move to D1 with an async data layer.

The Worker database is separate from `server/data/fairsplit.db`; register a new account there (the local seed is not copied).

## Project structure

```text
fairsplit/
├── server/
│   ├── src/
│   │   ├── app.js                 Express app, route mounting, static hosting
│   │   ├── server.js              HTTP entry point
│   │   ├── config.js              env + paths
│   │   ├── db/
│   │   │   ├── schema.sql         initial tables
│   │   │   ├── migrations/        001–009: tenants, ledger repair, hardening, accounts, product features, free access
│   │   │   ├── index.js           connection + migration runner
│   │   │   └── seed.js            demo data with ledger backfill
│   │   ├── middleware/            auth (with token version), workspace, roles, errors, rate limit
│   │   ├── routes/                auth (incl. 2FA), dashboard, groups, expenses, recurring,
│   │   │                          settlements, workspaces, helpers
│   │   ├── services/              balances, settlement, splits, workspaces,
│   │   │                          ledger, audit, notifications, outbox, recurring, totp, rate limit, idempotency
│   │   └── utils/                 validation, errors, pagination helpers
│   └── test/                      unit + end-to-end API tests
├── worker/                        Cloudflare Workers port of the same API
│   ├── src/index.js               Worker entry + SQLite-backed Durable Object
│   ├── src/app.js                 route mounting (mirrors server/src/app.js)
│   ├── src/http/router.js         Express-compatible mini router
│   ├── src/db-sql.js              generated schema + migrations for bundling
│   ├── scripts/generate-db-sql.mjs regenerates db-sql.js from server SQL files
│   ├── scripts/smoke-hardening.mjs end-to-end check of the hardening endpoints
│   └── wrangler.toml              deployment configuration
└── client/
    └── src/
        ├── context/               auth, toast and workspace providers
        ├── components/            layout, modals (expense/recurring/settle), charts, list rows
        ├── pages/                 auth (2FA challenge), dashboard, groups, group detail, settings (security)
        ├── lib/                   API client (JWT + workspace header), formatting
        └── styles.css             design tokens, layout, responsive rules
```

## Free for everyone

Every user can create unlimited workspaces, groups, members and expenses. Workspace invitations, team roles and the audit log are available without subscriptions or paid feature gates.

## Optional Android, iOS and Windows apps

Native builds are paused on normal pushes and pull requests so website work does not run Android, iOS or Windows builds each time. To build them, manually run **Build FairSplit apps** from GitHub Actions. A manual run on a `vMAJOR.MINOR.PATCH` tag builds and publishes the Android APK and Windows installer/update metadata; iOS uploads to App Store Connect only when its signing secrets are configured. The website is currently focused on the web app: `/downloads` redirects to the home page, and there are no app download links in website navigation or sign-in.

The first updater-enabled release must be installed manually; earlier app builds do not have the new updater. Start with a tag newer than the existing `1.0.0` Windows package (for example `v1.0.1`). Previously installed Android APKs signed with a different key may need to be uninstalled before the signed release can be installed.

Web group features include monthly total/category budgets, in-app/email alerts at 80% and 100%, manual settlement reminders (limited to one per debtor/creditor pair per 24 hours), and suggestions when a similarly priced expense repeats on a weekly, monthly or yearly cadence. Each expense can have one compressed JPEG receipt. Receipts are stored in the application database, limited to 900 KB per image and 20 MB per group, and only available to members of that group.

- Android release builds use a persistent signing key and show an in-app update prompt; Android still asks the user to confirm sideload installation. Generate the key once with `keytool -genkeypair -v -keystore fairsplit-release.jks -alias fairsplit -keyalg RSA -keysize 2048 -validity 10000`, then store the keystore (Base64 encoded) and its passwords/alias as GitHub repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. Never lose or replace this key: Android will reject updates signed with a different key. On Windows PowerShell, copy the encoded keystore value with `[Convert]::ToBase64String([IO.File]::ReadAllBytes("fairsplit-release.jks")) | Set-Clipboard`.
- Windows bundles the app UI for offline startup and checks for stable releases in the background, prompting before downloading and installing an update. The installer is unsigned, so Windows may show a SmartScreen warning.
- Installed apps cache recently accessed groups, expenses, balances and ledger data. Offline expense/payment creates and supported edits/reversals are queued and synced when online; unsupported actions still require a connection.
- Manual app workflow runs build an iOS simulator artifact. Runs from version tags upload a signed iOS build to App Store Connect when the Apple signing and API secrets listed below are configured. Uploading does not publish the app: complete the App Store listing and submit it for Apple's review in App Store Connect. iOS installs are distributed through the App Store, not a direct IPA download.
- Windows builds use `VITE_API_URL` for the hosted API and optionally `VITE_GOOGLE_CLIENT_ID` for Google sign-in. Configure `VITE_GOOGLE_CLIENT_ID` as a GitHub Actions repository variable for the Windows bundle, and include `http://localhost:41730` in the Google OAuth client's authorized JavaScript origins.

For App Store uploads, configure the GitHub secrets `IOS_CERTIFICATE_P12_BASE64`, `IOS_CERTIFICATE_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_TEAM_ID`, `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID` and `APP_STORE_CONNECT_API_KEY_BASE64`. Uploads run only for version tags and are skipped until every secret is present. Never commit signing keys or provisioning profiles.

## API overview

All `/api` routes except `auth`, `health` and invitation acceptance require `Authorization: Bearer <token>`. Add the optional `X-Workspace-Id: <id>` header to choose a tenant; when omitted, the server uses the account's first workspace. Every query is scoped to that workspace.

```text
POST   /api/auth/register | /api/auth/login | /api/auth/google
GET    /api/auth/me
GET|PATCH /api/auth/payment-details       GET    /api/auth/2fa/status
POST   /api/auth/2fa/setup                POST   /api/auth/2fa/enable|disable|recovery-codes
GET    /api/auth/data-export              POST   /api/auth/delete-account
GET|POST /api/workspaces                   GET|PATCH /api/workspace
GET|PATCH /api/workspace/members
DELETE /api/workspace/members/:userId      GET|POST /api/workspace/invitations
POST   /api/invitations/:token/accept      GET    /api/workspace/audit
GET    /api/workspace/outbox               POST   /api/workspace/outbox/process
POST   /api/workspace/digest/run            POST   /api/workspace/recurring/run
GET|PATCH /api/notifications               PATCH  /api/notifications/read-all
PATCH  /api/notifications/:id/read
GET    /api/dashboard
GET|POST /api/groups                       POST   /api/groups/join
GET|DELETE /api/groups/:id                 POST   /api/groups/:id/members
DELETE /api/groups/:id/members/:memberId   (zero balance; keeps history)
GET    /api/groups/:id/balances            GET    /api/groups/:id/suggestions
GET    /api/groups/:id/settlements         GET    /api/groups/:id/stats
GET    /api/groups/:id/ledger              GET|POST /api/groups/:id/expenses
GET|POST /api/groups/:id/recurring         PATCH|DELETE /api/recurring/:id
DELETE /api/expenses/:id                   POST   /api/groups/:id/settlements
DELETE /api/settlements/:id                GET    /api/health
```

Example expense payload:

```json
{
  "title": "Dinner",
  "amount": 120000,
  "category": "food",
  "expense_date": "2026-11-20",
  "payer_id": 1,
  "split_mode": "equal",
  "splits": [{ "member_id": 1 }, { "member_id": 2 }, { "member_id": 3 }]
}
```

`amount` and exact split `value` are integer minor units in the group's currency. Create a group with an optional ISO 4217 `currency` code; it defaults to `INR` for existing clients and data. A group always uses its selected currency for expenses, settlements and recurring schedules. The currency list covers current and legacy codes supported by `Intl`; no exchange-rate conversion is performed. `split_mode` can be `equal`, `amounts` or `percent` (each split has a `value` in percent). Recurring schedules accept an equal-split `member_ids` array, `frequency` (`weekly`, `monthly`, `yearly`) and optional `end_date`; the scheduler adds one expense per due date and never duplicates a date.

The machine-readable contract lives in `openapi.json`. Run `npm run check:openapi` locally or let CI validate its structure, `/api/` prefixes, operations and internal `$ref`s on every push. CI also regenerates `worker/src/db-sql.js` from the SQL migrations and checks every Worker JavaScript file for syntax errors.

## How it works

1. **Balances** — an expense credits the payer and debits each participant; a payment credits the payer and debits the receiver. Balances always sum to zero.
2. **Debt simplification** — debtors and creditors are sorted largest-first and matched greedily, so a group settles in at most `n − 1` transfers.
3. **Exact splits** — percentages are converted to basis points; rounding leftovers go to the largest fractional remainders, so minor units still total exactly.
4. **Immutable ledger** — each write appends credit/debit rows. Reversing an expense or payment appends mirrored rows with `reverses_entry_id`, marks the source `reversed_at`, and never deletes history. Live balances ignore reversed records. Migration `004` repairs settlement rows backfilled by older databases so the ledger agrees with the balance engine.
5. **Tenant isolation** — `workspaceContext` resolves the tenant from the header, and `getGroupForUser` requires the group, membership and active workspace to match. Role guards enforce who can create, manage or view; groups, members and expenses have no plan-based limits.
6. **Recurring expenses** — a schedule stores its payer, equal-split members and cadence. Each run materialises every due date (clamping month ends, e.g. 31 Jan → 28 Feb), writes the same ledger/audit/notification rows as a manual expense, and advances `next_run_date`. A unique `(recurring_id, expense_date)` index makes reruns safe.
7. **Outbox and digests** — notifications and invitations enqueue outbox rows; the processor sends via Resend (or a console transport locally), records attempts/errors and stops after three failures. Weekly digests enqueue one message per member with unread notifications, at most once per seven days per workspace (owners can force one from Settings).
8. **Second factor** — TOTP uses RFC 6238 HMAC-SHA1 with a ±30-second drift window. Setup stores a pending secret until a valid code is shown; enabling returns eight recovery codes that are SHA-256 hashed and single-use. Login returns `401 totp_required` until a valid authenticator or recovery code is supplied.

## Architecture deep dive

### Request lifecycle

```mermaid
flowchart LR
  A[Client] -->|Bearer JWT + X-Workspace-Id| B[Express / Worker router]
  B --> C[authRequired]
  C --> D[workspaceContext]
  D --> E[requireRole + resource guard]
  E --> F[Validation + service layer]
  F --> G[(SQLite / Durable Object SQL)]
  F --> H[Audit + notification writes]
  G --> I[JSON response]
```

1. `authRequired` verifies the JWT and reloads the user from the database, so deleted users stop receiving valid sessions immediately.
2. `workspaceContext` resolves `X-Workspace-Id` against `workspace_members`; an unknown or unauthorized workspace is rejected before any business query runs.
3. Resource guards such as `getGroupForUser` re-check that the requested group belongs to the resolved workspace **and** that the user is a member. The header is never trusted on its own.
4. Validation turns raw JSON into typed values (`integer`, `isoDate`, `oneOf`, bounded strings) before a transaction starts.
5. Services do the domain work and write through one adapter. The same service files are used by Express and by the Worker.

### Module boundaries

| Layer | Owns | Deliberately does not own |
| --- | --- | --- |
| `routes/` | HTTP shape, status codes, transaction boundary | Balance math or SQL details |
| `middleware/` | Authentication, tenant resolution, role checks, error envelope | Business decisions about expenses |
| `services/` | Splits, balances, settlement, ledger, audit, notifications, rate limits, idempotency, outbox, recurring schedules, TOTP | `req`/`res` objects |
| `db/` | Schema, migrations, statement adapter, transaction helper | HTTP concepts |
| `http/router.js` (Worker only) | Express-compatible params, nested routers, middleware order | Domain logic |

This separation is why the Cloudflare port could reuse `routes/`, `services/` and `middleware/` almost verbatim: only the transport and database adapter changed.

### Data model invariants

| Invariant | Enforced by | Why it matters |
| --- | --- | --- |
| Money is integer minor units in the group's currency | `INTEGER` columns plus currency-specific input precision | No floating-point drift in balances |
| Split amounts total the expense | `calculateSplits()` largest-remainder rounding | A group can never be off by one minor unit |
| Group balances sum to zero | Double-entry ledger writes | Settlement suggestions are derived from a consistent source |
| Ledger rows balance per source record | `recordExpenseEntries()` / `reverseExpense()` | Reversals preserve history without corrupting totals |
| Reversals append, never delete | `reversed_at` + `reverses_entry_id` | Auditability and reproducible balances |
| One membership per user/email per group | Unique partial indexes on `members` | Invite/join flows cannot create duplicates |
| One split per member per expense | `UNIQUE (expense_id, member_id)` | Prevents double-counting a participant |
| Every tenant-owned row has `workspace_id` | Schema + scoped queries + cascade deletes | Tenant isolation survives deletes and migrations |
| Roles are a closed set | `CHECK` constraints | A bad API value cannot create an unknown role |
| One generated expense per schedule per date | Partial unique index on `(recurring_id, expense_date)` | Retrying or racing the scheduler cannot double-bill a group |
| TOTP recovery codes are single-use | Hashed codes with `used_at`, consumed atomically | A stolen recovery code cannot be replayed |

The numbered migrations are tracked in `schema_migrations`, so `npm start` and the Worker apply each migration exactly once. Migration `004` is a data repair: it fixes the sign of legacy settlement ledger rows so historical databases agree with the current balance engine. Migration `008` adds schedules, outbox delivery metadata, digest timestamps and TOTP columns; migration `009` moves every existing workspace to the single free access level. Regenerate `worker/src/db-sql.js` after any new migration.

### Transaction boundary

```mermaid
flowchart TD
  A[Validate JWT, tenant, role, payload] --> A2{Lookup Idempotency-Key}
  A2 -- replay --> R[Return cached status + body]
  A2 -- new --> C[BEGIN / transactionSync]
  C --> D[Insert expense]
  D --> E[Insert split rows]
  E --> F[Append double-entry ledger]
  F --> G[Append audit log]
  G --> H[Queue notifications]
  H --> H2[Store idempotent response]
  H2 --> I{All writes OK?}
  I -- yes --> J[COMMIT]
  I -- no --> K[Throw HttpError -> ROLLBACK]
```

Expense creation and reversal are all-or-nothing: if audit or notification writes fail, the expense and ledger rows are rolled back too. Local SQLite uses `BEGIN`/`COMMIT`/`ROLLBACK`; the Worker uses `ctx.storage.transactionSync()` because Durable Object SQL cannot run explicit transactions.

### Why the Worker uses a Durable Object, not D1

D1's binding API is asynchronous; this codebase's services are synchronous and call `prepare().get/all/run()` directly. A D1 port would require rewriting every service to `await`. A SQLite-backed Durable Object provides synchronous SQL and `transactionSync()`, so the business layer stayed unchanged. The cost is a single writer object: excellent for a demo or small deployment, but a high-scale design would shard by workspace or move to D1/Postgres with an async repository layer.

## Security and authorization

### Threat model

| Threat | Control | Where |
| --- | --- | --- |
| Stolen or expired token | HS256 JWT with 7-day expiry, `token_version` check; user reloaded on every request | `middleware/auth.js`, `jwt.js` |
| Brute-force / abuse | Fixed-window SQLite rate limits on auth (10/min) and API (120/min) | `middleware/rateLimit.js`, `services/rateLimit.js` |
| Accidental double submission | Workspace-scoped `Idempotency-Key` stored atomically with the write | `services/idempotency.js` |
| Weak or reused passwords | bcrypt hashes; password length bounded to 8–128 | auth routes, `utils/validate.js` |
| Stolen password | Optional TOTP second factor plus single-use recovery codes | `routes/auth.js`, `services/totp.js` |
| Cross-tenant reads/writes | Header resolves membership; every resource query re-scopes by workspace | `middleware/workspace.js`, route helpers |
| Privilege escalation | `owner/admin/member/viewer` guards; invitations cannot assign `owner` | `requireRole()`, `routes/workspaces.js` |
| SQL injection | Parameterized statements everywhere; enums restricted by `oneOf()` | `db/`, `utils/validate.js` |
| Malformed JSON or oversized input | Central error middleware; bounded strings/integers; dates must be real `YYYY-MM-DD` | `middleware/errorHandler.js`, `utils/validate.js` |
| Information leakage on errors | 5xx responses return a generic message; details stay in logs | `middleware/errorHandler.js` |
| Cross-origin abuse | Origin allowlist; credentials header only reflected for allowed origins | Worker `index.js`, server config |
| Secret leakage | `JWT_SECRET` comes from env or an encrypted Worker secret, never from committed code | `config.js`, `wrangler.toml` |
| Paid access control | No subscriptions, billing routes or paid feature gates are present |

### What is intentionally not implemented yet

Refresh-token rotation, CSRF tokens (the API uses a bearer header, not cookies), and per-record field-level permissions are not yet implemented. Password recovery and outbox delivery use Resend in production (`DEV_EMAIL_MODE=console` is local-only); account registration does not require email. The cron/job endpoint requires a `JOBS_TOKEN`; keep it secret and do not expose it to browsers. Production must use encrypted Worker secrets for JWT, jobs and Resend credentials; no fallback JWT secret is accepted.

Audit events are written for invitations, role changes, expense/payment creation and reversals. The audit view is available to workspace owners and admins.

## Scaling and multi-tenant strategy

### Current shape

One SQLite file locally, or one named Durable Object (`fairstack-main`) on Workers. Writes are serialized, which makes ledger invariants easy to reason about. Queries are small and indexed on `workspace_id`, `group_id`, dates and user notifications.

### Known bottlenecks

- Cursor pagination is available, but list endpoints still load and sort the full result set in memory before slicing.
- Balances and settlement suggestions are recomputed from the ledger on read.
- No request timeouts or response caching.
- One Durable Object means one write lane for every tenant.

### Scale path

| Stage | Change |
| --- | --- |
| Demo / first users | Keep the single object; pagination and rate limiting are already in place, add a small per-group balance cache |
| ~1k active users | Move to Postgres/D1 with an async repository |
| ~10k active users | Shard Durable Objects by `workspace:<id>` and route tenants to their own object |
| ~100k active users | Separate read models for balances, dedicated outbox workers (already isolated behind `services/outbox.js`), CDN caching for static assets |

A DO sharding sketch: after authentication, resolve the workspace, derive `idFromName('workspace:' + workspaceId)`, and keep a lightweight KV/D1 mapping from user → workspace → shard. Cross-tenant admin queries would then fan out over shards or write to a separate index object. Until that routing layer exists, the fixed object is the safer choice.

## API contract and error model

Base URL locally is `http://localhost:5000/api`; on Workers it is `https://fairstack-api.anmolsikri20022.workers.dev/api`. Send `Content-Type: application/json` on writes. Protected routes require `Authorization: Bearer <token>`; use `X-Workspace-Id` to select a tenant.

All errors share one envelope:

```json
{
  "error": {
    "message": "Choose at least one member to split this expense with",
    "code": "bad_request"
  }
}
```

| Status | Code | Meaning |
| --- | --- | --- |
| `400` | `bad_request` | Validation failed or a business rule was violated |
| `401` | `unauthorized` | Missing, invalid or expired token |
| `401` | `totp_required` | Correct credentials, but an authenticator/recovery code is required |
| `403` | `forbidden` | Wrong role or wrong workspace |
| `404` | `not_found` | Route or resource does not exist in this tenant |
| `409` | `conflict` | Duplicate invite/member, an already-reversed record, or a reused Idempotency-Key |
| `429` | `rate_limited` | Too many requests inside the current fixed window |
| `500` | `error` | Unexpected failure; message is intentionally generic |

Validation rules worth knowing before integrating:

- `amount` and exact split `value` fields are integer minor units for the group's currency.
- The `currency` on group creation is a supported three-letter currency code; if omitted, it defaults to `INR`.
- Dates must be real calendar dates in `YYYY-MM-DD` form.
- `category` is one of the eight values in `CATEGORIES`.
- `split_mode` is `equal`, `amounts` or `percent`; duplicate split members are rejected.
- Titles are 2–120 characters, notes up to 500, passwords 8–128.
- `frequency` is `weekly`, `monthly` or `yearly`; dates are validated calendar dates, and `end_date` must be on/after `start_date`.
- A TOTP code is six digits; recovery codes accept dashes and are matched by SHA-256 hash.

### Pagination, idempotency and throttling

List endpoints accept `?limit=` (default 50, max 200) and `?cursor=`, and return a `pagination` object alongside the original array:

```json
{
  "expenses": [{ "id": 12 }],
  "pagination": { "limit": 50, "has_more": true, "next_cursor": "12" }
}
```

Pass `next_cursor` back as `?cursor=12` to fetch the next page. Cursors are record IDs, so they are stable only while the ordering does not change.

`POST /groups`, `POST /groups/:id/expenses` and `POST /groups/:id/settlements` accept an `Idempotency-Key` header (1–200 characters). A repeated key on the same endpoint replays the stored status and body; the same key on a different endpoint returns `409`. Keys are scoped to the workspace, so another tenant cannot replay them. The React client generates a fresh UUID per form submission, so a double click cannot create a duplicate. Without a header, creates are still non-idempotent. Reversals are idempotent in behaviour because a second delete returns `409`.

Every response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` (Unix seconds). Auth routes allow 10 requests/minute per client and endpoint; all other API routes allow 120/minute per client. `POST /api/auth/revoke-all` increments the user's token version and invalidates all previously issued JWTs.

## Operations runbook

### Health and smoke checks

```powershell
# Local Express API
Invoke-RestMethod http://localhost:5000/api/health

# Local Worker
Invoke-RestMethod http://127.0.0.1:8787/api/health

# Deployed Worker
Invoke-RestMethod https://fairstack-api.anmolsikri20022.workers.dev/api/health
```

A healthy response contains `status: "ok"`, the service name and a table count.

### Backups and schema changes

- Stop the API before copying `server/data/fairsplit.db`, `fairsplit.db-wal` and `fairsplit.db-shm` together. Do not copy only the `.db` file while writes are active.
- For the Worker, export Durable Object storage before destructive changes; code rollbacks do not roll back stored data.
- Add a new numbered file under `server/src/db/migrations/`, then regenerate `worker/src/db-sql.js`:

```powershell
node worker/scripts/generate-db-sql.mjs
```

Migrations are forward-only. To undo a schema change, add another migration rather than editing an applied one. Migration `005_hardening.sql` adds `token_version`, `rate_limits` and `idempotency_keys`.

### Verifying the hardening features

```powershell
# Rate-limit headers and throttling
1..12 | ForEach-Object {
  $r = Invoke-WebRequest -Uri http://localhost:5000/api/auth/me -Headers @{ Authorization = "Bearer $token" } -SkipHttpErrorCheck
  "$($r.StatusCode) remaining=$($r.Headers['X-RateLimit-Remaining'])"
}

# Replay an expense with the same Idempotency-Key
$headers = @{ Authorization = "Bearer $token"; 'Idempotency-Key' = 'demo-expense-1' }
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/groups/1/expenses -Headers $headers -Body $payload -ContentType application/json
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/groups/1/expenses -Headers $headers -Body $payload -ContentType application/json

```

The second expense request returns the same expense ID. `POST /api/auth/revoke-all` invalidates `$token`, so sign in again afterwards. `POST /api/workspace/outbox/process` now drains queued rows through the configured email transport and returns `sent`/`failed` counters; without a provider, failed rows stay queued for up to three attempts. `POST /api/workspace/digest/run` queues one digest per member with unread notifications.

For an automated check against a staging Worker, first create and verify a disposable account, then provide its credentials as environment variables:

```powershell
$env:SMOKE_EMAIL = 'smoke-test@example.com'
$env:SMOKE_PASSWORD = 'replace-with-disposable-account-password'
node worker/scripts/smoke-hardening.mjs
$env:BASE_URL = 'https://your-staging-worker.example'
node worker/scripts/smoke-hardening.mjs
```

### Recurring, digest and 2FA checks

```powershell
# Materialise any due schedules in the active workspace
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/workspace/recurring/run -Headers $headers -Body '{}' -ContentType application/json

# Queue and deliver a digest (force ignores the 7-day cooldown)
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/workspace/digest/run -Headers $headers -Body '{"force":true}' -ContentType application/json

# Check 2FA state, then use a TOTP app to complete setup
Invoke-RestMethod http://localhost:5000/api/auth/2fa/status -Headers $headers
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/auth/2fa/setup -Headers $headers -Body '{}' -ContentType application/json
```

On Workers, the same jobs run from the cron trigger via `POST /api/internal/jobs`; locally, `npm start` runs them in-process every 15 minutes unless `DISABLE_BACKGROUND_JOBS=true`. Recurring schedules store `last_error` when a run fails, and the group detail screen shows it.

### Deploy and rollback

```powershell
cd D:\codesss\fairsplit\worker
npm run deploy
npx wrangler versions list
npx wrangler versions deploy <previous-version-id>@100 -y
npx wrangler tail
```

Rotate the JWT secret with `npx wrangler versions secret put JWT_SECRET`, then deploy the returned version. Rotation invalidates all existing tokens, so users must sign in again. Deploying migration `005` also invalidated pre-existing tokens because their JWTs have no `token_version` (`ver`) claim; sign in once after the upgrade. Migration `008` is additive and does not invalidate sessions. Migration `009` normalizes existing workspaces to free access.

### Incident checklist

| Symptom | First check |
| --- | --- |
| Sudden `401` wave | Secret rotated without redeploying the matching version; tokens are from the old secret |
| `403` on valid actions | Wrong `X-Workspace-Id` or viewer role |
| `404` for a known group | Group belongs to another workspace; tenant guard is working |
| `500` spikes | `npm run tail` / server logs for the unexpected error |
| Sudden `429` wave | `rate_limits` bucket count, shared client IP behind a proxy, or a tightened window |
| Unexpected `401` after `revoke-all` | Token version incremented; the client must sign in again |
| Duplicate-looking writes | Check whether the client sends a reused or missing `Idempotency-Key` |
| Outbox remains `queued`/`failed` | Check `RESEND_API_KEY`, `EMAIL_FROM`, sender-domain verification and Worker logs |
| Recurring expenses missing | Check `next_run_date`, `active`, `last_error`, and whether the 15-minute job ran |
| Login suddenly demands a code | 2FA is enabled; use an authenticator code or an unused recovery code |
| Ledger totals disagree | Run `npm test`; verify migrations `004` and `005` were applied |
| CORS failure in browser | Origin missing from `ALLOWED_ORIGINS`, or `idempotency-key` missing from allowed headers |

## Demo walkthrough

A five-minute interview demo that shows the complex parts, not just CRUD:

1. **Register** a fresh account and verify using the local link printed by the API, or sign in with `demo@fairsplit.app` / `Demo1234!`.
2. The local demo seed has all features enabled, including workspace invitations.
3. **Accept the invitation** in a second browser profile, then promote that user from the owner's *Members* page to demonstrate RBAC.
4. **Create a group**, add the teammate as a member, and add an expense with an exact or percentage split. Point out that split amounts total the expense exactly.
5. **Record a settlement**, then reverse the original expense. Open the ledger view to show mirrored rows appended with `reverses_entry_id` instead of deleted rows.
6. **Switch workspace** and try to open the first workspace's group by ID. The `404` demonstrates tenant isolation; the audit view shows the actor and metadata behind the actions.
7. **Schedule a recurring expense** from the group page, then run `/api/workspace/recurring/run` with a future `today` value to show catch-up dates created exactly once.
8. **Open Settings → Security** to enable 2FA with an authenticator app, save the eight recovery codes, then sign out and sign back in to demonstrate the `totp_required` challenge.
9. **Open Settings → Notifications** and send a weekly digest, then deliver the outbox; show queued → sent status and the email in the local console transport.
10. **Send the same expense twice** with an `Idempotency-Key` in an API client to show one expense and one replayed response, then call `POST /api/auth/revoke-all` and watch the old token fail.

## Environment variables

`npm run setup` creates `.env` and `worker/.dev.vars` with fresh local JWT secrets if they do not contain strong secrets. Never commit either file.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5000` | API / production server port |
| `JWT_SECRET` | generated locally; required | At least 32 characters; use an encrypted secret on Workers |
| `FAIRSPLIT_DB_PATH` | `./server/data/fairsplit.db` | SQLite file location |
| `ALLOWED_ORIGINS` | localhost:5173 | Comma-separated CORS origins |
| `APP_URL` | localhost:5173 | Origin used to build password-reset links |
| `RESEND_API_KEY` | unset | Resend API key; required for production email |
| `EMAIL_FROM` | unset | Sender address on a verified Resend domain; required for production email |
| `DEV_EMAIL_MODE` | `console` in local templates | Prints account links locally; never enable in production |
| `GOOGLE_CLIENT_ID` | unset | Optional Google OAuth web client ID used by the API to verify Google ID tokens |
| `VITE_GOOGLE_CLIENT_ID` | unset | Optional same Google OAuth client ID, embedded at frontend build time |
| `VAPID_PUBLIC_KEY` | unset | Web Push application server public key |
| `VAPID_PRIVATE_KEY` | unset | Web Push private key; keep secret and configure on the API/Worker |
| `VAPID_SUBJECT` | `mailto:admin@fairsplit.app` | VAPID contact URI or URL |
| `JOBS_TOKEN` | unset | Shared secret for `POST /api/internal/jobs` on Workers |
| `ENABLE_EMAIL_WORKER` | inferred from Resend vars | Enables the in-process digest/outbox loop on the Node server |
| `DISABLE_BACKGROUND_JOBS` | `false` | Set to `true` to stop all in-process recurring/outbox/digest jobs |

The client uses `client/.env` → `VITE_API_URL` only if the API is hosted elsewhere; leave it empty for local development.

### Configure production Web Push

The browser's **Enable** control stays unavailable until the API returns a VAPID public key. Local `.env` and `worker/.dev.vars` values do not configure the deployed Cloudflare Worker. Generate one key pair and configure the same pair on the Worker:

```powershell
cd worker
npx web-push generate-vapid-keys
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_SUBJECT
```

Paste each generated value when Wrangler prompts. Keep the private key secret. After deployment, reload **Settings → Notifications**; the Browser push control becomes available.

## Talking points for a CV / interview

- Designed a multi-tenant REST API with Express 5: tenant resolution headers, role middleware, resource routing, validation and consistent error responses.
- Modelled money as integers, implemented exact split rounding and a greedy minimal-cash-flow settlement algorithm with unit tests for the invariants.
- Added an append-only ledger and reversal semantics, then a migration that backfills and repairs historical data so old databases agree with new write paths.
- Built a React 19 SPA with context-based auth and workspace state, protected routes, a tenant switcher, modals, controlled forms, filtering and a CSS-only chart.
- Wrote an end-to-end test suite that registers users, uses invitations and roles, checks tenant isolation, applies splits, reverses them and verifies ledger/audit/notifications.
- Ported the same API to Cloudflare Workers with an Express-compatible router and a SQLite-backed Durable Object, and documented the D1 trade-off.
- Hardened the API with fixed-window rate limiting, cursor pagination, transactional idempotency keys, token-version revocation, TOTP 2FA with hashed recovery codes and a real retrying outbox.
- Added idempotent recurring expense scheduling, weekly digest queuing and a validated OpenAPI contract checked in CI.
- Wrote a threat model, transaction-boundary analysis, scale path, API contract and operational runbook so the project reads like a production handoff rather than a tutorial.
- Shipped both a Vite dev workflow and a single-server production build.

## Scope boundaries & next steps

This is not yet a consumer-ready commercial service. Production email delivery requires a verified Resend sender and encrypted credentials. Legal terms and privacy notices reviewed for the operating entity and India launch, refresh-token rotation, monitoring, backups, support and incident recovery remain launch requirements. The Worker can serve the SPA and `/api/*` from one origin, but deployment still requires a production smoke test.
