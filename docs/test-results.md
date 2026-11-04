# Test Results — Appointment & Queue Management System

**Date:** 2026-10-13 · **Environment:** Node 24, PostgreSQL 16 (user-space cluster), Chromium (Playwright)

## Summary

| Suite | Files | Tests | Result |
| --- | --- | --- | --- |
| API integration (`npm test`) | 6 | **37** | ✅ **37 passed / 0 failed** — 3 consecutive green runs after the ordering fix |
| Typecheck (`npm run typecheck`) | — | — | ✅ 0 errors (server + client) |
| Production build (`npm run build`) | — | — | ✅ exit 0 |
| Browser E2E (`scripts/e2e-ui.mjs`) | — | 11 checks | ✅ **11/11, exit 0** — run with full queue coverage **and** an immediate repeat run (idempotent); earlier full-coverage run also green |
| Screenshot passes (admin/staff/customer/mobile) | — | 14 shots | ✅ 0 console errors, 0 page errors, 0 unexpected failed requests |
| `npm audit` | — | — | ✅ 0 vulnerabilities |
| gitleaks (per-file scan, all **318** commit-payload files, projects 1–4) | — | — | ✅ 0 findings (git history: 0 commits) |

### Per-file breakdown (all passing)
| File | Tests | Covers |
| --- | --- | --- |
| `auth.test.ts` | 8 | login, identical 401s, payload validation, logout revocation, expiry, CSRF, unauthenticated 401s, helper sanity |
| `security.test.ts` | 8 | role matrix reads, service-creation RBAC, queue/customer directory hidden from customers, user mgmt hidden, malformed UUID, security headers, admin self-lockout protection, live-appointment delete guard |
| `appointments.test.ts` | 9 | booking, capacity 409, cancel→slot reuse, date/hour/grid validation, inactive/unknown service, customer isolation + IDOR 404, live-slot overlap 409, reschedule (409 full / 200 free), filters + availability grid |
| `queue.test.ts` | 6 | FIFO order + cascade completion, empty-queue 409, check-in rules, no-show rules, walk-in attribution, customer lockout |
| `concurrency.test.ts` | 3 | 6-parallel-booking capacity race (3×201/3×409), 3-parallel call-next serialization, 4-parallel walk-in race |
| `dashboard.test.ts` | 3 | totals sum + `nextUp` vs DB truth (deterministic order), customer scoping, 401 |

## Evidence

### Integration tests
```
 Test Files  6 passed (6)
      Tests  37 passed (37)
   per run: appointments 9 · security 8 · auth 8 · queue 6 · concurrency 3 · dashboard 3
```
Three consecutive green runs after BUG-003's fix (runs recorded in session logs).

### Production runtime (port 3004, `NODE_ENV=production`)
- `GET /` → 200 `text/html`; SPA fallback `/queue` → 200; hashed asset → 200 `text/javascript`
- Strict CSP (`script-src 'self'`), `nosniff`, `no-referrer`, HSTS present
- Unauthenticated `GET /api/appointments` → **401**; mutation without CSRF header → **403**
- RBAC: customer → queue **403**; staff → service create **403**; staff → users **403**
- Booking flow: book 201 → same customer+slot **409** → customer cancels 200 → slot re-bookable 201
- Live queue: check-in → waiting FIFO → call-next → "now serving" updates; empty queue → 409

### Concurrency evidence
- **Capacity race (API + test):** 6 parallel bookings vs capacity 3 → `3×201 + 3×409`,
  database ends with exactly 3 live rows for the slot
- **Queue race (test):** 3 parallel `/api/queue/next` → started ids unique, ≤1 `in_progress`
  row afterwards (advisory lock)
- **Walk-in race (test):** 4 parallel walk-ins vs capacity 2 → `2×201 + 2×409`

### Browser E2E (headless Chromium against the production build)
Canonical full-coverage run — **11/11 checks, exit 0**, zero console/page/network errors:
UI login · availability grid · book via modal · schedule row visible · **double-booking
rejected in UI** · **queue check-in** · waiting line populated · **queue numbering #1** ·
**call next updates "Now serving"** · **cancel via UI (slot freed)** · customer role has no
queue navigation.

Repeat run immediately afterwards: **11/11 again** — proves the script is idempotent
(moving future date + unique marker + self-cancellation).

### Screenshots (`docs/screenshots/`)
- `admin/` dashboard, appointments, services, users (4)
- `staff/` dashboard, appointments, services, queue + `booking-rejected.png` E2E evidence (4)
- `customer/` dashboard, appointments, services (3)
- `mobile/` 390×844 dashboard, appointments, queue (3) — hamburger nav, stacked cards,
  empty-state messaging verified visually

## Defects found and fixed this cycle
Product: queue double-serve race (BUG-001), staff scope default (BUG-002), dashboard ordering
nondeterminism (BUG-003), check-in attribution schema/API (BUG-004), date serialization
(BUG-005), stale-port operations issue (BUG-006). Test/script defects: 6, listed in
[bug-reports.md](bug-reports.md).
