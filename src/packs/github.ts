// Téléchargement automatique des banques SFZ depuis leurs dépôts
// GitHub officiels, fichier par fichier.
//
// Pourquoi : les zips de release GitHub ne sont pas fetchables depuis
// l'app (pas d'en-tête CORS, et aucun proxy tiers). En revanche
// api.github.com et raw.githubusercontent.com envoient
// Access-Control-Allow-Origin: * — chaque .sfz/.wav du dépôt officiel
// est donc téléchargeable directement, sans geste de Lorenzo
// (demande 2026-12-17 : « sa serait bien que ce soit fait en
// automatique »).
//
// Manifeste = l'arbre GitHub du dépôt épinglé (branche SFZ officielle
// ou commit) : chemins + tailles exactes. Chaque fichier est vérifié
// à l'octet près contre l'arbre ; un fichier déjà présent à la bonne
// taille dans le cache OPFS n'est pas retéléchargé (reprise après
// coupure, fermeture ou pause). L'installation réutilise ensuite
// l'installeur SFZ réel (indexation, calibration mesurée, manifeste
// en dernier, verrous manuels préservés) ; le cache est supprimé
// après installation réussie. Échec = rien d'installé, cache gardé
// pour la reprise, raison dite en français.

import { banks } from '../audio/banks';
import { errorFr } from '../core/util';
import type { ContentPack } from './catalog';
import { resultOfManifest, type PackInstallResult, type PackProgress } from './download';
import {
  asQuotaError, OPFS_UNAVAILABLE, parseContentRange, warnIfQuotaLow,
  type PackStore, type StorageLike,
} from './store';
import { gitBlobSha1 } from './sha1';
import {
  DOWNLOAD_STALL_MS, fetchWithHeaderTimeout, isAbortError,
  responseChunksWithStall, sleepAbortable, stallError,
} from './net';
import { runExclusiveDownload } from './inflight';

export interface GithubTreeEntry {
  path: string;
  type: string;
  size?: number;
  sha?: string;
}

export interface GithubFile {
  path: string;
  size: number;
  /** SHA du blob Git (intégrité vérifiée à la réception, lot inst5) */
  sha?: string;
}

/** Extensions utiles aux agents ; le reste (GUI, PDF, images) n'est pas téléchargé. */
// .txt inclus : les SFZ à #include (Salamander : Data/notes.txt…) perdraient
// toutes leurs zones si leurs fichiers inclus n'étaient pas téléchargés.
const KEEP = /\.(sfz|wav|flac|ogg|aif|aiff|txt)$/i;
// README/licence conservés (lot inst5) : la licence CC0 de VCSL vit
// dans README.md — le filtre la perdait et le pack installé n'avait
// plus sa preuve de licence sur l'appareil.
const KEEP_DOC = /(^|\/)(readme|licen[cs]e|copying|notice|authors)([._-][^/]*)?(\.[a-z0-9]+)?$/i;

/**
 * Filtre l'arbre GitHub : instruments et samples uniquement, chemins
 * sûrs (pas de .., pas d'absolu), triés .sfz d'abord (l'indexation
 * les voit tôt) puis par chemin. Pur et testé.
 */
export function filterGithubTree(
  tree: GithubTreeEntry[],
  pathPrefixes?: string[],
): GithubFile[] {
  const out: GithubFile[] = [];
  const seen = new Set<string>();
  for (const e of tree) {
    if (e.type !== 'blob' || typeof e.size !== 'number'
      || !Number.isFinite(e.size) || e.size < 0) continue;
    if (seen.has(e.path)) continue;
    if (!KEEP.test(e.path) && !KEEP_DOC.test(e.path)) continue;
    // sous-ensemble d'un gros dépôt (lames VCSL, lot inst-suite) :
    // seuls les préfixes demandés + la licence du dépôt sont gardés.
    // Préfixe = dossier ou début de nom de fichier (« .../Marimba »
    // garde Marimba.sfz et Marimba/...), jamais un milieu de chemin.
    if (pathPrefixes?.length && !KEEP_DOC.test(e.path)
      && !pathPrefixes.some((pre) => e.path === pre || e.path.startsWith(`${pre}/`)
        || e.path.startsWith(`${pre}.`) || e.path.startsWith(`${pre} -`)
        || e.path.startsWith(`${pre},`))) continue;
    const parts = e.path.split('/');
    if (parts.some((seg) => !seg || seg === '.' || seg === '..')) continue;
    if (e.path.startsWith('/') || /^[a-zA-Z]:/.test(e.path)) continue;
    seen.add(e.path);
    out.push({
      path: e.path, size: e.size,
      ...(e.sha && /^[0-9a-f]{40}$/i.test(e.sha) ? { sha: e.sha } : {}),
    });
  }
  out.sort((a, b) => {
    const as = /\.sfz$/i.test(a.path) ? 0 : 1;
    const bs = /\.sfz$/i.test(b.path) ? 0 : 1;
    return as - bs || a.path.localeCompare(b.path);
  });
  return out;
}

