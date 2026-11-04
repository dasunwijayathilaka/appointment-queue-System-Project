# Test Cases — Appointment & Queue Management System

Suite: `server/tests/` (Vitest + supertest, real PostgreSQL test database). Results in
[test-results.md](test-results.md).

## auth.test.ts — authentication (AUTH-01…08)
| ID | Case | Expected |
| --- | --- | --- |
| AUTH-01 | Login valid credentials | 201, role, no `password_hash`, HttpOnly + SameSite cookie |
| AUTH-02 | Wrong password vs unknown account | identical 401 message (no enumeration) |
| AUTH-03 | Invalid login payload | 400 with Zod details |
| AUTH-04 | Logout | /me 200 → logout 200 → /me 401 |
| AUTH-05 | Expired session row | 401 |
| AUTH-06 | Mutation without CSRF header | 403 |
| AUTH-07 | Unauthenticated protected routes | 401 on appointments/services/dashboard/users/queue |
| AUTH-08 | Login helper (suite infrastructure) | session usable for subsequent calls |

## security.test.ts — RBAC & hardening (SEC-01…08)
| ID | Case | Expected |
| --- | --- | --- |
| SEC-01 | All roles read services/appointments/dashboard | 200 each |
| SEC-02 | Service creation: customer/staff vs admin | 403, 403, 201 |
| SEC-03 | Queue + customer directory hidden from customers | 403 each (GET, POST next, GET customers) |
| SEC-04 | User management hidden from staff/customers | 403 on list and create |
| SEC-05 | Malformed UUID | 400 validation error, no internals leaked |
| SEC-06 | Security headers on responses | nosniff, frame/CSP, referrer-policy |
| SEC-07 | Admin self-deactivate / self-re-role | 400 both |
| SEC-08 | Delete service with live appointments | 409 + `details.liveAppointments = 1` |

## appointments.test.ts — booking & lifecycle (APPT-01…09)
| ID | Case | Expected |
| --- | --- | --- |
| APPT-01 | Book future slot | 201, status scheduled, names joined, not a walk-in |
| APPT-02 | Capacity: 3rd booking into cap-2 slot | 409 `That slot is full` + `{capacity, booked, service}` |
| APPT-03 | Cancel frees capacity | 409 while live → cancel → next booking 201 |
| APPT-04 | Date/time validation | bad date 400, past date 400, 18:00 400 (hours), 10:07 400 (grid) |
| APPT-05 | Unknown / inactive service | 404 / 409 `not accepting bookings` |
| APPT-06 | Customer isolation | booking-for-other 403; lists scoped; IDOR read 404; staff `scope=all` sees everyone |
| APPT-07 | Live-slot overlap | same customer, same date+time twice → 409 `live appointment` |
| APPT-08 | Reschedule | to full slot 409; to free slot 200 with new date/time, still scheduled |
| APPT-09 | Filters + availability grid | date/service filters correct; 32 grid points; booked/capacity/available correct |

## queue.test.ts — queue management (QUEUE-01…06)
| ID | Case | Expected |
| --- | --- | --- |
| QUEUE-01 | FIFO serve + cascade completion | arrival order; click-next starts #1; second click completes #1 and starts #2; counts update |
| QUEUE-02 | Empty queue | 409 `queue is empty` (or 200 if rows exist — never 5xx) |
| QUEUE-03 | Front-desk check-in | scheduled → checked_in → appears in waiting; duplicate → 409 |
| QUEUE-04 | No-show rules | from waiting/scheduled 200; repeat 409; unknown id 404 |
| QUEUE-05 | Walk-in | 201, status checked_in, `is_walk_in`, `checked_in_by` = staff, visible in queue |
| QUEUE-06 | Customers blocked entirely | 403 on queue GET, next, no-show |

## concurrency.test.ts — parallel requests (CON-01…03)
| ID | Case | Expected |
| --- | --- | --- |
| CON-01 | 6 parallel bookings, capacity 3 | exactly 3×201 + 3×409 (`slot is full`); exactly 3 live rows in DB |
| CON-02 | 3 parallel `/queue/next` with 3 waiting | started ids unique (no double-serve), ≤1 in-progress at end, states consistent |
| CON-03 | 4 parallel walk-ins, capacity 2 | exactly 2×201, rest 409 (distinct customers) |

## dashboard.test.ts — aggregates (DASH-01…03)
| ID | Case | Expected |
| --- | --- | --- |
| DASH-01 | Today totals sum + `nextUp` = DB truth | today_total equals sum of status buckets; `nextUp` equals the true next 6 rows element-wise |
| DASH-02 | Customer scoping | customer dashboard shows only their rows; role field correct |
| DASH-03 | Authentication | 401 without a session |

## Browser E2E (`scripts/e2e-ui.mjs`, real Chromium against the production build) — 11 checks
| ID | Case | Expected |
| --- | --- | --- |
| E2E-01 | Staff login through UI | lands on "Front desk overview" |
| E2E-02 | Availability grid | loads from API, first free slot selectable |
| E2E-03 | Book for customer via modal | success banner with date/time |
| E2E-04 | Booking visible in schedule (date-filtered) | ≥1 row for the target date |
| E2E-05 | Double-booking same customer/slot | UI shows `live appointment` rejection |
| E2E-06 | Queue check-in from "Booked, not arrived" | success feedback + customer name |
| E2E-07 | Waiting line populated | ≥1 waiting row |
| E2E-08 | Queue numbering | first row numbered **#1** (longest waiting) |
| E2E-09 | Call next customer | "Now serving" stat updates to a real name |
| E2E-10 | Cancel own booking via UI | success; slot freed (script repeatability) |
| E2E-11 | Customer role scoping | no "Live queue" nav link for customers |

Screenshot passes (admin 4, staff 4, customer 3, mobile 3 @390×844): zero console errors,
zero page errors, zero unexpected failed requests.
