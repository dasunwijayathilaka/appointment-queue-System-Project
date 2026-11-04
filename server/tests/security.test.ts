import { describe, expect, it } from 'vitest';
import { createService, createSession, nextId, req } from './helpers';

describe('role authorization (RBAC)', () => {
  it('lets every authenticated role read services, appointments and the dashboard', async () => {
    for (const role of ['customer', 'staff', 'admin'] as const) {
      const { cookie } = await createSession(role, `read-${role}`);
      expect((await req(cookie).get('/api/services')).status, role).toBe(200);
      expect((await req(cookie).get('/api/appointments')).status, role).toBe(200);
      expect((await req(cookie).get('/api/dashboard')).status, role).toBe(200);
    }
  });

  it('blocks customers and staff from creating services (admin only)', async () => {
    for (const role of ['customer', 'staff'] as const) {
      const { cookie } = await createSession(role, `svc-${role}`);
      const res = await req(cookie).post('/api/services').send({ name: `Nope ${nextId()}` });
      expect(res.status, role).toBe(403);
    }
    const admin = await createSession('admin', 'svc-admin');
    const ok = await req(admin.cookie).post('/api/services').send({ name: `Allowed ${nextId()}` });
    expect(ok.status).toBe(201);
  });

  it('hides the queue and customer directory from customers', async () => {
    const { cookie } = await createSession('customer', 'hide');
    expect((await req(cookie).get('/api/queue')).status).toBe(403);
    expect((await req(cookie).get('/api/customers')).status).toBe(403);
    expect((await req(cookie).post('/api/queue/next')).status).toBe(403);
  });

  it('hides user management from staff and customers', async () => {
    for (const role of ['staff', 'customer'] as const) {
      const { cookie } = await createSession(role, `users-${role}`);
      expect((await req(cookie).get('/api/auth/users')).status, role).toBe(403);
      const res = await req(cookie)
        .post('/api/auth/users')
        .send({ email: `x${nextId()}@t.local`, password: 'Password1!', displayName: 'X', role: 'admin' });
      expect(res.status, role).toBe(403);
    }
  });

  it('returns a validation error for malformed ids instead of leaking internals', async () => {
    const { cookie } = await createSession('staff', 'bad-id');
    const res = await req(cookie).get('/api/appointments/not-a-uuid');
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details)).toMatch(/Invalid id/i);
  });

  it('applies strict security headers on responses', async () => {
    const { cookie } = await createSession('staff', 'headers');
    const res = await req(cookie).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options'] ?? res.headers['content-security-policy']).toBeTruthy();
    expect(res.headers['referrer-policy']).toBeTruthy();
  });

  it('prevents admins from deactivating or re-roling their own account', async () => {
    const { cookie, user } = await createSession('admin', 'self-admin');
    expect((await req(cookie).patch(`/api/auth/users/${user.id}`).send({ isActive: false })).status).toBe(400);
    expect((await req(cookie).patch(`/api/auth/users/${user.id}`).send({ role: 'staff' })).status).toBe(400);
  });

  it('PATCH service preserves omitted fields and rejects empty updates', async () => {
    const admin = await createSession('admin', 'patch-preserve');

    const originalName = `Patch Service ${nextId()}`;

    const created = await req(admin.cookie)
      .post('/api/services')
      .send({
        name: originalName,
        description: 'Original description',
        durationMinutes: 45,
        capacityPerSlot: 3,
        active: false
      });

    expect(created.status).toBe(201);

    const serviceId = created.body.data.id as string;
    const updatedName = `Updated Service ${nextId()}`;

    const updated = await req(admin.cookie)
      .patch(`/api/services/${serviceId}`)
      .send({
        name: updatedName
      });

    expect(updated.status).toBe(200);

    expect(updated.body.data).toMatchObject({
      id: serviceId,
      name: updatedName,
      description: 'Original description',
      duration_minutes: 45,
      capacity_per_slot: 3,
      active: false
    });

    const emptyPatch = await req(admin.cookie)
      .patch(`/api/services/${serviceId}`)
      .send({});

    expect(emptyPatch.status).toBe(400);
  });

  it('service deletion is blocked while live appointments exist', async () => {
    const admin = await createSession('admin', 'svc-del');
    const service = await createService();
    // create a live appointment for tomorrow via the API as admin booking for self
    const booking = await req(admin.cookie).post('/api/appointments').send({
      serviceId: service.id,
      slotDate: new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10),
      slotTime: '10:00'
    });
    expect(booking.status).toBe(201);
    const del = await req(admin.cookie).delete(`/api/services/${service.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.details.liveAppointments).toBe(1);
  });
});
