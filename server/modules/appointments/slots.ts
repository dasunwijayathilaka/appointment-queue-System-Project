import type { PoolClient } from 'pg';
import { badRequest, conflict, notFound } from '../../lib/errors';

/** Business hours: 09:00–17:00 on a 15-minute booking grid. */
export const OPEN_MINUTES = 9 * 60;
export const CLOSE_MINUTES = 17 * 60;
export const GRID_MINUTES = 15;

export function parseDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw badRequest('slotDate must be YYYY-MM-DD');
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw badRequest('Invalid slotDate');
  return d;
}

export function parseTimeMinutes(value: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) throw badRequest('slotTime must be HH:MM');
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  if (Number(m[1]) > 23 || Number(m[2]) > 59 || minutes >= 24 * 60) throw badRequest('Invalid slotTime');
  return minutes;
}

export function todayUtcString(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Validates date/time rules that apply to every booking or reschedule. */
export function assertBookableSlot(slotDate: string, slotTime: string, now = new Date()): void {
  const minutes = parseTimeMinutes(slotTime);
  if (minutes < OPEN_MINUTES || minutes >= CLOSE_MINUTES) {
    throw badRequest('slotTime is outside business hours (09:00–17:00)');
  }
  if (minutes % GRID_MINUTES !== 0) throw badRequest('slotTime must be on the 15-minute grid');

  const today = now.toISOString().slice(0, 10);
  if (slotDate < today) throw badRequest('Cannot book a slot in the past');
  if (slotDate === today) {
    const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    if (minutes <= nowMinutes) throw badRequest('Today\'s slot must be in the future');
  }
}

/**
 * Serialises capacity checks for one (service, date, time) slot.
 * The advisory lock is transaction-scoped, so concurrent bookings for the last
 * open seat queue up here instead of racing past the count.
 */
export async function ensureCapacity(
  t: PoolClient,
  serviceId: string,
  slotDate: string,
  slotTime: string
): Promise<void> {
  await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${serviceId}|${slotDate}|${slotTime}`]);

  const service = await t.query<{ active: boolean; capacity_per_slot: number; name: string }>(
    'SELECT active, capacity_per_slot, name FROM services WHERE id = $1',
    [serviceId]
  );
  if (service.rows.length === 0) throw notFound('Service not found');
  if (!service.rows[0].active) throw conflict('This service is not accepting bookings');

  const booked = await t.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM appointments
      WHERE service_id = $1 AND slot_date = $2 AND slot_time = $3
        AND status IN ('scheduled','checked_in','in_progress')`,
    [serviceId, slotDate, slotTime]
  );
  const capacity = service.rows[0].capacity_per_slot;
  if (booked.rows[0].count >= capacity) {
    throw conflict('That slot is full', { capacity, booked: booked.rows[0].count, service: service.rows[0].name });
  }
}

/** Maps PostgreSQL error codes onto domain conflicts (23505 = customer overlap / name clash). */
export function mapPostgresError(error: unknown): never {
  const code = (error as { code?: string }).code;
  if (code === '23505') {
    const table = (error as { table?: string }).table;
    if (table === 'appointments') {
      throw conflict('You already have a live appointment at that date and time');
    }
    throw conflict('A record with that value already exists');
  }
  throw error;
}
