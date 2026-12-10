
"use client";
import "./admin.css";

import { useCallback, useEffect, useState } from "react";

const API_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"
).replace(/\/$/, "");

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(
      data.message || `Request failed with status ${response.status}`
    );
    error.status = response.status;
    throw error;
  }

  return data;
}

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatIncome(value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  const amount = Number(value);

  if (!Number.isFinite(amount)) return String(value);

  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

export default function AdminPage() {
  const [authenticated, setAuthenticated] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [username, setUsername] = useState("admin");

  const [loginUsername, setLoginUsername] = useState("admin");
  const [password, setPassword] = useState("");

  const [applications, setApplications] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [analyticsError, setAnalyticsError] = useState("");
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });

  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const loadAnalytics = useCallback(async () => {
    setAnalyticsError("");

    try {
      const data = await apiRequest("/api/admin/analytics");
      setAnalytics(data.analytics || null);
    } catch (err) {
      if (err.status === 401) {
        setAuthenticated(false);
        setApplications([]);
        setAnalytics(null);
      } else {
        setAnalyticsError(
          err.message || "Analytics are temporarily unavailable."
        );
      }
    }
  }, []);

  const loadApplications = useCallback(async (page = 1) => {
    setLoading(true);
    setError("");

    try {
      const data = await apiRequest(
        `/api/admin/applications?page=${page}&limit=20`
      );

      setApplications(data.applications || []);
      setPagination(
        data.pagination || {
          page,
          limit: 20,
          total: 0,
          totalPages: 1,
        }
      );
    } catch (err) {
      if (err.status === 401) {
        setAuthenticated(false);
        setApplications([]);
        setAnalytics(null);
        setError("Your administrator session has expired. Please log in again.");
      } else {
        setError(err.message || "Unable to load applications.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const checkSession = useCallback(async () => {
    setCheckingSession(true);

    try {
      const data = await apiRequest("/api/admin/me");

      setAuthenticated(true);
      setUsername(data.username || "admin");
      await Promise.all([loadApplications(1), loadAnalytics()]);
    } catch {
      setAuthenticated(false);
      setApplications([]);
      setAnalytics(null);
    } finally {
      setCheckingSession(false);
    }
  }, [loadApplications, loadAnalytics]);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  async function handleLogin(event) {
    event.preventDefault();

    setSubmitting(true);
    setError("");
    setSuccess("");

    try {
      const data = await apiRequest("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({
          username: loginUsername.trim(),
          password,
        }),
      });

      setAuthenticated(true);
      setUsername(data.username || loginUsername.trim());
      setPassword("");
      setSuccess("Administrator login successful.");

      await Promise.all([loadApplications(1), loadAnalytics()]);
    } catch (err) {
      setError(err.message || "Login failed. Please check your credentials.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    setSubmitting(true);
    setError("");
    setSuccess("");

    try {
      await apiRequest("/api/admin/logout", {
        method: "POST",
      });

      setAuthenticated(false);
      setApplications([]);
      setAnalytics(null);
      setPassword("");
      setSuccess("You have been securely logged out.");
    } catch (err) {
      setError(err.message || "Unable to complete logout.");
    } finally {
      setSubmitting(false);
    }
  }

  async function changePage(nextPage) {
    if (
      nextPage < 1 ||
      nextPage > pagination.totalPages ||
      loading
    ) {
      return;
    }

    await loadApplications(nextPage);
  }

  if (checkingSession) {
    return (
      <main className="admin-page">
        <div className="admin-loading">
          <div className="admin-spinner" />
          <p>Verifying administrator session...</p>
        </div>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="admin-page">
        <section className="admin-login-card">
          <div className="admin-brand">
            <div className="admin-brand-icon">A</div>
            <div>
              <h1>AuraGen</h1>
              <p>Administration Console</p>
            </div>
          </div>

          <div className="admin-login-heading">
            <span className="admin-eyebrow">SECURE ACCESS</span>
            <h2>Administrator Login</h2>
            <p>
              Sign in to securely manage submitted applications.
            </p>
          </div>

          {error && (
            <div className="admin-alert admin-alert-error" role="alert">
              {error}
            </div>
          )}

          {success && (
            <div className="admin-alert admin-alert-success" role="status">
              {success}
            </div>
          )}

          <form onSubmit={handleLogin} className="admin-login-form">
            <label htmlFor="admin-username">Username</label>
            <input
              id="admin-username"
              type="text"
              autoComplete="username"
              value={loginUsername}
              onChange={(event) => setLoginUsername(event.target.value)}
              required
            />

            <label htmlFor="admin-password">Password</label>
            <input
              id="admin-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />

            <button
              type="submit"
              className="admin-primary-button"
              disabled={submitting}
            >
              {submitting ? "Signing in..." : "Sign in securely"}
            </button>
          </form>

          <p className="admin-security-note">
            <span aria-hidden="true">🔒</span> Protected administrator access
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="admin-page">
      <header className="admin-header">
        <div className="admin-brand">
          <div className="admin-brand-icon">A</div>
          <div>
            <h1>AuraGen</h1>
            <p>Administration Console</p>
          </div>
        </div>

        <div className="admin-header-actions">
          <span className="admin-user-label">
            Signed in as <strong>{username}</strong>
          </span>
          <button
            type="button"
            className="admin-logout-button"
            onClick={handleLogout}
            disabled={submitting}
          >
            {submitting ? "Please wait..." : "Log out"}
          </button>
        </div>
      </header>

      <section className="admin-content">
        <div className="admin-page-heading">
          <div>
            <span className="admin-eyebrow">MANAGEMENT</span>
            <h2>Application Overview</h2>
            <p>Review and manage submitted applicant records.</p>
          </div>

          <button
            type="button"
            className="admin-refresh-button"
            onClick={() =>
              Promise.all([
                loadApplications(pagination.page),
                loadAnalytics(),
              ])
            }
            disabled={loading}
          >
            {loading ? "Refreshing..." : "↻ Refresh"}
          </button>
        </div>

        {error && (
          <div className="admin-alert admin-alert-error" role="alert">
            {error}
          </div>
        )}

        {success && (
          <div className="admin-alert admin-alert-success" role="status">
            {success}
          </div>
        )}

        <section className="admin-stats">
          <article className="admin-stat-card">
            <span>Total Applications</span>
            <strong>
              {analytics?.overview?.totalApplications ?? pagination.total}
            </strong>
            <small>Records in the database</small>
          </article>

          <article className="admin-stat-card">
            <span>Telemetry Sessions</span>
            <strong>{analytics?.overview?.totalTelemetrySessions ?? 0}</strong>
            <small>
              {analytics?.overview?.totalTelemetryEvents ?? 0} interaction
              events
            </small>
          </article>

          <article className="admin-stat-card">
            <span>Adaptation Events</span>
            <strong>{analytics?.overview?.totalAdaptationEvents ?? 0}</strong>
            <small>
              {analytics?.adaptations?.automatic ?? 0} auto ·{" "}
              {analytics?.adaptations?.manual ?? 0} manual
            </small>
          </article>

          <article className="admin-stat-card">
            <span>Average Friction Score</span>
            <strong>
              {analytics?.overview?.averageFrictionScore ?? 0}
              <small style={{ display: "inline", fontSize: "16px" }}>
                /100
              </small>
            </strong>
            <small>Across recorded sessions</small>
          </article>

          <article className="admin-stat-card">
            <span>Peak Friction Score</span>
            <strong>
              {analytics?.overview?.peakFrictionScore ?? 0}
              <small style={{ display: "inline", fontSize: "16px" }}>
                /100
              </small>
            </strong>
            <small>
              Avg peak {analytics?.overview?.averagePeakFrictionScore ?? 0}/100
            </small>
          </article>

          <article className="admin-stat-card">
            <span>Adaptation Success</span>
            <strong>
              {analytics?.overview?.totalAdaptationEvents > 0
                ? `${Math.round(
                    ((analytics?.adaptations?.successful ?? 0) /
                      analytics.overview.totalAdaptationEvents) *
                      100
                  )}%`
                : "—"}
            </strong>
            <small>
              {analytics?.adaptations?.successful ?? 0} generated ·{" "}
              {analytics?.adaptations?.failed ?? 0} failed
            </small>
          </article>
        </section>

        {analyticsError && (
          <div className="admin-alert admin-alert-error" role="alert">
            {analyticsError}
          </div>
        )}

        <section className="admin-analytics-grid">
          <article className="admin-analytics-card">
            <h3>Adaptation Breakdown</h3>
            <p>Mode, outcome, and AI provider distribution</p>

            <div className="admin-metric-bars">
              {(() => {
                const total = Math.max(
                  1,
                  analytics?.overview?.totalAdaptationEvents ?? 0
                );
                const auto = analytics?.adaptations?.automatic ?? 0;
                const manual = analytics?.adaptations?.manual ?? 0;
                const ok = analytics?.adaptations?.successful ?? 0;
                const fail = analytics?.adaptations?.failed ?? 0;
                const providers = analytics?.adaptations?.providers || [];

                return (
                  <>
                    <div className="admin-bar-row">
                      <div className="admin-bar-label">
                        <span>Automatic adaptations</span>
                        <strong>{auto}</strong>
                      </div>
                      <div className="admin-bar-track">
                        <div
                          className="admin-bar-fill"
                          style={{ width: `${Math.round((auto / total) * 100)}%` }}
                        />
                      </div>
                    </div>

                    <div className="admin-bar-row">
                      <div className="admin-bar-label">
                        <span>Manual adaptations</span>
                        <strong>{manual}</strong>
                      </div>
                      <div className="admin-bar-track">
                        <div
                          className="admin-bar-fill"
                          style={{
                            width: `${Math.round((manual / total) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>

                    <div className="admin-bar-row">
                      <div className="admin-bar-label">
                        <span>Successful generations</span>
                        <strong>{ok}</strong>
                      </div>
                      <div className="admin-bar-track">
                        <div
                          className="admin-bar-fill success"
                          style={{ width: `${Math.round((ok / total) * 100)}%` }}
                        />
                      </div>
                    </div>

                    <div className="admin-bar-row">
                      <div className="admin-bar-label">
                        <span>Failed generations</span>
                        <strong>{fail}</strong>
                      </div>
                      <div className="admin-bar-track">
                        <div
                          className="admin-bar-fill danger"
                          style={{
                            width: `${Math.round((fail / total) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>

                    {providers.map((item) => (
                      <div className="admin-bar-row" key={item.provider}>
                        <div className="admin-bar-label">
                          <span>Provider: {item.provider}</span>
                          <strong>{item.count}</strong>
                        </div>
                        <div className="admin-bar-track">
                          <div
                            className="admin-bar-fill"
                            style={{
                              width: `${Math.round(
                                (item.count / total) * 100
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </>
                );
              })()}
            </div>
          </article>

          <article className="admin-analytics-card">
            <h3>Session &amp; Friction Trend</h3>
            <p>Daily telemetry sessions across recent active days</p>

            {(analytics?.trends?.sessions || []).length === 0 ? (
              <p style={{ marginTop: "28px" }}>
                No historical telemetry sessions recorded yet.
              </p>
            ) : (
              <>
                <div
                  className="admin-trend-chart"
                  role="img"
                  aria-label="Bar chart of daily telemetry sessions"
                >
                  {(() => {
                    const days = analytics.trends.sessions;
                    const maxSessions = Math.max(
                      1,
                      ...days.map((d) => d.sessions)
                    );

                    return days.map((day) => (
                      <div
                        className="admin-trend-bar-wrap"
                        key={day.date}
                        title={`${day.date}: ${day.sessions} session(s), avg ${day.averageScore}/100, peak ${day.peakScore}/100`}
                      >
                        <div
                          className="admin-trend-bar"
                          style={{
                            height: `${Math.max(
                              8,
                              Math.round((day.sessions / maxSessions) * 100)
                            )}%`,
                          }}
                        />
                      </div>
                    ));
                  })()}
                </div>

                <div className="admin-trend-caption">
                  <span>{analytics.trends.sessions[0]?.date}</span>
                  <span>
                    {
                      analytics.trends.sessions[
                        analytics.trends.sessions.length - 1
                      ]?.date
                    }
                  </span>
                </div>
              </>
            )}
          </article>
        </section>

        <section
          className="admin-table-card"
          style={{ marginBottom: "28px" }}
        >
          <div className="admin-table-heading">
            <div>
              <h3>Recent Adaptation Activity</h3>
              <p>Latest anonymized adaptive UI events</p>
            </div>
            <span className="admin-record-count">
              {(analytics?.recentActivity || []).length} recent
            </span>
          </div>

          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Provider</th>
                  <th>Status</th>
                  <th>Friction Score</th>
                  <th>Severity</th>
                  <th>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {(analytics?.recentActivity || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="admin-empty-cell">
                      No adaptation events recorded yet.
                    </td>
                  </tr>
                ) : (
                  analytics.recentActivity.map((event) => (
                    <tr key={event.eventId || event.createdAt}>
                      <td>
                        <span className="admin-status admin-badge-neutral">
                          {event.adaptationType}
                        </span>
                      </td>
                      <td>{event.provider}</td>
                      <td>
                        <span
                          className={
                            event.status === "failed"
                              ? "admin-status admin-badge-failed"
                              : "admin-status"
                          }
                        >
                          {event.status}
                        </span>
                      </td>
                      <td>{event.score}/100</td>
                      <td>{event.severity}</td>
                      <td>{formatDate(event.createdAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <p className="admin-analytics-note">
          Note: Interaction friction scores are explainable rule-based
          heuristics, not clinically validated cognitive-load measurements.
        </p>

        <section className="admin-table-card">
          <div className="admin-table-heading">
            <div>
              <h3>Submitted Applications</h3>
              <p>Authenticated administrator records</p>
            </div>
            <span className="admin-record-count">
              {pagination.total} records
            </span>
          </div>

          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Application ID</th>
                  <th>Applicant</th>
                  <th>Email</th>
                  <th>Employment</th>
                  <th>Annual Income</th>
                  <th>Submitted</th>
                  <th>Status</th>
                </tr>
              </thead>

              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="admin-empty-cell">
                      Loading application records...
                    </td>
                  </tr>
                ) : applications.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="admin-empty-cell">
                      No applications found.
                    </td>
                  </tr>
                ) : (
                  applications.map((application) => (
                    <tr key={application.applicationId}>
                      <td className="admin-application-id">
                        {application.applicationId || "—"}
                      </td>
                      <td>{application.fullName || "—"}</td>
                      <td>{application.email || "—"}</td>
                      <td>{application.employment || "—"}</td>
                      <td>{formatIncome(application.annualIncome)}</td>
                      <td>{formatDate(application.submittedAt)}</td>
                      <td>
                        <span className="admin-status">
                          {application.status || "Unknown"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="admin-pagination">
            <span>
              Page {pagination.page} of {pagination.totalPages}
            </span>

            <div>
              <button
                type="button"
                onClick={() => changePage(pagination.page - 1)}
                disabled={loading || pagination.page <= 1}
              >
                Previous
              </button>

              <button
                type="button"
                onClick={() => changePage(pagination.page + 1)}
                disabled={
                  loading || pagination.page >= pagination.totalPages
                }
              >
                Next
              </button>
            </div>
          </div>
        </section>

        <footer className="admin-footer">
          AuraGen · Secure Application Management
        </footer>
      </section>
    </main>
  );
}
