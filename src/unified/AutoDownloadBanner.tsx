// Bannière discrète du téléchargement automatique : progression,
// pause/reprise/annulation, feu vert explicite sur données mobiles.
// N'apparaît que quand quelque chose se télécharge ou attend le
// Wi-Fi ; jamais bloquante, jamais modale.
import { useEffect, useState } from 'react';
import {
  autoDownloadState, subscribeAutoDownloads, type AutoDownloadState,
} from '../packs/auto-state';

function fmt(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2).replace('.', ',')} Go`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(0)} Mo`;
  return `${Math.max(1, Math.round(bytes / 1e3))} ko`;
}

export function AutoDownloadBanner() {
  const [state, setState] = useState<AutoDownloadState>(autoDownloadState);
  const [hidden, setHidden] = useState(false);
  useEffect(() => subscribeAutoDownloads(() => setState(autoDownloadState())), []);

  const active = state.phase === 'running' || state.phase === 'paused' || state.phase === 'waiting-network';
  if (!active || hidden) return null;
  const pct = state.total && state.total > 0
    ? Math.min(100, Math.round((state.received / state.total) * 100))
    : null;

  const act = (fn: (m: typeof import('../packs/auto')) => void) => {
    void import('../packs/auto').then(fn).catch(() => undefined);
  };

  return (
    <div
      role="status"
      aria-label="Téléchargement automatique du contenu"
      style={{
        position: 'fixed', left: 12, right: 12, bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))',
        zIndex: 60, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center',
        padding: '10px 12px', borderRadius: 14,
        background: 'var(--surface, #171a21)', color: 'var(--text, #f2f3f5)',
        border: '1px solid var(--border, #2c313c)', boxShadow: '0 8px 28px rgba(0,0,0,.35)',
        fontSize: 13,
      }}
    >
      <span aria-hidden="true">⬇️</span>
      <span style={{ flex: '1 1 220px', minWidth: 0 }}>
        {state.phase === 'waiting-network'
          ? state.message
          : state.current
            ? `${state.phase === 'paused' ? 'En pause' : 'Téléchargement automatique'} : ${state.current}${pct !== null ? ` · ${pct} % (${fmt(state.received)} / ${state.totalApprox ? '≈ ' : ''}${fmt(state.total!)})` : ''}${state.queue.length ? ` · ensuite ${state.queue.length} élément${state.queue.length > 1 ? 's' : ''}` : ''}`
            : state.message ?? 'Téléchargement automatique…'}
      </span>
      {state.phase === 'waiting-network' && (
        <button type="button" className="btn small accent" onClick={() => act((m) => m.continueOnMobileData())}>
          Continuer quand même
        </button>
      )}
      {state.phase === 'running' && (
        <button type="button" className="btn small ghost" onClick={() => act((m) => m.pauseAutoDownloads())}>Pause</button>
      )}
      {state.phase === 'paused' && (
        <button type="button" className="btn small accent" onClick={() => act((m) => m.resumeAutoDownloads())}>Reprendre</button>
      )}
      <button type="button" className="btn small ghost" onClick={() => act((m) => m.cancelAutoDownloads())}>Annuler</button>
      <button type="button" className="btn small ghost" aria-label="Masquer la bannière de téléchargement" onClick={() => setHidden(true)}>✕</button>
    </div>
  );
}
