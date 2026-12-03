import React, { useEffect, useState } from 'react';
import { apiFetch, formatRupees } from '../api';
import type { PayRequestInfo } from '../types';

interface DemoSimulatorDrawerProps {
  open: boolean;
  prefillRequest: PayRequestInfo | null;
  onClose: () => void;
}

function nowIstString(offsetMs = 0): string {
  const d = new Date(Date.now() + offsetMs + 5.5 * 3600_000).toISOString();
  return `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)} ${d.slice(11, 19)}`;
}

function randomUtr(): string {
  return String(Math.floor(400000000000 + Math.random() * 599999999999));
}

export const DemoSimulatorDrawer: React.FC<DemoSimulatorDrawerProps> = ({
  open,
  prefillRequest,
  onClose,
}) => {
  const [from, setFrom] = useState('alerts@hdfcbank.net');
  const [to, setTo] = useState('');
  const [authResults, setAuthResults] = useState(
    'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net'
  );
  const [body, setBody] = useState('');
  const [lastUtr, setLastUtr] = useState(randomUtr());
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (prefillRequest) {
      const utr = randomUtr();
      setLastUtr(utr);
      const amt = (prefillRequest.amountPaise / 100).toFixed(2);
      setFrom('alerts@hdfcbank.net');
      setTo(prefillRequest.inboundAlias || '');
      setAuthResults(
        'mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net'
      );
      setBody(
        `[SIMULATED TEST EMAIL] Rs.${amt} credited to VPA ${prefillRequest.upiId || 'asha@okhdfc'} on ${nowIstString()} IST. UPI Ref No ${utr}.`
      );
      setResult(null);
      setError(null);
    }
  }, [prefillRequest]);

  if (!open) return null;

  function applyPreset(kind: 'hdfc' | 'sbi' | 'spoof' | 'duplicate' | 'wrong_amount' | 'late') {
    const vpa = prefillRequest?.upiId || 'asha@okhdfc';
    const paise = prefillRequest?.amountPaise || 10001;
    const amt = (paise / 100).toFixed(2);
    const utr = kind === 'duplicate' ? lastUtr : randomUtr();
    if (kind !== 'duplicate') setLastUtr(utr);
    setResult(null);
    setError(null);

    if (kind === 'hdfc' || kind === 'duplicate') {
      setFrom('alerts@hdfcbank.net');
      setAuthResults('mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net');
      setBody(`Dear Customer, Rs.${amt} has been credited to account **4821 to VPA ${vpa} on ${nowIstString()} IST. Your UPI transaction reference number is ${utr}.`);
    } else if (kind === 'sbi') {
      setFrom('alerts@sbi.co.in');
      setAuthResults('mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@sbi.co.in; dkim=pass header.d=sbi.co.in; dmarc=pass header.from=sbi.co.in');
      setBody(`Dear SBI User, your A/c X9912-credited by Rs.${amt} on ${nowIstString()} IST transfer from UPI/${utr}/guest@okicici to VPA ${vpa}`);
    } else if (kind === 'spoof') {
      setFrom('alerts@hdfcbank.net.phish.io');
      setAuthResults('mx.cloudflare.net; spf=fail smtp.mailfrom=phish.io; dkim=pass header.d=phish.io; dmarc=fail header.from=hdfcbank.net');
      setBody(`Rs.${amt} credited to VPA ${vpa} on ${nowIstString()} IST. UPI Ref No ${utr}.`);
    } else if (kind === 'wrong_amount') {
      const badAmt = ((paise - 1) / 100).toFixed(2);
      setFrom('alerts@hdfcbank.net');
      setAuthResults('mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net');
      setBody(`[SIMULATED TEST EMAIL] Rs.${badAmt} credited to VPA ${vpa} on ${nowIstString()} IST. UPI Ref No ${utr}.`);
    } else if (kind === 'late') {
      setFrom('alerts@hdfcbank.net');
      setAuthResults('mx.cloudflare.net; spf=pass smtp.mailfrom=alerts@hdfcbank.net; dkim=pass header.d=hdfcbank.net; dmarc=pass header.from=hdfcbank.net');
      setBody(`[SIMULATED TEST EMAIL] Rs.${amt} credited to VPA ${vpa} on ${nowIstString(6 * 60_000)} IST. UPI Ref No ${utr}.`);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/demo/simulate-email', {
        method: 'POST',
        body: JSON.stringify({ from, to: to || undefined, authResults, body }),
      });
      setResult(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal" style={{ maxWidth: 680 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h2 style={{ fontSize: 22 }}>Bank Email Simulator (Demo Mode)</h2>
            <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink-muted)' }}>
              Simulates Cloudflare Email Worker posting an inbound bank transaction email.
              {prefillRequest && ` Active request: ${formatRupees(prefillRequest.amountPaise)} -> ${prefillRequest.upiId}`}
            </p>
          </div>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          <button type="button" className="btn btn-sm" onClick={() => applyPreset('hdfc')}>Valid HDFC</button>
          <button type="button" className="btn btn-sm" onClick={() => applyPreset('sbi')}>Valid SBI</button>
          <button type="button" className="btn btn-sm" onClick={() => applyPreset('spoof')}>Spoofed SPF/Domain</button>
          <button type="button" className="btn btn-sm" onClick={() => applyPreset('duplicate')}>Replay Same UTR</button>
          <button type="button" className="btn btn-sm" onClick={() => applyPreset('wrong_amount')}>Wrong Amount (-1p)</button>
          <button type="button" className="btn btn-sm" onClick={() => applyPreset('late')}>Late (+6 min)</button>
        </div>

        <form onSubmit={handleSend}>
          <div className="grid-2" style={{ gap: 12 }}>
            <div className="field">
              <label className="label">From (Bank Sender)</label>
              <input className="input mono" value={from} onChange={(e) => setFrom(e.target.value)} required />
            </div>
            <div className="field">
              <label className="label">To (Cloudflare Routing Alias, optional)</label>
              <input className="input mono" value={to} onChange={(e) => setTo(e.target.value)} placeholder="asha@inbound.celebrare.in" />
            </div>
          </div>
          <div className="field">
            <label className="label">Authentication-Results Header</label>
            <input className="input mono" value={authResults} onChange={(e) => setAuthResults(e.target.value)} required />
          </div>
          <div className="field">
            <label className="label">Email Body</label>
            <textarea className="textarea mono" rows={3} value={body} onChange={(e) => setBody(e.target.value)} required />
          </div>
          <button className="btn btn-primary" disabled={sending}>
            {sending ? 'Processing Inbound Email...' : 'Send Inbound Email to Engine'}
          </button>
        </form>

        {error && <div className="alert alert-error" style={{ marginTop: 14 }}>{error}</div>}
        {result && (
          <div className="alert" style={{ marginTop: 14 }}>
            <strong>Engine Response:</strong>
            <pre className="mono" style={{ margin: '6px 0 0', fontSize: 12.5, whiteSpace: 'pre-wrap' }}>
              {JSON.stringify(result, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};

