# Controlled staging test — auto-apply engine

This is the gate between "the engine works in tests" and "automatic
submission may be turned on". **Do not set `ATS_STAGING_VERIFIED=true` on
any server until this test passes.**

## What it proves

1. With the gate off, an `auto` schedule is refused — nothing is submitted,
   no credits move.
2. A prepared packet can be approved and submitted to a fixture employer:
   confirmation lands in Job History, exactly 5 credits are charged once,
   exactly one `application_submitted` email is sent, and the employer's
   confirmation number is captured.
3. An `auto` schedule submits a second job the same way.
4. A second attempt at an already-submitted job is blocked — no duplicate
   employer submission, no second charge.

## Running it

```bash
cd server
node scripts/staging-auto-apply-test.js
```

The script spins up a local fixture employer on `127.0.0.1`, seeds a
staging user with 15 credits and a resume, and runs the sequence above
against a throwaway database in the OS temp directory. It exits `0` only
when all 15 checks pass. It never contacts a real employer: if
`STAGING_APPLY_URL` is set to anything that is not `localhost` /
`127.0.0.1`, the script refuses to run.

## Enabling automatic submission after it passes

Automatic submission has three independent switches, all of which must be
on:

| Switch | Where | Purpose |
| --- | --- | --- |
| `ATS_AUTOSUBMIT=true` | server env | The submit path is allowed at all |
| `ATS_STAGING_VERIFIED=true` | server env | Set by the operator **only after this test passes** |
| User mode | Automation tab / chat | The applicant chose "Submit automatically for me" (or Smart Apply, authorised) |

Until the second switch is set, auto and smart schedules are refused with
"Automatic submission is held until the controlled staging test passes",
and in-chat submit falls back to preparing a draft and explaining why.
Merging this branch does **not** turn any of these on, and deploying it
does not either — the env vars are set by the operator on the server.

## If it fails

Do not enable the gate. Read which check failed:

- *gate holds* — the staging env var is being read at call time; check the
  process env, not a cached value.
- *confirmation / credits / email* — check `application_attempts` for the
  application id and the `ats-confirmations` screenshots under the data
  directory.
- *second attempt not blocked* — the `(user_id, job_id)` unique row in
  `applications` and the `submission_claims` expiry are the dedupe; do not
  work around them by deleting rows.
