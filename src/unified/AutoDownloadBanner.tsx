// Bannière discrète du téléchargement automatique : progression,
// pause/reprise/annulation, feu vert explicite sur données mobiles.
// Apparaît quand quelque chose se télécharge, attend le Wi-Fi,
// attend sa reprise automatique après coupure, ou a échoué avec
// raison dite (lot dlfix : avant, échec = bannière disparue en
// silence, « ça se coupe tout seul »). Jamais bloquante, jamais modale.
import { useEffect, useState } from 'react';
import { errorFr } from '../core/util';
import {
  autoDownloadState, subscribeAutoDownloads, type AutoDownloadState,
} from '../packs/auto-state';
import { formatBytesFr } from '../ui/format';
import { toast } from '../state/store';
import { Btn } from '../ui/Chip';

const fmt = formatBytesFr;

export function AutoDownloadBanner() {
  const [state, setState] = useState<AutoDownloadState>(autoDownloadState);
  useEffect(() => subscribeAutoDownloads(() => setState(autoDownloadState())), []);
  // Masquée pour CE téléchargement seulement : un nouveau palier ou
  // une attente Wi-Fi réaffiche la bannière (avant : cachée pour toute
  // la session, feu vert données mobiles devenu introuvable).
  const phaseKey = `${state.phase}:${state.current ?? ''}:${state.phase === 'error' || state.phase === 'done' ? state.message ?? '' : ''}`;
  const [hiddenKey, setHiddenKey] = useState('');

  // 'done' visible aussi (lot pcfix) : un pack installé en silence
  // laissait Lorenzo attendre sans savoir qu'il pouvait relancer une
  // génération. Fermable d'un tap, réaffichée au prochain palier.
  // 'retrying'/'error' visibles aussi (lot dlfix) : coupure et
  // reprise automatique dites, jamais un retour muet à zéro.
  const active = state.phase === 'running' || state.phase === 'paused'
    || state.phase === 'waiting-network' || state.phase === 'retrying'
    || state.phase === 'error' || state.phase === 'done';
  if (!active || hiddenKey === phaseKey) return null;
  const installing = !!state.step && state.step !== 'Téléchargement';
  // Taille approximative (catalogue) : le réel peut dépasser l'estimation,
  // afficher 100 % pendant que ça télécharge encore est un chiffre faux
  // (vécu Salamander). Plafond 99 tant que ce n'est pas fini/installé.
  const pct = state.total && state.total > 0
    ? Math.min(state.totalApprox && state.phase !== 'done' ? 99 : 100,
      Math.max(0, Math.round((state.received / state.total) * 100)))
    : null;

  const act = (fn: (m: typeof import('../packs/auto')) => void) => {
    // Jamais de clic muet (ux3) : un chunk illisible se dit.
    void import('../packs/auto').then(fn).catch((e: unknown) => {
      toast(
        `Téléchargement : action impossible (${errorFr(e)}). Le téléchargement continue en arrière-plan.`,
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
        {state.phase === 'waiting-network' || state.phase === 'retrying'
          || state.phase === 'error' || state.phase === 'done'
          ? state.message
          : state.current
            ? installing
              // 100 % téléchargé ≠ fini : l'installation se dit avec
              // son avancement réel (copie x/y, calibration…).
              ? `${state.step} : ${state.current}${state.stepDetail ? ` · ${state.stepDetail}` : ''}${state.queue.length ? ` · ensuite ${state.queue.length} élément${state.queue.length > 1 ? 's' : ''}` : ''}`
              : `${state.phase === 'paused' ? 'En pause' : 'Téléchargement automatique'} : ${state.current}${pct !== null ? ` · ${pct} % (${fmt(Math.min(state.received, state.total!))} / ${state.totalApprox ? '≈ ' : ''}${fmt(state.total!)})` : ''}${state.queue.length ? ` · ensuite ${state.queue.length} élément${state.queue.length > 1 ? 's' : ''}` : ''}`
            : state.message ?? 'Téléchargement automatique…'}
        {state.phase === 'running' && state.notice ? ` ${state.notice}` : ''}
        {(state.phase === 'running' || state.phase === 'retrying') && state.foreground
          ? ` ${state.foreground}` : ''}
        {state.failed?.length && state.phase !== 'error'
          ? ` Échec(s) gardé(s) pour reprise : ${state.failed.length}.`
          : ''}
      </span>
      {pct !== null && state.phase !== 'waiting-network' && state.phase !== 'error'
        && state.phase !== 'done' && (
        <span className="dl-progress" role="progressbar"
          aria-label="Progression du téléchargement"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
          aria-valuetext={installing ? `${state.step}${state.stepDetail ? `, ${state.stepDetail}` : ''}` : `${pct} %`}>
          <span style={{ width: `${pct}%` }} />
        </span>
      )}
      {state.phase === 'waiting-network' && (
        <Btn cls="small accent" onClick={() => act((m) => m.continueOnMobileData())}>
          Continuer quand même
        </Btn>
      )}
      {state.phase === 'running' && (
        <Btn cls="small ghost" onClick={() => act((m) => m.pauseAutoDownloads())}>Pause</Btn>
      )}
      {state.phase === 'paused' && (
        <Btn cls="small accent" onClick={() => act((m) => m.resumeAutoDownloads())}>Reprendre</Btn>
      )}
      {(state.phase === 'retrying' || state.phase === 'error') && (
        <Btn cls="small accent" onClick={() => act((m) => m.retryAutoDownloads())}>Reprendre maintenant</Btn>
      )}
      {state.phase !== 'error' && state.phase !== 'done' && (
        <Btn cls="small ghost" onClick={() => act((m) => m.cancelAutoDownloads())}>Annuler</Btn>
      )}
      <Btn cls="small ghost" aria-label="Masquer la bannière" onClick={() => setHiddenKey(phaseKey)}>✕</Btn>
    </div>
  );
}
