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

export interface GithubTreeEntry {
  path: string;
  type: string;
  size?: number;
  sha?: string;
}

export interface GithubFile {
  path: string;
  size: number;
}

/** Extensions utiles aux agents ; le reste (GUI, PDF, images) n'est pas téléchargé. */
// .txt inclus : les SFZ à #include (Salamander : Data/notes.txt…) perdraient
// toutes leurs zones si leurs fichiers inclus n'étaient pas téléchargés.
const KEEP = /\.(sfz|wav|flac|ogg|aif|aiff|txt)$/i;
const KEEP_DOC = /(^|\/)(license|licence|copying)(\.|$)/i;

/**
 * Filtre l'arbre GitHub : instruments et samples uniquement, chemins
 * sûrs (pas de .., pas d'absolu), triés .sfz d'abord (l'indexation
 * les voit tôt) puis par chemin. Pur et testé.
 */
export function filterGithubTree(tree: GithubTreeEntry[]): GithubFile[] {
  const out: GithubFile[] = [];
  for (const e of tree) {
    if (e.type !== 'blob' || typeof e.size !== 'number') continue;
    if (!KEEP.test(e.path) && !KEEP_DOC.test(e.path)) continue;
    const parts = e.path.split('/');
    if (parts.some((seg) => !seg || seg === '.' || seg === '..')) continue;
    if (e.path.startsWith('/') || /^[a-zA-Z]:/.test(e.path)) continue;
    out.push({ path: e.path, size: e.size });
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

async function fetchTree(
  repo: string, ref: string, signal: AbortSignal | undefined, fetchFn: FetchFn,
): Promise<GithubFile[]> {
  const res = await fetchFn(githubTreeUrl(repo, ref), {
    signal,
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (res.status === 403 || res.status === 429) {
    throw new Error(
      'GitHub limite temporairement les requêtes anonymes (quota API). Le téléchargement reprendra tout seul à la prochaine ouverture ; rien n’est perdu.',
    );
  }
  if (!res.ok) throw new Error(`Liste des fichiers du dépôt officiel refusée (HTTP ${res.status}). Rien n’a été installé.`);
  const json = (await res.json()) as { tree?: GithubTreeEntry[]; truncated?: boolean };
  if (!Array.isArray(json.tree)) throw new Error('Réponse GitHub illisible : rien n’a été installé.');
  if (json.truncated) {
    throw new Error(
      'Dépôt trop gros pour être listé d’un coup par l’API GitHub : téléchargement automatique refusé plutôt que partiel en silence. Import guidé du zip possible.',
    );
  }
  const files = filterGithubTree(json.tree);
  if (!files.some((f) => /\.sfz$/i.test(f.path))) {
    throw new Error('Aucun instrument .sfz dans le dépôt officiel à cette révision : rien n’a été installé.');
  }
  return files;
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
  onProgress({ received: 0, total: pack.sizeBytes, phase: 'indexation', current: `liste officielle ${repo}` });
  const files = await fetchTree(repo, ref, signal, fetchFn);
  const total = files.reduce((a, f) => a + f.size, 0);

  // Quota accordé à l'app : persist() demandé, ré-estimation, puis
  // avertissement seulement si bas. Le facteur 2,05 (cache de
  // reprise + pack installé coexistent pendant l'installation) ne
  // bloque plus jamais : le quota WebView (~10 Go) n'est pas
  // l'espace réel d'un appareil 1 To (bug Lorenzo 2026-12-17).
  await warnIfQuotaLow(pack.name, total, 2.05, opts.onWarning, opts.storage);

  const cacheDir = `dl-${pack.id}`;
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
      if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
      await opts.waitIfPaused?.();
      try {
        const res = await fetchFn(githubRawUrl(repo, ref, file.path), { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        let written = 0;
        const counted = (async function* () {
          for await (const chunk of responseChunks(res)) {
            written += chunk.byteLength;
            yield chunk;
          }
        })();
        await store.write(cachePath, counted);
        if (written !== file.size) {
          throw new Error(`taille reçue ${written} ≠ taille officielle ${file.size}`);
        }
        received += file.size;
        doneFiles++;
        onProgress({ received, total, phase: 'telechargement', current: file.path });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') throw e;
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

  const workers = Array.from({ length: concurrency }, async () => {
    for (;;) {
      const file = queue.shift();
      if (!file) return;
      await downloadOne(file);
    }
  });
  await Promise.all(workers);
  if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');

  // Installation réelle depuis le cache (indexation + calibration +
  // manifeste atomique + verrous manuels préservés par install.ts).
  const { installFilesPack } = await import('./install');
  const manifest = await installFilesPack(
    files.map((f) => ({
      path: f.path,
      open: async function* () {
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
