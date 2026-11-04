import { config } from '../config';
import { runMigrations } from '../db/migrate';
import { pool } from '../db/pool';

/**
 * Project 04 - Appointment Queue Management System
 *
 * Destructive test database setup.
 *
 * IMPORTANT:
 * Only the dedicated local test database may be reset.
 * Never use a development or production database here.
 */

const EXPECTED_DEV_DATABASE = 'appointment_queue';
const EXPECTED_TEST_DATABASE = 'appointment_queue_test';

const EXPECTED_DEV_ROLE = 'appointment04_dev';
const EXPECTED_TEST_ROLE = 'appointment04_test';

function parseDatabaseUrl(value: string | undefined): URL {
  if (!value) {
    throw new Error(
      'SAFETY BLOCK: Missing database connection URL.'
    );
  }

  const url = new URL(value);

  if (
    url.protocol !== 'postgres:' &&
    url.protocol !== 'postgresql:'
  ) {
    throw new Error(
      'SAFETY BLOCK: Expected a PostgreSQL connection URL.'
    );
  }

  if (!url.hostname || !url.username || !url.pathname) {
    throw new Error(
      'SAFETY BLOCK: Incomplete PostgreSQL connection URL.'
    );
  }

  return url;
}

function getDatabaseName(url: URL): string {
  return decodeURIComponent(
    url.pathname.replace(/^\/+/, '')
  );
}

function getRoleName(url: URL): string {
  return decodeURIComponent(url.username);
}

function isLocalHost(hostname: string): boolean {
  return [
    'localhost',
    '127.0.0.1',
    '[::1]'
  ].includes(hostname.toLowerCase());
}

/**
 * Validate all configuration before opening
 * any database connection.
 */
function verifyConfiguration(): void {
  const testMode =
    process.env.NODE_ENV === 'test' ||
    process.env.VITEST === 'true';

  if (!testMode || !config.isTest) {
    throw new Error(
      'SAFETY BLOCK: Schema reset requires test mode.'
    );
  }

  const devUrl = parseDatabaseUrl(
    process.env.DATABASE_URL
  );

  const testUrl = parseDatabaseUrl(
    process.env.TEST_DATABASE_URL
  );

  if (
    getDatabaseName(devUrl) !== EXPECTED_DEV_DATABASE ||
    getDatabaseName(testUrl) !== EXPECTED_TEST_DATABASE
  ) {
    throw new Error(
      'SAFETY BLOCK: Unexpected database names.'
    );
  }

  if (
    getRoleName(devUrl) !== EXPECTED_DEV_ROLE ||
    getRoleName(testUrl) !== EXPECTED_TEST_ROLE
  ) {
    throw new Error(
      'SAFETY BLOCK: Unexpected database roles.'
    );
  }

  if (
    !isLocalHost(devUrl.hostname) ||
    !isLocalHost(testUrl.hostname)
  ) {
    throw new Error(
      'SAFETY BLOCK: Local PostgreSQL connections required.'
    );
  }

  if (
    devUrl.hostname.toLowerCase() !==
    testUrl.hostname.toLowerCase()
  ) {
    throw new Error(
      'SAFETY BLOCK: Database server hosts differ.'
    );
  }

  if (devUrl.port !== testUrl.port) {
    throw new Error(
      'SAFETY BLOCK: PostgreSQL ports differ.'
    );
  }

  if (
    getDatabaseName(devUrl) === getDatabaseName(testUrl) ||
    getRoleName(devUrl) === getRoleName(testUrl)
  ) {
    throw new Error(
      'SAFETY BLOCK: Development and test databases must be isolated.'
    );
  }

  if (config.databaseUrl !== process.env.TEST_DATABASE_URL) {
    throw new Error(
      'SAFETY BLOCK: Application is not targeting TEST_DATABASE_URL.'
    );
  }
}

/**
 * Reset ONLY the verified test database.
 */
export default async function globalSetup(): Promise<void> {
  verifyConfiguration();

  try {
    const client = await pool.connect();

    try {
      const identity = await client.query<{
        database_name: string;
        role_name: string;
        is_superuser: boolean;
        can_create_db: boolean;
        can_create_role: boolean;
      }>(
        `SELECT
           current_database() AS database_name,
           current_user AS role_name,
           r.rolsuper AS is_superuser,
           r.rolcreatedb AS can_create_db,
           r.rolcreaterole AS can_create_role
         FROM pg_roles r
         WHERE r.rolname = current_user`
      );

      const actual = identity.rows[0];

      if (
        !actual ||
        actual.database_name !== EXPECTED_TEST_DATABASE ||
        actual.role_name !== EXPECTED_TEST_ROLE
      ) {
        throw new Error(
          'SAFETY BLOCK: Connected database identity mismatch.'
        );
      }

      if (
        actual.is_superuser ||
        actual.can_create_db ||
        actual.can_create_role
      ) {
        throw new Error(
          'SAFETY BLOCK: Test role has excessive privileges.'
        );
      }

      console.log(
        '[test setup] Database identity verified.'
      );

      console.log(
        '[test setup] Resetting isolated test schema.'
      );

      await client.query('DROP SCHEMA public CASCADE');
      await client.query('CREATE SCHEMA public');

    } finally {
      client.release();
    }

    await runMigrations();

    console.log(
      '[test setup] Test migrations completed.'
    );

  } finally {
    await pool.end();
  }
}