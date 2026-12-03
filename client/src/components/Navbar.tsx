import React from 'react';
import { Camera, ShieldCheck, Images, MailCheck } from 'lucide-react';

export type ActivePage = 'guest' | 'photographer' | 'admin';

interface NavbarProps {
  active: ActivePage;
  onNavigate: (page: ActivePage) => void;
  allowSimulated: boolean;
  onOpenSimulator: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  active,
  onNavigate,
  allowSimulated,
  onOpenSimulator,
}) => {
  return (
    <header className="topbar">
      <div className="container topbar-inner">
        <div className="brand" onClick={() => onNavigate('guest')}>
          <span className="brand-title">Celebrare</span>
          <span className="brand-sub">Direct UPI Photo Delivery</span>
        </div>

        <nav className="nav-links">
          <button
            className={`nav-btn ${active === 'guest' ? 'active' : ''}`}
            onClick={() => onNavigate('guest')}
          >
            <Images size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            Guest Gallery
          </button>
          <button
            className={`nav-btn ${active === 'photographer' ? 'active' : ''}`}
            onClick={() => onNavigate('photographer')}
          >
            <Camera size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            Photographer Studio
          </button>
          <button
            className={`nav-btn ${active === 'admin' ? 'active' : ''}`}
            onClick={() => onNavigate('admin')}
          >
            <ShieldCheck size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            Admin Console
          </button>
          {allowSimulated && (
            <button className="btn btn-sm" onClick={onOpenSimulator}>
              <MailCheck size={14} />
              Bank Email Simulator
            </button>
          )}
        </nav>
      </div>
    </header>
  );
};

