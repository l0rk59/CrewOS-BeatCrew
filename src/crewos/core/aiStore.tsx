/**
 * CrewOS — réglages AI Gateway et clés API, HORS du workspace.
 *
 * - Les réglages (fournisseurs, modèles, mode de confidentialité) vivent
 *   dans localStorage sous une clé séparée : ils ne partent jamais dans le
 *   bundle SyncBridge. Relecture strictement normalisée : consentements
 *   booléens exacts, budget borné fail-closed, slots typés.
 * - Les clés API vivent dans le coffre système unifié (safeStorage
 *   Electron / Keystore Android via platform.secretGet/Set), sous les
 *   mêmes noms `free-provider-<id>` que les réglages BeatCrew : une seule
 *   clé Groq/OpenRouter/Gemini/Cloudflare pour toute l'app. Écriture et
 *   effacement sont vérifiés par relecture du coffre.
 * - Sans coffre chiffré (navigateur) : sessionStorage par défaut ;
 *   localStorage seulement si l'utilisateur coche explicitement
 *   « mémoriser » (consentement). Sous Linux basic_text (simple
 *   obfuscation), ce même consentement est requis pour le coffre.
 * - Les anciennes copies session/local sont migrées vers le coffre puis
 *   effacées (effacement vérifié) dès qu'un coffre est disponible.
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import {
  defaultAiSettings, normalizeDailyCloudBudget, providerById,
  type AiSettings, type Capability, type ProviderSlot,
} from './ai';
import { loadLocalJson, loadLocalText, persistLocalJson, removeLocal } from '../../state/storage-alerts';
import {
  initSecureStore, secretGet, secretSet, secretStoreKind, type SecretStoreKind,
} from '../../platform';
import {
  crewosIdForFreeProvider, emitFreeProviderKeyErased, freeProviderIdForCrewos,
  onFreeProviderKeyErased,
} from '../../integration/free-provider-key-events';

const SETTINGS_KEY = 'crewos-ai-settings-v1';
const KEYS_SESSION = 'crewos-ai-keys-session';
const KEYS_LOCAL = 'crewos-ai-keys-local';
const USAGE_KEY = 'crewos-ai-usage-v1';
const REMEMBER_FLAG = 'crewos-ai-remember-keys';

/**
 * Nom de secret coffre unifié pour un fournisseur CrewOS à clé — identique
 * aux réglages fournisseurs gratuits BeatCrew (free-provider-ui.ts) et aux
 * allowlists natives Electron/Android. null : fournisseur sans clé.
 */
export function crewosKeySecretName(providerId: string): string | null {
  switch (providerId) {
    case 'groq': return 'free-provider-groq';
    case 'openrouter': return 'free-provider-openrouter-free';
    case 'gemini': return 'free-provider-gemini';
    case 'cloudflare': return 'free-provider-cloudflare';
    default: return null;
  }
}

const KEY_PROVIDER_IDS = ['groq', 'openrouter', 'gemini', 'cloudflare'] as const;

function normalizeSlot(raw: unknown): ProviderSlot {
  const r = (typeof raw === 'object' && raw !== null && !Array.isArray(raw))
    ? raw as Record<string, unknown> : {};
  const providerId = typeof r.providerId === 'string' && providerById(r.providerId) ? r.providerId : '';
  return {
    providerId,
    baseUrl: typeof r.baseUrl === 'string' ? r.baseUrl.trim().slice(0, 512) : '',
    model: typeof r.model === 'string' ? r.model.trim().slice(0, 200) : '',
  };
}

/**
 * Normalisation défensive complète des réglages relus (ancien format un
 * slot par capacité inclus). Consentements : seul `true` booléen vaut
 * accord — une chaîne "false" hostile ne doit jamais autoriser le cloud.
 * Budget : normalizeDailyCloudBudget (fail-closed, jamais illimité par
 * corruption). Slots : fournisseur connu, champs bornés.
 */
