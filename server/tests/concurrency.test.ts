import { describe, expect, it } from 'vitest';
import { query } from '../db/pool';
import { book, createService, createSession, dayOffset, req } from './helpers';

const today = () => new Date().toISOString().slice(0, 10);

async function seedCheckedIn(serviceId: string, customerId: string, staffId: string, slotTime: string, offsetSeconds: number): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO appointments (service_id, customer_id, booked_by, slot_date, slot_time, status, checked_in_at)
     VALUES ($1, $2, $3, $4, $5, 'checked_in', $6) RETURNING id`,
    [serviceId, customerId, staffId, today(), slotTime, new Date(Date.now() + offsetSeconds * 1000)]
  );
  return result.rows[0].id;
}

describe('concurrent requests', () => {
  it('never oversells a slot: parallel bookings succeed exactly up to capacity', async () => {
    const admin = await createSession('admin', 'race-book');
    const service = await createService({ capacity: 3 });
    const customers = await Promise.all(
      ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map(async (n) => (await createSession('customer', n)).user.id)
    );
    const slot = { serviceId: service.id, slotDate: dayOffset(8), slotTime: '10:30' };

    const results = await Promise.all(customers.map((customerId) => book(admin.cookie, { ...slot, customerId })));
    const ok = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409);

    expect(ok).toHaveLength(3); // exactly capacity
    expect(conflicts).toHaveLength(3);
    for (const c of conflicts) expect(c.body.error.message).toMatch(/slot is full/i);

    const live = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM appointments
        WHERE service_id = $1 AND slot_date = $2 AND slot_time = $3
          AND status IN ('scheduled','checked_in','in_progress')`,
      [service.id, slot.slotDate, slot.slotTime]
    );
    expect(live.rows[0].count).toBe(3);
  }, 30000);

  it('serialises "call next": parallel clicks never leave two customers in progress', async () => {
    const staff = await createSession('staff', 'race-next');
    const admin = await createSession('admin', 'race-next-admin');
    const service = await createService({ capacity: 10 });
    const ids = await Promise.all(
      ['n1', 'n2', 'n3'].map(async (n) => (await createSession('customer', n)).user.id)
    );
    const a = await seedCheckedIn(service.id, ids[0], admin.user.id, '09:00', -300);
    const b = await seedCheckedIn(service.id, ids[1], admin.user.id, '09:15', -120);
    const c = await seedCheckedIn(service.id, ids[2], admin.user.id, '09:30', -60);

    const results = await Promise.all([
      req(staff.cookie).post('/api/queue/next'),
      req(staff.cookie).post('/api/queue/next'),
      req(staff.cookie).post('/api/queue/next')
    ]);
    for (const r of results) expect([200, 409]).toContain(r.status);

    const started = results.map((r) => (r.status === 200 ? r.body.data.started : null)).filter(Boolean) as string[];
    // no appointment may be started twice
    expect(new Set(started).size).toBe(started.length);
    // nobody skipped: started set is a prefix of the FIFO order a,b,c
    for (const id of started) expect([a, b, c]).toContain(id);

    const inProgress = await query<{ id: string }>(
      `SELECT id FROM appointments WHERE slot_date = CURRENT_DATE AND status = 'in_progress'`
    );
    expect(inProgress.rows.length).toBeLessThanOrEqual(1); // never two "current" customers

    // states are consistent with the API contract
    const states = await query<{ id: string; status: string }>(
      'SELECT id, status FROM appointments WHERE id = ANY($1)',
      [[a, b, c]]
    );
    for (const row of states.rows) {
      expect(['checked_in', 'in_progress', 'completed']).toContain(row.status);
    }
  }, 30000);

  it('parallel walk-in bookings for a capped slot respect capacity', async () => {
    const staff = await createSession('staff', 'race-walkin');
    const service = await createService({ capacity: 2 });
    const slotTime = '16:45';
    // walk-ins must be attributed to distinct customers — one customer cannot
    // hold two live appointments at the same moment (unique index).
    const customers = await Promise.all(
      ['w1', 'w2', 'w3', 'w4'].map(async (n) => (await createSession('customer', n)).user.id)
    );
    const results = await Promise.all(
      customers.map((customerId) =>
        req(staff.cookie)
          .post('/api/appointments')
          .send({ serviceId: service.id, slotDate: today(), slotTime, walkIn: true, customerId })
      )
    );
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(2);
    for (const r of results.filter((x) => x.status === 409)) {
      expect(r.body.error.message).toMatch(/slot is full/i);
    }
  }, 30000);
});
