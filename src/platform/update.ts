// Mises à jour automatiques dans l'app (point 8).
//
// Principe : l'app lit un manifeste `latest.json` publié avec chaque
// release (généré par scripts/release-manifest.mjs : version, notes,
// artefacts avec SHA-256 et taille), compare les versions, et propose la
// mise à jour en un geste. Le binaire téléchargé n'est installé qu'après
// vérification de son SHA-256 contre le manifeste (côté Electron, dans le
// processus principal ; côté Android, vérification avant ouverture).
// Honnêteté : tant qu'aucune release signée avec manifeste n'est publiée
// par Lorenzo, la vérification répond « aucune release publiée » — elle
// n'invente pas de mise à jour. Aucune dépendance ajoutée (pas
// d'electron-updater : le lockfile CI reste intact).
import { sha256Hex } from '../sync/engine';

export type UpdatePlatform = 'windows' | 'android' | 'linux' | 'mac';

export interface UpdateArtifact {
  url: string;
  sha256: string;
  size: number;
  fileName: string;
}

export interface UpdateManifest {
  format: 'crewos-update';
  version: string;
  releasedAt: string;
  notes: string;
  artifacts: Partial<Record<UpdatePlatform, UpdateArtifact>>;
}

/** Manifeste de la dernière release GitHub du dépôt de Lorenzo. */
export const DEFAULT_UPDATE_MANIFEST_URL =
  'https://github.com/l0rk59/CrewOS-BeatCrew/releases/latest/download/latest.json';

const UPDATE_URL_KEY = 'crewos-update-manifest-url';
const LAST_CHECK_KEY = 'crewos-update-last-check';

export function updateManifestUrl(): string {
  try {
    return localStorage.getItem(UPDATE_URL_KEY) || DEFAULT_UPDATE_MANIFEST_URL;
  } catch { return DEFAULT_UPDATE_MANIFEST_URL; }
}

export function setUpdateManifestUrl(url: string): void {
  try {
    if (url.trim()) localStorage.setItem(UPDATE_URL_KEY, url.trim());
    else localStorage.removeItem(UPDATE_URL_KEY);
  } catch { /* stockage indisponible */ }
}

/** Comparaison semver (pré-versions : une release bat sa pré-version). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.replace(/^v/, '').split('-', 2);
    return { nums: (core ?? '').split('.').map((n) => Number(n) || 0), pre: pre ?? null };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

export function parseUpdateManifest(text: string): UpdateManifest {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error('Manifeste de mise à jour illisible (JSON corrompu).'); }
  const m = doc as Partial<UpdateManifest>;
  if (m?.format !== 'crewos-update' || typeof m.version !== 'string' || !/^\d+\.\d+\.\d+/.test(m.version)
    || typeof m.artifacts !== 'object' || m.artifacts === null) {
    throw new Error('Manifeste de mise à jour non reconnu.');
  }
  for (const [platform, artifact] of Object.entries(m.artifacts)) {
    const a = artifact as Partial<UpdateArtifact>;
    if (!a || typeof a.url !== 'string' || !/^https:\/\//.test(a.url)
      || typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)
      || typeof a.size !== 'number' || a.size <= 0
      || typeof a.fileName !== 'string' || !a.fileName) {
      throw new Error(`Manifeste refusé : artefact ${platform} invalide (URL https, SHA-256 et taille requis).`);
    }
  }
  return {
    format: 'crewos-update', version: m.version,
    releasedAt: typeof m.releasedAt === 'string' ? m.releasedAt : '',
    notes: typeof m.notes === 'string' ? m.notes.slice(0, 4000) : '',
    artifacts: m.artifacts,
  };
}

export interface UpdateCheck {
  status: 'up-to-date' | 'update-available' | 'no-release' | 'error';
  currentVersion: string;
  manifest?: UpdateManifest;
  artifact?: UpdateArtifact;
  message: string;
}

export function detectUpdatePlatform(): UpdatePlatform {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Android/i.test(ua)) return 'android';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS/i.test(ua)) return 'mac';
  return 'linux';
}

/** Vérification (fetch injectable pour les tests). Jamais d'exception non dite. */
export async function checkForUpdate(opts: {
  currentVersion: string;
  platform?: UpdatePlatform;
  manifestUrl?: string;
  fetchFn?: typeof fetch;
}): Promise<UpdateCheck> {
  const platform = opts.platform ?? detectUpdatePlatform();
  const url = opts.manifestUrl ?? updateManifestUrl();
  const fetchFn = opts.fetchFn ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  try {
    const res = await fetchFn(url, { headers: { accept: 'application/json' } });
    if (res.status === 404) {
      return {
        status: 'no-release', currentVersion: opts.currentVersion,
        message: 'Aucune release publiée avec manifeste pour l’instant : rien à mettre à jour (la publication signée reste à faire, voir docs/PUBLICATION.md).',
      };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const manifest = parseUpdateManifest(await res.text());
    try { localStorage.setItem(LAST_CHECK_KEY, String(Date.now())); } catch { /* idem */ }
    if (compareVersions(manifest.version, opts.currentVersion) <= 0) {
      return {
        status: 'up-to-date', currentVersion: opts.currentVersion, manifest,
        message: `À jour : version ${opts.currentVersion} (dernière publiée ${manifest.version}).`,
      };
    }
    const artifact = manifest.artifacts[platform];
    if (!artifact) {
      return {
        status: 'update-available', currentVersion: opts.currentVersion, manifest,
        message: `Version ${manifest.version} publiée, mais aucun artefact ${platform} dans le manifeste.`,
      };
    }
    return {
      status: 'update-available', currentVersion: opts.currentVersion, manifest, artifact,
      message: `Mise à jour ${manifest.version} disponible (${Math.round(artifact.size / 1024 / 1024)} Mo, SHA-256 vérifié avant installation).`,
    };
  } catch (e) {
    return {
      status: 'error', currentVersion: opts.currentVersion,
      message: `Vérification de mise à jour impossible (${e instanceof Error ? e.message : String(e)}) : l’app continue normalement.`,
    };
  }
}

/** Automatique sans geste : au plus une vérification par jour au démarrage. */
export function shouldAutoCheckUpdate(now = Date.now()): boolean {
  try {
    const last = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0);
    return now - last > 24 * 3600 * 1000;
  } catch { return true; }
}

/** Vérifie un binaire téléchargé contre le manifeste (avant toute installation). */
export function verifyArtifact(bytes: Uint8Array, artifact: UpdateArtifact): { ok: boolean; reason?: string } {
  if (bytes.length !== artifact.size) {
    return { ok: false, reason: `taille ${bytes.length} ≠ ${artifact.size} annoncée : téléchargement tronqué ou altéré, rien n’est installé` };
  }
  if (sha256Hex(bytes) !== artifact.sha256) {
    return { ok: false, reason: 'SHA-256 différent du manifeste : fichier altéré, rien n’est installé' };
  }
  return { ok: true };
}
