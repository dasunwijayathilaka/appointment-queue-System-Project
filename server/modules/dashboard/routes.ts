import { Router } from 'express';
import { query } from '../../db/pool';
import { requireAuth } from '../../middleware/auth';

export const dashboardRouter = Router();

dashboardRouter.get('/dashboard', requireAuth, async (req, res) => {
  const isCustomer = req.user!.role === 'customer';
  const userId = req.user!.id;

  const [statusCounts, byService, nextUp, recent] = await Promise.all([
    query<{ status: string; count: number }>(
      `SELECT status, count(*)::int AS count FROM appointments
        WHERE slot_date = CURRENT_DATE ${isCustomer ? 'AND customer_id = $1' : ''}
        GROUP BY status`,
      isCustomer ? [userId] : []
    ),
    isCustomer
      ? query<{ name: string; count: number }>(
          `SELECT s.name, count(*)::int AS count
             FROM appointments a JOIN services s ON s.id = a.service_id
            WHERE a.customer_id = $1 AND a.slot_date >= CURRENT_DATE
              AND a.status IN ('scheduled','checked_in','in_progress')
            GROUP BY s.name ORDER BY count DESC LIMIT 6`,
          [userId]
        )
      : query<{ name: string; count: number }>(
          `SELECT s.name, count(*)::int AS count
             FROM appointments a JOIN services s ON s.id = a.service_id
            WHERE a.slot_date = CURRENT_DATE
            GROUP BY s.name ORDER BY count DESC LIMIT 6`
        ),
    query(
      `SELECT a.id, a.slot_date::text AS slot_date, a.slot_time::text AS slot_time, a.status, a.is_walk_in,
              s.name AS service_name, c.display_name AS customer_name
         FROM appointments a
         JOIN services s ON s.id = a.service_id
         JOIN users c ON c.id = a.customer_id
        WHERE a.slot_date >= CURRENT_DATE
          AND a.status IN ('scheduled','checked_in','in_progress')
          ${isCustomer ? 'AND a.customer_id = $1' : ''}
        ORDER BY a.slot_date ASC, a.slot_time ASC, a.created_at ASC
        LIMIT 6`,
      isCustomer ? [userId] : []
    ),
    query(
      `SELECT a.id, a.status, a.updated_at, a.slot_date::text AS slot_date, a.slot_time::text AS slot_time,
              s.name AS service_name, c.display_name AS customer_name
         FROM appointments a
         JOIN services s ON s.id = a.service_id
         JOIN users c ON c.id = a.customer_id
        WHERE a.slot_date = CURRENT_DATE ${isCustomer ? 'AND a.customer_id = $1' : ''}
        ORDER BY a.updated_at DESC
        LIMIT 8`,
      isCustomer ? [userId] : []
    )
  ]);

  const counts: Record<string, number> = {
    scheduled: 0,
    checked_in: 0,
    in_progress: 0,
    completed: 0,
    no_show: 0,
    cancelled: 0
  };
  let todayTotal = 0;
  for (const row of statusCounts.rows) {
    counts[row.status] = row.count;
    todayTotal += row.count;
  }

  res.json({
    data: {
      role: req.user!.role,
      totals: {
        today_total: todayTotal,
        waiting: counts.checked_in,
        in_progress: counts.in_progress,
        completed: counts.completed,
        no_show: counts.no_show,
        cancelled: counts.cancelled,
        upcoming: counts.scheduled
      },
      byService: byService.rows,
      nextUp: nextUp.rows,
      recent: recent.rows
    }
  });
});
