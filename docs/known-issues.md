# Known Issues & Limitations — Appointment & Queue Management System

## Fixed during QA (see [bug-reports.md](bug-reports.md) for full detail)
1. **Queue double-serve race** — two parallel "call next" clicks could both leave a customer
   `in_progress`. Fixed with a transaction-scoped advisory lock; regression-tested.
2. **Staff schedule defaulted to "mine"** — front desk couldn't see customers' bookings
   without changing a dropdown. Fixed: staff default to "Everyone".
3. **Dashboard `nextUp` nondeterministic ordering** — missing `created_at` tiebreaker. Fixed.
4. **Check-in attribution missing** — migration `0002_checked_in_by.sql` + recorded and
   exposed on every check-in path.
5. **`slot_date` serialized as ISO datetime** — cast to `YYYY-MM-DD` in API responses.
6. **Stale dev process owned the production port** — production log looked healthy while a
   leftover `tsx` process answered requests (404s for static files). Fixed by killing only
   verified project processes; see the operational note below.

## Limitations (accepted, documented)
- **Single-node operations** — rate limiter state is in-memory per process; advisory locks are
  database-scoped (correct across nodes) but login throttling would reset per node.
- **UTC schedule logic** — `slot_date`/business hours are evaluated in UTC; deployments for
  other timezones must configure the server accordingly. No DST-aware slot engine.
- **No recurring appointments or reminders** — one booking = one slot; no email/SMS.
- **No provider/resource scheduling** — capacity is per service, not per staff member
  (appointments are not assigned to a specific practitioner).
- **Queue screen polls every 15s** — not a websocket push; a stale view for up to 15s is
  acceptable for a single front desk, but two desks could briefly disagree.
- **Walk-ins require an existing customer account** — reception creates the account first;
  anonymous walk-ins are out of scope.
- **Cancelled rows remain listed** — history is never deleted; filters exclude them by default
  only when a status is chosen.

## Operational notes (this workspace)
- **Restarting the server:** `.server.pid` may contain a wrapper pid (npx/nohup) rather than
  the node listener. Verify with `ss -ltn` and kill only processes whose command line
  references this project directory before starting production (`NODE_ENV=production node
  dist/server/index.js`).
- PostgreSQL runs as a user-space cluster (`tools/postgres/start.sh`, `127.0.0.1:55432`);
  restart it after a session restore. Binaries live under `$HOME/pgroot`.
- Chromium requires `source tools/browser-env.sh` (libs in `$HOME/chromelibs`); the browser
  binary itself lives in `$HOME/.cache/ms-playwright` (reinstall with
  `npx playwright install chromium` if missing after a restore).
- The browser E2E seeds one scheduled appointment for **today** (direct SQL, guarded by
  `WHERE NOT EXISTS`) when the queue is empty so its queue checks execute; it never deletes
  data it did not create and cancels its own booking at the end of every run.
