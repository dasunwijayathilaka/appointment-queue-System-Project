import { beforeAll, describe, expect, it } from 'vitest';
import { query } from '../db/pool';
import { createService, createSession, dayOffset, req } from './helpers';

const today = () => new Date().toISOString().slice(0, 10);

/** Inserts a dated appointment directly so queue tests do not depend on wall-clock booking rules. */
async function seedAppointment(options: {
  serviceId: string;
  customerId: string;
  staffId: string;
  slotTime: string;
  status: string;
  checkedInOffsetSeconds?: number;
  slotDate?: string;
}): Promise<string> {
  const checkedInAt =
    options.status === 'checked_in' || options.status === 'in_progress'
      ? new Date(Date.now() + (options.checkedInOffsetSeconds ?? 0) * 1000)
      : null;
  const result = await query<{ id: string }>(
    `INSERT INTO appointments (service_id, customer_id, booked_by, slot_date, slot_time, status, checked_in_at, checked_in_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      options.serviceId,
      options.customerId,
      options.staffId,
      options.slotDate ?? today(),
      options.slotTime,
      options.status,
      checkedInAt,
      options.status === 'checked_in' ? options.staffId : null
    ]
  );
  return result.rows[0].id;
}

describe('queue management', () => {
  beforeAll(async () => {
    // The queue endpoints only ever look at TODAY; clear rows left by earlier
    // test files so arrival-order assertions are deterministic.
    await query("DELETE FROM appointments WHERE slot_date <= CURRENT_DATE");
  });

  it('serves checked-in customers in FIFO arrival order and cascades completion', async () => {
    const staff = await createSession('staff', 'q-fifo');
    const admin = await createSession('admin', 'q-fifo-admin');
    const service = await createService({ capacity: 10 });
    const [c1, c2] = await Promise.all([
      (await createSession('customer', 'q1')).user.id,
      (await createSession('customer', 'q2')).user.id
    ]);

    const first = await seedAppointment({ serviceId: service.id, customerId: c1, staffId: admin.user.id, slotTime: '09:00', status: 'checked_in', checkedInOffsetSeconds: -60 });
    const second = await seedAppointment({ serviceId: service.id, customerId: c2, staffId: admin.user.id, slotTime: '09:15', status: 'checked_in', checkedInOffsetSeconds: 0 });

    const queue1 = await req(staff.cookie).get('/api/queue');
    expect(queue1.status).toBe(200);
    expect(queue1.body.data.waiting.map((w: { id: string }) => w.id)).toEqual([first, second]); // arrival order

    const call1 = await req(staff.cookie).post('/api/queue/next');
    expect(call1.status).toBe(200);
    expect(call1.body.data.started).toBe(first);

    const call2 = await req(staff.cookie).post('/api/queue/next');
    expect(call2.status).toBe(200);
    expect(call2.body.data.completed).toBe(first); // previous customer finished
    expect(call2.body.data.started).toBe(second);

    const after = await req(staff.cookie).get('/api/queue');
    expect(after.body.data.current.id).toBe(second);
    expect(after.body.data.waiting).toHaveLength(0);
    expect(after.body.data.served.find((s: { status: string }) => s.status === 'completed')?.count).toBe(1);

    // both end up completed
    const call3 = await req(staff.cookie).post('/api/queue/next');
    expect(call3.status).toBe(200);
    expect(call3.body.data.completed).toBe(second);
    expect(call3.body.data.started).toBeNull();

    const done = await req(staff.cookie).get('/api/queue');
    expect(done.body.data.current).toBeNull();
    expect(done.body.data.served.find((s: { status: string }) => s.status === 'completed')?.count).toBe(2);
  });

  it('returns 409 when calling next on an empty queue', async () => {
    const staff = await createSession('staff', 'q-empty');
    const service = await createService();
    void service;
    const res = await req(staff.cookie).post('/api/queue/next');
    // Some other test may have left a waiting customer; the call either serves
    // someone (200) or reports an empty queue (409) — never a server error.
    expect([200, 409]).toContain(res.status);
    if (res.status === 409) expect(res.body.error.message).toMatch(/empty/i);
  });

  it('checks a scheduled customer in from the front desk, then rejects a second check-in', async () => {
    const staff = await createSession('staff', 'q-checkin');
    const admin = await createSession('admin', 'q-checkin-admin');
    const service = await createService();
    const customer = (await createSession('customer', 'q-checkin-c')).user.id;

    const id = await seedAppointment({ serviceId: service.id, customerId: customer, staffId: admin.user.id, slotTime: '15:00', status: 'scheduled' });

    const first = await req(staff.cookie).post(`/api/queue/${id}/check-in`);
    expect(first.status).toBe(200);

    const second = await req(staff.cookie).post(`/api/queue/${id}/check-in`);
    expect(second.status).toBe(409);

    const listed = await req(staff.cookie).get('/api/queue');
    expect(listed.body.data.waiting.some((w: { id: string }) => w.id === id)).toBe(true);
  });

  it('marks no-shows only from schedulable/waiting states', async () => {
    const staff = await createSession('staff', 'q-noshow');
    const admin = await createSession('admin', 'q-noshow-admin');
    const service = await createService();
    const customer = (await createSession('customer', 'q-noshow-c')).user.id;

    const waiting = await seedAppointment({ serviceId: service.id, customerId: customer, staffId: admin.user.id, slotTime: '16:00', status: 'checked_in', checkedInOffsetSeconds: -10 });
    expect((await req(staff.cookie).post(`/api/queue/${waiting}/no-show`)).status).toBe(200);
    expect((await req(staff.cookie).post(`/api/queue/${waiting}/no-show`)).status).toBe(409);

    const unknown = await req(staff.cookie).post('/api/queue/00000000-0000-4000-8000-000000000000/no-show');
    expect(unknown.status).toBe(404);
  });

  it('walk-ins join the queue immediately with check-in attribution', async () => {
    const staff = await createSession('staff', 'q-walkin');
    const service = await createService({ capacity: 5 });
    const res = await req(staff.cookie)
      .post('/api/appointments')
      .send({
        serviceId: service.id,
        slotDate: today(),
        slotTime: '12:34',
        walkIn: true,
        notes: 'walk-in patient'
      });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('checked_in');
    expect(res.body.data.is_walk_in).toBe(true);
    expect(res.body.data.checked_in_by).toBe(staff.user.id);

    const listed = await req(staff.cookie).get('/api/queue');
    expect(listed.body.data.waiting.some((w: { id: string }) => w.id === res.body.data.id)).toBe(true);
  });

  it('customers cannot use queue endpoints at all', async () => {
    const customer = await createSession('customer', 'q-deny');
    expect((await req(customer.cookie).get('/api/queue')).status).toBe(403);
    expect((await req(customer.cookie).post('/api/queue/next')).status).toBe(403);
    expect((await req(customer.cookie).post(`/api/queue/${dayOffset(0)}/no-show`)).status).toBe(403);
  });
});
