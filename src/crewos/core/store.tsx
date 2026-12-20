/**
 * CrewOS — store central React : contexte + reducer du noyau,
 * persistance locale (IndexedDB via persistence.ts, repli localStorage
 * explicite) et navigation entre modules.
 *
 * Le chargement est asynchrone et bloque l'affichage le temps de lire
 * IndexedDB (quelques ms en local) : afficher la démo puis la remplacer
 * risquerait d'écraser les vraies données si l'utilisateur touchait à
 * quoi que ce soit entre les deux, ou si la sauvegarde partait avant la
 * fin du chargement. Un échec de sauvegarde n'est plus jamais silencieux :
 * bandeau visible + statut exposé dans le contexte.
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState,
  type ReactNode,
} from 'react';
// Persistance en chunk paresseux (perf vague 2) : persistence.ts + idb.ts +
// phase.ts (~60 Ko source) ne sont utilisés que dans l'effet de chargement
// ci-dessous, jamais au premier rendu. L'import statique les mettait dans le
// chunk d'entrée parsé avant l'affichage sur Xiaomi/PC faible ; l'import
// dynamique les charge en parallèle du premier paint, et l'écran de
// chargement reste affiché jusqu'à la fin de load() comme avant.
import type { PersistenceStatus, WorkspacePersistence } from './persistence';
import { createInitialState, reducer, type Action } from './workspace';
import type { AppId, WorkspaceState } from './types';
import { LEARNING_TASTE_KEY } from '../../integration/taste-keys';

export interface Route {
  app: AppId;
  focusId?: string;
}

interface StoreValue {
  state: WorkspaceState;
  dispatch: (action: Action) => void;
  route: Route;
  navigate: (app: AppId, focusId?: string) => void;
  undo: () => void;
  canUndo: boolean;
  /** Persistance workspace (backup, quarantaine, snapshot) pour SyncBridge. */
  persistence: WorkspacePersistence | null;
  persistenceStatus: PersistenceStatus | null;
}

const StoreContext = createContext<StoreValue | null>(null);

