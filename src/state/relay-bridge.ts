// Pont relais E2EE ↔ app (vague infinité, lot B relais).
//
// Branche le client v2 (collab/relay.ts) sur les vraies données :
// versions DAG d'IndexedDB (state/db), file offline persistante,
// synchro automatique zéro geste quand — et seulement quand — Lorenzo
// a hébergé un relais et collé son URL + jeton + clé de projet.
// Aucun serveur n'est déployé : sans configuration, ce module ne fait
// aucun appel réseau.
//
// Secrets : jeton et clés de projet passent par le coffre système
// (platform.secretGet/Set : Keystore Android / DPAPI…). Sans coffre
// (web), ils vivent en mémoire de session seulement et l'UI le dit —
// jamais en clair dans localStorage. La file d'attente, elle, ne
// contient que des enveloppes chiffrées : localStorage acceptable.

import {
  RelayClientV2, RelayOutbox, relaySyncE2EE,
  type PresenceEntry, type RelayCapabilities, type RelaySyncReport,
} from '../collab/relay';
import {
  EMPTY_RELAY_CONFIG, relayErrorFr, shouldAutoSync, validateRelayUrl,
  type RelayConfig,
} from '../collab/relay-ui';
import { hasSecureStore, secretGet, secretSet } from '../platform';
import { MemoryVersionStore, exportSyncBundle } from '../sync/engine';
import { db, deviceId } from './db';

const CONFIG_KEY = 'crewos-relay-config';
const OUTBOX_KEY = 'crewos-relay-outbox';
const META_KEY = 'crewos-relay-meta';
const TOKEN_SECRET = 'relay-token';
const keySecret = (projectId: string) => `relay-project-key:${projectId}`;

export interface RelayMeta {
  lastSyncAt: number | null;
  lastAttemptAt: number | null;
  lastError: string | null;
  lastReport: string | null;
}

// Secrets de session (repli sans coffre) — jamais persistés en clair.
const sessionSecrets = new Map<string, string>();

function trySet(key: string, value: string): boolean {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

function readJson<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; }
  catch { return null; }
}

export function loadRelayConfig(): RelayConfig {
  const raw = readJson<Partial<RelayConfig>>(CONFIG_KEY);
  return raw
    ? { url: typeof raw.url === 'string' ? raw.url : '', autoSync: raw.autoSync !== false }
    : { ...EMPTY_RELAY_CONFIG };
}

export function saveRelayConfig(config: RelayConfig): boolean {
  return trySet(CONFIG_KEY, JSON.stringify(config));
}

export function loadRelayMeta(): RelayMeta {
  const raw = readJson<Partial<RelayMeta>>(META_KEY);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    lastSyncAt: num(raw?.lastSyncAt), lastAttemptAt: num(raw?.lastAttemptAt),
    lastError: str(raw?.lastError), lastReport: str(raw?.lastReport),
  };
}

function setRelayError(lastError: string): void {
  saveRelayMeta({ ...loadRelayMeta(), lastError });
}

function saveRelayMeta(meta: RelayMeta): void {
  trySet(META_KEY, JSON.stringify(meta)); // échec dit par l'état, pas bloquant
}

export function loadOutbox(): RelayOutbox {
  const raw = (() => { try { return localStorage.getItem(OUTBOX_KEY); } catch { return null; } })();
  if (!raw) return new RelayOutbox();
  try {
    const box = RelayOutbox.restore(raw);
    if (box.droppedOnRestore > 0) {
      setRelayError(`File d’envoi : ${box.droppedOnRestore} entrée(s) illisible(s) écartée(s), reste conservé. Une synchro régénérera les manquantes.`);
    }
    return box;
  } catch {
    // File illisible : ne pas la jeter en silence (enveloppes chiffrées
    // peut-être récupérables à la main) — copie de côté + erreur dite,
    // puis file vide persistée : avant, chaque lecture (toutes les
    // 15 s, par projet) re-copiait et réécrivait l'erreur.
    const copied = trySet(`${OUTBOX_KEY}-corrompue`, raw);
    if (copied) trySet(OUTBOX_KEY, new RelayOutbox().serialize());
    setRelayError(copied
      ? 'File d’envoi illisible : copie sous « crewos-relay-outbox-corrompue », file repartie à vide, enveloppes à régénérer par synchro.'
      : 'File d’envoi illisible, copie impossible (stockage plein ?) : original laissé en place, libère de l’espace puis resynchronise.');
    return new RelayOutbox();
  }
}

