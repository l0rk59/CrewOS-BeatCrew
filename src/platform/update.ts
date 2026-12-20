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
import { errorFr } from '../core/util';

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

/** Releases GitHub du dépôt de Lorenzo, via l'API GitHub.
 *  CI #18 : l'URL …/releases/latest/download/latest.json ne sert aucun
 *  en-tête CORS — le fetch navigateur échouait en erreur console
 *  (net::ERR_FAILED) à chaque démarrage, bloquant l'e2e. api.github.com
 *  sert Access-Control-Allow-Origin: * et expose pour chaque asset sa
 *  taille et son digest SHA-256 : le manifeste est reconstruit depuis
 *  l'API, sans fetch cross-origin voué à échouer. Un manifeste
 *  latest.json direct reste accepté (URL personnalisée avec CORS).
 *  Run #23 : …/releases/latest répond 404 tant qu'aucune release n'est
 *  publiée, et Chromium logue « Failed to load resource » même quand le
 *  code gère le 404 — erreur console au boot, e2e rouge. La LISTE des
 *  releases répond 200 [] dans ce cas : zéro erreur console, et le
 *  « aucune release » vient du tableau vide, pas d'un échec HTTP. */
export const DEFAULT_UPDATE_MANIFEST_URL =
  'https://api.github.com/repos/l0rk59/CrewOS-BeatCrew/releases?per_page=10';

const ASSET_PLATFORM: [RegExp, UpdatePlatform][] = [
  [/\.apk$/i, 'android'],
  [/\.exe$/i, 'windows'],
  [/\.(AppImage|deb)$/i, 'linux'],
  [/\.dmg$/i, 'mac'],
];

/** Manifeste reconstruit depuis la réponse API GitHub : liste des
 *  releases (défaut) ou release unique (URL personnalisée …/latest).
 *  Liste : première release ni draft ni prerelease ; liste vide ou sans
 *  release stable → null (« aucune release publiée », pas une erreur).
 *  SHA-256 = digest officiel de l'asset ; sans digest, l'asset est
 *  ignoré (jamais d'installation non vérifiable). */
export function manifestFromGitHubRelease(text: string): UpdateManifest | null {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error('Réponse GitHub illisible (JSON corrompu).'); }
  if (Array.isArray(doc)) {
    const stable = doc.find((r) => {
      const rel = r as { draft?: unknown; prerelease?: unknown } | null;
      return rel !== null && typeof rel === 'object' && rel.draft !== true && rel.prerelease !== true;
    });
    if (stable === undefined) return null;
    doc = stable;
  }
  const rel = doc as { tag_name?: unknown; body?: unknown; published_at?: unknown; assets?: unknown };
  const version = typeof rel?.tag_name === 'string' ? rel.tag_name.replace(/^v/, '') : '';
  if (!/^\d+\.\d+\.\d+/.test(version) || !Array.isArray(rel.assets)) {
    throw new Error('Release GitHub non reconnue (tag ou assets absents).');
  }
  const artifacts: UpdateManifest['artifacts'] = {};
  for (const raw of rel.assets) {
    const a = raw as { name?: unknown; size?: unknown; digest?: unknown; browser_download_url?: unknown };
    if (typeof a?.name !== 'string' || typeof a.size !== 'number' || a.size <= 0
      || typeof a.browser_download_url !== 'string' || !/^https:\/\//.test(a.browser_download_url)) continue;
    const sha = typeof a.digest === 'string' ? a.digest.replace(/^sha256:/, '') : '';
    if (!/^[0-9a-f]{64}$/.test(sha)) continue;
    const platform = ASSET_PLATFORM.find(([re]) => re.test(a.name as string))?.[1];
    if (platform && !artifacts[platform]) {
      artifacts[platform] = {
        url: a.browser_download_url, sha256: sha, size: a.size, fileName: a.name,
      };
    }
  }
  return {
    format: 'crewos-update', version,
    releasedAt: typeof rel.published_at === 'string' ? rel.published_at : '',
    notes: typeof rel.body === 'string' ? rel.body.slice(0, 4000) : '',
    artifacts,
  };
}

/** URL héritée d'une version précédente (…/releases/latest ou
 *  …/releases/latest/download/latest.json) : sans release publiée,
 *  elle répond 404 et Chromium logue « Failed to load resource » au
 *  boot même si le code gère le 404 (run #23, audit inf20). On la
 *  réécrit vers la LISTE API du même dépôt, qui répond 200 [] :
 *  aucune release = silence console, pas une erreur. Toute autre
 *  URL personnalisée (manifeste direct avec CORS) passe inchangée. */
export function normalizeUpdateManifestUrl(url: string): string {
  const api = url.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/releases\/latest(?:[/?#]|$)/);
  if (api) return `https://api.github.com/repos/${api[1]}/releases?per_page=10`;
  const web = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/latest(?:[/?#]|$)/);
  if (web) return `https://api.github.com/repos/${web[1]}/releases?per_page=10`;
  return url;
}

const UPDATE_URL_KEY = 'crewos-update-manifest-url';
const LAST_CHECK_KEY = 'crewos-update-last-check';

export function updateManifestUrl(): string {
  try {
    const stored = localStorage.getItem(UPDATE_URL_KEY);
    if (!stored) return DEFAULT_UPDATE_MANIFEST_URL;
    const normalized = normalizeUpdateManifestUrl(stored);
    // Guérir le stockage une fois : l'URL 404 ne revient plus.
    if (normalized !== stored) {
      try { localStorage.setItem(UPDATE_URL_KEY, normalized); } catch { /* lecture seule */ }
    }
    return normalized;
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
  const url = normalizeUpdateManifestUrl(opts.manifestUrl ?? updateManifestUrl());
  const fetchFn = opts.fetchFn ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  // Toute vérification terminée compte pour le rythme quotidien, échec
  // compris : sinon chaque démarrage re-fetchait (et re-loguait) en boucle.
  const markChecked = () => {
    try { localStorage.setItem(LAST_CHECK_KEY, String(Date.now())); } catch { /* stockage indisponible */ }
  };
  try {
    const res = await fetchFn(url, { headers: { accept: 'application/json' } });
    if (res.status === 404) {
      markChecked();
      return {
        status: 'no-release', currentVersion: opts.currentVersion,
        message: 'Aucune release publiée avec manifeste pour l’instant : rien à mettre à jour (la publication signée reste à faire, voir docs/PUBLICATION.md).',
      };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    // Manifeste latest.json direct, sinon réponse API GitHub (défaut).
    let manifest: UpdateManifest | null;
    try { manifest = parseUpdateManifest(text); }
    catch { manifest = manifestFromGitHubRelease(text); }
    markChecked();
    if (manifest === null) {
      // Liste GitHub vide / sans release stable : même état honnête que
      // le 404 d'une URL personnalisée, sans erreur console au boot.
      return {
        status: 'no-release', currentVersion: opts.currentVersion,
        message: 'Aucune release publiée avec manifeste pour l’instant : rien à mettre à jour (la publication signée reste à faire, voir docs/PUBLICATION.md).',
      };
    }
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
    markChecked();
    return {
      status: 'error', currentVersion: opts.currentVersion,
      message: `Vérification de mise à jour impossible (${errorFr(e)}) : l’app continue normalement.`,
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
