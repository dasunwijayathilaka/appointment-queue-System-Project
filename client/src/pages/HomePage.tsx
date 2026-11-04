import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { ErrorBanner, LoadingBlock, StatCard, Badge, EmptyState } from '../components/ui';
import { DashboardData } from '../types';

export function statusBadge(status: string) {
  switch (status) {
    case 'scheduled':
      return <Badge kind="info">scheduled</Badge>;
    case 'checked_in':
      return <Badge kind="warning">waiting</Badge>;
    case 'in_progress':
      return <Badge kind="success">in progress</Badge>;
    case 'completed':
      return <Badge kind="muted">completed</Badge>;
    case 'no_show':
      return <Badge kind="danger">no-show</Badge>;
    case 'cancelled':
      return <Badge kind="muted">cancelled</Badge>;
    default:
      return <Badge kind="muted">{status}</Badge>;
  }
}

export default function HomePage() {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const isStaff = user!.role !== 'customer';

  useEffect(() => {
    api
      .get<DashboardData>('/api/dashboard')
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <LoadingBlock label="Loading dashboard" />;
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <ErrorBanner message="No dashboard data" />;

  const t = data.totals;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{isStaff ? 'Front desk overview' : `Welcome, ${user!.displayName}`}</h1>
          <p className="subtitle">
            {isStaff
              ? "Today's schedule, queue depth and outcomes at a glance."
              : 'Book, reschedule and track your appointments.'}
          </p>
        </div>
        <Link className="btn btn-primary" to="/appointments">
          {isStaff ? 'Manage appointments' : 'Book an appointment'}
        </Link>
      </div>

      <div className="stats-grid" style={{ marginBottom: 18 }}>
        {isStaff ? (
          <>
            <StatCard label="Today's appointments" value={t.today_total} hint="all statuses" />
            <StatCard label="Waiting" value={t.waiting} tone={t.waiting > 0 ? 'warning' : 'success'} hint="checked in, not called" />
            <StatCard label="In progress" value={t.in_progress} tone="info" hint="being served now" />
            <StatCard label="Completed" value={t.completed} tone="success" hint="finished today" />
            <StatCard label="No-shows" value={t.no_show} tone={t.no_show > 0 ? 'danger' : 'default'} hint="missed today" />
          </>
        ) : (
          <>
            <StatCard label="Upcoming appointments" value={t.upcoming} tone="info" hint="scheduled & future" />
            <StatCard label="In progress" value={t.in_progress} tone="success" hint="being seen now" />
            <StatCard label="Waiting" value={t.waiting} tone={t.waiting > 0 ? 'warning' : 'default'} hint="checked in today" />
            <StatCard label="Completed" value={t.completed} hint="finished today" />
          </>
        )}
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-head">
            <h2>Next up</h2>
            <Link className="btn btn-ghost btn-sm" to="/appointments">
              View all
            </Link>
          </div>
          {data.nextUp.length === 0 ? (
            <EmptyState
              title={isStaff ? 'No upcoming appointments' : 'You have no upcoming appointments'}
              hint={isStaff ? 'New bookings will appear here.' : 'Pick a service and grab a slot.'}
              action={
                <Link className="btn btn-primary" to="/appointments">
                  {isStaff ? 'Open schedule' : 'Book now'}
                </Link>
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Customer</th>
                    <th>Service</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.nextUp.map((row) => (
                    <tr key={row.id}>
                      <td className="mono">
                        {row.slot_date} {row.slot_time.slice(0, 5)}
                      </td>
                      <td className="cell-title">
                        {isStaff ? row.customer_name : row.service_name}
                        {row.is_walk_in && <div className="cell-sub">walk-in</div>}
                      </td>
                      <td>{isStaff ? row.service_name : row.slot_date}</td>
                      <td>{statusBadge(row.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>{isStaff ? 'Today by service' : 'Recent activity'}</h2>
          </div>
          {isStaff ? (
            data.byService.length === 0 ? (
              <p className="muted">No appointments today yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Service</th>
                      <th>Appointments today</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byService.map((row) => (
                      <tr key={row.name}>
                        <td>{row.name}</td>
                        <td className="mono">{row.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : data.recent.length === 0 ? (
            <p className="muted">No activity yet today.</p>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Service</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((row) => (
                    <tr key={row.id}>
                      <td>
                        {row.slot_date} {row.slot_time.slice(0, 5)}
                      </td>
                      <td>{row.service_name}</td>
                      <td>{statusBadge(row.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