export function saveOutbox(box: RelayOutbox): boolean {
  return trySet(OUTBOX_KEY, box.serialize());
}

/** Où vivent jeton/clés, dit honnêtement à l'écran. */
export function relaySecretStorageNote(): string {
  return hasSecureStore()
    ? 'Jeton et clés : coffre chiffré du système (jamais en clair, jamais dans le relais).'
    : 'Pas de coffre système ici : jeton et clés en mémoire de session seulement, à recoller à la réouverture.';
}

async function getSecret(name: string): Promise<string> {
  const fromVault = await secretGet(name).catch(() => null);
  return fromVault ?? sessionSecrets.get(name) ?? '';
}

async function setSecret(name: string, value: string): Promise<void> {
  if (value) sessionSecrets.set(name, value); else sessionSecrets.delete(name);
  await secretSet(name, value).catch(() => false);
}

export const getRelayToken = (): Promise<string> => getSecret(TOKEN_SECRET);
export const setRelayToken = (token: string): Promise<void> => setSecret(TOKEN_SECRET, token.trim());
export const getProjectKey = (projectId: string): Promise<string> => getSecret(keySecret(projectId));
export const setProjectKey = (projectId: string, key: string): Promise<void> =>
  setSecret(keySecret(projectId), key.trim());

export interface RelayRunResult {
  report: RelaySyncReport;
  capabilities: RelayCapabilities;
  presence: PresenceEntry[];
  appliedProjects: string[];
}

/**
 * Un tour complet pour un projet : pull déchiffré+fusionné, application
 * des têtes via le même chemin que l'import bundle (idempotent, conflits
 * conservés), push de la file. Toute erreur est traduite en FR et la
 * file est persistée dans tous les cas.
 */
// Synchros sérialisées : un tour manuel pendant un tour auto chargeait
// la même file deux fois et le dernier save écrasait les enveloppes de
// l'autre. Un seul tour à la fois, les suivants attendent leur tour.
let syncChain: Promise<unknown> = Promise.resolve();
export function runRelaySync(projectId: string, displayName: string): Promise<RelayRunResult> {
  const run = syncChain.then(() => runRelaySyncOnce(projectId, displayName));
  syncChain = run.catch(() => undefined);
  return run;
}

async function runRelaySyncOnce(projectId: string, displayName: string): Promise<RelayRunResult> {
  const config = loadRelayConfig();
  const verdict = validateRelayUrl(config.url);
  if (!verdict.ok) throw new Error(verdict.error);
  const [token, projectKey] = await Promise.all([getRelayToken(), getProjectKey(projectId)]);
  if (!token) throw new Error('Jeton du relais manquant : colle celui créé côté hébergeur (ou accepte un code d’appairage). Rien n’est parti.');
  if (!projectKey) throw new Error('Clé de projet manquante pour ce projet : génère-la, dérive-la de ta passphrase, ou accepte un code d’appairage. Rien n’est parti.');

  const meta = loadRelayMeta();
  meta.lastAttemptAt = Date.now();
  saveRelayMeta(meta);

  const client = new RelayClientV2(verdict.normalized, token);
  const outbox = loadOutbox();
  try {
    const capabilities = await client.capabilities();
    const store = new MemoryVersionStore();
    for (const v of await db.listAllVersions()) store.put(v);
    const report = await relaySyncE2EE({
      store, client, outbox, projectId, projectKey, deviceId: deviceId(),
    });
    // Application des versions reçues par le chemin éprouvé de l'import
    // bundle : persistance DAG + têtes projet/sample, conflits conservés.
    const applied = await db.importSyncBundle(exportSyncBundle(store, deviceId()));
    const presence = await client.heartbeat(projectId, {
      deviceId: deviceId(), name: displayName || 'Lorenzo', role: 'owner', state: 'synchro',
    }).catch(() => [] as PresenceEntry[]);
    const queuePersisted = saveOutbox(outbox);
    if (!queuePersisted) {
      report.message += ' ⚠️ File non persistée (stockage plein ?) : garde l’app ouverte pour qu’elle parte.';
    }
    saveRelayMeta({
      lastAttemptAt: meta.lastAttemptAt, lastSyncAt: Date.now(),
      lastError: queuePersisted ? null : 'File d’envoi non persistée (stockage plein ?).',
      lastReport: report.message,
    });
    return { report, capabilities, presence, appliedProjects: applied.appliedProjects };
  } catch (e) {
    const queuePersisted = saveOutbox(outbox); // la file (backoff/lettres mortes) survit à l'échec
    const fr = relayErrorFr(e) + (queuePersisted ? '' : ' ⚠️ File non persistée (stockage plein ?) : garde l’app ouverte.');
    setRelayError(fr);
    throw new Error(fr, { cause: e });
  }
}

