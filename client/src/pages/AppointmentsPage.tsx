import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage, PageMeta } from '../api';
import { useAuth } from '../auth';
import { ConfirmDialog, EmptyState, ErrorBanner, Field, LoadingBlock, Modal, Pagination, SuccessBanner } from '../components/ui';
import { statusBadge } from './HomePage';
import { Appointment, Customer, Service, SlotAvailability } from '../types';

const EMPTY_META: PageMeta = { page: 1, pageSize: 20, total: 0, totalPages: 1 };

export default function AppointmentsPage() {
  const { user } = useAuth();
  const isStaff = user!.role !== 'customer';

  const [rows, setRows] = useState<Appointment[]>([]);
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [booking, setBooking] = useState(false);
  const [cancelling, setCancelling] = useState<Appointment | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [status, setStatus] = useState('');
  const [date, setDate] = useState('');
  // Front-desk default: everyone's schedule. Customers are always scoped to
  // their own appointments server-side regardless of this value.
  const [scope, setScope] = useState<'mine' | 'all'>(isStaff ? 'all' : 'mine');
  const [page, setPage] = useState(1);

  const load = useCallback(() => {
    setLoading(true);
    const query = new URLSearchParams({ page: String(page), pageSize: '20' });
    if (status) query.set('status', status);
    if (date) query.set('date', date);
    if (isStaff) query.set('scope', scope);
    api
      .list<Appointment>(`/api/appointments?${query.toString()}`)
      .then((res) => {
        setRows(res.data);
        setMeta(res.meta);
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [page, status, date, scope, isStaff]);

  useEffect(() => {
    load();
  }, [load]);

  const action = async (appt: Appointment, body: Record<string, unknown>, message: string) => {
    setBusyId(appt.id);
    setError('');
    setSuccess('');
    try {
      await api.patch(`/api/appointments/${appt.id}`, body);
      setSuccess(message);
      setCancelling(null);
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{isStaff ? 'Appointments' : 'My appointments'}</h1>
          <p className="subtitle">
            {meta.total} appointment{meta.total === 1 ? '' : 's'} in view · server-enforced capacity and time rules.
          </p>
        </div>
        <div className="row-actions">
          {isStaff && (
            <select aria-label="Scope" value={scope} onChange={(e) => { setScope(e.target.value as 'mine' | 'all'); setPage(1); }}>
              <option value="all">Everyone</option>
              <option value="mine">Booked for me</option>
            </select>
          )}
          <button className="btn btn-primary" onClick={() => setBooking(true)}>
            Book appointment
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="card">
        <div className="filters">
          <div className="field">
            <label htmlFor="f-date">Date</label>
            <input id="f-date" type="date" value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} />
          </div>
          <div className="field">
            <label htmlFor="f-status">Status</label>
            <select id="f-status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">Any status</option>
              <option value="scheduled">Scheduled</option>
              <option value="checked_in">Waiting</option>
              <option value="in_progress">In progress</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
              <option value="no_show">No-show</option>
            </select>
          </div>
          {(date || status || (isStaff && scope === 'mine')) && (
            <div className="field">
              <label>Reset</label>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setDate('');
                  setStatus('');
                  setScope('all');
                  setPage(1);
                }}
              >
                Clear filters
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <LoadingBlock label="Loading appointments" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No appointments here"
            hint={isStaff ? 'Adjust the filters or book a new appointment.' : 'Nothing booked yet — pick a service and a slot.'}
            action={
              <button className="btn btn-primary" onClick={() => setBooking(true)}>
                Book appointment
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Service</th>
                  {isStaff && <th>Customer</th>}
                  <th>Status</th>
                  <th>Notes</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const canCancel = a.status === 'scheduled' && (isStaff || a.customer_id === user!.id);
                  const canCheckIn = isStaff && a.status === 'scheduled';
                  return (
                    <tr key={a.id}>
                      <td className="mono">
                        {a.slot_date}
                        <div className="cell-sub mono">{a.slot_time.slice(0, 5)}</div>
                      </td>
                      <td className="cell-title">
                        {a.service_name}
                        <div className="cell-sub">{a.duration_minutes} min</div>
                      </td>
                      {isStaff && (
                        <td>
                          {a.customer_name}
                          <div className="cell-sub">{a.customer_email}</div>
                        </td>
                      )}
                      <td>
                        {statusBadge(a.status)}
                        {a.is_walk_in && <div className="cell-sub">walk-in</div>}
                      </td>
                      <td>{a.notes || '—'}</td>
                      <td>
                        <div className="row-actions">
                          {canCheckIn && (
                            <button
                              className="btn btn-ghost btn-sm"
                              disabled={busyId === a.id}
                              onClick={() => void action(a, { action: 'check_in' }, `${a.customer_name} checked in — they joined the queue.`)}
                            >
                              Check in
                            </button>
                          )}
                          {canCancel && (
                            <button className="btn btn-danger btn-sm" onClick={() => setCancelling(a)}>
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <Pagination meta={meta} onChange={setPage} />
      </div>

      {booking && (
        <BookingModal
          onClose={() => setBooking(false)}
          onBooked={(message) => {
            setSuccess(message);
            setBooking(false);
            load();
          }}
        />
      )}

      {cancelling && (
        <ConfirmDialog
          title="Cancel appointment?"
          message={
            <>
              Cancel <strong>{cancelling.service_name}</strong> for {cancelling.customer_name} on {cancelling.slot_date}{' '}
              at {cancelling.slot_time.slice(0, 5)}? The slot becomes available again.
            </>
          }
          confirmLabel="Cancel appointment"
          busy={busyId === cancelling.id}
          onConfirm={() => void action(cancelling, { action: 'cancel', reason: 'Cancelled via app' }, 'Appointment cancelled — the slot is free again.')}
          onCancel={() => setCancelling(null)}
        />
      )}
    </>
  );
}

function BookingModal({ onClose, onBooked }: { onClose: () => void; onBooked: (message: string) => void }) {
  const { user } = useAuth();
  const isStaff = user!.role !== 'customer';
  const [services, setServices] = useState<Service[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [serviceId, setServiceId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [slots, setSlots] = useState<SlotAvailability[]>([]);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Service[]>('/api/services').then((all) => {
      const active = all.filter((s) => s.active);
      setServices(active);
      if (active[0]) setServiceId(active[0].id);
    }).catch(() => setServices([]));
    if (isStaff) {
      api.get<Customer[]>('/api/customers').then(setCustomers).catch(() => setCustomers([]));
    }
  }, [isStaff]);

  useEffect(() => {
    setSlots([]);
    setTime('');
    if (!serviceId || !date) return;
    api
      .get<SlotAvailability[]>(`/api/slots?date=${date}&serviceId=${serviceId}`)
      .then(setSlots)
      .catch(() => setSlots([]));
  }, [serviceId, date]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload: Record<string, unknown> = { serviceId, slotDate: date, slotTime: time, notes: notes.trim() };
      if (isStaff && customerId) payload.customerId = customerId;
      await api.post('/api/appointments', payload);
      onBooked(`Appointment booked for ${date} at ${time}.`);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Book an appointment" onClose={onClose} wide>
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <form onSubmit={onSubmit} noValidate>
        <div className="form-grid">
          <Field label="Service" htmlFor="bk-service" required>
            <select id="bk-service" value={serviceId} onChange={(e) => setServiceId(e.target.value)} required>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.duration_minutes} min · {s.capacity_per_slot}/slot)
                </option>
              ))}
            </select>
          </Field>
          {isStaff && (
            <Field label="Customer" htmlFor="bk-customer" required hint="Leave empty to book for yourself">
              <select id="bk-customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Myself</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName} ({c.email})
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Date" htmlFor="bk-date" required hint="Business days, today or later">
            <input id="bk-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required min={new Date().toISOString().slice(0, 10)} />
          </Field>
          <Field label="Time" htmlFor="bk-time" required hint="15-minute grid, 09:00–17:00">
            <select id="bk-time" value={time} onChange={(e) => setTime(e.target.value)} required disabled={!date}>
              <option value="">{date ? 'Choose a slot…' : 'Pick a date first'}</option>
              {slots.map((s) => (
                <option key={s.time} value={s.time} disabled={!s.available}>
                  {s.time} — {s.available ? `${s.capacity - s.booked} of ${s.capacity} free` : 'full'}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Notes" htmlFor="bk-notes">
          <textarea id="bk-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !time}>
            {busy ? 'Booking…' : 'Book appointment'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
