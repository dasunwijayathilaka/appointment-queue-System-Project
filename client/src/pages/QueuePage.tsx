import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorBanner, LoadingBlock, StatCard, EmptyState, SuccessBanner, Badge, Modal, Field } from '../components/ui';
import { QueueState, Service, Customer } from '../types';

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s waiting`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m waiting`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m waiting`;
}

export default function QueuePage() {
  const [state, setState] = useState<QueueState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const date = new Date().toISOString().slice(0, 10);

  const load = useCallback(() => {
    api
      .get<QueueState>(`/api/queue?date=${date}`)
      .then(setState)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [date]);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 15000); // front-desk auto refresh
    return () => window.clearInterval(timer);
  }, [load]);

  const callNext = async () => {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const result = await api.post<{ completed: string | null; started: string | null }>('/api/queue/next');
      if (result.started) setSuccess('Called the next customer.');
      else if (result.completed) setSuccess('Finished the current customer — no one else is waiting.');
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const noShow = async (id: string, name: string) => {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api.post(`/api/queue/${id}/no-show`);
      setSuccess(`${name} marked as a no-show.`);
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const checkIn = async (id: string, name: string) => {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await api.post(`/api/queue/${id}/check-in`);
      setSuccess(`${name} checked in and added to the queue.`);
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingBlock label="Loading queue" />;

  const waitingCount = state?.waiting.length ?? 0;
  const waitEstimate = waitingCount * 15;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Live queue</h1>
          <p className="subtitle">
            {date} · FIFO by check-in time · auto-refreshes every 15 seconds.
          </p>
        </div>
        <div className="row-actions">
          <button className="btn btn-ghost" onClick={() => setWalkInOpen(true)}>
            Add walk-in
          </button>
          <button className="btn btn-primary" onClick={() => void callNext()} disabled={busy}>
            {busy ? 'Working…' : 'Call next customer'}
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="stats-grid" style={{ marginBottom: 18 }}>
        <StatCard label="Now serving" value={state?.current ? state.current.customer_name : '—'} tone="success" hint={state?.current?.service_name} />
        <StatCard label="Waiting" value={waitingCount} tone={waitingCount > 0 ? 'warning' : 'default'} hint={waitingCount > 0 ? `~${waitEstimate} min total wait` : 'queue is clear'} />
        <StatCard label="Booked today" value={state?.scheduled.length ?? 0} tone="info" hint="not yet arrived" />
        <StatCard
          label="Finished"
          value={(state?.served ?? []).filter((s) => s.status === 'completed').reduce((sum, s) => sum + s.count, 0)}
          tone="success"
          hint="completed"
        />
        <StatCard
          label="No-shows"
          value={(state?.served ?? []).filter((s) => s.status === 'no_show').reduce((sum, s) => sum + s.count, 0)}
          tone="danger"
          hint="missed"
        />
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-head">
            <h2>Waiting line</h2>
            <Badge kind={waitingCount > 0 ? 'warning' : 'success'}>{waitingCount} waiting</Badge>
          </div>
          {!state || state.waiting.length === 0 ? (
            <EmptyState title="No one is waiting" hint="Checked-in customers appear here in arrival order." />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Customer</th>
                    <th>Service</th>
                    <th>Waiting</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {state.waiting.map((w, index) => (
                    <tr key={w.id}>
                      <td className="mono">{index + 1}</td>
                      <td className="cell-title">
                        {w.customer_name}
                        <div className="cell-sub">{w.is_walk_in ? 'walk-in' : `slot ${w.slot_time.slice(0, 5)}`}</div>
                      </td>
                      <td>{w.service_name}</td>
                      <td className="mono">{timeAgo(w.checked_in_at)}</td>
                      <td>
                        <div className="row-actions">
                          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void noShow(w.id, w.customer_name)}>
                            No-show
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>Booked, not arrived</h2>
          </div>
          {!state || state.scheduled.length === 0 ? (
            <p className="muted">All of today's customers have arrived or been handled.</p>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Slot</th>
                    <th>Customer</th>
                    <th>Service</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {state.scheduled.map((s) => (
                    <tr key={s.id}>
                      <td className="mono">{s.slot_time.slice(0, 5)}</td>
                      <td className="cell-title">{s.customer_name}</td>
                      <td>{s.service_name}</td>
                      <td>
                        <div className="row-actions">
                          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void checkIn(s.id, s.customer_name)}>
                            Check in
                          </button>
                          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void noShow(s.id, s.customer_name)}>
                            No-show
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {walkInOpen && (
        <WalkInModal
          onClose={() => setWalkInOpen(false)}
          onAdded={(message) => {
            setSuccess(message);
            setWalkInOpen(false);
            load();
          }}
        />
      )}
    </>
  );
}

function WalkInModal({ onClose, onAdded }: { onClose: () => void; onAdded: (message: string) => void }) {
  const [services, setServices] = useState<Service[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [serviceId, setServiceId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Service[]>('/api/services').then((all) => {
      const active = all.filter((s) => s.active);
      setServices(active);
      if (active[0]) setServiceId(active[0].id);
    }).catch(() => undefined);
    api.get<Customer[]>('/api/customers').then((all) => setCustomers(all.filter((c) => c.isActive))).catch(() => undefined);
  }, []);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload: Record<string, unknown> = { serviceId, walkIn: true, slotDate: new Date().toISOString().slice(0, 10), slotTime: new Date().toTimeString().slice(0, 5), notes: notes.trim() };
      if (customerId) payload.customerId = customerId;
      await api.post('/api/appointments', payload);
      onAdded('Walk-in added to the queue.');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Add walk-in" onClose={onClose}>
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <form onSubmit={onSubmit} noValidate>
        <div className="form-grid">
          <Field label="Customer" htmlFor="wi-customer" required hint="Walk-ins need an account">
            <select id="wi-customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
              <option value="">Choose a customer…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName} ({c.email})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Service" htmlFor="wi-service" required>
            <select id="wi-service" value={serviceId} onChange={(e) => setServiceId(e.target.value)} required>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Notes" htmlFor="wi-notes">
          <textarea id="wi-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !customerId || !serviceId}>
            {busy ? 'Adding…' : 'Add to queue'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
