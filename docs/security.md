# Security Notes — Appointment & Queue Management System

## Threat model & scope

Customer-facing scheduling tool. Assets: appointment integrity (capacity, lifecycle, queue
fairness), customer PII (names, emails, notes), accounts/sessions. Attack surface: browser
sessions (XSS/CSRF), privilege escalation (customer → staff → admin), IDOR on appointment
UUIDs, schedule manipulation (oversell slots, queue jumping, double-serve), credential
stuffing, supply chain.

## Controls implemented (server-side)

### Authentication
- scrypt password hashing, per-user salt, timing-safe comparison
- Session cookie `httpOnly`, `SameSite=Lax`, `Path=/`; only the SHA-256 of the token is
  stored in `sessions` (DB leak ≠ replayable cookie); logout deletes the row
- Identical 401 for unknown account vs wrong password; login rate limit 10/15 min/client

### Authorization (RBAC)
- `requireAuth` + `requireRole('admin'|'staff'|…)` on every route; enforced before handlers run
- Customers: own appointments only — reading someone else's id returns **404** (existence is
  not leaked); booking `customerId` for someone else → **403**; queue, customer directory,
  user management → **403**
- Staff: book/check-in/queue for everyone, but no services/users administration
- Admins cannot deactivate or re-role their own account (400)

### CSRF & transport
- All non-GET requests require the `X-Requested-With` custom header (cross-origin requests
  cannot set it under the pinned CORS origin) → otherwise 403
- helmet-grade headers: strict CSP (`script-src 'self'`), nosniff, `Referrer-Policy:
  no-referrer`, frame denial, HSTS in production, `X-Powered-By` removed, JSON body ≤100 kB

### Input validation & SQL
- Zod on every body/query/params; UUID format enforced (400 on malformed ids)
- Dates/times validated structurally (`YYYY-MM-DD`, `HH:MM`, business hours, 15-min grid,
  no past) before touching the database
- All SQL parameter-bound; no string-built values

### Integrity under concurrency (the core of this app)
- **Slot capacity:** bookings run in a transaction that takes
  `pg_advisory_xact_lock(hashtext(service|date|time))` before counting live bookings —
  parallel last-seat bookings serialise instead of racing (tested: 6×parallel vs cap 3 → 3×201)
- **Overlap:** partial unique index on `(customer_id, slot_date, slot_time)` for live statuses
- **Queue fairness:** `/api/queue/next` serialised by `pg_advisory_xact_lock('queue_next')`;
  row selection uses `FOR UPDATE` — no queue jumping, no double-serve, FIFO order by
  `checked_in_at, id` (tested with parallel clicks)
- **Lifecycle:** every status change is a guarded UPDATE (`WHERE status = …`); illegal
  transitions 409; cancelled/completed rows never re-enter the queue
- **Attribution:** `checked_in_by` + `booked_by` recorded on every relevant row; the queue is
  read-only from the client's perspective (no endpoint edits history rows)

## Dependency & secret hygiene
- `npm audit`: **0 vulnerabilities** (verified 2026-10-13 on `package-lock.json`)
- **gitleaks 8.30.1**: per-file scan of every one of the **318 files that would be committed**
  (projects 1–4) → **0 findings**; git history has 0 commits
  (note: gitleaks `dir` scans `.` when given ≥2 args in this version — each file was scanned
  individually for an authoritative result; workspace-wide hits only ever land in git-ignored
  `.env`/`.pgcreds` secret stores)
- `.env.example` contains only `REPLACE_WITH_LOCAL_VALUE` placeholders
- `.gitignore` covers `.env*` (except example), `.pgcreds/`, `.pgdata/`, `*.log`, `.server.pid`

## Verified security tests (8 in `security.test.ts` + 8 in `auth.test.ts`)
1. Unauthenticated → 401 on every protected namespace
2. Role matrix on services, queue, customers, user management
3. CSRF header missing → 403 on mutations
4. Admin self-lockout protection → 400
5. Malformed UUID → 400 with field details, no stack leak
6. Security headers present
7. Session revocation and expiry → 401
8. Login failure message parity (no enumeration)

## Known residual risks
- In-memory rate limits and advisory locks are **single-node**; multi-node deployment needs a
  shared store (locks themselves are per-database and would still work, limits would not)
- No account lockout (throttling only) — deliberate to avoid DoS-lockout of the front desk
- Timezone: all schedule logic runs in **UTC**; a clinic in another timezone must be deployed
  with the server timezone/env adjusted (documented limitation)
