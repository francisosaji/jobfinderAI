# Jobfinda AI — Server

Public job-seeker AI agent: interactive chat, resume upload/tailoring, job-board
scanning, live applications, credits, Stripe Checkout, automation, admin.

Stack: Node.js 20+ (Node 24 recommended) + Express + built-in `node:sqlite`
(WAL). No native modules — no `better-sqlite3` needed.

## Run

```bash
cd server
npm install
cp ../.env.example .env   # fill in values (see below); never commit .env
npm run migrate           # apply migrations 0001-0010
npm start                 # production
npm run dev               # watch mode
npm test                  # node --check on every source file
npm run smoke             # in-process smoke test (temp DB, no network/Stripe/SMTP)
```

Server listens on `PORT` (default 3000). In production it serves the client
build from `CLIENT_DIR` (default `../client/dist`) as static files; without a
client build it runs API-only.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `PORT` | no (3000) | Listen port |
| `HOST` | no (0.0.0.0) | Listen host |
| `JWT_SECRET` | **yes (prod)** | Session signing secret. Dev fallback is insecure — set a long random value in production. |
| `DATA_DIR` | no (`./data`) | SQLite file + resume uploads live here |
| `DATABASE_PATH` | no | Override the SQLite file path |
| `APP_URL` | no | Public URL, used for Stripe success/cancel redirects |
| `CORS_ORIGIN` | no | Comma-separated allowed origins (default: all) |
| `CLIENT_DIR` | no | Path to the built client (`client/dist`) |
| `STRIPE_SECRET_KEY` | for payments | Stripe **test-mode** secret key (paste your own from Stripe Dashboard). Never use a Defentra key — Jobfinda AI needs its own Stripe account. |
| `STRIPE_WEBHOOK_SECRET` | for webhooks | From the Stripe webhook endpoint (paste your own webhook signing secret) |
| `STRIPE_PRICE_STARTER` / `STRIPE_PRICE_PRO` / `STRIPE_PRICE_MAX` | no | Stripe Price IDs. If unset, Checkout is built from the fallback amounts below. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | no | SMTP for real email. If unset, emails are recorded in the `emails` outbox table (status `queued`) and **never claimed as delivered**. |
| `EMAIL_FROM` or `SMTP_FROM` | no | From address. Either name works. |
| `EMAIL_MODE` | no | `test` forces the outbox path even if SMTP is set. |
| `LLM_API_KEY` / `MODEL_API_KEY` / `OPENAI_API_KEY` / `XAI_API_KEY` | no | Optional. First match wins. Free-text chat works without a key. `MODEL_API_KEY` is an alias for `LLM_API_KEY`. Muse Spark keys look like `LLM_<digits>_<secret>`. |
| `LLM_BASE_URL`, `LLM_MODEL` | no | OpenAI-compatible Chat Completions (tool calling). Muse Spark: `LLM_BASE_URL=https://api.meta.ai/v1` and `LLM_MODEL=muse-spark-1.3` (a reasoning model — the client waits 45s and does not set a small `max_tokens`; null content falls back to the rules reader). xAI: `https://api.x.ai/v1`, default model `grok-4` when the base URL is xAI and `LLM_MODEL` is unset. |
| `GREENHOUSE_BOARDS`, `LEVER_BOARDS`, `ASHBY_BOARDS` | no | Comma-separated public ATS board names. No key required. |
| `JSEARCH_API_KEY`, `THEIRSTACK_API_KEY` | no | Optional US job aggregators. |
| `ALLOW_BOARD_PASSWORDS` | no | Leave unset. LinkedIn and Indeed passwords are always refused. |

## Credit packs (placeholders)

Starter 50 credits / $19 · Pro 150 / $49 · Max 400 / $99. These are
placeholder prices until real Stripe prices are created; they are not
presented to users as final pricing. 15 free credits on signup; 5 credits
per application; applications stop below 5 credits; never apply twice to
the same job.

## API summary

