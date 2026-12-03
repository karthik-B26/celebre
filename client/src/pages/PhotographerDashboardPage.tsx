import React, { useEffect, useState } from 'react';
import { LogOut, Plus, Upload } from 'lucide-react';
import { apiFetch, formatIst, formatRupees } from '../api';
import type { EventSummary, Photographer, ReqStatus } from '../types';

export const PhotographerDashboardPage: React.FC = () => {
  const [photographer, setPhotographer] = useState<Photographer | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Auth form fields
  const [email, setEmail] = useState('asha@celebrare.in');
  const [password, setPassword] = useState('celebrare123');
  const [name, setName] = useState('');
  const [studioName, setStudioName] = useState('');
  const [upiId, setUpiId] = useState('');
  const [bankName, setBankName] = useState<'HDFC' | 'SBI' | 'ICICI' | 'AXIS' | 'KOTAK'>('HDFC');

  // Dashboard data
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [requests, setRequests] = useState<Array<{
    id: string;
    eventId: string;
    guestId: string;
    amountPaise: number;
    status: ReqStatus;
    utr?: string;
    createdAt: number;
  }>>([]);

  // Profile edit
  const [editUpi, setEditUpi] = useState('');
  const [editBank, setEditBank] = useState<'HDFC' | 'SBI' | 'ICICI' | 'AXIS' | 'KOTAK'>('HDFC');
  const [editSenders, setEditSenders] = useState('');

  // Create event form
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState('2026-12-03');
  const [evLocation, setEvLocation] = useState('');
  const [evPriceRupees, setEvPriceRupees] = useState('100');

  // Upload photos form
  const [uploadEventId, setUploadEventId] = useState('');
  const [uploadFiles, setUploadFiles] = useState<FileList | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    checkSession();
  }, []);

  async function checkSession() {
    setLoading(true);
    try {
      const res = await apiFetch<{ photographer: Photographer }>('/api/auth/me');
      setPhotographer(res.photographer);
      syncProfileFields(res.photographer);
      await loadStudioData();
    } catch {
      setPhotographer(null);
    } finally {
      setLoading(false);
    }
  }

  function syncProfileFields(p: Photographer) {
    setEditUpi(p.upiId);
    setEditBank((p.bankName as 'HDFC' | 'SBI' | 'ICICI' | 'AXIS' | 'KOTAK') || 'HDFC');
    setEditSenders(p.bankSenders.join(', '));
  }

  async function loadStudioData() {
    const [evRes, reqRes] = await Promise.all([
      apiFetch<{ events: EventSummary[] }>('/api/photographer/events'),
      apiFetch<{ requests: typeof requests }>('/api/photographer/requests'),
    ]);
    setEvents(evRes.events);
    setRequests(reqRes.requests);
    if (evRes.events.length && !uploadEventId) {
      setUploadEventId(evRes.events[0].id);
    }
  }

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload =
        authMode === 'login'
          ? { email, password }
          : { email, password, name, studioName, upiId, bankName };
      const res = await apiFetch<{ token: string; photographer: Photographer }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      localStorage.setItem('celebrare_ph_token', res.token);
      setPhotographer(res.photographer);
      syncProfileFields(res.photographer);
      await loadStudioData();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    localStorage.removeItem('celebrare_ph_token');
    setPhotographer(null);
    setEvents([]);
    setRequests([]);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const bankSenders = editSenders
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch<{ photographer: Photographer }>('/api/photographer/profile', {
        method: 'PATCH',
        body: JSON.stringify({ upiId: editUpi, bankName: editBank, bankSenders }),
      });
      setPhotographer(res.photographer);
      syncProfileFields(res.photographer);
      setMessage('UPI & bank sender settings saved.');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleCreateEvent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const defaultPricePaise = Math.round(Number(evPriceRupees) * 100);
      const res = await apiFetch<{ event: EventSummary }>('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          title: evTitle,
          date: evDate,
          location: evLocation,
          defaultPricePaise,
        }),
      });
      setEvTitle('');
      setEvLocation('');
      setUploadEventId(res.event.id);
      await loadStudioData();
      setMessage(`Event "${res.event.title}" created.`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleUploadPhotos(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadEventId || !uploadFiles?.length) return;
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const form = new FormData();
      Array.from(uploadFiles).forEach((f) => form.append('photos', f));
      const res = await apiFetch<{ photos: unknown[] }>(`/api/events/${uploadEventId}/photos`, {
        method: 'POST',
        body: form,
      });
      setUploadFiles(null);
      setMessage(`Uploaded & watermarked ${res.photos.length} photo(s).`);
      await loadStudioData();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  if (loading) {
    return (
      <div className="container page">
        <div className="card">Loading studio session...</div>
      </div>
    );
  }

  if (!photographer) {
    return (
      <div className="container page" style={{ maxWidth: 520 }}>
        <div className="page-header">
          <div>
            <h1>Photographer Studio</h1>
            <p>Sign in or register your studio to configure your UPI ID, bank alert senders, and event galleries.</p>
          </div>
        </div>

        <div className="card">
          <div className="tabs">
            <button className={`tab-btn ${authMode === 'login' ? 'active' : ''}`} onClick={() => setAuthMode('login')}>
              Sign In
            </button>
            <button className={`tab-btn ${authMode === 'register' ? 'active' : ''}`} onClick={() => setAuthMode('register')}>
              Register New Studio
            </button>
          </div>

          {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

          <form onSubmit={handleAuth}>
            {authMode === 'register' && (
              <>
                <div className="field">
                  <label className="label">Photographer Name</label>
                  <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
                </div>
                <div className="field">
                  <label className="label">Studio Name</label>
                  <input className="input" value={studioName} onChange={(e) => setStudioName(e.target.value)} placeholder="e.g. Asha Studio" />
                </div>
              </>
            )}

            <div className="field">
              <label className="label">Email</label>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="field">
              <label className="label">Password</label>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>

            {authMode === 'register' && (
              <>
                <div className="field">
                  <label className="label">Direct UPI ID (VPA)</label>
                  <input className="input mono" value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="asha@okhdfc" required />
                </div>
                <div className="field">
                  <label className="label">Bank for Transaction Alert Emails</label>
                  <select className="select" value={bankName} onChange={(e) => setBankName(e.target.value as typeof bankName)}>
                    <option value="HDFC">HDFC Bank (alerts@hdfcbank.net)</option>
                    <option value="SBI">State Bank of India (alerts@sbi.co.in)</option>
                    <option value="ICICI">ICICI Bank (alerts@icicibank.com)</option>
                    <option value="AXIS">Axis Bank (alerts@axisbank.com)</option>
                    <option value="KOTAK">Kotak Mahindra Bank (alerts@kotak.com)</option>
                  </select>
                </div>
              </>
            )}

            <button className="btn btn-primary" style={{ width: '100%' }}>
              {authMode === 'login' ? 'Sign In to Studio' : 'Create Studio Account'}
            </button>
          </form>

          {authMode === 'login' && (
            <div className="alert" style={{ marginTop: 16, fontSize: 12.5 }}>
              <strong>Seeded Demo Accounts:</strong>
              <div style={{ marginTop: 4 }}>
                Photographer 1: <span className="mono">asha@celebrare.in</span> / <span className="mono">celebrare123</span>
              </div>
              <div>
                Photographer 2: <span className="mono">ravi@celebrare.in</span> / <span className="mono">celebrare123</span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="container page">
      <div className="page-header">
        <div>
          <h1>{photographer.studioName || photographer.name}</h1>
          <p>
            Direct UPI: <span className="mono">{photographer.upiId}</span> · Cloudflare Inbound Alias:{' '}
            <span className="mono">{photographer.inboundAlias}</span>
          </p>
        </div>
        <button className="btn btn-sm" onClick={handleLogout}>
          <LogOut size={14} /> Sign Out
        </button>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}
      {message && <div className="alert alert-success" style={{ marginBottom: 16 }}>{message}</div>}

      <div className="grid-2" style={{ marginBottom: 24 }}>
        {/* UPI & Bank Sender Config */}
        <div className="card">
          <h2 style={{ fontSize: 20, marginBottom: 12 }}>UPI & Bank Alert Routing</h2>
          <form onSubmit={handleSaveProfile}>
            <div className="field">
              <label className="label">Payee UPI ID (VPA)</label>
              <input className="input mono" value={editUpi} onChange={(e) => setEditUpi(e.target.value)} required />
            </div>
            <div className="field">
              <label className="label">Primary Bank Parser</label>
              <select className="select" value={editBank} onChange={(e) => setEditBank(e.target.value as typeof editBank)}>
                <option value="HDFC">HDFC Bank</option>
                <option value="SBI">State Bank of India</option>
                <option value="ICICI">ICICI Bank</option>
                <option value="AXIS">Axis Bank</option>
                <option value="KOTAK">Kotak Mahindra Bank</option>
              </select>
            </div>
            <div className="field">
              <label className="label">Allow-listed Bank Sender Emails (comma-separated)</label>
              <input className="input mono" value={editSenders} onChange={(e) => setEditSenders(e.target.value)} required />
              <div className="help">
                Route bank alerts directly to <span className="mono">{photographer.inboundAlias}</span> via Cloudflare Email Routing.
              </div>
            </div>
            <button className="btn btn-primary btn-sm">Save Routing Settings</button>
          </form>
        </div>

        {/* Create Event */}
        <div className="card">
          <h2 style={{ fontSize: 20, marginBottom: 12 }}>Create New Event</h2>
          <form onSubmit={handleCreateEvent}>
            <div className="field">
              <label className="label">Event Title</label>
              <input className="input" value={evTitle} onChange={(e) => setEvTitle(e.target.value)} placeholder="e.g. Navratri Garba Night" required />
            </div>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="field">
                <label className="label">Date</label>
                <input className="input" value={evDate} onChange={(e) => setEvDate(e.target.value)} required />
              </div>
              <div className="field">
                <label className="label">Default Price per Photo (₹)</label>
                <input className="input mono" type="number" min="1" value={evPriceRupees} onChange={(e) => setEvPriceRupees(e.target.value)} required />
              </div>
            </div>
            <div className="field">
              <label className="label">Location</label>
              <input className="input" value={evLocation} onChange={(e) => setEvLocation(e.target.value)} placeholder="e.g. Ahmedabad Ground" />
            </div>
            <button className="btn btn-primary btn-sm">
              <Plus size={14} /> Create Event
            </button>
          </form>
        </div>
      </div>

      {/* Photo Upload */}
      <div className="card" style={{ marginBottom: 24 }}>
        <h2 style={{ fontSize: 20, marginBottom: 12 }}>Upload Event Photos</h2>
        <form onSubmit={handleUploadPhotos} style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 220px' }}>
            <label className="label">Select Event</label>
            <select className="select" value={uploadEventId} onChange={(e) => setUploadEventId(e.target.value)}>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title} ({ev.date})
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: '2 1 260px' }}>
            <label className="label">Image Files (JPEG / PNG — automatically watermarked for preview)</label>
            <input
              className="input"
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => setUploadFiles(e.target.files)}
            />
          </div>
          <button className="btn btn-primary" disabled={uploading || !uploadEventId || !uploadFiles?.length}>
            <Upload size={15} /> {uploading ? 'Uploading...' : 'Upload Photos'}
          </button>
        </form>
      </div>

      {/* Recent Payments Table */}
      <h2 style={{ fontSize: 22, marginBottom: 12 }}>Recent Payment Requests</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Request ID</th>
              <th>Guest</th>
              <th>Amount</th>
              <th>Status</th>
              <th>UTR</th>
              <th>Created (IST)</th>
            </tr>
          </thead>
          <tbody>
            {requests.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ color: 'var(--ink-muted)' }}>No payment requests yet.</td>
              </tr>
            ) : (
              requests.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.id}</td>
                  <td>{r.guestId}</td>
                  <td className="mono">{formatRupees(r.amountPaise)}</td>
                  <td><span className={`badge badge-${r.status}`}>{r.status}</span></td>
                  <td className="mono">{r.utr || '—'}</td>
                  <td>{formatIst(r.createdAt)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

