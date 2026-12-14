# Jobfinda AI — deployable code export

A standalone, deployable rebuild of **Jobfinda AI** (v34 of the Muse-hosted app,
artifact slug `ai-job-application-assistant`), ready to push to
[francisosaji/jobfinderAI](https://github.com/francisosaji/jobfinderAI) and deploy
on a Hostinger VPS.

> **This is a code export, not the live artifact.** It faithfully rebuilds the
> product from its agreed spec (see Features). The live Muse-hosted app was not
> modified. Real job-board integrations are adapters (see "What is real vs
> sample" below) — the app works out of the box with a deterministic sample
> provider, and production board/ATS connectors are the remaining integration
> step, exactly as in the live app.

## What Jobfinda AI is

A public web app — a Muse-style AI agent for job seekers. It chats with the
applicant, asks question prompts to tailor the resume and the job they want,
scouts job boards, and applies live while the applicant watches.

## Features (rebuilt from the v34 spec)

- **Agent chat** — understands a role in plain language (filler such as
  “find me” / “apply for” is stripped; seniority is a filter), remembers the
  last search for follow-ups, and lists jobs in the chat. Question prompts
  still fill in anything the person hasn’t said. Guest progress carries into
  the account on signup/login. Optional LLM: OpenAI-compatible tool calling
  via `LLM_API_KEY` (alias `MODEL_API_KEY`), `OPENAI_API_KEY`, or
  `XAI_API_KEY`. Meta Muse Spark: `LLM_BASE_URL=https://api.meta.ai/v1`,
  `LLM_MODEL=muse-spark-1.3`. xAI defaults to `https://api.x.ai/v1` and
  `grok-4`. With no key, the same rules reader answers. See `.env.example`.
- **Resume** — upload PDF or Word (.doc/.docx) in chat and in Resume Studio;
  tailored resume; downloads are **PDF or Word (.docx) only**, never text.
- **Job boards** — LinkedIn, Indeed, ZipRecruiter, Glassdoor, Monster,
  SimplyHired, Snagajob, CareerBuilder, Dice, USAJOBS, plus company career
  pages. Each job shows its board source; cross-posted duplicates are merged
  (dedupe by posting URL / job ID); match scores respect dealbreakers.
- **Live application flow** — Reading the posting → Tailoring your resume →
  Writing your cover letter → Filling in your application fields → Review your
  application packet → automatic apply. Supported employer forms and approved email destinations can submit after review. board postings that need the
  applicant's own logged-in account return `needs_account` with a clear
  explanation instead of submitting (no charge, no fake submission).
- **Bulk apply** — select all / individual checkboxes, or a chat prompt like
  "apply all jobs", up to **10 at a go**, with count/credits confirmation.
- **Automation / scheduling** — daily schedules (days, time/timezone,
  applications per day, saved search or profile preferences, max credits/day,
  minimum match), pause/resume/cancel/run-now; a one-minute checker prepares
  runs within caps, never applies to the same job twice.
- **Job History** — every submitted application (title, company, location,
  date, status, credits used, posting link); admins see all users' history.
- **Credits** — 15 free on signup, **5 per application**. Top-up packs
  (placeholders — real prices not set yet): Starter 50 / $19, Pro 150 / $49,
  Max 400 / $99, via Stripe Checkout in **test mode**.
- **Email notifications** — verification at signup (welcome after verify),
  new-device sign-in, credits added, password reset and password change,
  account closed, and exactly **one email per completed application**.
  With no SMTP configured, emails are recorded in the local outbox (test
  mode) and never claimed delivered.
- **Admin** — two levels, Admin and Super Admin. Super Admin is
  `donfrancis89@gmail.com` (seeded with the 1,000-credit grant: 1,015 with
  welcome credits, exactly once). Super Admin can invite/manage admins, manually
  credit any user, and suspend accounts; an Admin cannot remove a Super Admin,
  and `donfrancis89@gmail.com` can never be removed, demoted or suspended.
- **Accounts & sessions** — email + password (salted hashes), show/hide
  password toggle, login/signup/forgot-password are each **separate pages, not
  popups**, with no credits explainer on auth pages. Sessions end only after
  **12 hours of inactivity** or explicit log out. Users can close their account.
- **Homepage sample demo** — playable demo (sample applicant Maya R., sample
  Registered Nurse job) with play/pause, Back/Next, Restart; nothing is
  submitted and no credits are charged. **How it works** page: 7 steps.
- **Design** — blue-and-white, light-only (royal blue approx `#3C65F5`, navy
  headings approx `#16233F`, pale blue-grey `#EFF3FB`), faded tiny job-themed
  background, mobile compatible, hamburger menu on mobile. Name/email appear
  only in the left sidebar, never in the top bar. Logo: bold white rounded **J**
  on a solid royal-blue rounded square (the restored v32 logo, inline SVG +
  favicon) — **not** the circular v33 logo.

## Stack (chosen, and why)

| Layer | Choice | Why |
|---|---|---|
| Frontend | **React + Vite** (`client/`) | Small, fast build; static output the server can serve directly — no separate frontend host needed on the VPS. |
| Backend | **Node.js 20+ + Express** (`server/`) | Single deployable process; matches the VPS plan (one server behind nginx). |
| Database | **SQLite via built-in `node:sqlite`** (Node 24) | Zero native dependencies / zero external DB to run on a small VPS; WAL mode; migrations in `server/src/db.js`. Postgres is noted as a future swap (see `server/README.md`). |
| Auth | bcryptjs (salted hashes) + JWT bound to server-side sessions | No native bcrypt build; 12h idle expiry enforced server-side. |
| Payments | **Stripe SDK**, Checkout + webhook | Test mode first; credits land only after `checkout.session.completed` is verified, idempotently. |
| Email | nodemailer (SMTP via env) + local outbox fallback | Works with no provider in test mode; plug in a real transactional provider before launch. |
| Resume | mammoth (docx), pdf-parse (pdf), docx + pdfkit (downloads) | Real parsing/generation; legacy `.doc` is noted as needing conversion. |

## Quick start (local)

```bash
# 1. Env
cp .env.example .env        # fill in JWT_SECRET at minimum; Stripe/SMTP optional for a smoke run

# 2. Install + build the client
npm install --prefix client
npm run build --prefix client

# 3. Install + start the server (serves the client build + /api)
npm install --prefix server
npm start --prefix server   # or: cd server && npm start
# App at http://localhost:3000 (PORT in .env; server default 3000, dev proxy 3001)
```

Dev mode (hot reload, API proxy): `npm run dev --prefix client` in one terminal,
`npm run dev --prefix server` in another.

Smoke test (no network / Stripe / SMTP needed, temp DB):

```bash
npm test --prefix server    # node --check on all files + 12-check smoke suite
```

## Push to GitHub

```bash
git init
git add .
git commit -m "Jobfinda AI — deployable code export (v34)"
git branch -M main
git remote add origin https://github.com/francisosaji/jobfinderAI.git
git push -u origin main
```

`.gitignore` already excludes `node_modules/`, `.env`, `*.db`, uploads and build
output. **Never commit a real `.env` or any Stripe secret key.**

## Deploy on a Hostinger VPS

Full step-by-step: see the earlier 6-page plan at
`workspace/goals/job-finder-launch/files/jobfinder-hostinger-vps-deployment-plan/`
(KVM 2+, Ubuntu 24.04, HTTPS reverse proxy, backups). Short version with this
export:

```bash
# On the VPS (Ubuntu 24.04, Node 20+):
git clone https://github.com/francisosaji/jobfinderAI.git /opt/jobfinda
cd /opt/jobfinda
cp .env.example .env        # fill in JWT_SECRET, PUBLIC_URL=https://jobfinda.app, Stripe test keys
npm install --prefix client && npm run build --prefix client
npm install --prefix server
# Option A — systemd (unit in deploy/jobfinda.service):
sudo cp deploy/jobfinda.service /etc/systemd/system/
sudo systemctl enable --now jobfinda
# Option B — Docker:
docker compose -f deploy/docker-compose.yml up -d --build
# nginx reverse proxy + HTTPS: deploy/nginx.conf.example (certbot for TLS)
```

Then in Stripe (a **separate Jobfinda AI account** — do NOT reuse or rename the
Defentra Stripe account, which is live for Defentra AI):

1. Create the account with a fresh email (not `donfrancis89@gmail.com`).
2. Test mode first; recreate the three packs (Starter 50/$19, Pro 150/$49,
   Max 400/$99) and put their price IDs in `.env`.
3. Add the webhook endpoint `POST https://jobfinda.app/api/stripe/webhook`
   (event `checkout.session.completed`) and put its signing secret in `.env`.
4. Confirm one 4242 test-card top-up: credits land exactly once, banner +
   exactly one email appear.

Before public launch, still to do: register `jobfinda.app`, set up
`info@jobfinda.app`, connect a real email provider, set real credit prices,
switch Stripe to live deliberately, and decide on tax.

## Environment variables

See [`.env.example`](.env.example) (every variable documented there) and
`server/README.md` for the full table. Minimum to run locally: `JWT_SECRET`.
Minimum for payments: Stripe test keys + price IDs + webhook secret. Minimum
for real email: SMTP host/user/pass.

## What is real vs sample — read before launch

- **Real:** auth, sessions, credits ledger, Job History, dedupe, automation
  checker, admin rules, resume parse/download, Stripe Checkout + webhook
  fulfilment logic, email templates/outbox.
- Set `JOB_PROVIDER=demo` only for fixtures. Empty live searches return no matches.
- The Node server checks schedules at startup and once a minute. Existing schedules migrate to review mode. Auto-apply requires explicit opt-in, a verified account, a readable resume and a target role. Run now consumes the schedule's local-day slot. Limits are per schedule. Unknown dates, samples, postings older than 30 days and conflicting work arrangements are excluded from unattended runs.
- Configure permitted employer feeds and test using a controlled vacancy. Set `ATS_AUTOSUBMIT=true` only after installing Playwright Chromium and verifying form behavior. The Dockerfile installs Chromium. Supported providers include Greenhouse, Ashby and Lever. CAPTCHA or missing answers require applicant input in Job History. Keep one server process for in-memory live sessions.
- For email applications configure SMTP and set `APPLICATION_EMAIL_ALLOWLIST` to comma-separated approved employer addresses. Leaving it empty disables this channel. Mail server acceptance is recorded with the message ID and costs five credits. It cannot prove delivery to an inbox.
- Back up the SQLite database before rollout. A crash during an outbound request can leave a row in `submission_claims`. Reconcile that job with the employer and ledger before clearing the claim. Never retry uncertain deliveries automatically.
- **Not exercised live in this export:** Stripe Checkout/webhook end-to-end
  (needs test keys), real inbox email delivery (needs SMTP), 390px rendering
  in a real browser (CSS is mobile-first; not visually checked).

## Project layout

```
jobfinda-ai-export/
├── README.md                  # this file
├── .env.example               # all env vars, placeholders only, no secrets
├── .gitignore
├── client/                    # React + Vite frontend (see client/package.json)
│   ├── index.html             # title + logo favicon (SVG data URI)
│   ├── vite.config.js         # /api proxy → localhost:3001 in dev
│   └── src/
│       ├── App.jsx main.jsx index.css
│       ├── lib/api.js lib/logo.jsx        # API wrapper; v32 J logo
│       ├── pages/ Home Demo HowItWorks Login Signup ForgotPassword Dashboard
│       └── components/ Header Sidebar Chat Jobs Resume Applications
│                        Credits Automation Settings
├── server/                    # Node + Express + SQLite backend
│   ├── package.json README.md
│   ├── scripts/smoke.js       # 12-check smoke suite (npm test)
│   └── src/ index.js db.js auth.js agent.js jobs.js apply.js credits.js
│            stripe.js email.js admin.js automation.js resume.js
│            routes.js middleware.js
└── deploy/
    ├── Dockerfile             # multi-stage: builds client, runs server
    ├── docker-compose.yml     # app + SQLite volume
    ├── nginx.conf.example     # reverse proxy + HTTPS notes
    └── jobfinda.service       # systemd unit
```

## Verification status

- Client: `npm install` + `npm run build` **passed** (52 modules, 1.70s).
- Server: `node --check` on all files **passed**; `npm install` succeeded
  (190 packages, Node v24.22.1); `npm run smoke` **12/12 checks passed**
  (signup → 15 credits; Super Admin → 1,015; dealbreaker exclusion; scan →
  12 jobs deduped; company apply → submitted, 5 credits, exactly 1 email;
  duplicate apply blocked; board posting → `needs_account`, no charge;
  automation run-now; Super-Admin suspension blocked); live boot test
  (`GET /api/health` → `{"ok":true}`, agent start + jobs endpoints returned).
- `node_modules/` and `client/dist/` were stripped from this export after
  verification (they are gitignored; `npm install` regenerates them).
- Not verified: Stripe end-to-end (no test key), real email delivery (no
  SMTP), live board/ATS submission, browser rendering at 390px.
