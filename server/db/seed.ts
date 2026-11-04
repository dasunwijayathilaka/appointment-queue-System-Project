import { pool, query } from './pool';
import { hashPassword } from '../lib/password';

const PASSWORD = process.env.STAFF_PASSWORD ?? process.env.ADMIN_PASSWORD ?? 'LocalDemo!2026';

async function ensureUser(email: string, displayName: string, role: string): Promise<string> {
  const existing = await query<{ id: string }>('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
  if (existing.rows.length > 0) return existing.rows[0].id;
  const hash = await hashPassword(PASSWORD);
  const inserted = await query<{ id: string }>(
    'INSERT INTO users (email, password_hash, display_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [email.toLowerCase(), hash, displayName, role]
  );
  return inserted.rows[0].id;
}

async function ensureService(name: string, description: string, duration: number, capacity: number, adminId: string): Promise<string> {
  const existing = await query<{ id: string }>('SELECT id FROM services WHERE lower(name) = lower($1)', [name]);
  if (existing.rows.length > 0) return existing.rows[0].id;
  const inserted = await query<{ id: string }>(
    'INSERT INTO services (name, description, duration_minutes, capacity_per_slot, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [name, description, duration, capacity, adminId]
  );
  return inserted.rows[0].id;
}

function dayOffset(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function ensureAppointment(
  serviceId: string,
  customerId: string,
  adminId: string,
  slotDate: string,
  slotTime: string,
  status: string,
  walkIn = false
): Promise<void> {
  const existing = await query(
    'SELECT 1 FROM appointments WHERE service_id = $1 AND customer_id = $2 AND slot_date = $3 AND slot_time = $4',
    [serviceId, customerId, slotDate, slotTime]
  );
  if (existing.rows.length > 0) return;
  await query(
    `INSERT INTO appointments (service_id, customer_id, booked_by, slot_date, slot_time, status, is_walk_in, checked_in_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      serviceId,
      customerId,
      adminId,
      slotDate,
      slotTime,
      status,
      walkIn,
      status === 'checked_in' || walkIn ? new Date() : null
    ]
  );
}

async function main(): Promise<void> {
  const admin = await ensureUser('admin@queue.local', 'Avery Admin', 'admin');
  const staff1 = await ensureUser('desk1@queue.local', 'Dana Desk', 'staff');
  const staff2 = await ensureUser('desk2@queue.local', 'Dev Desk', 'staff');
  const c1 = await ensureUser('customer1@queue.local', 'Casey Customer', 'customer');
  const c2 = await ensureUser('customer2@queue.local', 'Chris Customer', 'customer');
  const c3 = await ensureUser('customer3@queue.local', 'Robin Resident', 'customer');
  void staff1;
  void staff2;

  const consult = await ensureService('General Consultation', 'Standard appointment with a practitioner', 30, 2, admin);
  const dental = await ensureService('Dental Check-up', 'Routine dental examination and cleaning', 45, 1, admin);
  const lab = await ensureService('Lab Work', 'Blood draw and sample collection', 15, 3, admin);
  const physio = await ensureService('Physiotherapy', 'Session with a physiotherapist', 60, 1, admin);

  const today = dayOffset(0);
  const tomorrow = dayOffset(1);

  await ensureAppointment(consult, c1, admin, today, '09:00', 'completed');
  await ensureAppointment(consult, c2, admin, today, '09:30', 'in_progress');
  await ensureAppointment(lab, c3, admin, today, '10:00', 'checked_in');
  await ensureAppointment(consult, c3, admin, today, '10:30', 'scheduled');
  await ensureAppointment(dental, c1, admin, today, '11:00', 'scheduled');
  await ensureAppointment(physio, c2, admin, tomorrow, '09:00', 'scheduled');
  await ensureAppointment(lab, c1, admin, tomorrow, '14:00', 'scheduled');

  console.log('Seeded users (password=' + PASSWORD + '):');
  console.log('  admin@queue.local    role=admin');
  console.log('  desk1@queue.local    role=staff');
  console.log('  customer1@queue.local role=customer');
  console.log('Seeded 4 services and 7 appointments (today + tomorrow).');
}

main()
  .then(async () => {
    await pool.end();
  })
  .catch(async (error) => {
    console.error(error);
    await pool.end();
    process.exit(1);
  });
