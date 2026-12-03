import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, QrCode, MapPin, Calendar } from 'lucide-react';
import { apiFetch, formatRupees } from '../api';
import type { EventSummary, PayRequestInfo, PhotoItem } from '../types';
import { PaymentModal } from '../components/PaymentModal';

interface GuestGalleryPageProps {
  allowSimulated: boolean;
  onSimulateForRequest: (req: PayRequestInfo) => void;
}

export const GuestGalleryPage: React.FC<GuestGalleryPageProps> = ({
  allowSimulated,
  onSimulateForRequest,
}) => {
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<EventSummary | null>(null);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeRequest, setActiveRequest] = useState<PayRequestInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [guestId] = useState(() => {
    const existing = localStorage.getItem('celebrare_guest_id');
    if (existing) return existing;
    const fresh = `guest_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem('celebrare_guest_id', fresh);
    return fresh;
  });

  useEffect(() => {
    loadEvents();
  }, []);

  async function loadEvents() {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ events: EventSummary[] }>('/api/events');
      setEvents(data.events);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function openEvent(ev: EventSummary) {
    setLoading(true);
    setError(null);
    setSelectedIds([]);
    try {
      const data = await apiFetch<{ event: EventSummary; photos: PhotoItem[] }>(`/api/events/${ev.id}`);
      setSelectedEvent(data.event);
      setPhotos(data.photos);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function togglePhoto(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  const selectedPhotos = photos.filter((p) => selectedIds.includes(p.id));
  const totalBasePaise = selectedPhotos.reduce((sum, p) => sum + p.pricePaise, 0);

  async function createCheckout() {
    if (!selectedEvent || !selectedIds.length) return;
    setCreating(true);
    setError(null);
    try {
      const reqInfo = await apiFetch<PayRequestInfo>('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          photographerId: selectedEvent.photographerId,
          eventId: selectedEvent.id,
          guestId,
          photoIds: selectedIds,
        }),
      });
      setActiveRequest(reqInfo);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="container page">
      {!selectedEvent ? (
        <>
          <div className="page-header">
            <div>
              <h1>Event Photo Galleries</h1>
              <p>
                Browse event photography, select your photos, and pay the photographer directly via UPI — no payment gateway fees or middlemen.
              </p>
            </div>
            <button className="btn btn-sm" onClick={loadEvents}>
              Refresh Galleries
            </button>
          </div>

          {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}
          {loading && <div className="card">Loading galleries...</div>}

          {!loading && events.length === 0 && (
            <div className="card">
              <strong>No events published yet.</strong>
              <p style={{ margin: '6px 0 0', color: 'var(--ink-muted)' }}>
                Switch to Photographer Studio to create an event and upload photos, or run <code>npm run seed</code>.
              </p>
            </div>
          )}

          <div className="grid-3">
            {events.map((ev) => (
              <div className="event-card" key={ev.id}>
                <div className="event-cover">
                  {ev.coverPreviewUrl ? (
                    <img src={ev.coverPreviewUrl} alt={ev.title} />
                  ) : (
                    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-muted)', fontSize: 13 }}>
                      No photos yet
                    </div>
                  )}
                </div>
                <div className="event-body">
                  <div>
                    <div style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)', marginBottom: 4 }}>
                      {ev.photographerName}
                    </div>
                    <h3 style={{ fontSize: 21, marginBottom: 6 }}>{ev.title}</h3>
                    <div style={{ fontSize: 13, color: 'var(--ink-muted)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                      <span><Calendar size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />{ev.date}</span>
                      {ev.location && <span><MapPin size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />{ev.location}</span>}
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                    <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                      {ev.photoCount ?? 0} photos · from {formatRupees(ev.defaultPricePaise)}
                    </span>
                    <button className="btn btn-primary btn-sm" onClick={() => openEvent(ev)}>
                      Browse
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="page-header">
            <div>
              <button
                className="btn btn-sm"
                style={{ marginBottom: 12 }}
                onClick={() => {
                  setSelectedEvent(null);
                  setPhotos([]);
                  setSelectedIds([]);
                }}
              >
                <ArrowLeft size={14} /> All Events
              </button>
              <h1>{selectedEvent.title}</h1>
              <p>
                Captured by <strong>{selectedEvent.photographerName}</strong> · Direct UPI to{' '}
                <span className="mono">{selectedEvent.photographerUpi}</span> · {selectedEvent.date}
                {selectedEvent.location ? ` · ${selectedEvent.location}` : ''}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn btn-sm"
                onClick={() => setSelectedIds(selectedIds.length === photos.length ? [] : photos.map((p) => p.id))}
              >
                {selectedIds.length === photos.length ? 'Clear Selection' : 'Select All'}
              </button>
            </div>
          </div>

          {error && <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div>}

          <div className="grid-3">
            {photos.map((photo) => {
              const isSelected = selectedIds.includes(photo.id);
              return (
                <div
                  key={photo.id}
                  className={`photo-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => togglePhoto(photo.id)}
                >
                  <div className="photo-thumb">
                    <img src={photo.previewUrl} alt={photo.title} />
                    <div className="photo-check">{isSelected ? <Check size={14} /> : ''}</div>
                  </div>
                  <div className="photo-meta">
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 14 }}>{photo.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                        {photo.width} × {photo.height}px
                      </div>
                    </div>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {formatRupees(photo.pricePaise)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {selectedIds.length > 0 && (
            <div className="checkout-bar">
              <div>
                <strong>{selectedIds.length} photo{selectedIds.length > 1 ? 's' : ''} selected</strong>
                <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                  Base total: <span className="mono">{formatRupees(totalBasePaise)}</span> (+ unique ₹0.01–₹0.99 verification suffix at checkout)
                </div>
              </div>
              <button className="btn btn-primary" disabled={creating} onClick={createCheckout}>
                <QrCode size={16} />
                {creating ? 'Generating UPI QR...' : 'Pay Direct via UPI QR'}
              </button>
            </div>
          )}
        </>
      )}

      {activeRequest && (
        <PaymentModal
          request={activeRequest}
          photos={photos}
          allowSimulated={allowSimulated}
          onClose={() => setActiveRequest(null)}
          onSimulateForRequest={onSimulateForRequest}
        />
      )}
    </div>
  );
};