export function githubRawUrl(repo: string, ref: string, path: string): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/${repo}/${ref}/${encoded}`;
}

export function githubTreeUrl(repo: string, ref: string): string {
  return `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`;
}

type FetchFn = typeof fetch;

interface TreeJson { tree?: GithubTreeEntry[]; truncated?: boolean }

async function fetchTreeJsonOnce(
  repo: string, ref: string, recursive: boolean,
  signal: AbortSignal | undefined, fetchFn: FetchFn, headerMs: number,
): Promise<TreeJson> {
  const url = `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(ref)}${recursive ? '?recursive=1' : ''}`;
  const res = await fetchWithHeaderTimeout(fetchFn, url, {
    headers: { Accept: 'application/vnd.github+json' },
  }, { signal, headerMs });
  if (res.status === 403 || res.status === 429) {
    await res.body?.cancel().catch(() => undefined);
    // quota API anonyme épuisé (60/h/IP, partagé : vérifié en réel le
    // 2026-12-18 pendant l'audit des tailles) : dire quand ça rouvre
    // quand l'en-tête le donne, jamais un échec sec sans horizon
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    const retryAfter = Number(res.headers.get('retry-after'));
    const when = Number.isFinite(retryAfter) && retryAfter > 0
      ? ` dans ~${Math.max(1, Math.round(retryAfter / 60))} min`
      : Number.isFinite(reset) && reset > 0
        ? ` vers ${new Date(reset * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
        : '';
    throw new Error(
      `GitHub limite temporairement les requêtes anonymes (quota API${when}). Le téléchargement reprendra tout seul à la prochaine ouverture ; rien n’est perdu.`,
    );
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`Liste des fichiers du dépôt officiel refusée (HTTP ${res.status}). Rien n’a été installé.`);
  }
  // Corps JSON borné (inf20) : les en-têtes arrivés, un corps qui
  // ne vient jamais pendait la préparation pour toujours (le
  // téléchargement manuel n'a pas la garde anti-pendaison de la
  // file automatique). Même délai que les en-têtes, coupure dite.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const json = await Promise.race([
    res.json() as Promise<TreeJson>,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        void res.body?.cancel().catch(() => undefined);
        reject(stallError(headerMs));
      }, headerMs);
    }),
  ]).finally(() => clearTimeout(timer));
  if (!Array.isArray(json.tree)) throw new Error('Réponse GitHub illisible : rien n’a été installé.');
  return json;
}

/**
 * Liste des fichiers avec reprises (lot dlfix) : avant, UNE coupure
 * transitoire sur l'appel API tuait tout l'élément de file, sauté
 * en silence jusqu'à la prochaine ouverture. Réseau/5xx/gel =
 * retenté ici ; quota API (403/429) et 4xx = dits tels quels, la
 * file automatique décidera de l'horizon de reprise.
 */
async function fetchTreeJson(
  repo: string, ref: string, recursive: boolean,
  signal: AbortSignal | undefined, fetchFn: FetchFn,
  headerMs: number = DOWNLOAD_STALL_MS, retryBaseMs = 800,
  waitIfPaused?: () => Promise<void>,
): Promise<TreeJson> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    // Pause consultée avant chaque requête de liste (inf22) :
    // avant, la préparation ignorait la pause — requêtes réseau
    // écran éteint sans service (bail tombé en Préparation),
    // jusqu'à 2000 sous-arbres sur un gros dépôt tronqué.
    await waitIfPaused?.();
    if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
    try {
      return await fetchTreeJsonOnce(repo, ref, recursive, signal, fetchFn, headerMs);
    } catch (e) {
      if (isAbortError(e) || signal?.aborted) throw e;
      const message = e instanceof Error ? e.message : String(e);
      if (/quota API/.test(message) || /HTTP 4\d\d/.test(message)) throw e;
      lastError = e;
      if (attempt < 2) await sleepAbortable(retryBaseMs * (attempt + 1), signal);
    }
  }
  // Jamais l'exception brute en UI (« fetch is not defined ») :
  // les messages FR métier et le code HTTP survivent à errorFr.
  throw new Error(errorFr(lastError), { cause: lastError });
}

/**
 * Arbre complet du dépôt. Si l'API tronque la réponse récursive
 * (gros dépôts type VCSL, lot inst5 : avant, refus sec), on descend
 * sous-arbre par sous-arbre (SHA de chaque dossier) jusqu'à des
 * réponses non tronquées. Borné en requêtes et en profondeur ;
 * échec = refus propre, jamais un pack partiel en silence.
 */
