// Bannière discrète du téléchargement automatique : progression,
// pause/reprise/annulation, feu vert explicite sur données mobiles.
// N'apparaît que quand quelque chose se télécharge ou attend le
// Wi-Fi ; jamais bloquante, jamais modale.
import { useEffect, useState } from 'react';
import {
  autoDownloadState, subscribeAutoDownloads, type AutoDownloadState,
} from '../packs/auto-state';
import { formatBytesFr } from '../ui/format';
import { useStore } from '../state/store';

const fmt = formatBytesFr;

export function AutoDownloadBanner() {
  const [state, setState] = useState<AutoDownloadState>(autoDownloadState);
  useEffect(() => subscribeAutoDownloads(() => setState(autoDownloadState())), []);
  // Masquée pour CE téléchargement seulement : un nouveau palier ou
  // une attente Wi-Fi réaffiche la bannière (avant : cachée pour toute
  // la session, feu vert données mobiles devenu introuvable).
  const phaseKey = `${state.phase}:${state.current ?? ''}`;
  const [hiddenKey, setHiddenKey] = useState('');

  const active = state.phase === 'running' || state.phase === 'paused' || state.phase === 'waiting-network';
  if (!active || hiddenKey === phaseKey) return null;
  const pct = state.total && state.total > 0
    ? Math.min(100, Math.max(0, Math.round((state.received / state.total) * 100)))
    : null;

  const act = (fn: (m: typeof import('../packs/auto')) => void) => {
    // Jamais de clic muet (ux3) : un chunk illisible se dit.
    void import('../packs/auto').then(fn).catch((e: unknown) => {
      useStore.getState().toast(
        `Téléchargement : action impossible (${e instanceof Error ? e.message : 'erreur inconnue'}). Le téléchargement continue en arrière-plan.`,
        'error',
      );
    });
  };

  return (
    <div
      className="dl-banner"
      role="status"
      aria-label="Téléchargement automatique"
    >
      <span aria-hidden="true">⬇️</span>
      <span style={{ flex: '1 1 220px', minWidth: 0 }}>
        {state.phase === 'waiting-network'
          ? state.message
          : state.current
            ? `${state.phase === 'paused' ? 'En pause' : 'Téléchargement automatique'} : ${state.current}${pct !== null ? ` · ${pct} % (${fmt(Math.min(state.received, state.total!))} / ${state.totalApprox ? '≈ ' : ''}${fmt(state.total!)})` : ''}${state.queue.length ? ` · ensuite ${state.queue.length} élément${state.queue.length > 1 ? 's' : ''}` : ''}`
            : state.message ?? 'Téléchargement automatique…'}
      </span>
      {pct !== null && state.phase !== 'waiting-network' && (
        <span className="dl-progress" role="progressbar"
          aria-label="Progression du téléchargement"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
          aria-valuetext={`${pct} %`}>
          <span style={{ width: `${pct}%` }} />
        </span>
      )}
      {state.phase === 'waiting-network' && (
        <button className="btn small accent" onClick={() => act((m) => m.continueOnMobileData())}>
          Continuer quand même
        </button>
      )}
      {state.phase === 'running' && (
        <button className="btn small ghost" onClick={() => act((m) => m.pauseAutoDownloads())}>Pause</button>
      )}
      {state.phase === 'paused' && (
        <button className="btn small accent" onClick={() => act((m) => m.resumeAutoDownloads())}>Reprendre</button>
      )}
      <button className="btn small ghost" onClick={() => act((m) => m.cancelAutoDownloads())}>Annuler</button>
      <button className="btn small ghost" aria-label="Masquer la bannière" onClick={() => setHiddenKey(phaseKey)}>✕</button>
    </div>
  );
}
