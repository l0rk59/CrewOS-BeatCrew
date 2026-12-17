// Bannière « Crew autonome » (accueil + Agents).
// Pleine seulement quand une décision attend Lorenzo (écouter /
// garder / jeter, erreur) ; discrète et repliée quand c'est juste
// informatif (idle, pause, en création) ; fermable partout par une
// croix claire, mémorisée pour la journée et l'état concerné — une
// nouvelle proposition réaffiche, le même encadré fermé ne revient
// pas (bug terrain 2026-12-17 : « ne s'enlève jamais »).

import { useEffect, useState } from 'react';
import { useStore } from '../../state/store';
import {
  autoCrewBannerMode, autoCrewDismissKey, localDayKey,
} from '../../integration/auto-crew-state';

const session = () => import('../../state/session');
const DISMISS_KEY = 'crewos-beatcrew:auto-crew-banner-dismissed';

// Aucun clic mort silencieux : si le chunk session ne charge pas,
// l'erreur s'affiche en toast (visible dans la coquille unifiée).
const run = (fn: (m: typeof import('../../state/session')) => unknown) => {
  void session().then(fn).catch((e: unknown) => {
    useStore.getState().toast(
      `Action impossible : ${e instanceof Error ? e.message : 'erreur inconnue'}. Réessaie dans un instant.`,
      'error',
    );
  });
};

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

export function AutoCrewBanner() {
  const autoCrew = useStore((s) => s.autoCrew);
  const busy = useStore((s) => s.busy);
  const { status, message } = autoCrew;
  const [dismissedKey, setDismissedKey] = useState<string | null>(readDismissed);
  const key = autoCrewDismissKey(autoCrew, localDayKey());

  // Un autre onglet/surface a fermé : rester cohérent.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === DISMISS_KEY) setDismissedKey(e.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  if (dismissedKey === key) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, key);
    } catch {
      /* stockage refusé : fermeture pour cette session au moins */
    }
    setDismissedKey(key);
  };

  const closeButton = (
    <button
      type="button"
      className="btn small ghost auto-crew-close"
      aria-label="Fermer cet encadré (il reviendra pour une nouvelle proposition)"
      title="Fermer"
      onClick={dismiss}
    >
      ✕
    </button>
  );

  // États informatifs : une ligne discrète, pas un encadré permanent.
  if (autoCrewBannerMode(status) === 'compact') {
    return (
      <section className="auto-crew-banner compact" aria-label="Crew autonome" aria-live="polite">
        <span className="auto-crew-compact-text">
          {status === 'working'
            ? `🤖 La crew crée un morceau toute seule…`
            : status === 'off'
              ? '🤖 Crew autonome en pause'
              : '🤖 Crew autonome active'}
          <span className="auto-crew-compact-sub"> {message}</span>
        </span>
        <div className="auto-crew-actions">
          {status === 'working' ? (
            <button type="button" className="btn small ghost" onClick={() => run((m) => m.stopCrew())}>
              Arrêter
            </button>
          ) : status === 'off' ? (
            <button type="button" className="btn small accent" onClick={() => run((m) => m.resumeAutoCrew())}>
              Réactiver
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => run((m) => m.requestAutoProposal())}
              >
                Demander un morceau
              </button>
              <button type="button" className="btn small ghost" onClick={() => run((m) => m.pauseAutoCrew())}>
                Pause auto
              </button>
            </>
          )}
          {closeButton}
        </div>
      </section>
    );
  }

  return (
    <section className="auto-crew-banner" aria-label="Crew autonome" aria-live="polite">
      <div className="auto-crew-text">
        <strong>
          {status === 'error'
            ? '🤖 La crew n’a pas pu créer cette fois'
            : '🤖 La crew a créé un morceau pour toi'}
        </strong>
        <span>{message}</span>
      </div>
      <div className="auto-crew-actions">
        {(status === 'ready' || status === 'current') && (
          <button
            type="button"
            className="btn small accent"
            onClick={() => run((m) => (status === 'ready' ? m.previewAutoProposal() : m.keepAutoProposal(true)))}
          >
            ▶ Écouter{status === 'ready' ? ' (aperçu)' : ''}
          </button>
        )}
        {(status === 'ready' || status === 'preview') && (
          <button
            type="button"
            className="btn small accent"
            onClick={() => run((m) => m.keepAutoProposal(status !== 'preview'))}
          >
            Garder
          </button>
        )}
        {status === 'preview' && (
          <button
            type="button"
            className="btn small"
            onClick={() => run((m) => m.returnFromAutoPreview())}
          >
            Revenir à mon projet
          </button>
        )}
        {(status === 'ready' || status === 'preview') && (
          <button
            type="button"
            className="btn small ghost"
            onClick={() => run((m) => m.discardAutoProposal())}
          >
            Jeter
          </button>
        )}
        {status === 'error' && (
          <button
            type="button"
            className="btn small accent"
            disabled={busy}
            onClick={() => run((m) => m.requestAutoProposal())}
          >
            Réessayer
          </button>
        )}
        {status !== 'preview' && (
          <button type="button" className="btn small ghost" onClick={() => run((m) => m.pauseAutoCrew())}>
            Pause auto
          </button>
        )}
        {closeButton}
      </div>
    </section>
  );
}