/** Test de connexion seul (capacités), sans rien envoyer ni recevoir. */
export async function testRelayConnection(): Promise<RelayCapabilities> {
  const config = loadRelayConfig();
  const verdict = validateRelayUrl(config.url);
  if (!verdict.ok) throw new Error(verdict.error);
  const token = await getRelayToken();
  try {
    return await new RelayClientV2(verdict.normalized, token || 'test').capabilities();
  } catch (e) {
    throw new Error(relayErrorFr(e), { cause: e });
  }
}

/**
 * Synchro automatique zéro geste : vérifie toutes les 15 s si un tour
 * est dû (config complète, en ligne, app visible, backoff respecté) et
 * le lance pour chaque projet ayant une clé. Sans serveur configuré,
 * aucun appel réseau n'est émis. Retourne la fonction d'arrêt.
 */
export function startRelayAutoSync(opts: {
  projectIds: () => string[];
  displayName: () => string;
  onDone?: (projectId: string, result: RelayRunResult) => void;
  onError?: (projectId: string, messageFr: string) => void;
}): () => void {
  let syncing = false;
  let stopped = false;
  const tick = async () => {
    if (stopped || syncing) return;
    const config = loadRelayConfig();
    if (!config.url.trim() || !config.autoSync) return;
    const token = await getRelayToken();
    // Dernier essai capturé UNE fois par tour : sinon le premier projet
    // synchronisé mettait à jour lastAttemptAt et bloquait tous les
    // autres (« tour récent ») à chaque tour — famine multi-projets.
    const tickLastAttemptAt = loadRelayMeta().lastAttemptAt;
    for (const projectId of opts.projectIds()) {
      if (stopped) return;
      const key = await getProjectKey(projectId);
      const box = loadOutbox();
      const retries = box.list()
        .filter((e) => e.state === 'pending' && e.nextRetryAt > Date.now())
        .map((e) => e.nextRetryAt);
      const nextRetryAt = retries.length ? Math.min(...retries) : null;
      const decision = shouldAutoSync({
        config, hasTokenAndKey: Boolean(token && key),
        online: typeof navigator === 'undefined' ? true : navigator.onLine,
        visible: typeof document === 'undefined' ? true : document.visibilityState === 'visible',
        syncing, lastAttemptAt: tickLastAttemptAt, nextRetryAt, now: Date.now(),
      });
      if (!decision.run) continue;
      syncing = true;
      try {
        const result = await runRelaySync(projectId, opts.displayName());
        opts.onDone?.(projectId, result);
      } catch (e) {
        opts.onError?.(projectId, e instanceof Error ? e.message : relayErrorFr(e));
      } finally { syncing = false; }
    }
  };
  const timer = setInterval(() => { void tick(); }, 15_000);
  const onOnline = () => { void tick(); };
  if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
  };
}
