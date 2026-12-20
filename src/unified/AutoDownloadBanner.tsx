// Bannière discrète du téléchargement automatique : progression,
// pause/reprise/annulation, feu vert explicite sur données mobiles.
// Apparaît quand quelque chose se télécharge, attend le Wi-Fi,
// attend sa reprise automatique après coupure, ou a échoué avec
// raison dite (lot dlfix : avant, échec = bannière disparue en
// silence, « ça se coupe tout seul »). Jamais bloquante, jamais modale.
import { useEffect, useState } from 'react';
import { errorFr } from '../core/util';
import {
  autoDownloadState, downloadPercent, retryCountdownMessage,
  subscribeAutoDownloads, type AutoDownloadState,
} from '../packs/auto-state';
import { formatBytesFr } from '../ui/format';
import { toast } from '../state/store';
import { Btn } from '../ui/Chip';
import { Icon } from '../ui/Icon';

const fmt = formatBytesFr;

export function AutoDownloadBanner() {
  const [state, setState] = useState<AutoDownloadState>(autoDownloadState);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => subscribeAutoDownloads(() => {
    setState(autoDownloadState());
    setNow(Date.now());
  }), []);
  // Masquée pour CE téléchargement seulement : un nouveau palier ou
  // une attente Wi-Fi réaffiche la bannière (avant : cachée pour toute
  // la session, feu vert données mobiles devenu introuvable).
  const phaseKey = `${state.phase}:${state.current ?? ''}:${state.phase === 'error' || state.phase === 'done' ? state.message ?? '' : ''}`;
  const [hiddenKey, setHiddenKey] = useState('');
  // Compte à rebours vivant (inf19) : en attente de reprise, le
  // « dans ~15 s » du message était figé jusqu'à la reprise.
  // Re-rendu chaque seconde, seulement pendant retrying.
  useEffect(() => {
    if (state.phase !== 'retrying' || !state.retryAt) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state.phase, state.retryAt]);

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
  // Plafond 99 % (inf19) : taille approximative, mais aussi
  // arrondi — 999/1000 ne doit pas afficher 100 % avant la fin.
  const pct = downloadPercent(state.received, state.total, {
    approxCap: state.totalApprox === true && state.phase !== 'done',
  });
  const message = state.phase === 'retrying'
    ? retryCountdownMessage(state.message, state.retryAt, now)
    : state.message;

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
      role="region"
      aria-label="Téléchargement automatique"
    >
      {/* inf23 : role=status sur toute la bannière annonçait chaque
          palier de progression (250 ms) et le compte à rebours de
          reprise chaque seconde. Annonce sr-only sur phase/élément/
          message seulement ; progression visible + progressbar. */}
      <span className="sr-only" role="status">
        {state.phase === 'error' || state.phase === 'done' || state.phase === 'waiting-network'
          ? message
          : state.current ? `${state.phase === 'paused' ? 'Téléchargement en pause' : 'Téléchargement automatique'} : ${state.current}` : message}
      </span>
      <Icon name="download" size={18} />
      <span style={{ flex: '1 1 220px', minWidth: 0 }}>
        {state.phase === 'waiting-network' || state.phase === 'retrying'
          || state.phase === 'error' || state.phase === 'done'
          ? message
          : state.current
            ? installing
              // 100 % téléchargé ≠ fini : l'installation se dit avec
              // son avancement réel (copie x/y, calibration…).
              // Pause pendant l'étape (inf17) : elle va au bout,
              // la bannière le dit au lieu de prétendre « en pause ».
              ? `${state.phase === 'paused' && state.step !== 'Préparation' ? 'En pause après l’étape en cours — ' : state.phase === 'paused' ? 'En pause — ' : ''}${state.step} : ${state.current}${state.stepDetail ? ` · ${state.stepDetail}` : ''}${state.queue.length ? ` · ensuite ${state.queue.length} élément${state.queue.length > 1 ? 's' : ''}` : ''}`
              : `${state.phase === 'paused' ? 'En pause' : 'Téléchargement automatique'} : ${state.current}${pct !== null ? ` · ${pct} % (${fmt(Math.min(state.received, state.total!))} / ${state.totalApprox ? '≈ ' : ''}${fmt(state.total!)})` : ''}${state.queue.length ? ` · ensuite ${state.queue.length} élément${state.queue.length > 1 ? 's' : ''}` : ''}`
            : message ?? 'Téléchargement automatique…'}
        {state.phase === 'running' && state.notice ? ` ${state.notice}` : ''}
        {(state.phase === 'running' || state.phase === 'retrying'
          || state.phase === 'waiting-network'
          || state.phase === 'paused') && state.foreground
          ? ` ${state.foreground}` : ''}
        {state.failed?.length && state.phase !== 'error'
          ? ` Échec(s) gardé(s) pour reprise : ${state.failed.length}.`
          : ''}
      </span>
      {installing && state.phase !== 'waiting-network' && state.phase !== 'error'
        && state.phase !== 'done' ? (
        // Installation (inf19) : barre indéterminée — avant, elle
        // restait à 100 % (octets téléchargés) pendant toute la
        // décompression/copie, comme si c'était fini ou figé.
        <span className="dl-progress" role="progressbar"
          aria-label="Progression du téléchargement"
          aria-valuetext={`${state.step}${state.stepDetail ? `, ${state.stepDetail}` : ''}`}>
          <span className="dl-progress-indeterminate" />
        </span>
      ) : pct !== null && state.phase !== 'waiting-network' && state.phase !== 'error'
        && state.phase !== 'done' && (
        <span className="dl-progress" role="progressbar"
          aria-label="Progression du téléchargement"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
          aria-valuetext={`${pct} %`}>
          <span style={{ width: `${pct}%` }} />
        </span>
      )}
      {state.phase === 'waiting-network' && (
        <Btn cls="small accent" onClick={() => act((m) => m.continueOnMobileData())}>
          Continuer quand même
        </Btn>
      )}
      {(state.phase === 'running' || state.phase === 'waiting-network'
        || state.phase === 'retrying') && (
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
      <Btn cls="small ghost" aria-label="Masquer la bannière" onClick={() => {
        setHiddenKey(phaseKey);
        requestAnimationFrame(() => {
          if (!document.activeElement || document.activeElement === document.body) {
            document.getElementById('unified-main')?.focus({ preventScroll: true });
          }
        });
      }}><Icon name="close" size={16} /></Btn>
    </div>
  );
}
