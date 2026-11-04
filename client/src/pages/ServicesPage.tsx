import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { ConfirmDialog, EmptyState, ErrorBanner, Field, LoadingBlock, Modal, SuccessBanner, Badge } from '../components/ui';
import { Service } from '../types';

export default function ServicesPage() {
  const { user } = useAuth();
  const isAdmin = user!.role === 'admin';
  const [rows, setRows] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [editing, setEditing] = useState<Service | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Service | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api
      .get<Service[]>(`/api/services${isAdmin ? '?all=1' : ''}`)
      .then(setRows)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [isAdmin]);

  useEffect(() => {
    load();
  }, [load]);

  const onDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.delete(`/api/services/${deleting.id}`);
      setSuccess(`Service "${deleting.name}" removed.`);
      setDeleting(null);
      load();
    } catch (err) {
      setError(errorMessage(err));
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Services</h1>
          <p className="subtitle">
            What can be booked, how long it takes, and how many customers fit per time slot.
          </p>
        </div>
        {isAdmin && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setEditing(null);
              setCreating(true);
            }}
          >
            New service
          </button>
        )}
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={success} onDismiss={() => setSuccess('')} />

      <div className="card">
        {loading ? (
          <LoadingBlock label="Loading services" />
        ) : rows.length === 0 ? (
          <EmptyState title="No services yet" hint={isAdmin ? 'Create the first bookable service.' : 'Ask an admin to add services.'} />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Duration</th>
                  <th>Capacity / slot</th>
                  <th>Upcoming</th>
                  <th>Status</th>
                  {isAdmin && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td className="cell-title">
                      {s.name}
                      {s.description && <div className="cell-sub">{s.description}</div>}
                    </td>
                    <td className="mono">{s.duration_minutes} min</td>
                    <td className="mono">{s.capacity_per_slot}</td>
                    <td className="mono">{s.upcoming_count ?? 0}</td>
                    <td>
                      <Badge kind={s.active ? 'success' : 'muted'}>{s.active ? 'active' : 'inactive'}</Badge>
                    </td>
                    {isAdmin && (
                      <td>
                        <div className="row-actions">
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setEditing(s);
                              setCreating(true);
                            }}
                          >
                            Edit
                          </button>
                          <button className="btn btn-danger btn-sm" onClick={() => setDeleting(s)}>
                            Delete
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {(creating || editing) && (
        <ServiceModal
          service={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={(message) => {
            setSuccess(message);
            setCreating(false);
            setEditing(null);
            load();
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete service?"
          message={
            <>
              Remove <strong>{deleting.name}</strong>? Services with live appointments are deactivated instead so
              history stays intact.
            </>
          }
          confirmLabel="Delete"
          busy={busy}
          onConfirm={() => void onDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </>
  );
}

function ServiceModal({
  service,
  onClose,
  onSaved
}: {
  service: Service | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(service?.name ?? '');
  const [description, setDescription] = useState(service?.description ?? '');
  const [duration, setDuration] = useState(String(service?.duration_minutes ?? 30));
  const [capacity, setCapacity] = useState(String(service?.capacity_per_slot ?? 1));
  const [active, setActive] = useState(service?.active ?? true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload = {
      name: name.trim(),
      description: description.trim(),
      durationMinutes: Number(duration),
      capacityPerSlot: Number(capacity),
      active
    };
    try {
      if (service) {
        await api.patch(`/api/services/${service.id}`, payload);
        onSaved('Service updated.');
      } else {
        await api.post('/api/services', payload);
        onSaved('Service created.');
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={service ? `Edit ${service.name}` : 'New service'} onClose={onClose}>
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <form onSubmit={onSubmit} noValidate>
        <div className="form-grid">
          <Field label="Name" htmlFor="svc-name" required>
            <input id="svc-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
          </Field>
          <Field label="Duration (minutes)" htmlFor="svc-duration" required hint="5–480">
            <input id="svc-duration" type="number" min={5} max={480} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} />
          </Field>
          <Field label="Capacity per slot" htmlFor="svc-capacity" required hint="Customers per 15-min slot">
            <input id="svc-capacity" type="number" min={1} max={50} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
          </Field>
          <Field label="Status" htmlFor="svc-active">
            <select id="svc-active" value={active ? 'active' : 'inactive'} onChange={(e) => setActive(e.target.value === 'active')}>
              <option value="active">Active (bookable)</option>
              <option value="inactive">Inactive</option>
            </select>
          </Field>
        </div>
        <Field label="Description" htmlFor="svc-desc">
          <textarea id="svc-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : service ? 'Save changes' : 'Create service'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
