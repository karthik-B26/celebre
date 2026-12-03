import React, { useEffect, useState } from 'react';
import { RefreshCw, Check, X } from 'lucide-react';
import { apiFetch, formatIst, formatRupees, getSocket } from '../api';
import type { AdminOverview } from '../types';

export const AdminDashboardPage: React.FC = () => {
  const [adminKey, setAdminKey] = useState(() => localStorage.getItem('celebrare_admin_key') || '');
  const [keyInput, setKeyInput] = useState('dev-admin');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [tab, setTab] = useState<'review' | 'transactions' | 'emails' | 'audit'>('review');
  const [error, setError] = useState<string | null>(null);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [utrById, setUtrById] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!adminKey) return;
    loadOverview(adminKey);

    const socket = getSocket();
    socket.emit('subscribe:admin');
    const refresh = () => loadOverview(adminKey);
    socket.on('request:status', refresh);
    socket.on('inbound:logged', refresh);

    return () => {
      socket.off('request:status', refresh);
      socket.off('inbound:logged', refresh);
    };
  }, [adminKey]);

  async function loadOverview(key: string) {
    setError(null);
    try {
      const data = await apiFetch<AdminOverview>('/api/admin/overview', {
        headers: { 'x-admin-key': key },
      });
      setOverview(data);
    } catch (err) {
      setError((err as Error).message);
      if ((err as Error).message.toLowerCase().includes('invalid admin')) {
        localStorage.removeItem('celebrare_admin_key');
        setAdminKey('');
      }
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/admin/verify', {
        method: 'POST',
        body: JSON.stringify({ adminKey: keyInput }),
      });
      localStorage.setItem('celebrare_admin_key', keyInput);
      setAdminKey(keyInput);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleApprove(reqId: string) {
    setError(null);
    try {
      await apiFetch(`/api/admin/requests/${reqId}/approve`, {
        method: 'POST',
        headers: { 'x-admin-key': adminKey },
        body: JSON.stringify({
          utr: utrById[reqId] || undefined,
          note: noteById[reqId] || 'Approved after manual verification',
        }),
      });
      await loadOverview(adminKey);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleReject(reqId: string) {
    setError(null);
    try {
      await apiFetch(`/api/admin/requests/${reqId}/reject`, {
        method: 'POST',
        headers: { 'x-admin-key': adminKey },
        body: JSON.stringify({
          note: noteById[reqId] || 'Rejected by admin',
        }),
      });
      await loadOverview(adminKey);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!adminKey) {
    return (
      <div className="container page" style={{ maxWidth: 460 }}>
        <div className="page-header">
          <div>
            <h1>Admin Console</h1>
            <p>Monitor transactions, SPF/DKIM/DMARC inbound email verification, and manual review queues.</p>
          </div>
        </div>
        <div className="card">
          {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}
          <form onSubmit={handleLogin}>
            <div className="field">
              <label className="label">Admin Key</label>
              <input className="input mono" type="password" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} required />
              <div className="help">Default local development key: <span className="mono">dev-admin</span></div>
            </div>
            <button className="btn btn-primary" style={{ width: '100%' }}>
              Open Admin Console
            </button>
          </form>
        </div>
      </div>
    );
  }

  const paidCount = overview?.requests.filter((r) => r.status === 'paid').length ?? 0;
  const reviewCount = overview?.reviewRequests.length ?? 0;
  const suspiciousCount = overview?.suspiciousLogs.length ?? 0;

  return (
    <div className="container page">
      <div className="page-header">
        <div>
          <h1>Admin Operations & Audit</h1>
          <p>Live oversight of UPI matching, inbound bank email authentication, suspicious activity, and manual review actions.</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-sm" onClick={() => loadOverview(adminKey)}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            className="btn btn-sm"
            onClick={() => {
              localStorage.removeItem('celebrare_admin_key');
              setAdminKey('');
            }}
          >
            Lock Console
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}

      <div className="grid-3" style={{ marginBottom: 22 }}>
        <div className="card">
          <div style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)' }}>Paid Requests</div>
          <div className="mono" style={{ fontSize: 28, fontWeight: 600, marginTop: 4 }}>{paidCount}</div>
        </div>
        <div className="card">
          <div style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)' }}>Needs Manual Review</div>
          <div className="mono" style={{ fontSize: 28, fontWeight: 600, marginTop: 4, color: reviewCount ? 'var(--amber)' : 'inherit' }}>
            {reviewCount}
          </div>
        </div>
        <div className="card">
          <div style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)' }}>Suspicious / Non-Matched Emails</div>
          <div className="mono" style={{ fontSize: 28, fontWeight: 600, marginTop: 4, color: suspiciousCount ? 'var(--red)' : 'inherit' }}>
            {suspiciousCount}
          </div>
        </div>
      </div>

      <div className="tabs">
        <button className={`tab-btn ${tab === 'review' ? 'active' : ''}`} onClick={() => setTab('review')}>
          Manual Review ({reviewCount})
        </button>
        <button className={`tab-btn ${tab === 'transactions' ? 'active' : ''}`} onClick={() => setTab('transactions')}>
          Transactions ({overview?.transactions.length ?? 0})
        </button>
        <button className={`tab-btn ${tab === 'emails' ? 'active' : ''}`} onClick={() => setTab('emails')}>
          Incoming Emails & Security ({overview?.inboundLogs.length ?? 0})
        </button>
        <button className={`tab-btn ${tab === 'audit' ? 'active' : ''}`} onClick={() => setTab('audit')}>
          Audit Log ({overview?.auditLogs.length ?? 0})
        </button>
      </div>

      {tab === 'review' && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Request</th>
                <th>Photographer</th>
                <th>Amount</th>
                <th>Reason</th>
                <th>Link UTR (optional) / Note</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {!overview?.reviewRequests.length ? (
                <tr>
                  <td colSpan={6} style={{ color: 'var(--ink-muted)' }}>
                    No requests pending manual review.
                  </td>
                </tr>
              ) : (
                overview.reviewRequests.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="mono">{r.id}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{r.eventTitle}</div>
                    </td>
                    <td>
                      <div>{r.photographerName}</div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{r.upiId}</div>
                    </td>
                    <td className="mono">{formatRupees(r.amountPaise)}</td>
                    <td>
                      <span className="badge badge-review">{r.reviewReason || 'manual_review'}</span>
                    </td>
                    <td>
                      <input
                        className="input mono"
                        style={{ marginBottom: 6, padding: '5px 8px', fontSize: 12 }}
                        placeholder="UTR (if linking unmatched txn)"
                        value={utrById[r.id] ?? ''}
                        onChange={(e) => setUtrById((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      />
                      <input
                        className="input"
                        style={{ padding: '5px 8px', fontSize: 12 }}
                        placeholder="Admin note"
                        value={noteById[r.id] ?? ''}
                        onChange={(e) => setNoteById((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      />
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-success btn-sm" onClick={() => handleApprove(r.id)}>
                          <Check size={13} /> Approve
                        </button>
                        <button className="btn btn-danger btn-sm" onClick={() => handleReject(r.id)}>
                          <X size={13} /> Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'transactions' && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>UTR</th>
                <th>VPA</th>
                <th>Amount</th>
                <th>Bank Parser</th>
                <th>Outcome</th>
                <th>Request ID</th>
                <th>Paid At (IST)</th>
              </tr>
            </thead>
            <tbody>
              {!overview?.transactions.length ? (
                <tr><td colSpan={7} style={{ color: 'var(--ink-muted)' }}>No transactions recorded yet.</td></tr>
              ) : (
                overview.transactions.map((t) => (
                  <tr key={t._id}>
                    <td className="mono">{t.utr}</td>
                    <td className="mono">{t.vpa || '—'}</td>
                    <td className="mono">{t.amountPaise ? formatRupees(t.amountPaise) : '—'}</td>
                    <td>{t.bankFormat || '—'}</td>
                    <td>
                      <span className={`badge badge-${t.outcome}`}>{t.outcome}</span>
                      {t.reason && <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{t.reason}</div>}
                    </td>
                    <td className="mono">{t.requestId || '—'}</td>
                    <td>{formatIst(t.paidAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'emails' && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Received (IST)</th>
                <th>From / To</th>
                <th>Outcome & Reason</th>
                <th>Parsed</th>
                <th>Auth Results & Snippet</th>
              </tr>
            </thead>
            <tbody>
              {!overview?.inboundLogs.length ? (
                <tr><td colSpan={5} style={{ color: 'var(--ink-muted)' }}>No inbound emails received yet.</td></tr>
              ) : (
                overview.inboundLogs.map((l) => (
                  <tr key={l._id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatIst(l.receivedAt)}</td>
                    <td>
                      <div className="mono" style={{ fontSize: 12.5 }}>{l.from}</div>
                      {l.to && <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>to: {l.to}</div>}
                    </td>
                    <td>
                      <span className={`badge badge-${l.outcome}`}>{l.outcome}</span>
                      {l.reason && <div className="mono" style={{ fontSize: 12, marginTop: 3 }}>{l.reason}</div>}
                    </td>
                    <td style={{ fontSize: 12.5 }}>
                      <div>{l.parsedBank || '—'}</div>
                      {l.parsedUtr && <div className="mono">UTR: {l.parsedUtr}</div>}
                      {l.parsedAmountPaise && <div className="mono">{formatRupees(l.parsedAmountPaise)}</div>}
                    </td>
                    <td style={{ maxWidth: 320 }}>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)', wordBreak: 'break-word' }}>
                        {l.authResults}
                      </div>
                      <div style={{ fontSize: 12, marginTop: 4, color: 'var(--ink)' }}>{l.bodySnippet}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'audit' && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time (IST)</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {!overview?.auditLogs.length ? (
                <tr><td colSpan={5} style={{ color: 'var(--ink-muted)' }}>No audit entries yet.</td></tr>
              ) : (
                overview.auditLogs.map((a) => (
                  <tr key={a._id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatIst(a.createdAt)}</td>
                    <td>
                      <span className="mono" style={{ fontSize: 12 }}>{a.actorType}:{a.actorId}</span>
                    </td>
                    <td className="mono">{a.action}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{a.targetType}:{a.targetId}</td>
                    <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      {a.details ? JSON.stringify(a.details) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

