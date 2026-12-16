/**
 * CrewOS — réglages AI Gateway et clés API, HORS du workspace.
 *
 * - Les réglages (fournisseurs, modèles, mode de confidentialité) vivent
 *   dans localStorage sous une clé séparée : ils ne partent jamais dans le
 *   bundle SyncBridge.
 * - Les clés API vivent par défaut en sessionStorage (effacées à la
 *   fermeture de l'onglet). L'utilisateur peut explicitement choisir de les
 *   mémoriser sur l'appareil (localStorage) avec avertissement.
 * - Sur Electron/Capacitor, le stockage sécurisé natif (safeStorage /
 *   Keystore) est la cible documentée (docs/AI.md) ; cette couche est le
 *   point d'intégration unique à remplacer.
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode,
} from 'react';
import {
  defaultAiSettings, providerById,
  type AiSettings, type Capability, type ProviderSlot,
} from './ai';
import { loadLocalJson, loadLocalText, persistLocalJson, removeLocal } from '../../state/storage-alerts';

const SETTINGS_KEY = 'crewos-ai-settings-v1';
const KEYS_SESSION = 'crewos-ai-keys-session';
const KEYS_LOCAL = 'crewos-ai-keys-local';
const USAGE_KEY = 'crewos-ai-usage-v1';

/** Migration défensive des anciens réglages (un slot unique par capacité). */
function migrateSettings(loaded: unknown): AiSettings {
  const base = defaultAiSettings();
  if (!loaded || typeof loaded !== 'object') return base;
  const raw = loaded as Record<string, unknown>;
  const modes = ['hybrid', 'local-only', 'cloud-first', 'ask'];
  const privacyMode = modes.includes(raw.privacyMode as string)
    ? (raw.privacyMode as AiSettings['privacyMode'])
    : base.privacyMode;
  const caps = (raw.capabilities ?? {}) as Record<string, unknown>;
  const capabilities = { ...base.capabilities };
  for (const cap of Object.keys(capabilities) as Capability[]) {
    const entry = caps[cap] as Record<string, unknown> | undefined;
    if (!entry) continue;
    if (entry.local || entry.cloud) {
      capabilities[cap] = {
        local: { ...base.capabilities[cap].local, ...(entry.local as object ?? {}) },
        cloud: { ...base.capabilities[cap].cloud, ...(entry.cloud as object ?? {}) },
      };
    } else if (typeof entry.providerId === 'string') {
      // Ancien format : ranger le slot selon la nature du fournisseur.
      const slot = entry as unknown as ProviderSlot;
      const kind = providerById(slot.providerId)?.kind ?? 'local';
      capabilities[cap] = {
        local: kind === 'local' ? slot : base.capabilities[cap].local,
        cloud: kind === 'cloud' ? slot : base.capabilities[cap].cloud,
      };
    }
  }
  return {
    privacyMode,
    capabilities,
    consents: { ...base.consents, ...((raw.consents as object) ?? {}) },
    dailyCloudBudget: typeof raw.dailyCloudBudget === 'number'
      ? raw.dailyCloudBudget : base.dailyCloudBudget,
    freeProviderPurpose: ['prototype', 'production', 'commercial'].includes(raw.freeProviderPurpose as string)
      ? (raw.freeProviderPurpose as AiSettings['freeProviderPurpose'])
      : base.freeProviderPurpose,
  };
}

interface Usage { date: string; cloudCalls: number }
function todayUsage(): Usage {
  const today = new Date().toISOString().slice(0, 10);
  const loaded = readJson<Usage>(localStorage, USAGE_KEY, { date: today, cloudCalls: 0 }, 'le compteur d’appels cloud CrewOS');
  return loaded.date === today ? loaded : { date: today, cloudCalls: 0 };
}

type KeyMap = Record<string, string>;

function readJson<T>(storage: Storage, key: string, fallback: T, label: string, quarantine = true): T {
  // Corrompu : quarantaine + alerte (jamais pour les clés API : la copie
  // dupliquerait un secret, voir storage-alerts).
  return loadLocalJson(key, fallback, { label, quarantine, storage });
}

