/**
 * CrewOS — store central React : contexte + reducer du noyau,
 * persistance locale (localStorage) et navigation entre modules.
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useReducer, useState,
  type ReactNode,
} from 'react';
import { createInitialState, reducer, validateBundle, exportBundle, type Action } from './workspace';
import type { AppId, WorkspaceState } from './types';

const STORAGE_KEY = 'crewos-workspace-v1';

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
}

const StoreContext = createContext<StoreValue | null>(null);

function loadInitial(): WorkspaceState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      // Réutilise la validation stricte du bundle pour ne jamais charger
      // un état corrompu ou d'une autre version.
      const wrapped = JSON.stringify({ ...exportBundle(JSON.parse(raw) as WorkspaceState) });
      const result = validateBundle(wrapped);
      if (result.ok) return result.state;
    }
  } catch {
    /* stockage indisponible ou corrompu : repartir sur la démo */
  }
  return createInitialState();
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatchBase] = useReducer(reducer, undefined, loadInitial);
  const [route, setRoute] = useState<Route>({ app: 'hub' });
  const [past, setPast] = useState<WorkspaceState[]>([]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* quota plein : l'app continue en mémoire, SyncBridge permet l'export */
    }
  }, [state]);

  const dispatch = useCallback((action: Action) => {
    setPast((p) => [...p.slice(-29), state]);
    dispatchBase(action);
  }, [state]);
  const undo = useCallback(() => {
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
    () => ({ state, dispatch, route, navigate, undo, canUndo: past.length > 0 }),
    [state, dispatch, route, navigate, undo, past.length],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore doit être utilisé dans <StoreProvider>');
  return ctx;
}
