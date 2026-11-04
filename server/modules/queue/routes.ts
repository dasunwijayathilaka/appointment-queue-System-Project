import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool';
import { conflict, notFound } from '../../lib/errors';
import { validate } from '../../lib/validate';
import { requireAuth, requireRole } from '../../middleware/auth';

const uuid = z.string().uuid('Invalid id');

export const queueRouter = Router();

/**
 * Live queue for one date (defaults to today).
 * - waiting: checked-in customers in FIFO arrival order
 * - scheduled: booked but not yet arrived (front desk view)
 * - current: the appointment being served right now
 */
queueRouter.get(
  '/queue',
  requireAuth,
  requireRole('admin', 'staff'),
  validate({ query: z.object({ date: z.string().optional() }) }),
  async (req, res) => {
    const date = (req.query.date as string | undefined) ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: { message: 'date must be YYYY-MM-DD', code: 'validation_error' } });
      return;
    }

    const [waiting, scheduled, current, served] = await Promise.all([
      query(
        `SELECT a.id, a.slot_time, a.is_walk_in, a.checked_in_at, a.notes,
                s.name AS service_name, c.display_name AS customer_name, c.email AS customer_email
           FROM appointments a
           JOIN services s ON s.id = a.service_id
           JOIN users c ON c.id = a.customer_id
          WHERE a.slot_date = $1 AND a.status = 'checked_in'
          ORDER BY a.checked_in_at ASC, a.id ASC`,
        [date]
      ),
      query(
        `SELECT a.id, a.slot_time, a.is_walk_in,
                s.name AS service_name, c.display_name AS customer_name
           FROM appointments a
           JOIN services s ON s.id = a.service_id
           JOIN users c ON c.id = a.customer_id
          WHERE a.slot_date = $1 AND a.status = 'scheduled'
          ORDER BY a.slot_time ASC, a.created_at ASC`,
        [date]
      ),
      query(
        `SELECT a.id, a.slot_time, a.started_at, a.notes,
                s.name AS service_name, c.display_name AS customer_name, c.email AS customer_email
           FROM appointments a
           JOIN services s ON s.id = a.service_id
           JOIN users c ON c.id = a.customer_id
          WHERE a.slot_date = $1 AND a.status = 'in_progress'
          ORDER BY a.started_at ASC LIMIT 1`,
        [date]
      ),
      query(
        `SELECT status, count(*)::int AS count FROM appointments
          WHERE slot_date = $1 AND status IN ('completed','no_show','cancelled')
          GROUP BY status`,
        [date]
      )
    ]);

    res.json({
      data: {
        date,
        current: current.rows[0] ?? null,
        waiting: waiting.rows,
        scheduled: scheduled.rows,
        served: served.rows
      }
    });
  }
);

/**
 * Call the next customer: finishes whoever is in progress (if anyone) and moves
 * the longest-waiting checked-in appointment into `in_progress`.
 * Runs in a transaction so two simultaneous "next" clicks cannot double-serve.
 */
queueRouter.post('/queue/next', requireRole('admin', 'staff'), async (_req, res) => {
  const outcome = await withTransaction(async (t) => {
    // Serialise "call next" across concurrent requests: without this, two
    // parallel clicks could both leave an appointment in_progress.
    await t.query("SELECT pg_advisory_xact_lock(hashtext('queue_next'))");
    const finished = await t.query<{ id: string }>(
      `UPDATE appointments SET status = 'completed', completed_at = now(), updated_at = now()
        WHERE status = 'in_progress' AND slot_date = CURRENT_DATE RETURNING id`
    );

    const next = await t.query<{ id: string }>(
      `UPDATE appointments SET status = 'in_progress', started_at = now(), updated_at = now()
        WHERE id = (
          SELECT id FROM appointments
           WHERE slot_date = CURRENT_DATE AND status = 'checked_in'
           ORDER BY checked_in_at ASC, id ASC
           LIMIT 1
           FOR UPDATE
        )
        RETURNING id`
    );
    if (next.rows.length === 0 && finished.rows.length === 0) {
      throw conflict('The queue is empty — no one is waiting');
    }
    return {
      completedId: finished.rows[0]?.id ?? null,
      startedId: next.rows[0]?.id ?? null
    };
  });

  const current = await query<{ id: string }>(
    `SELECT id FROM appointments WHERE slot_date = CURRENT_DATE AND status = 'in_progress' ORDER BY started_at ASC LIMIT 1`
  );
  res.json({
    data: {
      completed: outcome.completedId,
      started: outcome.startedId,
      currentId: current.rows[0]?.id ?? null
    }
  });
});

/** Mark a scheduled/waiting appointment as missed (staff action). */
queueRouter.post(
  '/queue/:id/no-show',
  requireRole('admin', 'staff'),
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const updated = await query(
      `UPDATE appointments SET status = 'no_show', updated_at = now()
        WHERE id = $1 AND status IN ('scheduled','checked_in') RETURNING id`,
      [id]
    );
    if (updated.rows.length === 0) {
      const exists = await query('SELECT 1 FROM appointments WHERE id = $1', [id]);
      if (exists.rows.length === 0) throw notFound('Appointment not found');
      throw conflict('Only scheduled or waiting appointments can be marked as a no-show');
    }
    res.json({ data: { id, status: 'no_show' } });
  }
);

/** Front desk shortcut: check a customer in directly from the queue screen. */
queueRouter.post(
  '/queue/:id/check-in',
  requireRole('admin', 'staff'),
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const updated = await query(
      `UPDATE appointments SET status = 'checked_in', checked_in_at = COALESCE(checked_in_at, now()),
              checked_in_by = COALESCE(checked_in_by, $2), updated_at = now()
        WHERE id = $1 AND status = 'scheduled' AND slot_date <= CURRENT_DATE RETURNING id`,
      [id, req.user!.id]
    );
    if (updated.rows.length === 0) {
      const exists = await query('SELECT 1 FROM appointments WHERE id = $1', [id]);
      if (exists.rows.length === 0) throw notFound('Appointment not found');
      throw conflict('This appointment cannot be checked in (wrong status or date)');
    }
    res.json({ data: { id, status: 'checked_in' } });
  }
);