async function collectTree(
  repo: string, ref: string, signal: AbortSignal | undefined, fetchFn: FetchFn,
  headerMs?: number, retryBaseMs?: number,
  waitIfPaused?: () => Promise<void>,
): Promise<GithubTreeEntry[]> {
  const first = await fetchTreeJson(repo, ref, true, signal, fetchFn, headerMs, retryBaseMs, waitIfPaused);
  if (!first.truncated) return first.tree!;
  const out: GithubTreeEntry[] = [];
  let budget = 2000;
  const walk = async (treeRef: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 12 || budget-- <= 0) {
      throw new Error('Dépôt trop gros pour être listé par l’API GitHub, même par sous-dossiers : téléchargement automatique refusé plutôt que partiel en silence. Import guidé du zip possible.');
    }
    const json = await fetchTreeJson(repo, treeRef, true, signal, fetchFn, headerMs, retryBaseMs, waitIfPaused);
    if (!json.truncated) {
      for (const e of json.tree!) out.push({ ...e, path: prefix + e.path });
      return;
    }
    // tronqué même ici : un niveau à la fois
    const level = await fetchTreeJson(repo, treeRef, false, signal, fetchFn, headerMs, retryBaseMs, waitIfPaused);
    for (const e of level.tree!) {
      if (e.type === 'blob') out.push({ ...e, path: prefix + e.path });
      else if (e.type === 'tree' && e.sha) await walk(e.sha, `${prefix}${e.path}/`, depth + 1);
    }
  };
  await walk(ref, '', 0);
  return out;
}

async function fetchTree(
  repo: string, ref: string, signal: AbortSignal | undefined, fetchFn: FetchFn,
  pathPrefixes?: string[], headerMs?: number, retryBaseMs?: number,
  waitIfPaused?: () => Promise<void>,
): Promise<GithubFile[]> {
  const tree = await collectTree(repo, ref, signal, fetchFn, headerMs, retryBaseMs, waitIfPaused);
  const files = filterGithubTree(tree, pathPrefixes);
  if (!files.some((f) => /\.sfz$/i.test(f.path))) {
    throw new Error('Aucun instrument .sfz dans le dépôt officiel à cette révision : rien n’a été installé.');
  }
  return files;
}

export { parseContentRange } from './store';


/**
 * SHA d'un fichier déjà en cache de reprise (lot inst6) : avant, un
 * fichier complet à la bonne taille — ou un .part arrivé à la taille
 * officielle — était cru sur parole. Un cache corrompu (crash
 * pendant une bascule, éviction partielle du navigateur) installait
 * donc un sample faux en silence, ou faisait échouer l'installation
 * sans que la reprise puisse réparer. Lecture en flux, bornée.
 * Rend true si prouvé, false si corrompu, null si non vérifiable
 * (pas de SHA d'arbre ou pas de lecture en flux : on ne prétend pas).
 */
async function verifyCachedSha(
  store: PackStore, path: string, size: number, sha: string | undefined,
  guard?: { signal?: AbortSignal; waitIfPaused?: () => Promise<void> },
): Promise<boolean | null> {
  if (!sha || !/^[0-9a-f]{40}$/i.test(sha) || !store.readChunks) return null;
  const hash = gitBlobSha1(size);
  let seen = 0;
  try {
    for await (const chunk of store.readChunks(path)) {
      // Pause/annulation entre chunks (inf21) : hacher des Go de
      // cache à chaque reprise ignorait la pause tapée entre-temps
      // (CPU + verrou foreground gardés pendant l'attente dite).
      await guard?.waitIfPaused?.();
      if (guard?.signal?.aborted) {
        throw new DOMException('Téléchargement annulé', 'AbortError');
      }
      hash.update(chunk);
      seen += chunk.byteLength;
    }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    return false;
  }
  return seen === size && hash.hex() === sha.toLowerCase();
}

export interface GithubPackOptions {
  onProgress: (p: PackProgress) => void;
  signal?: AbortSignal;
  /** injectables pour les tests (store mémoire + faux fetch) */
  store?: PackStore;
  fetchFn?: FetchFn;
  /** concurrence bornée : poli avec GitHub, rapide sur Wi-Fi */
  concurrency?: number;
  /** avertissement quota bas, non bloquant, en français */
  onWarning?: (message: string) => void;
  /** injectable pour les tests (persist/estimate) */
  storage?: StorageLike;
  /** pause coopérative entre fichiers et entre chunks (bannière) */
  waitIfPaused?: () => Promise<void>;
  /** délai sans octet avant coupure dite (tests) */
  stallMs?: number;
  /** base du backoff entre tentatives d'un fichier (tests) */
  retryBaseMs?: number;
}

/** Nettoyages de cache en cours (inf19) : non bloquants pour la
 *  file, mais un retéléchargement du MÊME pack attend la fin du
 *  nettoyage de son cache avant d'y réécrire (sinon la suppression
 *  récursive emporterait les fichiers frais). */
const pendingCacheCleanups = new Map<string, Promise<void>>();

/**
 * Télécharge (avec reprise) puis installe un pack SFZ depuis son
 * dépôt GitHub officiel. Le cache de reprise vit dans
 * packs/dl-<packId>/ ; il est supprimé après installation réussie
 * et conservé après échec/annulation pour reprendre sans repartir
 * de zéro.
 */
