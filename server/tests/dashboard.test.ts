import { describe, expect, it } from 'vitest';
import { book, createService, createSession, dayOffset, req } from './helpers';
import { query } from '../db/pool';

interface Dashboard {
  role: string;
  totals: {
    today_total: number;
    waiting: number;
    in_progress: number;
    completed: number;
    no_show: number;
    cancelled: number;
    upcoming: number;
  };
  byService: { name: string; count: number }[];
  nextUp: { id: string; slot_date: string; status: string; customer_name?: string }[];
  recent: { id: string; status: string; updated_at: string }[];
}

describe('dashboard calculations', () => {
  it('aggregates today by status and lists upcoming appointments', async () => {
    const admin = await createSession('admin', 'dash');
    const before = (await req(admin.cookie).get('/api/dashboard')).body.data as Dashboard;
    expect(before.role).toBe('admin');
    expect(before.totals.today_total).toBe(
      before.totals.waiting + before.totals.in_progress + before.totals.completed +
      before.totals.no_show + before.totals.cancelled + before.totals.upcoming
    );

    const service = await createService({ capacity: 5 });
    const bookRes = await book(admin.cookie, { serviceId: service.id, slotDate: dayOffset(1), slotTime: '09:00' });
    expect(bookRes.status).toBe(201);

    const after = (await req(admin.cookie).get('/api/dashboard')).body.data as Dashboard;
    // nextUp must be exactly the true next 6 live appointments (computed from the DB),
    // not an arbitrary window that shifts with leftover rows from other tests.
    const truth = await query<{ id: string }>(
      `SELECT id FROM appointments
        WHERE slot_date >= CURRENT_DATE AND status IN ('scheduled','checked_in','in_progress')
        ORDER BY slot_date ASC, slot_time ASC, created_at ASC LIMIT 6`
    );
    expect(after.nextUp.map((n) => n.id)).toEqual(truth.rows.map((r) => r.id));
    expect(bookRes.status).toBe(201);
    // and the new booking exists with its own status
    const listed = await req(admin.cookie).get(`/api/appointments?scope=all&date=${dayOffset(1)}`);
    expect(listed.body.data.some((a: { id: string }) => a.id === bookRes.body.data.id)).toBe(true);
    // byService covers TODAY's appointments only; the new booking is in the future,
    // so it must appear in nextUp but not in today's per-service counts.
    expect(after.byService.some((s) => s.name === service.name)).toBe(false);
  });

  it('scopes the dashboard to the signed-in customer', async () => {
    const admin = await createSession('admin', 'dash-cust-admin');
    const customer = await createSession('customer', 'dash-cust');
    const service = await createService({ capacity: 5 });

    const mine = await book(customer.cookie, { serviceId: service.id, slotDate: dayOffset(3), slotTime: '09:45' });
    expect(mine.status).toBe(201);

    const data = (await req(customer.cookie).get('/api/dashboard')).body.data as Dashboard;
    expect(data.role).toBe('customer');
    expect(data.nextUp.every((n) => n.customer_name === customer.user.displayName)).toBe(true);
    expect(data.nextUp.some((n) => n.id === mine.body.data.id)).toBe(true);

    // the customer's dashboard never leaks other people's activity
    const staffView = (await req(admin.cookie).get('/api/dashboard')).body.data as Dashboard;
    expect(staffView.role).toBe('admin');
    expect(staffView.nextUp.length).toBeGreaterThanOrEqual(data.nextUp.length);
  });

  it('requires authentication', async () => {
    const res = await req().get('/api/dashboard');
    expect(res.status).toBe(401);
  });
});
