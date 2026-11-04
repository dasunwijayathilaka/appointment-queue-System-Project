import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { validate } from '../../lib/validate';
import { requireAuth, requireRole } from '../../middleware/auth';
import { assertBookableSlot, ensureCapacity, mapPostgresError, parseDate, parseTimeMinutes, todayUtcString } from './slots';

const uuid = z.string().uuid('Invalid id');
const LIVE = ['scheduled', 'checked_in', 'in_progress'] as const;

const bookingSchema = z.object({
  serviceId: uuid,
  slotDate: z.string(),
  slotTime: z.string(),
  customerId: uuid.optional(),
  notes: z.string().trim().max(500).default(''),
  walkIn: z.boolean().default(false)
});

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  date: z.string().optional(),
  from: z.string().optional(),
  status: z.enum(['scheduled', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show']).optional(),
  serviceId: uuid.optional(),
  scope: z.enum(['mine', 'all']).default('mine')
});

const patchSchema = z
  .object({
    action: z.enum(['cancel', 'reschedule', 'check_in', 'no_show']),
    slotDate: z.string().optional(),
    slotTime: z.string().optional(),
    reason: z.string().trim().max(200).default('')
  })
  .refine((v) => v.action !== 'reschedule' || (v.slotDate !== undefined && v.slotTime !== undefined), {
    message: 'slotDate and slotTime are required to reschedule'
  });

const SELECT_APPOINTMENT = `
  SELECT a.id, a.service_id, a.customer_id, a.booked_by,
         a.slot_date::text AS slot_date, a.slot_time::text AS slot_time, a.status,
         a.is_walk_in, a.notes, a.checked_in_at, a.started_at, a.completed_at, a.cancelled_at,
         a.cancel_reason, a.checked_in_by, a.created_at, a.updated_at,
         s.name AS service_name, s.duration_minutes, s.capacity_per_slot,
         c.display_name AS customer_name, c.email AS customer_email,
         b.display_name AS booked_by_name,
         u.display_name AS checkedin_by_name
    FROM appointments a
    JOIN services s ON s.id = a.service_id
    JOIN users c ON c.id = a.customer_id
    JOIN users b ON b.id = a.booked_by
    LEFT JOIN users u ON u.id = a.checked_in_by`;

export const appointmentsRouter = Router();

/** Customer directory for staff booking pickers (staff/admin only). */
appointmentsRouter.get('/customers', requireRole('admin', 'staff'), async (_req, res) => {
  const result = await query<{ id: string; email: string; display_name: string; is_active: boolean }>(
    `SELECT id, email, display_name, is_active FROM users
      WHERE role = 'customer' ORDER BY lower(display_name) ASC`
  );
  res.json({
    data: result.rows.map((r) => ({
      id: r.id,
      email: r.email,
      displayName: r.display_name,
      isActive: r.is_active
    }))
  });
});

