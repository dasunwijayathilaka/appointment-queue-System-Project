import request from 'supertest';
import { createApp } from '../app';
import { query } from '../db/pool';
import { hashPassword } from '../lib/password';
import type { Role } from '../modules/auth/types';

export const app = createApp();

let counter = 0;
export function nextId(prefix = 'x'): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  role: Role;
  displayName: string;
}

export async function createUser(role: Role, label = 'user'): Promise<TestUser> {
  const email = `${label}-${nextId()}@queue.test.local`;
  const password = 'TestPass!2345';
  const displayName = `${label}-${counter}`;
  const hash = await hashPassword(password);
  const result = await query<{ id: string }>(
    'INSERT INTO users (email, password_hash, display_name, role) VALUES ($1,$2,$3,$4) RETURNING id',
    [email, hash, displayName, role]
  );
  return { id: result.rows[0].id, email, password, role, displayName };
}

export async function login(user: TestUser): Promise<string> {
  const res = await request(app)
    .post('/api/auth/login')
    .set('X-Requested-With', 'XMLHttpRequest')
    .send({ email: user.email, password: user.password });
  if (res.status !== 201) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
  return cookies.map((c) => c.split(';')[0]).join('; ');
}

export async function createSession(role: Role, label = 'user') {
  const user = await createUser(role, label);
  const cookie = await login(user);
  return { user, cookie };
}

/** Authenticated request helper (also satisfies the CSRF custom-header rule). */
export function req(cookie?: string) {
  const builder = request(app);
  const make = (method: 'get' | 'post' | 'patch' | 'put' | 'delete') => (path: string) => {
    const test = builder[method](path);
    if (cookie) test.set('Cookie', cookie);
    test.set('X-Requested-With', 'XMLHttpRequest');
    return test;
  };
  return { get: make('get'), post: make('post'), patch: make('patch'), put: make('put'), delete: make('delete') };
}

let adminSessionPromise: Promise<{ user: TestUser; cookie: string }> | null = null;
export function adminSession() {
  if (!adminSessionPromise) adminSessionPromise = createSession('admin', 'setup');
  return adminSessionPromise;
}

export async function createService(options: { capacity?: number; duration?: number; name?: string; active?: boolean } = {}) {
  const { cookie } = await adminSession();
  const res = await req(cookie).post('/api/services').send({
    name: options.name ?? `Service ${nextId('S')}`,
    description: 'Synthetic test service',
    durationMinutes: options.duration ?? 30,
    capacityPerSlot: options.capacity ?? 1,
    active: options.active ?? true
  });
  if (res.status !== 201) throw new Error(`createService failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; name: string; capacity_per_slot: number };
}

export function dayOffset(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Books through the public API and returns the appointment row. */
export async function book(
  cookie: string,
  options: { serviceId: string; slotDate?: string; slotTime?: string; customerId?: string; walkIn?: boolean; notes?: string }
) {
  return req(cookie).post('/api/appointments').send({
    serviceId: options.serviceId,
    slotDate: options.slotDate ?? dayOffset(2),
    slotTime: options.slotTime ?? '10:00',
    ...(options.customerId ? { customerId: options.customerId } : {}),
    ...(options.walkIn ? { walkIn: true } : {}),
    ...(options.notes ? { notes: options.notes } : {})
  });
}
