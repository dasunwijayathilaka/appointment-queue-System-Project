<!-- CARE-QUEUE-SHOWCASE:START -->

<div align="center">
  <h1>&#127973; CARE QUEUE</h1>
  <h3>Appointment &amp; Queue Management System</h3>
  <p><strong>A modern full-stack platform for appointment booking and live queue management.</strong></p>
  <p>
    &#128197; Appointment Booking &nbsp; | &nbsp;
    &#128276; Live Queue &nbsp; | &nbsp;
    &#128274; Role-Based Access
  </p>
  <p>
    <code>React</code> &nbsp;
    <code>TypeScript</code> &nbsp;
    <code>Express</code> &nbsp;
    <code>PostgreSQL</code> &nbsp;
    <code>Vitest</code>
  </p>
</div>

---

<h2 align="center">&#10024; APPLICATION SHOWCASE</h2>

<table>
  <tr>
    <th colspan="2">&#128202; Admin Dashboard</th>
    <th>&#128276; Live Queue</th>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <a href="docs/screenshots/admin/dashboard.png">
        <img src="docs/screenshots/admin/dashboard.png" alt="Admin dashboard" width="650">
      </a>
    </td>
    <td align="center">
      <a href="docs/screenshots/staff/queue.png">
        <img src="docs/screenshots/staff/queue.png" alt="Live queue management" width="320">
      </a>
    </td>
  </tr>
  <tr>
    <th>&#128197; Appointments</th>
    <th>&#128194; Services</th>
    <th>&#128101; User Management</th>
  </tr>
  <tr>
    <td align="center">
      <a href="docs/screenshots/admin/appointments.png">
        <img src="docs/screenshots/admin/appointments.png" alt="Appointment management" width="320">
      </a>
    </td>
    <td align="center">
      <a href="docs/screenshots/admin/services.png">
        <img src="docs/screenshots/admin/services.png" alt="Service management" width="320">
      </a>
    </td>
    <td align="center">
      <a href="docs/screenshots/admin/users.png">
        <img src="docs/screenshots/admin/users.png" alt="User and role management" width="320">
      </a>
    </td>
  </tr>
</table>

<div align="center">
  <h3>Built for Customers, Staff &amp; Administrators</h3>
  <p><strong>Explore the full application interface and testing evidence.</strong></p>
  <p><a href="docs/screenshots/">&#128248; View All 15 Application Screenshots</a></p>
  <sub>Real application screenshots. Select any image to view the original.</sub>
</div>

---

<!-- CARE-QUEUE-SHOWCASE:END -->

## 1. Project Overview

A secure appointment-booking and front-desk queue platform with **server-enforced slot
capacity**, role-based authorization, a FIFO live queue, lifecycle-guarded appointment
statuses, and low-friction booking through a live availability grid.

This is portfolio project 4 of 10. It reuses the verified engineering patterns of projects
1–3 (Express + Zod + PostgreSQL, React SPA, Vitest integration tests, headless-browser
verification) but has an **independent database, business rules, tests, and documentation**.

**Roles:** `admin` (everything + services/users), `staff` (front desk: book for anyone,
check in, run the queue), `customer` (book/manage their own appointments only).

## 2. Features

**Customer**
- Browse the service catalogue and a **live availability grid** (15-minute slots,
  09:00–17:00, capacity shown per slot: "2 of 3 free")
- Book, view, and cancel their own appointments (cancelling frees the slot immediately)
- Dashboard scoped strictly to their own appointments (enforced server-side)