export async function downloadGithubPack(
  pack: ContentPack,
  opts: GithubPackOptions,
): Promise<PackInstallResult> {
  // Exclusivité par pack (inf20) : file automatique et tap manuel
  // sur le même pack écrivaient en concurrence dans le même cache
  // dl-<pack>/ (mêmes .part, bascules en course). Le second est
  // refusé en français ; la file retente et trouvera le manifeste.
  return runExclusiveDownload(`pack:${pack.id}`, pack.name, () =>
    downloadGithubPackInner(pack, opts));
}

async function downloadGithubPackInner(
  pack: ContentPack,
  opts: GithubPackOptions,
): Promise<PackInstallResult> {
  if (!pack.autoGithub) throw new Error(`« ${pack.name} » n’a pas de source automatique : import guidé.`);
  const { repo, ref } = pack.autoGithub;
  const fetchFn = opts.fetchFn ?? fetch;
  const store = opts.store ?? (await banks.packStore());
  if (!store) {
    throw new Error(OPFS_UNAVAILABLE);
  }
  const { onProgress, signal } = opts;
  const cacheDir = `dl-${pack.id}`;
  await pendingCacheCleanups.get(cacheDir)?.catch(() => undefined);
  // Nettoyage du cache de reprise, non bloquant mais suivi
  // (inf23 : factorisé pour le chemin « déjà installé » ci-dessous).
  const scheduleCacheCleanup = () => {
    const cleanup = store.remove(cacheDir)
      .catch((e: unknown) => {
        opts.onWarning?.(
          `« ${pack.name} » est installé et utilisable, mais le nettoyage `
          + `du cache de téléchargement a échoué (${errorFr(e)}) : `
          + 'l’espace reste occupé, il sera retenté à la prochaine installation du pack.',
        );
      })
      .finally(() => {
        if (pendingCacheCleanups.get(cacheDir) === cleanup) {
          pendingCacheCleanups.delete(cacheDir);
        }
      });
    pendingCacheCleanups.set(cacheDir, cleanup);
  };
  // Déjà installé (inf20) : une tentative précédente a pu commettre
  // le manifeste après un gel détecté par la file (zombie), ou un
  // import manuel a installé le pack entre-temps. La reprise ne
  // retélécharge pas des Go pour rien ; le manifeste du store est
  // la vérité, pas un marqueur.
  {
    const { listPackManifests } = await import('./install');
    const manifest = (await listPackManifests(store).catch(() => []))
      .find((m) => m.packId === pack.id);
    if (manifest) {
      onProgress({
        received: manifest.totalBytes, total: manifest.totalBytes,
        totalApprox: false, phase: 'termine',
      });
      // Cache orphelin après reload (inf23) : manifeste commise
      // puis app fermée pendant le nettoyage post-installation —
      // le cache dl- (des Go) restait pour toujours, ce retour
      // « déjà installé » ne nettoyait jamais. Le pack installé
      // n'en a plus besoin : nettoyage suivi, non bloquant.
      scheduleCacheCleanup();
      return resultOfManifest(manifest, 'déjà installé sur l’appareil');
    }
  }
  // Préparation honnête après reload (inf21) : avant, elle
  // réémettait 0 reçu pendant la liste officielle (quota GitHub =
  // minutes possibles) alors que le cache gardait des centaines
  // de Mo — la rebascule à 0 % du verdict terrain, côté reprise.
  // Les octets déjà en cache sont annoncés dès la préparation.
  let cachedBytes = 0;
  if (store.size) {
    const cachedPaths = (await store.list(cacheDir).catch(() => [] as string[]))
      .filter((path) => !path.endsWith('/tree-cache.json'));
    for (let i = 0; i < cachedPaths.length; i += 32) {
      await opts.waitIfPaused?.();
      if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
      const sizes = await Promise.all(cachedPaths.slice(i, i + 32)
        .map((path) => store.size!(path).catch(() => null)));
      cachedBytes += sizes.reduce((a: number, b) => a + (b ?? 0), 0);
    }
  }
  onProgress({
    received: pack.sizeBytes > 0 ? Math.min(cachedBytes, pack.sizeBytes) : cachedBytes,
    total: pack.sizeBytes, totalApprox: true, phase: 'preparation',
    current: `liste officielle ${repo}`,
  });
  // Cache d'arbre épinglé (lot inst5) : un ref = commit complet ne
  // peut pas changer de contenu, la liste gardée dans le cache de
  // reprise évite de re-consommer le quota API GitHub à chaque
  // reprise. Un ref mobile (branche) n'est jamais mis en cache.
  const pinned = /^[0-9a-f]{40}$/i.test(ref);
  const treeCachePath = `${cacheDir}/tree-cache.json`;
  let files: GithubFile[] | null = null;
  if (pinned) {
    const cached = await store.read(treeCachePath).catch(() => null);
    if (cached) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(cached)) as {
          repo?: string; ref?: string; prefixes?: string[]; files?: GithubFile[];
        };
        if (parsed.repo === repo && parsed.ref === ref
          && JSON.stringify(parsed.prefixes ?? []) === JSON.stringify(pack.autoGithub.pathPrefixes ?? [])
          && Array.isArray(parsed.files)) {
          // Cache repassé dans le filtre (inf19) : avant, un
          // tree-cache.json corrompu/modifié était cru tel quel —
          // chemins ../, extensions non prévues, hors préfixes ou
          // doublons partaient en téléchargement/installation sans
          // repasser les règles de l'arbre frais.
          const refiltered = filterGithubTree(
            parsed.files
              .filter((f) => f && typeof f.path === 'string')
              .map((f) => ({
                path: f.path, type: 'blob', size: f.size, sha: f.sha,
              })),
            pack.autoGithub.pathPrefixes,
          );
          if (refiltered.some((f) => /\.sfz$/i.test(f.path))) {
            files = refiltered;
          }
        }
      } catch { /* cache illisible : on reliste */ }
    }
  }
  if (!files) {
    files = await fetchTree(repo, ref, signal, fetchFn, pack.autoGithub.pathPrefixes, opts.stallMs, opts.retryBaseMs, opts.waitIfPaused);
    if (pinned) {
      const bytes = new TextEncoder().encode(JSON.stringify({
        repo, ref, prefixes: pack.autoGithub.pathPrefixes ?? [], files,
      }));
      await store.write(treeCachePath, (async function* () { yield bytes; })())
        .catch(() => undefined);
    }
  }
  const total = files.reduce((a, f) => a + f.size, 0);

  // Quota accordé à l'app : persist() demandé, ré-estimation, puis
  // avertissement seulement si bas. Le facteur 2,05 (cache de
  // reprise + pack installé coexistent pendant l'installation) ne
  // bloque plus jamais : le quota WebView (~10 Go) n'est pas
  // l'espace réel d'un appareil 1 To (bug Lorenzo 2026-12-17).
  await warnIfQuotaLow(pack.name, total, 2.05, opts.onWarning, opts.storage);

  // Workers coordonnés : l'annulation externe et le vrai plein
  // (quota) arrêtent tout le monde proprement et on attend leur
  // fin réelle (lot inst5, pas d'écriture concurrente sur les
  // mêmes .part). En revanche un fichier en échec n'avorte plus
  // tout le pack (lot dlfix) : avant, un seul fichier coupé/404
  // arrêtait les 4 workers, l'élément était sauté en silence et
  // la file rebascule sur le pack suivant sans raison dite. Les
  // autres fichiers arrivent, les échecs sont agrégés et dits,
  // la reprise ne retélécharge que les manquants.
  const ctl = new AbortController();
  const onExternalAbort = () => ctl.abort();
  if (signal?.aborted) ctl.abort();
  else signal?.addEventListener('abort', onExternalAbort, { once: true });
  const dlSignal = ctl.signal;

  // Progression honnête et conservée (lot dlfix) : avant, le
  // compteur repartait de 0 à chaque reprise et ne comptait que
  // les fichiers terminés — après une coupure à 153 Mo, la
  // bannière réaffichait 0 % pendant que le cache était revérifié
  // fichier par fichier, d'où « ça repart de zéro ». Maintenant :
  // scan initial des octets déjà présents (fichiers complets +
  // partiels), progression intra-fichier chunk par chunk, et
  // affichage monotone (jamais de recul, même si un partiel
  // corrompu doit être retéléchargé).
  let completedBytes = 0;
  let doneFiles = 0;
  const inFlight = new Map<string, number>();
  let shownReceived = 0;
  let lastProgressAt = 0;
  const emitProgress = (current?: string, force = false) => {
    const live = completedBytes
      + [...inFlight.values()].reduce((a, b) => a + b, 0);
    shownReceived = Math.max(shownReceived, Math.min(live, total));
    const now = Date.now();
    if (!force && now - lastProgressAt < 200) return;
    lastProgressAt = now;
    onProgress({ received: shownReceived, total, totalApprox: false, phase: 'telechargement', current });
  };
  {
    let present = 0;
    // scan borné en parallèle : VCSL compte des milliers de fichiers,
    // un aller-retour OPFS séquentiel par fichier retarderait la reprise
    for (let i = 0; i < files.length; i += 32) {
      // Pause respectée pendant le scan (inf20) : avant, la pause
      // tapée en préparation était ignorée jusqu'au premier chunk
      // (scan + vérification SHA de milliers de fichiers, minutes
      // de CPU pendant que l'UI disait « en pause »).
      await opts.waitIfPaused?.();
      if (dlSignal.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
      const sizes = await Promise.all(files.slice(i, i + 32).map(async (file) => {
        const cachePath = `${cacheDir}/${file.path}`;
        const existing = store.size ? await store.size(cachePath).catch(() => null) : null;
        if (existing === file.size) return file.size;
        const part = store.partSize ? await store.partSize(cachePath).catch(() => null) : null;
        return part && part > 0 ? Math.min(part, file.size) : 0;
      }));
      present += sizes.reduce((a, b) => a + b, 0);
    }
    if (present > 0) {
      shownReceived = Math.min(present, total);
      onProgress({ received: shownReceived, total, totalApprox: false, phase: 'telechargement' });
    }
  }
  const queue = [...files];
  const concurrency = Math.max(1, Math.min(6, opts.concurrency ?? 4));

  const downloadOne = async (file: GithubFile): Promise<void> => {
    const cachePath = `${cacheDir}/${file.path}`;
    // Pause avant la vérification SHA du cache (inf20) : hacher des
    // Go de fichiers déjà reçus ignorait la pause tapée entre-temps.
    await opts.waitIfPaused?.();
    if (dlSignal.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
    const existing = store.size ? await store.size(cachePath).catch(() => null) : null;
    if (existing === file.size) {
      // taille exacte ne suffit plus quand le SHA d'arbre est connu :
      // un cache corrompu à taille égale est jeté et retéléchargé
      const proven = await verifyCachedSha(store, cachePath, file.size, file.sha,
        { signal: dlSignal, waitIfPaused: opts.waitIfPaused });
      if (proven !== false) {
        completedBytes += file.size;
        doneFiles++;
        emitProgress(file.path, true);
        return;
      }
      await store.remove(cachePath).catch(() => undefined);
    }
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (dlSignal.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
      await opts.waitIfPaused?.();
      try {
        // reprise intra-fichier (lot inst3) : un partiel déjà reçu
        // repart en Range (raw.githubusercontent répond 206) au lieu
        // de retélécharger tout le fichier ; si le serveur répond
        // 200 (Range ignoré), on repart de zéro proprement.
        const canResume = !!(store.partSize && store.writePart && store.commitPart);
        let offset = 0;
        if (canResume) {
          const part = await store.partSize!(cachePath).catch(() => null);
          if (part && part > 0 && part < file.size) offset = part;
          else if (part && part >= file.size) {
            // partiel complet ou trop gros : jamais cru sur parole,
            // la taille exacte seule fait foi, sinon on repart
            if (part === file.size) {
              // partiel complet : même preuve SHA avant bascule
              // (lot inst6), sinon il est jeté et on repart de zéro
              const proven = await verifyCachedSha(
                store, `${cachePath}.part`, file.size, file.sha,
                { signal: dlSignal, waitIfPaused: opts.waitIfPaused },
              );
              if (proven !== false) {
                await store.commitPart!(cachePath);
                completedBytes += file.size;
                doneFiles++;
                emitProgress(file.path, true);
                return;
              }
              await store.remove(`${cachePath}.part`).catch(() => undefined);
              offset = 0;
            }
            offset = 0;
          }
        }
        // Requête avec validation de la reprise (lot inst5) : un 206
        // n'est accepté que si Content-Range prouve début = offset
        // et total = taille officielle ; 416 (offset hors limites :
        // partiel périmé) et 206 non prouvé repartent de zéro dans
        // la même tentative, une seule fois.
        let res: Response | null = null;
        let rangeEnd: number | null = null;
        for (let restart = 0; restart < 2 && !res; restart++) {
          const r = await fetchWithHeaderTimeout(fetchFn, githubRawUrl(repo, ref, file.path), {
            ...(offset > 0 ? { headers: { Range: `bytes=${offset}-` } } : {}),
          }, { signal: dlSignal, headerMs: opts.stallMs });
          if (offset > 0 && r.status === 416) {
            await r.body?.cancel().catch(() => undefined);
            await store.remove(`${cachePath}.part`).catch(() => undefined);
            offset = 0;
            continue;
          }
          if (!r.ok) {
            await r.body?.cancel().catch(() => undefined);
            throw new Error(`HTTP ${r.status}`);
          }
          if (r.status === 206) {
            // 206 validé même sans Range demandé (inf23) : une
            // fenêtre décalée/non prouvée n'est jamais écrite.
            const range = parseContentRange(r.headers.get('content-range'));
            if (!range || range.start !== offset
              || (range.total !== null && range.total !== file.size)
              || range.end < range.start || range.end >= file.size) {
              await r.body?.cancel().catch(() => undefined);
              offset = 0;
              continue;
            }
            rangeEnd = range.end;
          } else if (offset > 0) {
            offset = 0; // Range ignoré (200) : tout arrive
          }
          res = r;
        }
        if (!res) throw new Error('reprise Range refusée par le serveur');
        // Intégrité SHA du blob Git (lot inst5) : hachée en flux,
        // préfixe relu en flux depuis le .part quand on reprend.
        // Sans lecture en flux ni reprise, le SHA est quand même
        // vérifié sur un téléchargement complet d'une traite.
        const sha = file.sha && /^[0-9a-f]{40}$/i.test(file.sha)
          ? gitBlobSha1(file.size) : null;
        if (sha && offset > 0) {
          if (store.readChunks) {
            let prefix = 0;
            for await (const chunk of store.readChunks(`${cachePath}.part`)) {
              await opts.waitIfPaused?.();
              if (dlSignal.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
              sha.update(chunk);
              prefix += chunk.byteLength;
            }
            if (prefix !== offset) throw new Error('partiel illisible pour vérification SHA');
          }
          // sinon préfixe non relisible en flux : verifySha reste
          // faux, on ne prétend pas avoir vérifié l'intégrité
        }
        const verifySha = !!sha && (offset === 0 || !!store.readChunks);
        let written = offset;
        inFlight.set(file.path, offset);
        emitProgress(file.path);
        const counted = (async function* () {
          for await (const chunk of responseChunksWithStall(res, opts.stallMs)) {
            // pause réelle entre chunks (avant : seulement entre
            // fichiers, les 4 flux en cours continuaient pendant
            // que la bannière disait « En pause »)
            await opts.waitIfPaused?.();
            if (dlSignal.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
            // Excédent au-delà de la taille officielle (inf21) :
            // tronqué, jamais écrit dans le partiel — avant, un
            // corps trop long faisait échouer le fichier à chaque
            // tentative et le scan de reprise affichait 100 % sur
            // un partiel surdimensionné. Le SHA tranche ensuite.
            // Plafond = fin de la fenêtre 206 prouvée (inf23),
            // pas seulement la taille officielle : l'excédent
            // au-delà de la fenêtre remplissait le fichier
            // d'octets non prouvés jusqu'à la taille exacte.
            const provenLimit = rangeEnd !== null
              ? Math.min(file.size, rangeEnd + 1) : file.size;
            if (written + chunk.byteLength > provenLimit) {
              const keep = provenLimit - written;
              if (keep > 0) {
                const head = chunk.subarray(0, keep);
                written = provenLimit;
                inFlight.set(file.path, written);
                emitProgress(file.path);
                if (verifySha) sha!.update(head);
                yield head;
              }
              return; // flux annulé par responseChunksWithStall
            }
            written += chunk.byteLength;
            inFlight.set(file.path, Math.min(written, file.size));
            emitProgress(file.path);
            if (verifySha) sha!.update(chunk);
            yield chunk;
          }
        })();
        if (canResume) {
          await store.writePart!(cachePath, counted, offset);
          if (written !== file.size) {
            // partiel gardé : la prochaine tentative reprendra en Range
            throw new Error(`taille reçue ${written} ≠ taille officielle ${file.size}`);
          }
          if (verifySha && sha!.hex() !== file.sha!.toLowerCase()) {
            // contenu corrompu malgré la bonne taille : partiel jeté,
            // la tentative suivante retélécharge de zéro
            await store.remove(`${cachePath}.part`).catch(() => undefined);
            throw new Error('intégrité SHA du fichier officiel non prouvée (contenu différent)');
          }
          await store.commitPart!(cachePath);
        } else {
          await store.write(cachePath, counted);
          if (written !== file.size) {
            throw new Error(`taille reçue ${written} ≠ taille officielle ${file.size}`);
          }
          if (verifySha && sha!.hex() !== file.sha!.toLowerCase()) {
            await store.remove(cachePath).catch(() => undefined);
            throw new Error('intégrité SHA du fichier officiel non prouvée (contenu différent)');
          }
        }
        inFlight.delete(file.path);
        completedBytes += file.size;
        doneFiles++;
        emitProgress(file.path, true);
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') throw e;
        if (dlSignal.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
        // Vrai plein en écriture : pas de retry aveugle, échec
        // propre et reprenable (les fichiers déjà reçus restent
        // dans le cache, la reprise repart de là).
        const quota = asQuotaError(e, pack.name);
        if (quota) throw quota;
        lastError = e;
        if (attempt < 2) await sleepAbortable((opts.retryBaseMs ?? 800) * (attempt + 1), dlSignal);
      }
    }
    inFlight.delete(file.path);
    throw new Error(
      `« ${file.path} » impossible à télécharger depuis le dépôt officiel (${errorFr(lastError)})`,
    );
  };

  const failures: Array<{ path: string; message: string }> = [];
  let quotaError: Error | null = null;
  const workers = Array.from({ length: concurrency }, async () => {
    for (;;) {
      if (dlSignal.aborted) return;
      const file = queue.shift();
      if (!file) return;
      try {
        await downloadOne(file);
      } catch (e) {
        if (signal?.aborted || (isAbortError(e) && dlSignal.aborted)) return;
        const quota = asQuotaError(e, pack.name)
          ?? (e instanceof Error && /quota dépassé/.test(e.message) ? e : null);
        if (quota) {
          quotaError = quota;
          ctl.abort(); // vrai plein : continuer à écrire est futile
          return;
        }
        failures.push({
          path: file.path,
          message: errorFr(e),
        });
        // on continue les autres fichiers : progression conservée
      }
    }
  });
  await Promise.all(workers);
  signal?.removeEventListener('abort', onExternalAbort);
  if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
  if (quotaError) throw quotaError;
  if (failures.length) {
    throw new Error(
      `${failures.length} fichier(s) en échec sur ${files.length} pour « ${pack.name} » `
      + `(premier : ${failures[0].message}). Les ${doneFiles} fichiers déjà reçus `
      + 'sont gardés : reprise automatique de là, sans repartir de zéro.',
    );
  }

  // Installation réelle depuis le cache (indexation + calibration +
  // manifeste atomique + verrous manuels préservés par install.ts).
  // Lecture en flux (lot inst5) : plus de sample entier en RAM.
  // Étape dite dès le départ (lot pcfix) : à 100 % téléchargé, la
  // copie de ~750 Mo vers la bibliothèque prend du temps — sans
  // phase affichée, Lorenzo voyait un blocage à 100 %.
  const sfzTotal = files.filter((f) => /\.sfz$/i.test(f.path)).length;
  onProgress({
    received: 0, total, totalApprox: false, phase: 'extraction',
    current: 'copie vers la bibliothèque', filesDone: 0, filesTotal: files.length,
  });
  const { installFilesPack } = await import('./install');
  const manifest = await installFilesPack(
    files.map((f) => ({
      path: f.path,
      open: async function* () {
        const size = store.size ? await store.size(`${cacheDir}/${f.path}`).catch(() => null) : null;
        if (size !== null && size !== f.size) {
          throw new Error(`« ${f.path} » incomplet dans le cache de téléchargement : relance, la reprise le retéléchargera.`);
        }
        if (store.readChunks) {
          let sent = 0;
          for await (const chunk of store.readChunks(`${cacheDir}/${f.path}`)) {
            sent += chunk.byteLength;
            yield chunk;
          }
          if (sent !== f.size) {
            throw new Error(`« ${f.path} » incomplet dans le cache de téléchargement : relance, la reprise le retéléchargera.`);
          }
          return;
        }
        const bytes = await store.read(`${cacheDir}/${f.path}`);
        if (!bytes || bytes.byteLength !== f.size) {
          throw new Error(`« ${f.path} » incomplet dans le cache de téléchargement : relance, la reprise le retéléchargera.`);
        }
        const step = 4 * 1024 * 1024;
        for (let i = 0; i < bytes.byteLength; i += step) yield bytes.subarray(i, i + step);
      },
    })),
    {
      store,
      packId: pack.id,
      name: pack.name,
      licence: pack.licence,
      attribution: pack.attribution,
      source: `${pack.source} — téléchargé automatiquement depuis ${repo}@${ref}`,
      gmHint: pack.gmHint,
      signal,
      onProgress: (p) => onProgress({
        // Extraction (inf21) : reçu = octets réellement copiés,
        // pas le total téléchargé figé à 100 % pendant la copie
        // d'un gros fichier unique (garde anti-gel trompée en
        // silence, panneau « extraction… 100 % »).
        received: p.phase === 'extraction' ? Math.min(p.bytes, total) : total,
        total, totalApprox: false, phase: p.phase, current: p.current,
        // copie : x fichiers sur le total du pack ; vérification /
        // calibration : x instruments .sfz sur leur total ; les autres
        // phases (indexation/manifeste) n'ont pas de compteur honnête
        ...(p.phase === 'extraction'
          ? { filesDone: p.files, filesTotal: files.length }
          : p.phase === 'verification' || p.phase === 'calibration'
            ? { filesDone: p.files, filesTotal: Math.max(1, sfzTotal) }
            : {}),
      }),
    },
  ).catch((e: unknown) => {
    // Quota plein à l'installation : échec FR reprenable, cache
    // de reprise conservé (supprimé seulement après succès).
    throw asQuotaError(e, pack.name) ?? e;
  });
  // Enregistrement dès le manifeste (inf19) : avant, le pack
  // n'existait pour les agents qu'après la suppression récursive
  // du cache (~750 Mo) — et un nettoyage lent/figé retardait ou
  // masquait un pack pourtant installé et prouvé. Le nettoyage
  // part ensuite, non bloquant, étape dite ; son échec est signalé
  // (espace gardé, reprise possible) sans défaire l'installation.
  const result = resultOfManifest(
    manifest,
    `téléchargé automatiquement depuis le dépôt officiel ${repo} (${files.length} fichiers vérifiés à l’octet près)`,
  );
  onProgress({
    received: total, total, totalApprox: false, phase: 'installation',
    current: 'nettoyage du cache de téléchargement (en arrière-plan)',
  });
  scheduleCacheCleanup();
  return result;
}
