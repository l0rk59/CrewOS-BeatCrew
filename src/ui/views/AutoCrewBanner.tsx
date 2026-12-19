// Bannière « Crew autonome » (accueil + Agents).
// Pleine seulement quand une décision attend Lorenzo (écouter /
// garder / jeter, erreur) ; discrète et repliée quand c'est juste
// informatif (idle, pause, en création) ; fermable partout par une
// croix claire, mémorisée pour la journée et l'état concerné — une
// nouvelle proposition réaffiche, le même encadré fermé ne revient
// pas (bug terrain 2026-12-17 : « ne s'enlève jamais »).

import { useEffect, useState } from 'react';
import { toast, useStore } from '../../state/store';
import {
  autoCrewBannerMode, autoCrewCompactSub, autoCrewDismissKey, localDayKey,
} from '../../integration/auto-crew-state';
import { requestUnifiedNavigate } from '../../unified/navigate-event';
import { errorFr } from '../../core/util';
import { Btn } from '../Chip';

const session = () => import('../../state/session');

// Une seule action verdict en vol (lot fiab5) : Garder puis Jeter en
// double tap concurrent laissait deux états contradictoires (projet
// ouvert + « proposition écartée »), verdicts appris en double.
let actionInFlight = false;
const DISMISS_KEY = 'crewos-beatcrew:auto-crew-banner-dismissed';

// Aucun clic mort silencieux : si le chunk session ne charge pas,
// l'erreur s'affiche en toast (visible dans la coquille unifiée).
type SessionFn = (m: typeof import('../../state/session')) => unknown;
const run = (fn: SessionFn) => {
  void session().then(fn).catch((e: unknown) => {
    toast(
      `Action impossible : ${errorFr(e)}. Réessaie dans un instant.`,
      'error',
    );
  });
};
// Verdicts seulement (écouter/garder/retoucher/jeter/revenir) : la
// garde ne doit jamais bloquer Arrêter/Pause pendant une génération.
const runVerdict = (fn: SessionFn, setPending: (v: boolean) => void) => {
  if (actionInFlight) return;
  actionInFlight = true;
  setPending(true);
  void session().then(fn).catch((e: unknown) => {
    toast(
      `Action impossible : ${errorFr(e)}. Réessaie dans un instant.`,
      'error',
    );
  }).finally(() => {
    actionInFlight = false;
    setPending(false);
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
  const [pending, setPending] = useState(false);
  const act = (fn: SessionFn) => runVerdict(fn, setPending);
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
      className="btn small ghost auto-crew-close"
      aria-label="Fermer cet encadré (il reviendra pour une nouvelle proposition)"
      title="Fermer"
      onClick={dismiss}
    >
      ✕
    </button>
  );

  // États informatifs et erreur : une ligne discrète, pas un encadré
  // permanent (audit vécu premier lancement : l'erreur pleine
  // s'empilait sur tout le reste ; message + Réessayer restent).
  if (autoCrewBannerMode(status) === 'compact') {
    return (
      <section className="auto-crew-banner compact" aria-label="Crew autonome" aria-live="polite">
        <span className="auto-crew-compact-text">
          {status === 'working'
            ? `🤖 La crew crée un morceau toute seule…`
            : status === 'off'
              ? '🤖 Crew autonome en pause'
              : status === 'error'
                ? '🤖 La crew n’a pas pu créer cette fois'
                : '🤖 Crew autonome active'}
          {/* Le message répète souvent le titre (audits inf13/inf16) :
              ne pas le dire deux fois. */}
          <span className="auto-crew-compact-sub"> {autoCrewCompactSub(status, message)}</span>
        </span>
        <div className="auto-crew-actions">
          {status === 'working' ? (
            <Btn cls="small ghost" onClick={() => run((m) => m.stopCrew())}>
              Arrêter
            </Btn>
          ) : status === 'error' ? (
            <>
              <Btn cls="small accent" disabled={busy} onClick={() => run((m) => m.requestAutoProposal())}>
                {busy ? 'La crew travaille…' : 'Réessayer'}
              </Btn>
              <Btn cls="small ghost" onClick={() => run((m) => m.pauseAutoCrew())}>
                Pause auto
              </Btn>
            </>
          ) : status === 'off' ? (
            <Btn cls="small accent" onClick={() => run((m) => m.resumeAutoCrew())}>
              Réactiver
            </Btn>
          ) : (
            <>
              <button
                className="btn small"
                disabled={busy}
                onClick={() => run((m) => m.requestAutoProposal())}
              >
                {busy ? 'La crew travaille…' : 'Demander un morceau'}
              </button>
              <Btn cls="small ghost" onClick={() => run((m) => m.pauseAutoCrew())}>
                Pause auto
              </Btn>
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
            className="btn small accent"
            disabled={pending}
            onClick={() => act((m) => m.previewAutoProposal())}
          >
            ▶ Écouter{status === 'ready' ? ' (aperçu)' : ''}
          </button>
        )}
        {(status === 'ready' || status === 'preview') && (
          <button
            className="btn small accent"
            disabled={pending}
            onClick={() => act((m) => m.keepAutoProposal(status !== 'preview'))}
          >
            Garder
          </button>
        )}
        {(status === 'ready' || status === 'preview' || status === 'current') && (
          <button
            className="btn small"
            title="Ouvrir la proposition et la retoucher avec la crew (sans verdict forcé)"
            disabled={pending}
            onClick={() => {
              const go = () => requestUnifiedNavigate({ destId: 'creer', anchor: 'panneau-discussion' });
              if (status === 'ready') act((m) => m.previewAutoProposal().then(go));
              else go();
            }}
          >
            Retoucher
          </button>
        )}
        {status === 'preview' && (
          <button
            className="btn small"
            disabled={pending}
            onClick={() => act((m) => m.returnFromAutoPreview())}
          >
            Revenir à mon projet
          </button>
        )}
        {(status === 'ready' || status === 'preview') && (
          <button
            className="btn small ghost"
            disabled={pending}
            onClick={() => act((m) => m.discardAutoProposal())}
          >
            Jeter
          </button>
        )}
        {status === 'error' && (
          <button
            className="btn small accent"
            disabled={busy}
            onClick={() => run((m) => m.requestAutoProposal())}
          >
            {busy ? 'La crew travaille…' : 'Réessayer'}
          </button>
        )}
        {status !== 'preview' && (
          <Btn cls="small ghost" onClick={() => run((m) => m.pauseAutoCrew())}>
            Pause auto
          </Btn>
        )}
        {closeButton}
      </div>
    </section>
  );
}
