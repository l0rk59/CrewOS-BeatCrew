// Bannière « Crew autonome » : visible dès l'ouverture (accueil + Agents).
// Les agents créent seuls un morceau complet ; Lorenzo n'a qu'à écouter,
// garder ou jeter. Pause/arrêt toujours à portée, aucun geste obligatoire.

import { useStore } from '../../state/store';

const session = () => import('../../state/session');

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

export function AutoCrewBanner() {
  const autoCrew = useStore((s) => s.autoCrew);
  const busy = useStore((s) => s.busy);
  const { status, message } = autoCrew;

  return (
    <section className="auto-crew-banner" aria-label="Crew autonome" aria-live="polite">
      <div className="auto-crew-text">
        <strong>
          {status === 'working'
            ? '🤖 La crew travaille toute seule…'
            : status === 'ready' || status === 'current' || status === 'preview'
              ? '🤖 La crew a créé un morceau pour toi'
              : status === 'off'
                ? '🤖 Crew autonome en pause'
                : status === 'error'
                ? '🤖 La crew n’a pas pu créer cette fois'
                : '🤖 Crew autonome active'}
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
        {status === 'working' && (
          <button
            type="button"
            className="btn small ghost"
            onClick={() => run((m) => m.stopCrew())}
          >
            Arrêter
          </button>
        )}
        {status !== 'working' && status !== 'off' && (
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => run((m) => m.requestAutoProposal())}
          >
            Demander un morceau à la crew
          </button>
        )}
        {status === 'off' ? (
          <button
            type="button"
            className="btn small accent"
            onClick={() => run((m) => m.resumeAutoCrew())}
          >
            Réactiver la crew autonome
          </button>
        ) : (
          status !== 'working' && (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => run((m) => m.pauseAutoCrew())}
            >
              Pause auto
            </button>
          )
        )}
      </div>
    </section>
  );
}
