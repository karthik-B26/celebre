import React, { useEffect, useState } from 'react';
import { apiFetch } from './api';
import { Navbar, type ActivePage } from './components/Navbar';
import { DemoSimulatorDrawer } from './components/DemoSimulatorDrawer';
import { GuestGalleryPage } from './pages/GuestGalleryPage';
import { PhotographerDashboardPage } from './pages/PhotographerDashboardPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import type { PayRequestInfo } from './types';

export const App: React.FC = () => {
  const [page, setPage] = useState<ActivePage>('guest');
  const [allowSimulated, setAllowSimulated] = useState(true);
  const [simOpen, setSimOpen] = useState(false);
  const [simRequest, setSimRequest] = useState<PayRequestInfo | null>(null);

  useEffect(() => {
    apiFetch<{ allowSimulated: boolean }>('/api/health')
      .then((h) => setAllowSimulated(h.allowSimulated))
      .catch(() => {});
  }, []);

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar
        active={page}
        onNavigate={setPage}
        allowSimulated={allowSimulated}
        onOpenSimulator={() => {
          setSimRequest(null);
          setSimOpen(true);
        }}
      />

      <main style={{ flex: 1 }}>
        {page === 'guest' && (
          <GuestGalleryPage
            allowSimulated={allowSimulated}
            onSimulateForRequest={(req) => {
              setSimRequest(req);
              setSimOpen(true);
            }}
          />
        )}
        {page === 'photographer' && <PhotographerDashboardPage />}
        {page === 'admin' && <AdminDashboardPage />}
      </main>

      <footer className="footer">
        <div className="container" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <span>Celebrare — Zero-Gateway Direct UPI Event Photo Delivery</span>
          <span>5-minute payment window · Bank SPF/DKIM/DMARC verified · Signed downloads</span>
        </div>
      </footer>

      <DemoSimulatorDrawer
        open={simOpen}
        prefillRequest={simRequest}
        onClose={() => setSimOpen(false)}
      />
    </div>
  );
};

export default App;

