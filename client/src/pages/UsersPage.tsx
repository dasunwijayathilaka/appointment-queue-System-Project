import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  Badge,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  SuccessBanner,
} from "../components/ui";
import { SafeUser } from "../types";

export default function UsersPage() {
  const { user } = useAuth();
  const isAdmin = user!.role === "admin";

  const [rows, setRows] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);

    api
      .get<SafeUser[]>("/api/auth/users")
      .then(setRows)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const patch = async (
    id: string,
    body: Record<string, unknown>,
    message: string,
  ) => {
    setBusyId(id);
    setError("");
    setSuccess("");

    try {
      await api.patch(`/api/auth/users/${id}`, body);
      setSuccess(message);
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="card empty-state">
        <h2>Admins only</h2>
        <p>User management is restricted to administrators.</p>
      </div>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <p className="subtitle">
            Accounts and roles: admin, front-desk staff, customers.
          </p>
        </div>

        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          New user
        </button>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError("")} />

      <SuccessBanner message={success} onDismiss={() => setSuccess("")} />

      <div className="card">
        {loading ? (
          <LoadingBlock label="Loading users" />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>

              <tbody>
                {rows.map((u) => {
                  const isSelf = u.id === user!.id;
                  const busy = busyId === u.id;

                  return (
                    <tr key={u.id}>
                      <td className="cell-title">
                        {u.displayName}{" "}
                        {isSelf && <span className="cell-sub">(you)</span>}
                      </td>

                      <td>{u.email}</td>

                      <td>
                        <select
                          aria-label={`Role for ${u.displayName}`}
                          value={u.role}
                          disabled={busy || isSelf}
                          onChange={(e) =>
                            void patch(
                              u.id,
                              { role: e.target.value },
                              `Role updated for ${u.displayName}.`,
                            )
                          }
                        >
                          <option value="customer">customer</option>

                          <option value="staff">staff</option>

                          <option value="admin">admin</option>
                        </select>
                      </td>

                      <td>
                        <Badge
                          kind={u.isActive === false ? "muted" : "success"}
                        >
                          {u.isActive === false ? "inactive" : "active"}
                        </Badge>
                      </td>

                      <td>
                        <div className="row-actions">
                          <button
                            className="btn btn-ghost btn-sm"
                            disabled={busy || isSelf}
                            onClick={() =>
                              void patch(
                                u.id,
                                {
                                  isActive: u.isActive === false,
                                },
                                `${u.displayName} is now ${
                                  u.isActive === false ? "active" : "inactive"
                                }.`,
                              )
                            }
                          >
                            {u.isActive === false ? "Activate" : "Deactivate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {creating && (
        <UserModal
          onClose={() => setCreating(false)}
          onSaved={(message) => {
            setSuccess(message);
            setCreating(false);
            load();
          }}
        />
      )}
    </>
  );
}

function UserModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("staff");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();

    setBusy(true);
    setError("");

    try {
      await api.post("/api/auth/users", {
        email: email.trim(),
        displayName: displayName.trim(),
        role,
        password,
      });

      onSaved("User created.");
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="New user" onClose={onClose}>
      <ErrorBanner message={error} onDismiss={() => setError("")} />

      <form onSubmit={onSubmit} noValidate>
        <div className="form-grid">
          <Field label="Name" htmlFor="u-name" required>
            <input
              id="u-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
              maxLength={120}
            />
          </Field>

          <Field label="Email" htmlFor="u-email" required>
            <input
              id="u-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </Field>

          <Field label="Role" htmlFor="u-role" required>
            <select
              id="u-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              <option value="customer">customer — book appointments</option>

              <option value="staff">staff — front desk &amp; queue</option>

              <option value="admin">admin — full access</option>
            </select>
          </Field>

          <Field
            label="Temporary password"
            htmlFor="u-pass"
            required
            hint="At least 8 characters"
          >
            <input
              id="u-pass"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
            />
          </Field>
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>

          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Creating…" : "Create user"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
