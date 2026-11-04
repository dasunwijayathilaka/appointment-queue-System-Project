-- Appointment & Queue Management — initial schema

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  display_name  text NOT NULL,
  role          text NOT NULL DEFAULT 'customer' CHECK (role IN ('admin','staff','customer')),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_format CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  CONSTRAINT users_name_len CHECK (char_length(display_name) BETWEEN 2 AND 120),
  CONSTRAINT users_password_hash_len CHECK (char_length(password_hash) >= 60)
);
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);


CREATE TABLE services (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL UNIQUE CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  description     text NOT NULL DEFAULT '',
  duration_minutes int NOT NULL DEFAULT 30 CHECK (duration_minutes BETWEEN 5 AND 480),
  capacity_per_slot int NOT NULL DEFAULT 1 CHECK (capacity_per_slot BETWEEN 1 AND 50),
  active          boolean NOT NULL DEFAULT true,
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE appointments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id   uuid NOT NULL REFERENCES services(id),
  customer_id  uuid NOT NULL REFERENCES users(id),
  booked_by    uuid NOT NULL REFERENCES users(id),
  slot_date    date NOT NULL,
  slot_time    time NOT NULL,
  status       text NOT NULL DEFAULT 'scheduled'
               CHECK (status IN ('scheduled','checked_in','in_progress','completed','cancelled','no_show')),
  is_walk_in   boolean NOT NULL DEFAULT false,
  notes        text NOT NULL DEFAULT '',
  checked_in_at timestamptz,
  started_at   timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Fast capacity lookups per service/day/time.
CREATE INDEX appointments_slot_idx ON appointments (service_id, slot_date, slot_time)
  WHERE status IN ('scheduled','checked_in','in_progress');
CREATE INDEX appointments_customer_idx ON appointments (customer_id, slot_date);
CREATE INDEX appointments_queue_idx ON appointments (slot_date, status, checked_in_at);

-- One customer cannot hold two live bookings at the same date+time
-- (capped by capacity otherwise; this blocks the degenerate self-overlap).
CREATE UNIQUE INDEX appointments_customer_slot_uq
  ON appointments (customer_id, slot_date, slot_time)
  WHERE status IN ('scheduled','checked_in','in_progress');