interface AiStoreValue {
  settings: AiSettings;
  setSettings: (s: AiSettings) => void;
  keys: KeyMap;
  setKey: (providerId: string, key: string) => void;
  rememberKeys: boolean;
  setRememberKeys: (remember: boolean) => void;
  hasKey: (providerId: string) => boolean;
  getKey: (providerId: string) => string | undefined;
  /** Appels cloud consommés aujourd'hui (budget/quota). */
  cloudCallsToday: number;
  registerCloudCall: () => void;
}

const AiContext = createContext<AiStoreValue | null>(null);

export function AiProvider({ children }: { children: ReactNode }) {
  const [settings, setSettingsState] = useState<AiSettings>(() =>
    migrateSettings(readJson<unknown>(localStorage, SETTINGS_KEY, null, 'les réglages IA CrewOS')),
  );
  const [usage, setUsage] = useState<Usage>(() => todayUsage());
  const [rememberKeys, setRememberKeysState] = useState<boolean>(
    () => loadLocalText(KEYS_LOCAL, '\0absent', 'les clés IA CrewOS mémorisées') !== '\0absent',
  );
  const [keys, setKeys] = useState<KeyMap>(() => ({
    ...readJson<KeyMap>(localStorage, KEYS_LOCAL, {}, 'les clés IA CrewOS mémorisées', false),
    ...readJson<KeyMap>(sessionStorage, KEYS_SESSION, {}, 'les clés IA CrewOS de session', false),
  }));

  useEffect(() => {
    persistLocalJson(SETTINGS_KEY, settings, 'les réglages IA CrewOS');
  }, [settings]);

  const persistKeys = useCallback((next: KeyMap, remember: boolean) => {
    // Échec quota = alerte visible ; les clés restent en mémoire de session.
    if (remember) {
      persistLocalJson(KEYS_LOCAL, next, 'les clés IA CrewOS mémorisées');
      removeLocal(KEYS_SESSION, 'les clés IA CrewOS de session', sessionStorage);
    } else {
      persistLocalJson(KEYS_SESSION, next, 'les clés IA CrewOS de session', sessionStorage);
      removeLocal(KEYS_LOCAL, 'les clés IA CrewOS mémorisées');
    }
  }, []);

  const setSettings = useCallback((s: AiSettings) => setSettingsState(s), []);

  const setKey = useCallback((providerId: string, key: string) => {
    setKeys((prev) => {
      const next = { ...prev };
      if (key.trim()) next[providerId] = key.trim();
      else delete next[providerId];
      persistKeys(next, rememberKeys);
      return next;
    });
  }, [persistKeys, rememberKeys]);

  const setRememberKeys = useCallback((remember: boolean) => {
    setRememberKeysState(remember);
    persistKeys(keys, remember);
  }, [keys, persistKeys]);

  const registerCloudCall = useCallback(() => {
    setUsage((prev) => {
      const base = prev.date === new Date().toISOString().slice(0, 10)
        ? prev : { date: new Date().toISOString().slice(0, 10), cloudCalls: 0 };
      const next = { ...base, cloudCalls: base.cloudCalls + 1 };
      persistLocalJson(USAGE_KEY, next, 'le compteur d’appels cloud CrewOS');
      return next;
    });
  }, []);

  const value = useMemo<AiStoreValue>(() => ({
    settings,
    setSettings,
    keys,
    setKey,
    rememberKeys,
    setRememberKeys,
    hasKey: (providerId) => Boolean(keys[providerId]),
    getKey: (providerId) => keys[providerId],
    cloudCallsToday: usage.cloudCalls,
    registerCloudCall,
  }), [settings, setSettings, keys, setKey, rememberKeys, setRememberKeys, usage, registerCloudCall]);

  return <AiContext.Provider value={value}>{children}</AiContext.Provider>;
}

export function useAi(): AiStoreValue {
  const ctx = useContext(AiContext);
  if (!ctx) throw new Error('useAi doit être utilisé dans <AiProvider>');
  return ctx;
}
