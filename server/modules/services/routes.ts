import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { validate } from '../../lib/validate';
import { requireAuth, requireRole } from '../../middleware/auth';

const uuid = z.string().uuid('Invalid id');

const serviceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(''),
  durationMinutes: z.number().int().min(5).max(480).default(30),
  capacityPerSlot: z.number().int().min(1).max(50).default(1),
  active: z.boolean().default(true)
});

const servicePatchSchema = serviceSchema
  .extend({
    description: serviceSchema.shape.description.removeDefault(),
    durationMinutes: serviceSchema.shape.durationMinutes.removeDefault(),
    capacityPerSlot: serviceSchema.shape.capacityPerSlot.removeDefault(),
    active: serviceSchema.shape.active.removeDefault()
  })
  .partial()
  .refine(
    (v) => Object.keys(v).length > 0,
    { message: 'No fields to update' }
  );

export const servicesRouter = Router();

/** Any authenticated role can read the service catalogue (booking form + staff). */
servicesRouter.get('/services', requireAuth, validate({ query: z.object({ all: z.enum(['0', '1']).optional() }) }), async (req, res) => {
  const includeInactive = req.query.all === '1' && req.user!.role === 'admin';
  const result = await query(
    `SELECT s.id, s.name, s.description, s.duration_minutes, s.capacity_per_slot, s.active,
            s.created_at,
            (SELECT count(*)::int FROM appointments a
              WHERE a.service_id = s.id AND a.slot_date >= CURRENT_DATE
                AND a.status IN ('scheduled','checked_in','in_progress')) AS upcoming_count
       FROM services s
      ${includeInactive ? '' : 'WHERE s.active = true'}
      ORDER BY lower(s.name)`
  );
  res.json({ data: result.rows });
});

servicesRouter.post(
  '/services',
  requireRole('admin'),
  validate({ body: serviceSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof serviceSchema>;
    try {
      const result = await query(
        `INSERT INTO services (name, description, duration_minutes, capacity_per_slot, active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [body.name, body.description, body.durationMinutes, body.capacityPerSlot, body.active, req.user!.id]
      );
      res.status(201).json({ data: result.rows[0] });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw conflict('A service with that name already exists');
      throw error;
    }
  }
);

servicesRouter.patch(
  '/services/:id',
  requireRole('admin'),
  validate({
    params: z.object({ id: uuid }),
    body: servicePatchSchema
  }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const body = req.body as Partial<z.infer<typeof serviceSchema>>;
    const map: Record<string, string> = {
      name: 'name',
      description: 'description',
      durationMinutes: 'duration_minutes',
      capacityPerSlot: 'capacity_per_slot',
      active: 'active'
    };
    const set: string[] = [];
    const params: unknown[] = [];
    for (const [key, column] of Object.entries(map)) {
      const value = (body as Record<string, unknown>)[key];
      if (value !== undefined) {
        params.push(value);
        set.push(`${column} = $${params.length}`);
      }
    }
    if (set.length === 0) throw badRequest('No fields to update');
    params.push(id);
    try {
      const result = await query(
        `UPDATE services SET ${set.join(', ')}, updated_at = now() WHERE id = $${params.length} RETURNING *`,
        params
      );
      if (result.rows.length === 0) throw notFound('Service not found');
      res.json({ data: result.rows[0] });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw conflict('A service with that name already exists');
      throw error;
    }
  }
);

/**
 * Services with live bookings are deactivated rather than deleted so history
 * stays intact (same policy as project 3's products-with-history).
 */
servicesRouter.delete('/services/:id', requireRole('admin'), validate({ params: z.object({ id: uuid }) }), async (req, res) => {
  const { id } = req.params as { id: string };
  const live = await query<{ count: number }>(
    `SELECT count(*)::int AS count FROM appointments
      WHERE service_id = $1 AND status IN ('scheduled','checked_in','in_progress')`,
    [id]
  );
  if (live.rows[0].count > 0) {
    throw conflict('Service still has live appointments', { liveAppointments: live.rows[0].count });
  }
  const deleted = await query('DELETE FROM services WHERE id = $1 RETURNING id', [id]);
  if (deleted.rows.length > 0) {
    res.json({ data: { id, deleted: true } });
    return;
  }
  const deactivated = await query('UPDATE services SET active = false, updated_at = now() WHERE id = $1 RETURNING id', [id]);
  if (deactivated.rows.length === 0) throw notFound('Service not found');
  res.json({ data: { id, deleted: false, deactivated: true } });
});
