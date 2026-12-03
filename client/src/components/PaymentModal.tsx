import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, AlertTriangle, XCircle, Download, Copy, Mail } from 'lucide-react';
import { apiFetch, formatRupees, getSocket } from '../api';
import type { PayRequestInfo, PhotoItem, ReqStatus } from '../types';

interface PaymentModalProps {
  request: PayRequestInfo;
  photos: PhotoItem[];
  allowSimulated: boolean;
  onClose: () => void;
  onSimulateForRequest: (req: PayRequestInfo) => void;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  request,
  photos,
  allowSimulated,
  onClose,
  onSimulateForRequest,
}) => {
  const [status, setStatus] = useState<ReqStatus>(request.status);
  const [utr, setUtr] = useState<string | undefined>(request.utr);
  const [reason, setReason] = useState<string | undefined>(request.reviewReason);
  const [unlocked, setUnlocked] = useState<string[]>(request.unlocked ?? []);
  const [now, setNow] = useState(Date.now());
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Countdown tick
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Socket.IO real-time subscription + light safety polling
  useEffect(() => {
    const socket = getSocket();
    socket.emit('subscribe:request', request.id);

    const onStatus = (payload: {
      requestId: string;
      status: ReqStatus;
      utr?: string;
      unlocked?: string[];
      reason?: string;
    }) => {
      if (payload.requestId !== request.id) return;
      setStatus(payload.status);
      if (payload.utr) setUtr(payload.utr);
      if (payload.unlocked) setUnlocked(payload.unlocked);
      if (payload.reason) setReason(payload.reason);
    };

    socket.on('request:status', onStatus);

    const poll = setInterval(async () => {
      try {
        const res = await apiFetch<{
          status: ReqStatus;
          utr?: string;
          unlocked?: string[];
          reviewReason?: string;
        }>(`/api/requests/${request.id}`);
        setStatus(res.status);
        if (res.utr) setUtr(res.utr);
        if (res.unlocked) setUnlocked(res.unlocked);
        if (res.reviewReason) setReason(res.reviewReason);
      } catch {
        // ignore transient poll failure
      }
    }, 10000);

    return () => {
      socket.emit('unsubscribe:request', request.id);
      socket.off('request:status', onStatus);
      clearInterval(poll);
    };
  }, [request.id]);

  const remainingMs = Math.max(0, request.expiresAt - now);
  const effectiveStatus: ReqStatus = status === 'pending' && remainingMs === 0 ? 'expired' : status;

  const mins = Math.floor(remainingMs / 60000);
  const secs = Math.floor((remainingMs % 60000) / 1000);
  const countdownText = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const selectedPhotos = photos.filter((p) => request.photoIds.includes(p.id));
  const suffixPaise = request.amountPaise - request.basePaise;

  async function handleDownload(photo: PhotoItem) {
    setError(null);
    setDownloadingId(photo.id);
    try {
      const signed = await apiFetch<{ url: string; expiresAt: number; provider: string }>(
        `/api/download/${request.id}/${photo.id}`
      );
      const a = document.createElement('a');
      a.href = signed.url;
      a.download = photo.filename || `${photo.title}.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDownloadingId(null);
    }
  }

  function copyUpi() {
    navigator.clipboard.writeText(request.upi);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 16 }}>
          <div>
            <h2 style={{ fontSize: 24 }}>Direct UPI Payment</h2>
            <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--ink-muted)' }}>
              Request <span className="mono">{request.id}</span> · Pay directly to{' '}
              <strong>{request.photographerName || request.upiId}</strong>
            </p>
          </div>
          <button className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {/* Status Banner */}
        {effectiveStatus === 'pending' && (
          <div className="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Clock size={16} color="var(--accent)" />
              <strong>Awaiting bank confirmation</strong> (live via Socket.IO)
            </span>
            <span className="mono" style={{ fontWeight: 600, fontSize: 15 }}>
              {countdownText}
            </span>
          </div>
        )}

        {effectiveStatus === 'paid' && (
          <div className="alert alert-success" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <CheckCircle2 size={17} />
              Payment confirmed! Your full-resolution photos are unlocked.
            </div>
            {utr && (
              <div style={{ marginTop: 4, fontSize: 13 }}>
                Verified UTR: <span className="mono">{utr}</span>
              </div>
            )}
          </div>
        )}

        {effectiveStatus === 'expired' && (
          <div className="alert alert-error" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <XCircle size={17} />
              Payment request expired (5-minute window elapsed).
            </div>
            <div style={{ marginTop: 4, fontSize: 13 }}>
              Please close this window and generate a fresh QR code before paying. If you already transferred money after expiry, it will be routed to Admin Review.
            </div>
          </div>
        )}

        {effectiveStatus === 'review' && (
          <div className="alert alert-warn" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <AlertTriangle size={17} />
              Payment held for manual verification
            </div>
            <div style={{ marginTop: 4, fontSize: 13 }}>
              Reason: <span className="mono">{reason || 'under_review'}</span>. Photos stay locked until an administrator verifies the transaction.
            </div>
          </div>
        )}

        {effectiveStatus === 'rejected' && (
          <div className="alert alert-error" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <XCircle size={17} />
              Request rejected ({reason || 'rejected_by_admin'})
            </div>
          </div>
        )}

        {/* QR & Amount Section when pending */}
        {effectiveStatus === 'pending' && (
          <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 20, alignItems: 'center', marginBottom: 18 }}>
            <div style={{ border: '1px solid var(--border)', borderRadius: 6, padding: 10, background: '#fff', textAlign: 'center' }}>
              <img
                src={request.qrDataUrl}
                alt="UPI Payment QR Code"
                style={{ width: '100%', height: 'auto', display: 'block' }}
              />
            </div>
            <div>
              <div style={{ fontSize: 12.5, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)' }}>
                Exact Payable Amount
              </div>
              <div className="mono" style={{ fontSize: 30, fontWeight: 600, margin: '4px 0' }}>
                {formatRupees(request.amountPaise)}
              </div>
              <div style={{ fontSize: 13, color: 'var(--ink-muted)', marginBottom: 12 }}>
                Base price {formatRupees(request.basePaise)} + {formatRupees(suffixPaise)} unique verification suffix. Pay this exact amount so we can match your transfer automatically.
              </div>
              <div style={{ fontSize: 13, marginBottom: 12 }}>
                <strong>Payee UPI ID:</strong> <span className="mono">{request.upiId}</span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <a className="btn btn-primary btn-sm" href={request.upi}>
                  Open UPI App
                </a>
                <button className="btn btn-sm" onClick={copyUpi}>
                  <Copy size={13} />
                  {copied ? 'Copied URI' : 'Copy UPI Link'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Selected Photos & Download List */}
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>
            {effectiveStatus === 'paid' ? 'Unlocked Originals (Signed Expiring Downloads)' : `Selected Photos (${selectedPhotos.length})`}
          </div>
          {error && (
            <div className="alert alert-error" style={{ marginBottom: 10 }}>
              {error}
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {selectedPhotos.map((photo) => {
              const isUnlocked = effectiveStatus === 'paid' && (!unlocked.length || unlocked.includes(photo.id));
              return (
                <div
                  key={photo.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '8px 10px',
                    border: '1px solid var(--border)',
                    borderRadius: 4,
                    background: 'var(--bg)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <img
                      src={photo.previewUrl}
                      alt={photo.title}
                      style={{ width: 48, height: 34, objectFit: 'cover', borderRadius: 3 }}
                    />
                    <div>
                      <div style={{ fontSize: 13.5, fontWeight: 500 }}>{photo.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{formatRupees(photo.pricePaise)}</div>
                    </div>
                  </div>
                  {isUnlocked ? (
                    <button
                      className="btn btn-success btn-sm"
                      disabled={downloadingId === photo.id}
                      onClick={() => handleDownload(photo)}
                    >
                      <Download size={14} />
                      {downloadingId === photo.id ? 'Preparing...' : 'Download Full Res'}
                    </button>
                  ) : (
                    <span className="badge badge-pending">Locked</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {allowSimulated && effectiveStatus !== 'paid' && (
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              Demo mode enabled: simulate the bank transaction email arriving via Cloudflare.
            </span>
            <button className="btn btn-sm" onClick={() => onSimulateForRequest(request)}>
              <Mail size={14} />
              Simulate Bank Email
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