const ALERT_PHASES = new Set(['quota', 'error', 'recovered', 'readonly-future', 'degraded', 'conflict']);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatchBase] = useReducer(reducer, undefined, createInitialState);
  const [route, setRoute] = useState<Route>({ app: 'hub' });
  const [past, setPast] = useState<WorkspaceState[]>([]);
  const [ready, setReady] = useState(false);
  const [persistence, setPersistence] = useState<WorkspacePersistence | null>(null);
  const [status, setStatus] = useState<PersistenceStatus | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  // Séquence des modifications locales (P2-1) : incrémentée synchronement
  // à chaque dispatch/undo, elle permet de détecter une modification
  // arrivée pendant le chargement async d'une adoption multi-onglet.
  const editSeqRef = useRef(0);

  // Chargement initial : slots IndexedDB → reprise previous → migration
  // legacy localStorage → quarantaine si corrompu (voir persistence.ts).
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      let mod: typeof import('./persistence');
      try {
        mod = await import('./persistence');
      } catch {
        // Chunk de persistance illisible (fichier local manquant/corrompu) :
        // ouvrir l'app sans persistance plutôt que rester bloqué sur
        // l'écran de chargement. persistence reste null, donc aucun effet
        // de sauvegarde ne peut écraser les données non lues ; le bandeau
        // d'alerte dit explicitement que rien ne sera enregistré.
        if (cancelled) return;
        setStatus({
          phase: 'error', backend: 'memory', lastSavedAt: null, dirty: true, quarantineCount: 0,
          message: 'Persistance indisponible : le module de stockage n’a pas pu se charger. Tes données existantes ne sont pas effacées, mais les modifications de cette session ne seront pas enregistrées. Recharge l’app ou réinstalle-la.',
        });
        setReady(true);
        return;
      }
      const instance = await mod.createWorkspacePersistence();
      if (cancelled) return;
      unsubscribe = instance.subscribe(setStatus);
      setPersistence(instance);
      setStatus(instance.getStatus());
      // Multi-onglet : un autre onglet a sauvegardé et cet onglet n'a rien
      // de non sauvegardé (la persistance ne nous appelle que dans ce cas) :
      // adopter son état silencieusement plutôt que travailler sur une base
      // périmée qui serait refusée à la prochaine sauvegarde.
      instance.setExternalChangeHandler(() => {
        const seqAtStart = editSeqRef.current;
        const stateAtStart = stateRef.current;
        void (async () => {
          // Adoption revérifiée après lecture (P2-1) : si l'utilisateur a
          // modifié pendant le chargement async, adoptExternalIfClean
          // refuse sans avancer la base — la modification locale n'est
          // ni écrasée par le sync, ni autorisée à écraser l'autre onglet
          // (elle partira en slot conflit à la sauvegarde).
          const adopted = await instance.adoptExternalIfClean(
            () => !cancelled && editSeqRef.current === seqAtStart && stateRef.current === stateAtStart,
          );
          if (cancelled || !adopted) return;
          // Undo purgé à l'adoption : les états d'avant appartiennent à
          // l'ancienne base ; les restaurer réécrirait par-dessus la
          // version de l'autre onglet.
          setPast([]);
          dispatchBase({ type: 'workspace/sync', state: adopted });
        })();
      });
      const outcome = await instance.load();
      if (cancelled) return;
      if (outcome.state) {
        dispatchBase({
          type: 'workspace/replace',
          state: outcome.state,
          message: outcome.message,
        });
      }
      setReady(true);
      void mod.requestPersistentStorage();
      // Alerte quota proactive : prévenir avant le mur, pas après.
      const estimate = await mod.storageEstimate();
      if (!cancelled && estimate && estimate.ratio > 0.9) {
        console.warn(
          `Stockage CrewOS à ${Math.round(estimate.ratio * 100)} % du quota ` +
            `(${(estimate.usageBytes / 1024 / 1024).toFixed(0)} Mo / ${(estimate.quotaBytes / 1024 / 1024).toFixed(0)} Mo).`,
        );
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  // Sauvegarde coalescée par la couche persistance ; jamais avant la fin
  // du chargement (on écraserait les données pas encore lues).
  useEffect(() => {
    if (!ready || !persistence) return;
    void persistence.save(state);
  }, [state, ready, persistence]);

  // Pont goût (vague 2) : learning.taste miroité en localStorage pour
  // que la génération BeatCrew lise le même système de goût effectif
  // (affinités genre/blueprint/ambiance), sans ouvrir IndexedDB.
  useEffect(() => {
    if (!ready) return;
    try {
      const taste = state.learning?.taste ?? {};
      if (Object.keys(taste).length) {
        window.localStorage.setItem(LEARNING_TASTE_KEY, JSON.stringify(taste));
      } else {
        window.localStorage.removeItem(LEARNING_TASTE_KEY);
      }
    } catch {
      // Quota/indisponible : le workspace reste la source, pont dégradé dit.
    }
  }, [state.learning?.taste, ready]);

  // Crash/fermeture : vider la file d'écriture dès que la page se cache.
  useEffect(() => {
    if (!persistence) return;
    const flush = () => void persistence.save(stateRef.current);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [persistence]);

  const dispatch = useCallback((action: Action) => {
    editSeqRef.current++;
    if (action.type === 'workspace/sync') {
      // Adoption/rechargement externe (SyncBridge inclus) : purger l'undo,
      // ses états sont basés sur l'ancienne révision.
      setPast([]);
    } else {
      setPast((p) => [...p.slice(-29), state]);
    }
    dispatchBase(action);
  }, [state]);
  const undo = useCallback(() => {
    editSeqRef.current++;
    setPast((p) => {
      const prev = p[p.length - 1];
      if (prev) dispatchBase({ type: 'workspace/replace', state: prev, message: 'Annulation (undo) appliquée.' });
      return p.slice(0, -1);
    });
  }, []);
  const navigate = useCallback((app: AppId, focusId?: string) => {
    setRoute({ app, focusId });
    window.scrollTo({ top: 0 });
  }, []);

  const value = useMemo(
    () => ({
      state, dispatch, route, navigate, undo,
      canUndo: past.length > 0, persistence, persistenceStatus: status,
    }),
    [state, dispatch, route, navigate, undo, past.length, persistence, status],
  );

  if (!ready) {
    return (
      <div role="status" aria-live="polite" style={{ padding: '2rem', textAlign: 'center' }}>
        {/* inf18 a11y : titre de page présent dès le chargement (chunk/IDB lents) */}
        <h1>CrewOS BeatCrew</h1>
        <p>Chargement du workspace CrewOS…</p>
      </div>
    );
  }

  const showAlert = status !== null && ALERT_PHASES.has(status.phase) && dismissed !== status.message;

  return (
    <StoreContext.Provider value={value}>
      {showAlert && (
        <div
          role="alert"
          style={{
            display: 'flex', gap: '0.75rem', alignItems: 'flex-start',
            padding: '0.75rem 1rem', margin: '0.5rem',
            border: '1px solid currentColor', borderRadius: '0.5rem',
          }}
        >
          <span style={{ flex: 1 }}>
            <span aria-hidden="true">{status.phase === 'quota' || status.phase === 'error' || status.phase === 'conflict' ? '⚠️ ' : 'ℹ️ '}</span>
            {status.message}
            {status.quarantineCount > 0 &&
              ` (${status.quarantineCount} entrée(s) en quarantaine, exportables depuis SyncBridge.)`}
          </span>
          {status.phase !== 'quota' && status.phase !== 'readonly-future' && status.phase !== 'conflict' && (
            <button onClick={() => setDismissed(status.message)} aria-label="Masquer l’alerte de stockage" style={{ minWidth: 24, minHeight: 24 }}>
              {/* SVG, pas un glyphe ✕ seul : axe classe le glyphe en contraste
                  incomplete non vérifié (inf17/inf18), échec dès que l'alerte
                  stockage est visible (état dégradé/récupéré). */}
              <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor"
                strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>
      )}
      {children}
    </StoreContext.Provider>
  );
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore doit être utilisé dans <StoreProvider>');
  return ctx;
}
