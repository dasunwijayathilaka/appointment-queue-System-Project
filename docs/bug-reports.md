# Bug Reports — Appointment & Queue Management System

Defects discovered by QA (automated tests, code review, browser E2E) and their resolution.
All listed defects are **fixed and re-verified** unless marked otherwise.

## BUG-001 — Parallel "call next" could leave two customers in progress
- **Severity:** High (core queue integrity)
- **Detected by:** code review of `/api/queue/next` while writing `concurrency.test.ts`
- **Root cause:** two concurrent transactions could both pass the "finish current" step before
  either committed: tx2's `completed`-update saw no in-progress row (tx1 uncommitted), then
  its `FOR UPDATE` skip-ahead picked the *next* waiting customer — ending with two
  `in_progress` rows ("now serving" shown twice).
- **Fix:** transaction-scoped `pg_advisory_xact_lock('queue_next')` serialises the whole
  operation; each click deterministically advances the line by exactly one step.
- **Verified by:** `concurrency.test.ts` "serialises call next" (3 parallel clicks → started
  ids unique, ≤1 in-progress row at the end) + the interactive browser E2E call-next flow.

## BUG-002 — Front desk could not see customers' appointments by default
- **Severity:** High (UX/operational)
- **Detected by:** browser E2E — after staff booked for a customer, the schedule showed 0 rows
- **Root cause:** the staff appointments list defaulted to `scope=mine` (appointments whose
  *customer* is the signed-in user), so a booking made for anyone else was invisible until
  the scope dropdown was changed manually.
- **Fix:** staff now default to `scope=all` ("Everyone"); customers remain hard-scoped to
  their own rows server-side regardless of the parameter.
- **Verified by:** E2E checks "new appointment appears in the schedule" + customer scoping check.

## BUG-003 — Dashboard `nextUp` ordering was nondeterministic
- **Severity:** Medium (correctness/observability)
- **Detected by:** flaky test — `expected [6] to deeply equal [6]` (same rows, different order)
- **Root cause:** `ORDER BY slot_date, slot_time` without a tiebreaker; appointments sharing a
  date+time could be returned in arbitrary order (seq-scan vs index plan), so the API's
  "next 6" could differ from any reference computation.
- **Fix:** added `created_at` as the final sort key in the dashboard query (the appointments
  list already had it). Re-verified: 3 consecutive green runs.
- **Verified by:** `dashboard.test.ts` compares `nextUp` element-wise against the same truth
  query computed from the database.

## BUG-004 — Check-in attribution missing (schema + API)
- **Severity:** Medium (audit requirement: *who* checked the customer in)
- **Detected by:** runtime smoke — `checked_in_by` was referenced by the SELECT but the column
  did not exist (`column a.checked_in_by does not exist`, 500 on every appointment read)
- **Fix:** migration `0002_checked_in_by.sql` adds the column + index; booking (walk-in),
  check-in and the queue check-in shortcut all record the staff user; the column is exposed
  in appointment responses.
- **Verified by:** tests `walk-ins join the queue immediately with check-in attribution`
  (`checked_in_by` = staff user) + full suite green after migration.

## BUG-005 — `slot_date` serialized as an ISO datetime
- **Severity:** Low (API contract)
- **Detected by:** test assertion `expected '2026-10-19T00:00:00.000Z' to be '2026-10-19'`
- **Root cause:** node-postgres parses `date` columns into JS `Date`, which JSON-serializes
  with a time/zone suffix — clients then had to substring dates.
- **Fix:** cast `slot_date::text` in the appointment and dashboard SELECTs → stable `YYYY-MM-DD`.

## BUG-006 — Stale dev process silently owned the production port
- **Severity:** Medium (operations)
- **Detected by:** production smoke — `/` and assets returned **404** while the log claimed
  `listening … (production)`
- **Root cause:** an earlier `tsx` dev process survived its `kill` (the pid file held the
  `npx` wrapper, not the node child), kept port 3004, and answered requests; the real
  production process had exited.
- **Fix:** verified listeners with `ss -ltn`, killed only processes whose command line
  referenced this project directory, then restarted production. Recorded in known-issues
  (pid-file caveat: kill by verified listener, not only by the stored pid).

## Test/script defects found during QA (not product bugs)
1. **Scaffold left invalid TypeScript** — `export type Role = admin,staff,customer;` (missing
   quotes) in both `server/modules/auth/types.ts` and `client/src/auth.tsx`; cookie name was
   still `inv_session`; `index.html` meta description still described project 3. All fixed.
2. **Dashboard test booked outside the `LIMIT 6` window** — fixed by asserting `nextUp`
   against DB truth rather than a specific row's presence (then BUG-003 surfaced for real).
3. **Queue tests were polluted by rows from earlier test files** — fixed with a `beforeAll`
   that clears today's appointments (queue endpoints only ever look at today).
4. **E2E slot picker matched the always-enabled placeholder option** — required the stricter
   "more than options.length > 1" predicate.
5. **E2E was not idempotent** — its own booking from a previous run blocked the next one;
   fixed with a moving future-date spread, a unique notes marker, date-filtered lookups
   (pagination-proof), and UI cancellation of its own booking at the end of every run.
6. **Concurrency walk-in test double-booked the same customer** — walk-ins need distinct
   customers (the unique live-slot index correctly rejected the duplicates).