**Staff (front desk)**
- Full schedule view (defaults to everyone's appointments), filters by date/status/service
- Book for any customer, **check customers in**, add **walk-ins** (attributed to the staff user)
- **Live queue screen**: waiting line numbered FIFO by arrival, "now serving" panel,
  one-click *Call next customer*, per-row check-in and no-show — auto-refreshes every 15s

**Admin** — everything above, plus service CRUD (duration + per-slot capacity) and user
management. Services with live bookings are deactivated rather than deleted so history
survives.

**Server-enforced invariants (never trusted to the client)**
- Slot capacity: bookings beyond `capacity_per_slot` are rejected with **409** — enforced
  inside a transaction with a per-slot `pg_advisory_xact_lock`, so **concurrent bookings
  cannot oversell a slot** (verified with parallel requests: 6 parallel bookings against
  capacity 3 → exactly 3×201 + 3×409)
- A customer can never hold two live appointments at the same date+time (partial unique index)
- Lifecycle: `scheduled → checked_in → in_progress → completed`, plus `cancelled` and
  `no_show`; every illegal transition is a 409 (cancel-after-cancel, check-in twice,
  no-show a completed visit, cancel a completed visit…)
- Business hours (09:00–17:00), 15-minute grid, no past dates, today's slots must be future
- **Queue serialization**: `/api/queue/next` runs under a transaction-scoped advisory lock so
  two simultaneous clicks advance the line exactly once each — never two "now serving" rows
- Check-in attribution (`checked_in_by`) recorded for every entry into the queue

**Security properties (tested)**
- Roles enforced server-side on every route; customers get 404 (not 403) on other people's
  appointments (no existence leak), 403 on staff-only namespaces
- CSRF double-submit header rule, `httpOnly` + `SameSite` session cookies (only the SHA-256
  of the token is stored), rate-limited auth/API namespaces, strict CSP/referrer/nosniff headers
- Zod validation on every body/query/param, UUID validation, bounded pagination, parameterized SQL

## 3. Technology Stack

- **Backend**: Node.js 22.15.0 (locally verified), Express 5, TypeScript, Zod, pg (parameterized SQL)
- **Frontend**: React 19, Vite 8, react-router, plain CSS (mobile layout not retested in the current local review)
- **Database**: PostgreSQL 16 (user-space cluster in this environment)
- **Tests**: Vitest 5 + supertest 7 (real PostgreSQL test database), headless Chromium
  (Playwright) for browser E2E flows, screenshots and console-error checks

## 4. Architecture

```
client/           React SPA (Vite build -> client/dist)
server/
  app.ts          Express app factory (security headers, rate limits, routers, SPA serving)
  index.ts        Entry point (production: serves API + static SPA on PORT)
  config.ts       Typed env config; refuses to boot without SESSION_SECRET/DATABASE_URL
  db/             Pool, migration runner, seed
  lib/            Validation, errors (AppError), scrypt hashing, pagination
  middleware/     requireAuth / requireRole, CSRF header rule, rate limiter
  modules/
    auth/         login/logout/me + admin user management
    services/     catalogue CRUD (admin) with live-booking delete guard
    appointments/ booking, lifecycle actions, availability grid, customer directory
    queue/        live queue view, serialized "call next", check-in/no-show shortcuts
    dashboard/    role-aware daily aggregates
  tests/          38 integration tests against the isolated PostgreSQL test database
migrations/       0001_init.sql (users, sessions, services, appointments),
                  0002_checked_in_by.sql (check-in attribution)
scripts/          dev runner, shoot.mjs (screenshots), e2e-ui.mjs (interactive E2E)
docs/             test plan/cases/results, bug reports, security, API, screenshots
```

## 5. Prerequisites

- Node.js >= 20.19 (locally verified using Node.js 22.15.0)
- PostgreSQL 16 (local Windows installation, port 5432)

## 6. Installation and Setup

```bash
npm ci                 # reproducible install from package-lock.json
cp .env.example .env   # fill in local values (never commit .env)
npm run migrate        # apply migrations to DATABASE_URL
npm run seed           # demo users, 4 services, sample appointments
```

### Windows PowerShell setup notes (current local environment)

- Use PostgreSQL 16 on `127.0.0.1:5432`.
- Development database: `appointment_queue`, owned by `appointment04_dev`.
- Dedicated test database: `appointment_queue_test`, owned by `appointment04_test`.
- Keep development and test credentials different and restrict cross-database access.
- Keep `.env` local and out of Git. Never replace an existing configured `.env` with the example file.
- Use `npm.cmd run migrate` only after checking the development database identity.
- Use `npm.cmd run seed` only after checking the target database and making a backup.
- Start the local application with `npm.cmd run dev`.
- Local frontend: `http://localhost:5173/`.
- Local backend: `http://127.0.0.1:3003/`.
- **Warning:** `npm test` resets the dedicated test database's `public` schema. Verify the database identity and retain a backup before running tests. Never point tests at development or production databases.
- Never publish actual database passwords, `SESSION_SECRET`, or `STAFF_PASSWORD`.

## 7. Environment Configuration

`.env.example` values are placeholders only (`REPLACE_WITH_LOCAL_VALUE`):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Main database (owner role, local only) |
| `TEST_DATABASE_URL` | Separate test database (used only when `NODE_ENV=test`) |
| `SESSION_SECRET` | Required; app refuses to start without it |
| `PORT` / `APP_ORIGIN` | Local backend port 3003 and frontend origin http://localhost:5173 |
| `NODE_ENV` | `development` or `production` |
| `STAFF_PASSWORD` | Initial password used by the seed script only |

## 8. Running the Application

```bash
npm run dev        # API (tsx watch) + Vite dev server
npm run build      # typecheck + server compile + SPA production build
NODE_ENV=production node dist/server/index.js
```

## 9. Running Tests

```bash
npm test           # 38 integration tests (6 files); resets the isolated test schema
npm run typecheck  # server + client TypeScript
node scripts/shoot.mjs <baseURL> <outDir> <pages…> --login <email> <pw>
node scripts/e2e-ui.mjs <baseURL>   # interactive browser E2E (repeatable, self-cleaning)
```

## 10. API Documentation

See [docs/api.md](docs/api.md) — 22 routes, request/response shapes, status codes, role matrix.

## 11. Security Considerations

See [docs/security.md](docs/security.md). Highlights: per-slot advisory-lock serialization,
RBAC + IDOR handling, CSRF, rate limits, strict CSP, scrypt, secret hygiene (gitleaks).

## 12. Current Local Verification (2026-11-04)

| Check | Verified result |
| --- | --- |
| TypeScript | Passed |
| Production build | Passed |
| Automated integration tests | **38/38 passed across 6 test files** |
| Service PATCH regression | Passed; omitted fields preserved |
| Dependency audit | `npm audit --audit-level=low`: 0 reported vulnerabilities |
| Development migrations | 2 migrations applied |
| Development seed | 6 users, 4 services, 7 appointments |
| Backend HTTP health | HTTP 200 on `127.0.0.1:3003` |
| React frontend HTTP | HTTP 200 on `localhost:5173` |
| Manual browser review | Admin login, dashboard, appointments, queue, services and users pages |
| Queue action | No-show success confirmed in browser |
| User role dropdown | Corrected and browser-verified |
| Database isolation | Development and test identities verified |
| Responsive layout | Not verified in this local review |
| Browser E2E scripts | Not rerun in this local review |
| Gitleaks scan | Not yet rerun against the final local Git payload |
| GitHub publication | Not performed |

### Archived verification results (2026-10-13)

The following historical table comes from the original project README.
It describes an earlier environment and should not be interpreted as
verification performed during the 2026-11-04 Windows local review.


| Check | Result |
| --- | --- |
| TypeScript typecheck (server + client) | ✅ 0 errors |
| Production build | ✅ exit 0 |
| Integration tests | ✅ **37/37 passed, 3 consecutive runs** (auth 8, security 8, appointments 9, queue 6, concurrency 3, dashboard 3) |
| Production runtime (port 3004) | ✅ static/SPA/headers/401/CSRF/403/RBAC verified; booking→409→cancel→re-book flow verified |
| Concurrency (6 parallel bookings, capacity 3) | ✅ exactly 3×201 + 3×409; DB holds 3 live rows |
| Concurrent `/queue/next` (3 parallel clicks) | ✅ never two in-progress rows (advisory lock) |
| Browser E2E (`scripts/e2e-ui.mjs`) | ✅ **11/11 checks**, exit 0, 0 console/page/network errors; **two consecutive green runs** (repeatable) |
| Screenshots | ✅ 14 (admin 4, staff 4 + 2 E2E evidence, customer 3, mobile 3), 0 errors |
| `npm audit` | ✅ 0 vulnerabilities |
| gitleaks (per-file, all 318 commit-payload files, projects 1–4) | ✅ 0 findings |

## 13. Known Issues / Limitations

See [docs/known-issues.md](docs/known-issues.md).

## 14. Documentation Index

- [docs/api.md](docs/api.md) · [docs/test-plan.md](docs/test-plan.md) · [docs/test-cases.md](docs/test-cases.md)
- [docs/test-results.md](docs/test-results.md) · [docs/bug-reports.md](docs/bug-reports.md)
- [docs/security.md](docs/security.md) · [docs/known-issues.md](docs/known-issues.md)
- [docs/screenshots/](docs/screenshots/) — admin, staff, customer, mobile + E2E evidence
