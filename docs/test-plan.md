# Test Plan — Appointment & Queue Management System

**Objective:** prove that booking, slot capacity, overlap prevention, cancellation and slot
reuse, the appointment status lifecycle, queue FIFO numbering, concurrent queue operations,
role authorization, and dashboard math behave correctly against a real PostgreSQL database —
and that the built SPA works end-to-end in a real browser.

## Scope
- **In scope:** API business rules, capacity/overlap under concurrency, queue serialization,
  RBAC/IDOR, CSRF/sessions/headers, validation, dashboard aggregates, production build and
  runtime, responsive rendering (390×844 and 1440×900), interactive browser flows.
- **Out of scope:** load testing beyond bounded parallel probes, cross-browser matrix
  (Chromium only), timezone-matrix testing (stored UTC, rendered locally).

## Test levels
| Level | Tool | Target |
| --- | --- | --- |
| API integration (real DB) | Vitest 5 + supertest 7 | `server/tests/*.test.ts`; test DB dropped + re-migrated per run |
| Static | `tsc --noEmit` (server + client), `vite build` | type safety, production bundle |
| Runtime (production mode) | curl against `node dist/server/index.js` | headers, static/SPA, auth, RBAC, booking→409→cancel→re-book |
| Browser E2E | Playwright headless Chromium | login, booking via modal, overlap rejection, queue check-in, numbering, call-next, cancellation, role-scoped nav, screenshots |

## Environment
- Databases: `appt04_queue` (dev/runtime) and `appt04_queue_test` (tests only, recreated per run)
- Roles under test: `admin`, `staff`, `customer`, plus unauthenticated
- Rate limits raised only under `NODE_ENV=test`
- Queue endpoints operate on **today** (UTC) — queue tests seed dated rows directly so they
  do not depend on wall-clock business-hour rules

## Entry / exit criteria
- **Entry:** migrations apply; typecheck clean; server listening for runtime tests.
- **Exit:** 100% integration tests green across repeated runs; typecheck + build exit 0;
  browser E2E green **twice consecutively** (idempotency); screenshots with zero console/page
  errors; audit + secret scan recorded.

## Risk-based priorities
1. Slot capacity under concurrency (oversell) — highest business risk
2. Queue serialization and FIFO numbering ("call next" double-serve)
3. Status lifecycle guards (illegal transitions)
4. Cancellation freeing capacity (slot reuse) + overlap prevention
5. RBAC/IDOR (customer data isolation, staff-only queue)
6. Dashboard aggregates and deterministic ordering
7. Responsive rendering + end-to-end happy/rejection paths

## Test data strategy
Each test creates its own users/services with unique suffixes; bookings default to a future
date (+2 days) so tests never depend on wall-clock time. The browser E2E uses a moving future
date + unique notes marker and cancels its own booking at the end of every run, so it can be
re-run indefinitely without deleting anyone else's data.
