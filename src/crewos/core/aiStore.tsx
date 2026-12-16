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
  };
}

interface Usage { date: string; cloudCalls: number }
function todayUsage(): Usage {
  const today = new Date().toISOString().slice(0, 10);
  const loaded = readJson<Usage>(localStorage, USAGE_KEY, { date: today, cloudCalls: 0 });
  return loaded.date === today ? loaded : { date: today, cloudCalls: 0 };
}

type KeyMap = Record<string, string>;

function readJson<T>(storage: Storage, key: string, fallback: T): T {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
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
    migrateSettings(readJson<unknown>(localStorage, SETTINGS_KEY, null)),
  );
  const [usage, setUsage] = useState<Usage>(() => todayUsage());
  const [rememberKeys, setRememberKeysState] = useState<boolean>(
    () => localStorage.getItem(KEYS_LOCAL) !== null,
  );
  const [keys, setKeys] = useState<KeyMap>(() => ({
    ...readJson<KeyMap>(localStorage, KEYS_LOCAL, {}),
    ...readJson<KeyMap>(sessionStorage, KEYS_SESSION, {}),
  }));

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch { /* stockage plein/indisponible */ }
  }, [settings]);

  const persistKeys = useCallback((next: KeyMap, remember: boolean) => {
    try {
      if (remember) {
        localStorage.setItem(KEYS_LOCAL, JSON.stringify(next));
        sessionStorage.removeItem(KEYS_SESSION);
      } else {
        sessionStorage.setItem(KEYS_SESSION, JSON.stringify(next));
        localStorage.removeItem(KEYS_LOCAL);
      }
    } catch { /* idem */ }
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
      try { localStorage.setItem(USAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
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
