# API Reference — Appointment & Queue Management System

Base URL: `/api` · Success: `{ "data": … }`; lists add `meta: { page, pageSize, total, totalPages }`;
errors: `{ "error": { "message", "code", "details?" } }`.

**Conventions**
- Mutating requests must send `X-Requested-With: XMLHttpRequest` (CSRF double-submit rule) → otherwise **403**
- No/expired session → **401** · wrong role → **403** · unknown id → **404** (customers reading
  someone else's appointment also get **404**, so existence is never leaked) · business-rule
  conflicts → **409** with `details` · validation failures → **400** with `error.details`
- Rate limits: 600 req/15 min per API client, 10 login attempts/15 min per client
- Availability grid: business hours **09:00–17:00**, **15-minute** slots

## Role matrix (22 routes)

| Area | customer | staff | admin |
| --- | --- | --- | --- |
| Read services / own appointments / dashboard | ✅ | ✅ | ✅ |
| Book for self | ✅ | ✅ | ✅ |
| Book for others, walk-ins, check-in, no-show | ❌ 403 | ✅ | ✅ |
| Queue view + call-next | ❌ 403 | ✅ | ✅ |
| Cancel (own, only when `scheduled`) | ✅ | ✅ (any customer) | ✅ |
| Reschedule (only when `scheduled`) | own only | any | any |
| Services create/edit/delete | ❌ | ❌ | ✅ |
| Users list/create/edit | ❌ | ❌ | ✅ |

## Routes

### Health
- `GET /api/health` → `{ status: "ok" }` (public)

### Authentication & users — `/api/auth` (6)
- `POST /api/auth/login` `{ email, password }` → **201** `{ id, email, displayName, role, isActive }` + session cookie · 401 (identical message for unknown account/wrong password)
- `POST /api/auth/logout` → **200** (session row deleted)
- `GET /api/auth/me` → **200** `{ id, email, displayName, role }` · 401 signed out
- `GET /api/auth/users` → **200** `[{ id, email, displayName, role, isActive }]` · admin only
- `POST /api/auth/users` `{ email, password(≥8), displayName, role }` → **201** · admin only · 409 duplicate email
- `PATCH /api/auth/users/:id` `{ displayName?, role?, isActive?, password? }` → **200** · admin only · **400** if admins try to deactivate/re-role themselves

### Services — `/api/services` (4)
- `GET /api/services[?all=1]` → **200** `[{ id, name, description, duration_minutes, capacity_per_slot, active, upcoming_count }]` (`all=1` includes inactive; admin only)
- `POST /api/services` `{ name(2-80), description?, durationMinutes(5-480), capacityPerSlot(1-50), active? }` → **201** · admin · 409 duplicate name
- `PATCH /api/services/:id` partial fields → **200** · admin
- `DELETE /api/services/:id` → **200** `{ deleted:true }` if unused; **200** `{ deleted:false, deactivated:true }` if it has appointment history; **409** `Service still has live appointments` with `details.liveAppointments` · admin

### Appointments — `/api/appointments` (5) + availability
- `GET /api/appointments?page&pageSize&date&from&status&serviceId&scope` → **200** list ordered by date/time/created
  - customers are always scoped to their own rows server-side; staff choose `scope=all|mine`
- `GET /api/appointments/:id` → **200** full row incl. `service_name`, `customer_name`, `booked_by_name` · **404** for other customers' rows
- `POST /api/appointments` `{ serviceId, slotDate, slotTime, notes?, customerId?, walkIn? }` → **201**
  - `slotDate` `YYYY-MM-DD` (not past; today must be future-time) · `slotTime` `HH:MM` on the 15-min grid within 09:00–17:00
  - customers may not set `customerId` (403) · staff walk-ins require `slotDate` = today and record `checked_in_by`
  - **409** `That slot is full` `{ capacity, booked, service }` (advisory-lock serialised)
  - **409** `You already have a live appointment at that date and time` (unique live-slot index)
  - **409** `This service is not accepting bookings` · **404** unknown service/customer
- `PATCH /api/appointments/:id` `{ action, … }` → **200**
  - `cancel` `{ reason? }`: only from `scheduled`; customers only own & not past; staff anytime before in-progress
  - `reschedule` `{ slotDate, slotTime }`: only from `scheduled`; re-runs capacity + hours + overlap checks
  - `check_in` (staff): only from `scheduled`, only on/before the slot date → enters the queue
  - `no_show` (staff): only from `scheduled`/`checked_in`
  - any illegal transition → **409** with the current status in the message
- `GET /api/slots?date&serviceId` → **200** `[{ time, booked, capacity, available }]` (32 grid points)

### Queue — `/api/queue` (4) · staff/admin only
- `GET /api/queue?date=YYYY-MM-DD` → **200** `{ date, current, waiting[], scheduled[], served[] }`
  - `waiting` = checked-in in FIFO arrival order (`checked_in_at`, then `id`); `served` = counts by `completed|no_show|cancelled`
- `POST /api/queue/next` → **200** `{ completed, started, currentId }` — finishes the current
  customer and starts the longest-waiting one; transaction-scoped advisory lock serialises
  concurrent clicks · **409** `The queue is empty — no one is waiting`
- `POST /api/queue/:id/check-in` → **200** (staff shortcut) · 409 wrong status/date · 404 unknown
- `POST /api/queue/:id/no-show` → **200** · 409 unless `scheduled`/`checked_in` · 404 unknown

### Dashboard — `/api/dashboard` (1)
- `GET /api/dashboard` → **200** role-aware:
```json
{ "data": {
  "role": "admin|staff|customer",
  "totals": { "today_total", "waiting", "in_progress", "completed", "no_show", "cancelled", "upcoming" },
  "byService": [ { "name", "count" } ],
  "nextUp": [ { "id", "slot_date", "slot_time", "status", "service_name", "customer_name", "is_walk_in" } ],
  "recent": [ { "id", "status", "updated_at", "slot_date", "slot_time", "service_name", "customer_name" } ]
} }
```
  - customers see only their own rows; `nextUp` = the true next 6 live appointments
    (ordered date, time, created — deterministic), `byService`/`recent` = today only

## Status-code summary

| Code | Meaning |
| --- | --- |
| 200/201 | Success / created |
| 400 | Validation (`error.details`), self-lockout protection, out-of-hours/off-grid slots |
| 401 | No/expired session |
| 403 | Wrong role, missing CSRF header, customer booking for someone else |
| 404 | Unknown id — or another customer's appointment (no existence leak) |
| 409 | Capacity full, live-slot overlap, inactive service, illegal status transition, live-appointment delete |
| 429 | Rate limit exceeded |