export function normalizeAiSettings(loaded: unknown): AiSettings {
  const base = defaultAiSettings();
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) return base;
  const raw = loaded as Record<string, unknown>;
  const modes = ['hybrid', 'local-only', 'cloud-first', 'ask'];
  const privacyMode = modes.includes(raw.privacyMode as string)
    ? (raw.privacyMode as AiSettings['privacyMode'])
    : base.privacyMode;
  const caps = (typeof raw.capabilities === 'object' && raw.capabilities !== null && !Array.isArray(raw.capabilities))
    ? raw.capabilities as Record<string, unknown> : {};
  const capabilities = { ...base.capabilities };
  for (const cap of Object.keys(capabilities) as Capability[]) {
    const entry = caps[cap];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    if (e.local || e.cloud) {
      capabilities[cap] = { local: normalizeSlot(e.local), cloud: normalizeSlot(e.cloud) };
    } else if (typeof e.providerId === 'string') {
      // Ancien format : ranger le slot selon la nature du fournisseur
      // (la classification local/cloud réelle se fait ensuite par URL).
      const slot = normalizeSlot(e);
      const kind = providerById(slot.providerId)?.kind ?? 'local';
      capabilities[cap] = {
        local: kind === 'local' ? slot : base.capabilities[cap].local,
        cloud: kind === 'cloud' ? slot : base.capabilities[cap].cloud,
      };
    }
  }
  const consentsRaw = (typeof raw.consents === 'object' && raw.consents !== null && !Array.isArray(raw.consents))
    ? raw.consents as Record<string, unknown> : {};
  return {
    privacyMode,
    capabilities,
    consents: {
      audioCloud: consentsRaw.audioCloud === true,
      sensitiveCloud: consentsRaw.sensitiveCloud === true,
    },
    dailyCloudBudget: normalizeDailyCloudBudget(raw.dailyCloudBudget),
    freeProviderPurpose: ['prototype', 'production', 'commercial'].includes(raw.freeProviderPurpose as string)
      ? (raw.freeProviderPurpose as AiSettings['freeProviderPurpose'])
      : base.freeProviderPurpose,
  };
}

interface Usage { date: string; cloudCalls: number }
function todayUsage(): Usage {
  const today = new Date().toISOString().slice(0, 10);
  const loaded = readJson<Usage>(localStorage, USAGE_KEY, { date: today, cloudCalls: 0 }, 'le compteur d’appels cloud CrewOS');
  const calls = typeof loaded.cloudCalls === 'number' && Number.isFinite(loaded.cloudCalls)
    ? Math.max(0, Math.floor(loaded.cloudCalls)) : 0;
  return loaded.date === today ? { date: today, cloudCalls: calls } : { date: today, cloudCalls: 0 };
}

type KeyMap = Record<string, string>;

/**
 * Filtre les clés lues au coffre au démarrage (résidu vague 5) : une
 * clé dont l'epoch a bougé depuis le début du chargement async a été
 * effacée (ou remplacée) entre-temps — la réinjecter via setKeys
 * ressusciterait une clé effacée. Seules les clés à epoch inchangée
 * sont appliquées.
 */
export function filterVaultKeysByEpoch(
  fromVault: KeyMap,
  epochAtStart: ReadonlyMap<string, number>,
  currentEpochs: ReadonlyMap<string, number>,
): KeyMap {
  const out: KeyMap = {};
  for (const [id, value] of Object.entries(fromVault)) {
    if ((currentEpochs.get(id) ?? 0) === (epochAtStart.get(id) ?? 0)) out[id] = value;
  }
  return out;
}

function readJson<T>(storage: Storage, key: string, fallback: T, label: string, quarantine = true): T {
  // Corrompu : quarantaine + alerte (jamais pour les clés API : la copie
  // dupliquerait un secret, voir storage-alerts).
  return loadLocalJson(key, fallback, { label, quarantine, storage });
}

/** Ne garde que les clés des fournisseurs connus, bornées. */
function normalizeKeyMap(raw: unknown): KeyMap {
  const out: KeyMap = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const id of KEY_PROVIDER_IDS) {
    const v = (raw as Record<string, unknown>)[id];
    if (typeof v === 'string' && v.trim()) out[id] = v.trim().slice(0, 1024);
  }
  return out;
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
  /** Coffre disponible sur cet appareil (sondé au démarrage). */
  keyStoreKind: SecretStoreKind;
  /** Échec coffre/effacement vérifié, à afficher (jamais silencieux). */
  keyVaultError: string;
  /** Appels cloud consommés aujourd'hui (budget/quota). */
  cloudCallsToday: number;
  registerCloudCall: () => void;
}

const AiContext = createContext<AiStoreValue | null>(null);