appointmentsRouter.get('/appointments', requireAuth, validate({ query: listQuery }), async (req, res) => {
  const q = req.query as unknown as z.infer<typeof listQuery>;
  const staff = req.user!.role !== 'customer';
  const mine = !staff || q.scope !== 'all';

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (mine) {
    params.push(req.user!.id);
    clauses.push(`a.customer_id = $${params.length}`);
  }
  if (q.date) {
    parseDate(q.date);
    params.push(q.date);
    clauses.push(`a.slot_date = $${params.length}`);
  }
  if (q.from) {
    parseDate(q.from);
    params.push(q.from);
    clauses.push(`a.slot_date >= $${params.length}`);
  }
  if (q.status) {
    params.push(q.status);
    clauses.push(`a.status = $${params.length}`);
  }
  if (q.serviceId) {
    params.push(q.serviceId);
    clauses.push(`a.service_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const total = await query<{ count: number }>(
    `SELECT count(*)::int AS count FROM appointments a ${where}`,
    params
  );
  params.push(q.pageSize, (q.page - 1) * q.pageSize);
  const rows = await query(
    `${SELECT_APPOINTMENT} ${where}
      ORDER BY a.slot_date ASC, a.slot_time ASC, a.created_at ASC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  res.json({
    data: rows.rows,
    meta: { page: q.page, pageSize: q.pageSize, total: total.rows[0].count, totalPages: Math.max(1, Math.ceil(total.rows[0].count / q.pageSize)) }
  });
});

appointmentsRouter.get('/appointments/:id', requireAuth, validate({ params: z.object({ id: uuid }) }), async (req, res) => {
  const { id } = req.params as { id: string };
  const result = await query(`${SELECT_APPOINTMENT} WHERE a.id = $1`, [id]);
  if (result.rows.length === 0) throw notFound('Appointment not found');
  const row = result.rows[0];
  if (req.user!.role === 'customer' && row.customer_id !== req.user!.id) throw notFound('Appointment not found');
  res.json({ data: row });
});

/** Book an appointment (customers book themselves; staff can book for anyone or add a walk-in). */
appointmentsRouter.post('/appointments', requireAuth, validate({ body: bookingSchema }), async (req, res) => {
  const body = req.body as z.infer<typeof bookingSchema>;
  const isStaff = req.user!.role !== 'customer';
  const customerId = isStaff && body.customerId ? body.customerId : req.user!.id;
  if (!isStaff && body.customerId && body.customerId !== req.user!.id) {
    throw forbidden('Customers can only book for themselves');
  }

  const appointment = await withTransaction(async (t) => {
    if (body.walkIn) {
      if (!isStaff) throw forbidden('Only staff can add walk-ins');
      if (body.slotDate !== todayUtcString()) throw badRequest('Walk-ins are only accepted for today');
      parseTimeMinutes(body.slotTime);
    } else {
      assertBookableSlot(body.slotDate, body.slotTime);
    }

    const customer = await t.query<{ is_active: boolean; role: string }>(
      'SELECT is_active, role FROM users WHERE id = $1',
      [customerId]
    );
    if (customer.rows.length === 0) throw notFound('Customer not found');
    if (!customer.rows[0].is_active) throw conflict('This customer account is inactive');

    await ensureCapacity(t, body.serviceId, body.slotDate, body.slotTime);

    try {
      const inserted = await t.query(
        `INSERT INTO appointments (service_id, customer_id, booked_by, slot_date, slot_time, status, is_walk_in, notes, checked_in_at, checked_in_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [
          body.serviceId,
          customerId,
          req.user!.id,
          body.slotDate,
          body.slotTime,
          body.walkIn ? 'checked_in' : 'scheduled',
          body.walkIn,
          body.notes,
          body.walkIn ? new Date() : null,
          body.walkIn ? req.user!.id : null
        ]
      );
      return inserted.rows[0] as { id: string };
    } catch (error) {
      mapPostgresError(error);
    }
  });

  const created = await query(`${SELECT_APPOINTMENT} WHERE a.id = $1`, [appointment.id]);
  res.status(201).json({ data: created.rows[0] });
});

/** Lifecycle actions: cancel · reschedule · check_in · no_show (queue "next" lives in the queue module). */
appointmentsRouter.patch(
  '/appointments/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }), body: patchSchema }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const body = req.body as z.infer<typeof patchSchema>;
    const isStaff = req.user!.role !== 'customer';

    const updated = await withTransaction(async (t) => {
      const found = await t.query<{
        id: string;
        customer_id: string;
        service_id: string;
        status: string;
        slot_date: string;
        slot_time: string;
        checked_in_at: Date | null;
      }>(
        'SELECT id, customer_id, service_id, status, slot_date, slot_time, checked_in_at FROM appointments WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (found.rows.length === 0) throw notFound('Appointment not found');
      const appt = found.rows[0];
      const isOwn = appt.customer_id === req.user!.id;
      if (!isStaff && !isOwn) throw notFound('Appointment not found');

      const today = todayUtcString();

      if (body.action === 'cancel') {
        if (appt.status !== 'scheduled') throw conflict(`Cannot cancel an appointment that is ${appt.status}`);
        if (!isStaff) {
          if (!isOwn) throw notFound('Appointment not found');
          if (appt.slot_date < today) throw conflict('Past appointments cannot be cancelled');
        }
        const result = await t.query(
          `UPDATE appointments SET status = 'cancelled', cancelled_at = now(), cancel_reason = $1, updated_at = now()
            WHERE id = $2 RETURNING id`,
          [body.reason, id]
        );
        return result.rows[0];
      }

      if (body.action === 'reschedule') {
        if (appt.status !== 'scheduled') throw conflict(`Cannot reschedule an appointment that is ${appt.status}`);
        if (!isStaff && !isOwn) throw notFound('Appointment not found');
        assertBookableSlot(body.slotDate!, body.slotTime!);
        await ensureCapacity(t, appt.service_id, body.slotDate!, body.slotTime!);
        try {
          const result = await t.query(
            `UPDATE appointments SET slot_date = $1, slot_time = $2, updated_at = now() WHERE id = $3 RETURNING id`,
            [body.slotDate, body.slotTime, id]
          );
          return result.rows[0];
        } catch (error) {
          mapPostgresError(error);
        }
      }

      if (!isStaff) throw forbidden('Only staff can perform this action');

      if (body.action === 'check_in') {
        if (appt.status !== 'scheduled') throw conflict(`Cannot check in an appointment that is ${appt.status}`);
        if (appt.slot_date > today) throw conflict('Cannot check in before the appointment date');
        const result = await t.query(
          `UPDATE appointments SET status = 'checked_in', checked_in_at = COALESCE(checked_in_at, now()),
                  checked_in_by = COALESCE(checked_in_by, $2), updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, req.user!.id]
        );
        return result.rows[0];
      }

      // no_show
      if (!['scheduled', 'checked_in'].includes(appt.status)) {
        throw conflict(`Cannot mark a ${appt.status} appointment as a no-show`);
      }
      const result = await t.query(
        `UPDATE appointments SET status = 'no_show', updated_at = now() WHERE id = $1 RETURNING id`,
        [id]
      );
      return result.rows[0];
    });

    const row = await query(`${SELECT_APPOINTMENT} WHERE a.id = $1`, [updated.id]);
    res.json({ data: row.rows[0] });
  }
);

/** Availability grid for the booking form. */
appointmentsRouter.get(
  '/slots',
  requireAuth,
  validate({ query: z.object({ date: z.string(), serviceId: uuid }) }),
  async (req, res) => {
    const { date, serviceId } = req.query as { date: string; serviceId: string };
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (date < today) throw badRequest('Cannot query slots in the past');

    const service = await query<{ capacity_per_slot: number; active: boolean; duration_minutes: number }>(
      'SELECT capacity_per_slot, active, duration_minutes FROM services WHERE id = $1',
      [serviceId]
    );
    if (service.rows.length === 0) throw notFound('Service not found');

    const booked = await query<{ slot_time: string; count: number }>(
      `SELECT slot_time, count(*)::int AS count FROM appointments
        WHERE service_id = $1 AND slot_date = $2 AND status IN ('scheduled','checked_in','in_progress')
        GROUP BY slot_time`,
      [serviceId, date]
    );
    const bookedMap = new Map(booked.rows.map((r) => [r.slot_time.slice(0, 5), r.count]));
    const capacity = service.rows[0].capacity_per_slot;
    const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();

    const slots: { time: string; booked: number; capacity: number; available: boolean }[] = [];
    for (let m = 9 * 60; m < 17 * 60; m += 15) {
      const time = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const used = bookedMap.get(time) ?? 0;
      const isPast = date === today && m <= nowMinutes;
      slots.push({ time, booked: used, capacity, available: !isPast && service.rows[0].active && used < capacity });
    }
    res.json({ data: slots });
  }
);
