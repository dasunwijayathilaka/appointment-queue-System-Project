import { describe, expect, it } from 'vitest';
import { book, createService, createSession, dayOffset, nextId, req } from './helpers';

describe('appointment booking', () => {
  it('books a future slot and returns the full appointment with names', async () => {
    const admin = await createSession('admin', 'book-admin');
    const service = await createService();
    const res = await book(admin.cookie, { serviceId: service.id, slotDate: dayOffset(2), slotTime: '10:00' });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('scheduled');
    expect(res.body.data.service_name).toBe(service.name);
    expect(res.body.data.customer_name).toBe(admin.user.displayName);
    expect(res.body.data.is_walk_in).toBe(false);
  });

  it('enforces slot capacity: the booking beyond capacity is rejected with 409', async () => {
    const admin = await createSession('admin', 'cap');
    const service = await createService({ capacity: 2 });
    const customers = await Promise.all([
      (await createSession('customer', 'cap1')).user.id,
      (await createSession('customer', 'cap2')).user.id,
      (await createSession('customer', 'cap3')).user.id
    ]);
    const slot = { serviceId: service.id, slotDate: dayOffset(3), slotTime: '11:00' };
    expect((await book(admin.cookie, { ...slot, customerId: customers[0] })).status).toBe(201);
    expect((await book(admin.cookie, { ...slot, customerId: customers[1] })).status).toBe(201);
    const third = await book(admin.cookie, { ...slot, customerId: customers[2] });
    expect(third.status).toBe(409);
    expect(third.body.error.message).toMatch(/slot is full/i);
    expect(third.body.error.details).toEqual({ capacity: 2, booked: 2, service: service.name });
  });

  it('frees capacity again when a booking is cancelled', async () => {
    const admin = await createSession('admin', 'free');
    const service = await createService({ capacity: 1 });
    const first = await createSession('customer', 'free1');
    const second = await createSession('customer', 'free2');
    const slot = { serviceId: service.id, slotDate: dayOffset(3), slotTime: '12:00' };

    const a = await book(admin.cookie, { ...slot, customerId: first.user.id });
    expect(a.status).toBe(201);
    expect((await book(admin.cookie, { ...slot, customerId: second.user.id })).status).toBe(409);

    const cancelled = await req(first.cookie)
      .patch(`/api/appointments/${a.body.data.id}`)
      .send({ action: 'cancel' });
    expect(cancelled.status).toBe(200);

    const retry = await book(admin.cookie, { ...slot, customerId: second.user.id });
    expect(retry.status).toBe(201);
  });

  it('validates date, time grid, business hours and past slots', async () => {
    const admin = await createSession('admin', 'valid');
    const service = await createService();
    const base = { serviceId: service.id };

    const badDate = await book(admin.cookie, { ...base, slotDate: '02-31-2026', slotTime: '10:00' });
    expect(badDate.status).toBe(400);

    const past = await book(admin.cookie, { ...base, slotDate: dayOffset(-1), slotTime: '10:00' });
    expect(past.status).toBe(400);

    const closed = await book(admin.cookie, { ...base, slotDate: dayOffset(2), slotTime: '18:00' });
    expect(closed.status).toBe(400);
    expect(closed.body.error.message).toMatch(/business hours/i);

    const offGrid = await book(admin.cookie, { ...base, slotDate: dayOffset(2), slotTime: '10:07' });
    expect(offGrid.status).toBe(400);
    expect(offGrid.body.error.message).toMatch(/15-minute grid/i);
  });

  it('rejects bookings for unknown or inactive services', async () => {
    const admin = await createSession('admin', 'svc-state');
    const unknown = await book(admin.cookie, { serviceId: '00000000-0000-4000-8000-000000000000' });
    expect(unknown.status).toBe(404);

    const retired = await createService();
    await req(admin.cookie).patch(`/api/services/${retired.id}`).send({ active: false });
    const inactive = await book(admin.cookie, { serviceId: retired.id });
    expect(inactive.status).toBe(409);
    expect(inactive.body.error.message).toMatch(/not accepting bookings/i);
  });

  it('customers book only for themselves and see only their own appointments', async () => {
    const staff = await createSession('staff', 'iso-staff');
    const c1 = await createSession('customer', 'iso1');
    const c2 = await createSession('customer', 'iso2');
    const service = await createService({ capacity: 5 });

    const forced = await req(c1.cookie)
      .post('/api/appointments')
      .send({ serviceId: service.id, slotDate: dayOffset(2), slotTime: '09:15', customerId: c2.user.id });
    expect(forced.status).toBe(403);

    const mine = await book(c1.cookie, { serviceId: service.id, slotDate: dayOffset(2), slotTime: '09:15' });
    expect(mine.status).toBe(201);

    const staffBooks = await book(staff.cookie, {
      serviceId: service.id,
      slotDate: dayOffset(2),
      slotTime: '09:30',
      customerId: c2.user.id
    });
    expect(staffBooks.status).toBe(201);
    expect(staffBooks.body.data.customer_id).toBe(c2.user.id);

    // scoping: c1 sees exactly their own appointment; c2 theirs
    const c1List = await req(c1.cookie).get('/api/appointments');
    expect(c1List.body.meta.total).toBe(1);
    expect(c1List.body.data[0].customer_id).toBe(c1.user.id);

    // IDOR: c1 cannot read c2's appointment directly
    const idor = await req(c1.cookie).get(`/api/appointments/${staffBooks.body.data.id}`);
    expect(idor.status).toBe(404);

    // staff can scope across everyone
    const all = await req(staff.cookie).get('/api/appointments?scope=all&pageSize=100');
    const emails = new Set(all.body.data.map((a: { customer_id: string }) => a.customer_id));
    expect(emails.has(c1.user.id)).toBe(true);
    expect(emails.has(c2.user.id)).toBe(true);
  });

  it('blocks a customer from holding two live appointments at the same moment', async () => {
    const admin = await createSession('admin', 'overlap');
    const c = await createSession('customer', 'overlap');
    const service = await createService({ capacity: 10 });
    const slot = { serviceId: service.id, slotDate: dayOffset(4), slotTime: '14:00' };
    expect((await book(admin.cookie, { ...slot, customerId: c.user.id })).status).toBe(201);
    const again = await book(admin.cookie, { ...slot, customerId: c.user.id });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/live appointment/i);
  });

  it('reschedules a live appointment onto a free slot and 409s onto a full one', async () => {
    const admin = await createSession('admin', 'resched');
    const service = await createService({ capacity: 1 });
    const busyDay = dayOffset(5);
    const targetDay = dayOffset(6);

    // fill one slot on the target day
    const filler = await createSession('customer', 'resched-filler');
    const filled = await book(admin.cookie, { serviceId: service.id, slotDate: targetDay, slotTime: '10:00', customerId: filler.user.id });
    expect(filled.status).toBe(201);

    const appt = await book(admin.cookie, { serviceId: service.id, slotDate: busyDay, slotTime: '10:00' });
    expect(appt.status).toBe(201);

    const toFull = await req(admin.cookie)
      .patch(`/api/appointments/${appt.body.data.id}`)
      .send({ action: 'reschedule', slotDate: targetDay, slotTime: '10:00' });
    expect(toFull.status).toBe(409);

    const toFree = await req(admin.cookie)
      .patch(`/api/appointments/${appt.body.data.id}`)
      .send({ action: 'reschedule', slotDate: targetDay, slotTime: '11:00' });
    expect(toFree.status).toBe(200);
    expect(toFree.body.data.slot_date).toBe(targetDay);
    expect(toFree.body.data.slot_time).toBe('11:00:00');
    expect(toFree.body.data.status).toBe('scheduled');
  });

  it('lists with filters and exposes an availability grid', async () => {
    const admin = await createSession('admin', 'grid');
    const service = await createService({ capacity: 2 });
    const day = dayOffset(7);
    expect((await book(admin.cookie, { serviceId: service.id, slotDate: day, slotTime: '13:00' })).status).toBe(201);

    const slots = await req(admin.cookie).get(`/api/slots?date=${day}&serviceId=${service.id}`);
    expect(slots.status).toBe(200);
    expect(slots.body.data).toHaveLength(32); // 09:00–17:00 in 15-min steps
    const used = slots.body.data.find((s: { time: string }) => s.time === '13:00');
    expect(used).toEqual({ time: '13:00', booked: 1, capacity: 2, available: true });
    const futureDay = slots.body.data[0];
    expect(futureDay.available).toBe(true);

    const filtered = await req(admin.cookie).get(`/api/appointments?date=${day}&scope=all`);
    expect(filtered.body.meta.total).toBe(1);

    const byService = await req(admin.cookie).get(`/api/appointments?serviceId=${service.id}&scope=all`);
    expect(byService.body.meta.total).toBeGreaterThanOrEqual(1);
  });
});
