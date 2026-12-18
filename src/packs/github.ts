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
import type { ContentPack } from './catalog';
import { resultOfManifest, type PackInstallResult, type PackProgress } from './download';
import {
  asQuotaError, OPFS_UNAVAILABLE, warnIfQuotaLow,
  type PackStore, type StorageLike,
} from './store';
import { gitBlobSha1 } from './sha1';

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
  for (const e of tree) {
    if (e.type !== 'blob' || typeof e.size !== 'number') continue;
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
    out.push({ path: e.path, size: e.size, ...(e.sha ? { sha: e.sha } : {}) });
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

async function fetchTreeJson(
  repo: string, ref: string, recursive: boolean,
  signal: AbortSignal | undefined, fetchFn: FetchFn,
): Promise<TreeJson> {
  const url = `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(ref)}${recursive ? '?recursive=1' : ''}`;
  const res = await fetchFn(url, {
    signal,
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (res.status === 403 || res.status === 429) {
    throw new Error(
      'GitHub limite temporairement les requêtes anonymes (quota API). Le téléchargement reprendra tout seul à la prochaine ouverture ; rien n’est perdu.',
    );
  }
  if (!res.ok) throw new Error(`Liste des fichiers du dépôt officiel refusée (HTTP ${res.status}). Rien n’a été installé.`);
  const json = (await res.json()) as TreeJson;
  if (!Array.isArray(json.tree)) throw new Error('Réponse GitHub illisible : rien n’a été installé.');
  return json;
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
): Promise<GithubTreeEntry[]> {
  const first = await fetchTreeJson(repo, ref, true, signal, fetchFn);
  if (!first.truncated) return first.tree!;
  const out: GithubTreeEntry[] = [];
  let budget = 2000;
  const walk = async (treeRef: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 12 || budget-- <= 0) {
      throw new Error('Dépôt trop gros pour être listé par l’API GitHub, même par sous-dossiers : téléchargement automatique refusé plutôt que partiel en silence. Import guidé du zip possible.');
    }
    const json = await fetchTreeJson(repo, treeRef, true, signal, fetchFn);
    if (!json.truncated) {
      for (const e of json.tree!) out.push({ ...e, path: prefix + e.path });
      return;
    }
    // tronqué même ici : un niveau à la fois
    const level = await fetchTreeJson(repo, treeRef, false, signal, fetchFn);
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
  pathPrefixes?: string[],
): Promise<GithubFile[]> {
  const tree = await collectTree(repo, ref, signal, fetchFn);
  const files = filterGithubTree(tree, pathPrefixes);
  if (!files.some((f) => /\.sfz$/i.test(f.path))) {
    throw new Error('Aucun instrument .sfz dans le dépôt officiel à cette révision : rien n’a été installé.');
  }
  return files;
}

/**
 * Content-Range d'une réponse 206 : « bytes début-fin/total »
 * (total peut être *). Null si absent/illisible — une reprise non
 * prouvée n'est jamais crue (lot inst5).
 */
export function parseContentRange(
  header: string | null,
): { start: number; end: number; total: number | null } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(header?.trim() ?? '');
  if (!m) return null;
  return { start: Number(m[1]), end: Number(m[2]), total: m[3] === '*' ? null : Number(m[3]) };
}

async function* responseChunks(res: Response): AsyncGenerator<Uint8Array> {
  if (!res.body) {
    yield new Uint8Array(await res.arrayBuffer());
    return;
  }
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    if (value?.byteLength) yield value;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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
  /** pause coopérative entre fichiers (bannière / réglages) */
  waitIfPaused?: () => Promise<void>;
}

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
  if (!pack.autoGithub) throw new Error(`« ${pack.name} » n’a pas de source automatique : import guidé.`);
  const { repo, ref } = pack.autoGithub;
  const fetchFn = opts.fetchFn ?? fetch;
  const store = opts.store ?? (await banks.packStore());
  if (!store) {
    throw new Error(OPFS_UNAVAILABLE);
  }
  const { onProgress, signal } = opts;
  const cacheDir = `dl-${pack.id}`;
  onProgress({ received: 0, total: pack.sizeBytes, phase: 'indexation', current: `liste officielle ${repo}` });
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
          && Array.isArray(parsed.files)
          && parsed.files.every((f) => typeof f.path === 'string' && typeof f.size === 'number')
          && parsed.files.some((f) => /\.sfz$/i.test(f.path))) {
          files = parsed.files;
        }
      } catch { /* cache illisible : on reliste */ }
    }
  }
  if (!files) {
    files = await fetchTree(repo, ref, signal, fetchFn, pack.autoGithub.pathPrefixes);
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

  // Arrêt coordonné des workers (lot inst5) : avant, Promise.all
  // rejetait au premier échec mais les autres workers continuaient
  // à télécharger/écrire en arrière-plan — reprise concurrente
  // possible sur les mêmes .part. Le premier échec avorte les
  // autres et on attend leur fin réelle avant de rendre la main.
  const ctl = new AbortController();
  const onExternalAbort = () => ctl.abort();
  if (signal?.aborted) ctl.abort();
  else signal?.addEventListener('abort', onExternalAbort, { once: true });
  const dlSignal = ctl.signal;

  let received = 0;
  let doneFiles = 0;
  const queue = [...files];
  const concurrency = Math.max(1, Math.min(6, opts.concurrency ?? 4));

  const downloadOne = async (file: GithubFile): Promise<void> => {
    const cachePath = `${cacheDir}/${file.path}`;
    const existing = store.size ? await store.size(cachePath).catch(() => null) : null;
    if (existing === file.size) {
      received += file.size;
      doneFiles++;
      onProgress({ received, total, phase: 'telechargement', current: file.path });
      return;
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
              await store.commitPart!(cachePath);
              received += file.size;
              doneFiles++;
              onProgress({ received, total, phase: 'telechargement', current: file.path });
              return;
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
        for (let restart = 0; restart < 2 && !res; restart++) {
          const r = await fetchFn(githubRawUrl(repo, ref, file.path), {
            signal: dlSignal,
            ...(offset > 0 ? { headers: { Range: `bytes=${offset}-` } } : {}),
          });
          if (offset > 0 && r.status === 416) {
            await r.body?.cancel().catch(() => undefined);
            await store.remove(`${cachePath}.part`).catch(() => undefined);
            offset = 0;
            continue;
          }
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          if (offset > 0 && r.status === 206) {
            const range = parseContentRange(r.headers.get('content-range'));
            if (!range || range.start !== offset
              || (range.total !== null && range.total !== file.size)
              || range.end < range.start || range.end >= file.size) {
              await r.body?.cancel().catch(() => undefined);
              offset = 0;
              continue;
            }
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
        const counted = (async function* () {
          for await (const chunk of responseChunks(res)) {
            written += chunk.byteLength;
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
        received += file.size;
        doneFiles++;
        onProgress({ received, total, phase: 'telechargement', current: file.path });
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
        if (attempt < 2) await sleep(800 * (attempt + 1));
      }
    }
    throw new Error(
      `Fichier « ${file.path} » impossible à télécharger depuis le dépôt officiel (${lastError instanceof Error ? lastError.message : String(lastError)}). Les ${doneFiles} fichiers déjà reçus sont gardés : la reprise repartira de là.`,
    );
  };

  let firstError: unknown = null;
  const workers = Array.from({ length: concurrency }, async () => {
    for (;;) {
      if (dlSignal.aborted) return;
      const file = queue.shift();
      if (!file) return;
      try {
        await downloadOne(file);
      } catch (e) {
        if (!firstError) firstError = e;
        ctl.abort(); // les autres workers s'arrêtent vraiment
        return;
      }
    }
  });
  await Promise.all(workers);
  signal?.removeEventListener('abort', onExternalAbort);
  if (firstError) throw firstError;
  if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');

  // Installation réelle depuis le cache (indexation + calibration +
  // manifeste atomique + verrous manuels préservés par install.ts).
  // Lecture en flux (lot inst5) : plus de sample entier en RAM.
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
      onProgress: (p) => onProgress({ received: total, total, phase: p.phase, current: p.current }),
    },
  ).catch((e: unknown) => {
    // Quota plein à l'installation : échec FR reprenable, cache
    // de reprise conservé (supprimé seulement après succès).
    throw asQuotaError(e, pack.name) ?? e;
  });
  // Cache de reprise supprimé seulement après installation prouvée.
  await store.remove(cacheDir).catch(() => undefined);
  return resultOfManifest(
    manifest,
    `téléchargé automatiquement depuis le dépôt officiel ${repo} (${files.length} fichiers vérifiés à l’octet près)`,
  );
}