Base: `/api`. Auth: `Authorization: Bearer <token>` (JWT bound to a
server-side session; 12h idle expiry; explicit logout revokes).

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | Liveness |
| GET | `/api/boards` | The 10 boards + company pages |
| POST | `/api/auth/signup` | `{email, password, name?, guestId?}` → 15 credits; guest data adopted |
| POST | `/api/auth/login` | `{email, password, guestId?}` |
| POST | `/api/auth/logout` | Revokes this session |
| POST | `/api/auth/forgot-password` | Non-enumerating. Sends a 15-minute reset link and 6-digit code |
| POST | `/api/auth/reset-password` | `{token, newPassword}` or `{email, code, newPassword}` |
| POST | `/api/auth/verify-email` | `{token}` or `{email, code}`. Link and code expire in 24 hours |
| POST | `/api/auth/resend-verification` | Authed. Rate-limited; sends a new verification email |
| POST | `/api/auth/change-password` | Authed |
| POST | `/api/auth/close-account` | Authed, password check |
| GET | `/api/auth/me` | Authed |
| POST | `/api/agent/start` | First prompt (guest or authed) |
| POST | `/api/agent/chat` | `{message, guestId?}` — reads the message (search, follow-ups, resume, applications). Returns `{ reply, jobs, jobsPage, intent, profile }`. Does not submit applications. |
| GET/PUT | `/api/profile` | Authed |
| GET | `/api/jobs?q=&location=&workType=&minMatch=` | Scan + match (dealbreakers exclude) |
| GET | `/api/jobs/:id` | One posting |
| POST | `/api/applications/:jobId/prepare` | Build packet (no charge) |
| POST | `/api/applications/:jobId/submit` | Submit after review |
| POST | `/api/applications/bulk` | `{jobIds}` — max 10 |
| GET | `/api/applications` | Job History |
| POST | `/api/resumes/upload` | Multipart `resume` — PDF/Word only |
| POST | `/api/resumes/:id/tailor` | `{jobId}` |
| GET | `/api/resumes/:id/download?format=pdf\|docx` | PDF/Word only, never .txt |
| GET | `/api/resumes` | List |
| GET | `/api/credits` | Balance + ledger |
| GET | `/api/credits/packs` | Pack list |
| POST | `/api/stripe/checkout` | `{pack: starter\|pro\|max}` → Checkout URL |
| GET | `/api/stripe/verify?sessionId=` | Verify a pending payment with Stripe |
| POST | `/api/stripe/webhook` | Stripe webhook (raw body, signature-verified; idempotent fulfilment) |
| GET | `/api/payments` | Payment history |
| GET | `/api/notifications` | In-app notifications |
| GET/POST/PUT | `/api/automations` (+ `/:id/run-now`) | Schedule CRUD, pause/resume/cancel, run-now |
| POST | `/api/automations/run-due` | Admin: trigger the 15-min checker |
| GET | `/api/admin/users` | Admin |
| POST | `/api/admin/invite` | Super Admin — invite admin |
| POST | `/api/admin/users/:id/credit` | Super Admin — manual credits |
| POST | `/api/admin/users/:id/suspend` | Super Admin — suspend/unsuspend |
| POST | `/api/admin/users/:id/role` | Super Admin |
| DELETE | `/api/admin/users/:id` | Super Admin — remove admin (never the Super Admin) |
| GET | `/api/admin/history` | Admin + `view_all_history` permission |
| GET | `/api/admin/audit` | Super Admin |

## Job boards

Real board scraping / official APIs are adapters (`src/jobs.js` —
`BoardAdapter`). Production connectors need the applicant's own board
accounts and/or official APIs. Out of the box the server ships a
deterministic demo/sample provider so the app works end-to-end with no keys;
sample postings are clearly labelled as such. Board postings always return
`needs_account` at apply time with an explanation — Jobfinda AI never fakes
a board submission.

## Email

Verification email at signup (link + 6-digit code, 24 hours). Welcome email
after verification. Sign-in email only for a new browser or IP. Password
reset (link + code, 15 minutes), password changed, account closed, credits
added, and exactly one email per completed application. Security mail is
sent even when notification preferences are off. Without SMTP, emails go
to the `emails` outbox table only. `EMAIL_MODE=test` forces that path.

## Admin

Super Admin: `donfrancis89@gmail.com` — 1000-credit grant (1015 total with
welcome credits, exactly once, on signup). That account can never be
removed, demoted or suspended. Admins have only the permissions the Super
Admin grants them.