export function AiProvider({ children }: { children: ReactNode }) {
  const [settings, setSettingsState] = useState<AiSettings>(() =>
    normalizeAiSettings(readJson<unknown>(localStorage, SETTINGS_KEY, null, 'les réglages IA CrewOS')),
  );
  const [usage, setUsage] = useState<Usage>(() => todayUsage());
  const [rememberKeys, setRememberKeysState] = useState<boolean>(
    // Consentement persisté à part : après migration coffre, les copies
    // navigateur sont effacées, mais le consentement basic_text doit
    // survivre pour relire le coffre au démarrage suivant.
    () => loadLocalText(REMEMBER_FLAG, '', 'le consentement mémoriser CrewOS') === '1'
      || loadLocalText(KEYS_LOCAL, '\0absent', 'les clés IA CrewOS mémorisées') !== '\0absent',
  );
  const [keys, setKeys] = useState<KeyMap>(() => ({
    ...normalizeKeyMap(readJson<unknown>(localStorage, KEYS_LOCAL, {}, 'les clés IA CrewOS mémorisées', false)),
    ...normalizeKeyMap(readJson<unknown>(sessionStorage, KEYS_SESSION, {}, 'les clés IA CrewOS de session', false)),
  }));
  const [keyStoreKind, setKeyStoreKind] = useState<SecretStoreKind>(() => secretStoreKind());
  const [keyVaultError, setKeyVaultError] = useState('');
  const keysRef = useRef(keys);
  const rememberRef = useRef(rememberKeys);
  // Epoch d'effacement par fournisseur : incrémenté à chaque effacement
  // (complet ou purge coffre seule) et à chaque saisie, pour qu'un
  // chargement coffre async démarré avant ne réinjecte pas une clé
  // effacée/remplacée pendant l'attente (voir filterVaultKeysByEpoch).
  const keyEpochRef = useRef(new Map<string, number>());
  const bumpKeyEpoch = useCallback((providerId: string) => {
    keyEpochRef.current.set(providerId, (keyEpochRef.current.get(providerId) ?? 0) + 1);
  }, []);
  useEffect(() => { keysRef.current = keys; }, [keys]);
  useEffect(() => { rememberRef.current = rememberKeys; }, [rememberKeys]);

  useEffect(() => {
    persistLocalJson(SETTINGS_KEY, normalizeAiSettings(settings), 'les réglages IA CrewOS');
  }, [settings]);

  /** Copies navigateur (session ou local selon consentement), hors coffre. */
  const persistBrowserKeys = useCallback((next: KeyMap, remember: boolean) => {
    if (remember) {
      persistLocalJson(KEYS_LOCAL, next, 'les clés IA CrewOS mémorisées');
      removeLocal(KEYS_SESSION, 'les clés IA CrewOS de session', sessionStorage);
    } else {
      persistLocalJson(KEYS_SESSION, next, 'les clés IA CrewOS de session', sessionStorage);
      removeLocal(KEYS_LOCAL, 'les clés IA CrewOS mémorisées');
    }
  }, []);

  /** Efface les copies navigateur et vérifie qu'elles ont disparu. */
  const eraseBrowserCopies = useCallback((): boolean => {
    removeLocal(KEYS_LOCAL, 'les clés IA CrewOS mémorisées');
    removeLocal(KEYS_SESSION, 'les clés IA CrewOS de session', sessionStorage);
    try {
      return localStorage.getItem(KEYS_LOCAL) === null && sessionStorage.getItem(KEYS_SESSION) === null;
    } catch {
      return false;
    }
  }, []);

  const vaultUsable = useCallback(
    (kind: SecretStoreKind) => kind === 'secure' || (kind === 'basic' && rememberRef.current),
    [],
  );

  // Invalidation croisée : un effacement depuis les Réglages BeatCrew
  // retire la clé de l'état React CrewOS (et des copies navigateur si
  // elles existent), sinon elle reste utilisable ici après « Effacer ».
  useEffect(() => onFreeProviderKeyErased((event) => {
    const id = crewosIdForFreeProvider(event.providerId);
    if (!id) return;
    // Même en purge coffre seule : un chargement coffre en cours ne
    // doit pas réinjecter la copie purgée. Mais la clé de session
    // reste (promesse du décochage consentement) : on ne vide rien.
    bumpKeyEpoch(id);
    if (event.source === 'crewos' || event.scope === 'vault-only') return;
    if (!keysRef.current[id]) return;
    const next = { ...keysRef.current };
    delete next[id];
    keysRef.current = next;
    setKeys(next);
    try {
      if (localStorage.getItem(KEYS_LOCAL) !== null || sessionStorage.getItem(KEYS_SESSION) !== null) {
        persistBrowserKeys(next, rememberRef.current);
      }
    } catch { /* copies navigateur illisibles : l'état React est déjà purgé */ }
  }), [bumpKeyEpoch, persistBrowserKeys]);

  // Démarrage : sonder le coffre, charger les clés du coffre unifié,
  // migrer les anciennes copies navigateur puis les effacer (vérifié).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const kind = await initSecureStore();
      if (cancelled) return;
      setKeyStoreKind(kind);
      if (kind === 'none') return;
      if (!vaultUsable(kind)) {
        // basic_text sans consentement : ne pas LIRE le coffre obfusqué
        // au démarrage (une ancienne copie ne doit pas ressusciter dans
        // l'état React) ; les clés navigateur restent telles quelles.
        return;
      }
      const epochAtStart = new Map(keyEpochRef.current);
      const fromVault: KeyMap = {};
      for (const id of KEY_PROVIDER_IDS) {
        const name = crewosKeySecretName(id)!;
        const value = await secretGet(name);
        if (value?.trim()) fromVault[id] = value.trim().slice(0, 1024);
      }
      if (cancelled) return;
      // Migration : une clé navigateur absente du coffre y est rangée
      // (readback vérifié) avant effacement des copies navigateur.
      let migrationOk = true;
      for (const id of KEY_PROVIDER_IDS) {
        // Effacée/remplacée pendant le chargement : ne pas migrer
        // l'ancienne copie navigateur vers le coffre (résurrection).
        if ((keyEpochRef.current.get(id) ?? 0) !== (epochAtStart.get(id) ?? 0)) continue;
        const legacy = keysRef.current[id];
        if (legacy && !fromVault[id]) {
          const name = crewosKeySecretName(id)!;
          const ok = await secretSet(name, legacy);
          const readBack = ok ? await secretGet(name) : null;
          if (ok && readBack === legacy
            && (keyEpochRef.current.get(id) ?? 0) === (epochAtStart.get(id) ?? 0)) fromVault[id] = legacy;
          else if ((keyEpochRef.current.get(id) ?? 0) === (epochAtStart.get(id) ?? 0)) migrationOk = false;
        }
      }
      if (cancelled) return;
      const epochMoved = KEY_PROVIDER_IDS.some(
        (id) => (keyEpochRef.current.get(id) ?? 0) !== (epochAtStart.get(id) ?? 0),
      );
      setKeys((prev) => ({ ...prev, ...filterVaultKeysByEpoch(fromVault, epochAtStart, keyEpochRef.current) }));
      if (migrationOk && !epochMoved && Object.keys(keysRef.current).length > 0) {
        if (!eraseBrowserCopies()) {
          setKeyVaultError('Clés migrées au coffre système, mais les anciennes copies navigateur n’ont pas pu être effacées : efface-les via « Mémoriser » décoché puis recoché, ou vide les données du site.');
        }
      } else if (!migrationOk) {
        setKeyVaultError('Le coffre système a refusé une clé CrewOS : elle reste en session navigateur, jamais en clair sans ton consentement.');
      }
    })();
    return () => { cancelled = true; };
  }, [eraseBrowserCopies, vaultUsable]);

  const setSettings = useCallback((s: AiSettings) => setSettingsState(normalizeAiSettings(s)), []);

  const setKey = useCallback((providerId: string, key: string) => {
    bumpKeyEpoch(providerId); // effacement ou remplacement : le chargement coffre en cours est périmé pour ce fournisseur
    const clean = key.trim().slice(0, 1024);
    const next = { ...keysRef.current };
    if (clean) next[providerId] = clean;
    else delete next[providerId];
    setKeys(next);
    keysRef.current = next;
    const name = crewosKeySecretName(providerId);
    const kind = secretStoreKind();
    if (!clean) {
      // Effacement croisé : session BeatCrew + repli AI Gateway purgés
      // via l'événement, quel que soit le résultat du coffre.
      const freeId = freeProviderIdForCrewos(providerId);
      if (freeId) emitFreeProviderKeyErased({ providerId: freeId, source: 'crewos' });
    }
    if (name && kind !== 'none' && (!clean || vaultUsable(kind))) {
      // Effacement du coffre quel que soit le consentement d'écriture
      // (basic_text sans « mémoriser » inclus) : sinon résurrection au
      // prochain démarrage/consentement. Écriture seulement si usable.
      // Coffre unifié : écriture/effacement vérifiés par relecture.
      void (async () => {
        const ok = await secretSet(name, clean);
        const readBack = ok ? await secretGet(name) : null;
        const verified = clean
          ? ok && readBack === clean
          : ok && (readBack === null || readBack === '');
        if (!verified) {
          setKeyVaultError(clean
            ? 'Le coffre système n’a pas confirmé l’enregistrement de la clé : elle reste en mémoire de session.'
            : 'Effacement de la clé non confirmé par le coffre système : réessaie, la clé peut encore être présente.');
          // Repli session seulement pour une écriture, jamais localStorage
          // en clair ; un effacement raté garde le choix des autres clés.
          persistBrowserKeys(next, clean ? false : rememberRef.current);
        } else {
          setKeyVaultError('');
          // Écriture coffre : copies navigateur redondantes effacées.
          // Effacement : garder les autres clés navigateur telles quelles.
          if (clean) eraseBrowserCopies();
          else persistBrowserKeys(next, rememberRef.current);
        }
      })();
      return;
    }
    if (name && kind === 'basic' && clean) {
      // Nouvelle clé en session sans consentement basic_text : purger
      // l'ancienne copie coffre, sinon elle ressuscite (et diffère).
      void (async () => {
        const ok = await secretSet(name, '');
        const remaining = ok ? await secretGet(name) : 'inconnu';
        if (!ok || (remaining !== null && remaining !== '')) {
          setKeyVaultError('Ancienne copie coffre (basic_text) non effacée : elle peut resservir si tu recoches « mémoriser ». Efface la clé pour la purger.');
        }
      })();
    }
    persistBrowserKeys(next, rememberRef.current);
  }, [bumpKeyEpoch, eraseBrowserCopies, persistBrowserKeys, vaultUsable]);

  const setRememberKeys = useCallback((remember: boolean) => {
    setRememberKeysState(remember);
    rememberRef.current = remember;
    try {
      if (remember) localStorage.setItem(REMEMBER_FLAG, '1');
      else localStorage.removeItem(REMEMBER_FLAG);
    } catch { /* consentement non persisté : session seulement, fail-closed */ }
    const kind = secretStoreKind();
    if (kind === 'secure') {
      // Coffre chiffré : les clés y vivent déjà ; le consentement
      // « mémoriser » ne concerne que le navigateur/basic_text. Décocher
      // efface les copies navigateur résiduelles (vérifié).
      if (!remember && !eraseBrowserCopies()) {
        setKeyVaultError('Copies navigateur des clés non effacées : vide les données du site pour les retirer.');
      }
      return;
    }
    if (kind === 'basic' && !remember) {
      for (const id of KEY_PROVIDER_IDS) bumpKeyEpoch(id); // purge coffre : pas de réinjection par un chargement en cours
      // Décocher « mémoriser » purge le coffre basic_text (vérifié par
      // relecture), sinon les clés ressuscitent au prochain démarrage.
      // Les clés restent en session navigateur pour cette session.
      persistBrowserKeys(keysRef.current, false);
      void (async () => {
        let okAll = true;
        for (const id of KEY_PROVIDER_IDS) {
          const name = crewosKeySecretName(id)!;
          const ok = await secretSet(name, '');
          const remaining = ok ? await secretGet(name) : 'inconnu';
          if (!ok || (remaining !== null && remaining !== '')) okAll = false;
        }
        if (!okAll) {
          setKeyVaultError('Purge du coffre basic_text non confirmée : une clé peut encore y être et resservir si tu recoches « mémoriser ». Réessaie ou efface chaque clé.');
        } else {
          setKeyVaultError('');
        }
      })();
      return;
    }
    if (kind === 'basic' && remember) {
      // Consentement basic_text donné : migrer vers le coffre obfusqué.
      void (async () => {
        let okAll = true;
        for (const id of KEY_PROVIDER_IDS) {
          const value = keysRef.current[id];
          if (!value) continue;
          const name = crewosKeySecretName(id)!;
          const ok = await secretSet(name, value);
          const readBack = ok ? await secretGet(name) : null;
          if (!ok || readBack !== value) okAll = false;
        }
        if (okAll) eraseBrowserCopies();
        else setKeyVaultError('Le coffre (obfuscation basic_text) a refusé une clé : elle reste en session navigateur.');
      })();
      return;
    }
    persistBrowserKeys(keysRef.current, remember);
  }, [bumpKeyEpoch, eraseBrowserCopies, persistBrowserKeys]);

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
    keyStoreKind,
    keyVaultError,
    cloudCallsToday: usage.cloudCalls,
    registerCloudCall,
  }), [settings, setSettings, keys, setKey, rememberKeys, setRememberKeys, keyStoreKind, keyVaultError, usage, registerCloudCall]);

  return <AiContext.Provider value={value}>{children}</AiContext.Provider>;
}

export function useAi(): AiStoreValue {
  const ctx = useContext(AiContext);
  if (!ctx) throw new Error('useAi doit être utilisé dans <AiProvider>');
  return ctx;
}
