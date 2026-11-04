-- Attribution: record which staff member checked a customer in.
ALTER TABLE appointments ADD COLUMN checked_in_by uuid REFERENCES users(id);
CREATE INDEX appointments_checked_in_by_idx ON appointments (checked_in_by) WHERE checked_in_by IS NOT NULL;
