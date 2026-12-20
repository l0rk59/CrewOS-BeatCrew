// Installation de packs SFZ (zip ou dossier) en flux : décompression
// fflate en streaming (jamais plusieurs Go en RAM), quotas anti
// zip-bomb / zip-slip, indexation des .sfz, vérification des samples
// référencés, manifeste écrit en dernier (point de commit). Chargé en
// chunk paresseux depuis le panneau packs / les réglages / banks.ts.
//
// Chemin honnête CORS : les zips GitHub de VSCO2 CE / VCSL / Karoryfer
// ne sont pas fetchables depuis l'app (pas d'en-tête CORS, pas de proxy
// tiers). L'utilisateur télécharge depuis la source officielle dans son
// navigateur, puis importe le zip ici en 1 tap. Si un miroir CORS-ok
// apparaît, download.ts sait déjà streamer une URL vers cet installeur.

import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import type { SfPreset } from '../audio/soundfont';
import {
  articulationScore, guessGmProgramDetailed, joinPackPath, kitContentConfidence, roleOfProgram,
  normalizePackPath, parseSfz, SFZ_CALIBRATION_DB, sfzPresetName,
  type SfzRole, type SfzZone,
} from '../audio/sfz';
import {
  CALIBRATION_TARGETS_DB, calibrateFromMeasurements, measureSamplesLevel,
  measureWavLevel, type WavLevel, type ZoneMeasurement,
} from './calibrate';
import type { ManifestPreset, PackManifest, PackStore } from './store';
import { errorFr, withDeadline } from '../core/util';
import { isDownloadInFlight, runExclusiveDownload } from './inflight';

/**
 * Couverture clavier d'un preset (lot inst7, finder strict) : touches
 * couvertes par les zones d'attaque jouables fournies. Pur et testé.
 * Un instrument à gamme fixe (hang ré mineur : 10 touches trouées sur
 * 57-74, densité 0,56) ne doit jamais répondre à une piste
 * chromatique : le reste de la piste serait silencieux, plus faux
 * que la synthèse de la bonne famille.
 */
export function keyCoverageOf(
  zones: Array<{ lo: number; hi: number }>,
): { lo: number; hi: number; covered: number; density: number } | undefined {
  if (!zones.length) return undefined;
  const covered = new Set<number>();
  let lo = 127;
  let hi = 0;
  for (const z of zones) {
    const a = Math.max(0, Math.min(127, Math.round(z.lo)));
    const b = Math.max(0, Math.min(127, Math.round(z.hi)));
    lo = Math.min(lo, a);
    hi = Math.max(hi, b);
    for (let k = a; k <= b; k++) covered.add(k);
  }
  const span = hi - lo + 1;
  return { lo, hi, covered: covered.size, density: covered.size / span };
}

export interface InstallProgress {
  phase: 'extraction' | 'indexation' | 'verification' | 'calibration' | 'termine';
  files: number;
  bytes: number;
  current?: string;
}

/** Mapping imposé par l'appelant (instrument généré depuis des samples libres). */
export interface PresetOverride {
  name?: string;
  bank?: number;
  program?: number;
  confidence?: number;
  role?: SfzRole;
  reason?: string;
}

export interface InstallOptions {
  store: PackStore;
  packId: string;
  name: string;
  licence: string;
  attribution: string;
  source: string;
  onProgress?: (p: InstallProgress) => void;
  signal?: AbortSignal;
  quotas?: Partial<InstallQuotas>;
  /** mapping par chemin .sfz, prioritaire sur la déduction automatique */
  presetOverrides?: Record<string, PresetOverride>;
  /** instrument connu du pack (catalogue vérifié) : programme GM pour
   * les presets au nom muet, jamais pour les presets de bruits/synthé */
  gmHint?: { program: number; bank?: number; label: string };
  /** mesure + calibration des niveaux à l'installation (défaut : oui) */
  calibrate?: boolean;
}

export interface InstallQuotas {
  maxEntries: number;
  maxTotalBytes: number;
  maxEntryBytes: number;
  /** ratio décompressé/compressé maximal au-delà de 500 Mo sortis */
  maxRatio: number;
}

export const DEFAULT_QUOTAS: InstallQuotas = {
  maxEntries: 250_000,
  maxTotalBytes: 48e9,
  maxEntryBytes: 8e9,
  maxRatio: 200,
};

export function slugPackId(name: string): string {
  const slug = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\.(zip|sfz)$/i, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'pack-sfz';
}

/**
 * Chemin d'entrée zip sûr, ou null si hostile (zip-slip, absolu,
 * lecteur Windows). Les backslashes deviennent des /.
 */
export function safeEntryPath(raw: string): string | null {
  if (!raw || raw.includes('\0')) return null;
  const p = raw.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const parts: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}

/** File d'attente bornée entre fflate (synchrone) et le store (async). */
class ChunkQueue implements AsyncIterable<Uint8Array> {
  private chunks: Uint8Array[] = [];
  private waiters: Array<() => void> = [];
  private done = false;
  private error: Error | null = null;
  pendingBytes = 0;

  push(chunk: Uint8Array): void {
    this.chunks.push(chunk);
    this.pendingBytes += chunk.byteLength;
    this.wake();
  }

  close(error?: Error): void {
    if (this.done) return;
    this.done = true;
    if (error && !this.error) this.error = error;
    this.wake();
  }

  private wake(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const fn of w) fn();
  }

  async waitDrain(maxPending: number): Promise<void> {
    while (this.pendingBytes > maxPending && !this.done) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Uint8Array> {
    for (;;) {
      const chunk = this.chunks.shift();
      if (chunk) {
        this.pendingBytes -= chunk.byteLength;
        this.wake();
        yield chunk;
        continue;
      }
      if (this.error) throw this.error;
      if (this.done) return;
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
  }
}

interface WriteSession {
  dataDir: string;
  /** manifeste commise (inf22) : un échec APRÈS le point de
   *  commit (onProgress qui lève) ne doit plus supprimer les
   *  données du pack installé. */
  committedManifest?: PackManifest;
  files: Set<string>;
  /** chemins en minuscules : doublons casse comprise (inf21) */
  seenLower: Set<string>;
  totalBytes: number;
  entries: number;
}

async function writeEntry(
  opts: InstallOptions, session: WriteSession, quotas: InstallQuotas,
  relPath: string, chunks: AsyncIterable<Uint8Array>, declaredBytes: number,
): Promise<void> {
  if (declaredBytes > quotas.maxEntryBytes) {
    throw new Error(`« ${relPath} » dépasse la taille maximale d’un fichier de pack (${Math.round(quotas.maxEntryBytes / 1e9)} Go) : import refusé, rien n’a été installé.`);
  }
  // Doublon de chemin (inf21) : deux entrées même chemin (ou
  // casse différente, collision sur NTFS/PC) s'écrasaient en
  // silence, totalBytes comptait double et le manifeste listait
  // un fichier dont le contenu était celui de la dernière entrée.
  const lower = relPath.toLowerCase();
  if (session.seenLower.has(lower)) {
    throw new Error(`Chemin en doublon dans le pack (« ${relPath} ») : import refusé, rien n’a été installé.`);
  }
  session.seenLower.add(lower);
  let written = 0;
  let lastProgressBytes = 0;
  let lastProgressAt = 0;
  const counted = (async function* () {
    for await (const c of chunks) {
      // Annulation par chunk (inf20) : avant, copier un sample de
      // plusieurs centaines de Mo ignorait l'annulation jusqu'au
      // fichier suivant.
      checkSignal(opts);
      written += c.byteLength;
      if (written > quotas.maxEntryBytes) throw new Error(`« ${relPath} » dépasse la taille maximale d’un fichier de pack : import refusé.`);
      if (session.totalBytes + written > quotas.maxTotalBytes) {
        throw new Error(`Pack trop gros (maximum ${Math.round(quotas.maxTotalBytes / 1e9)} Go installés) : import refusé, rien n’a été installé.`);
      }
      yield c;
      // Progrès intra-fichier (inf21) : avant, seul le fichier
      // terminé émettait — copier un sample unique de plusieurs
      // centaines de Mo restait muet, la garde anti-gel de la
      // file automatique tuait l'installation à 4 min et la
      // reprise rebouclait sans jamais finir. Émis après écriture
      // du chunk, throttlé (4 Mio ou 1 s).
      const now = Date.now();
      if (written - lastProgressBytes >= 4 * 1024 * 1024
        || now - lastProgressAt >= 1_000) {
        lastProgressBytes = written;
        lastProgressAt = now;
        opts.onProgress?.({
          phase: 'extraction', files: session.files.size,
          bytes: session.totalBytes + written, current: relPath,
        });
      }
    }
  })();
  await opts.store.write(`${session.dataDir}/${relPath}`, counted);
  session.files.add(relPath);
  session.totalBytes += written;
  opts.onProgress?.({ phase: 'extraction', files: session.files.size, bytes: session.totalBytes, current: relPath });
}

function checkSignal(opts: InstallOptions): void {
  if (opts.signal?.aborted) throw new DOMException('Installation annulée', 'AbortError');
}

async function finishInstall(opts: InstallOptions, session: WriteSession): Promise<PackManifest> {
  const files = [...session.files].sort();
  opts.onProgress?.({ phase: 'indexation', files: files.length, bytes: session.totalBytes });
  const { presets, report } = await indexPack(opts.store, session.dataDir, files, opts, session.totalBytes);
  // verrous manuels de l'installation précédente : une réinstallation
  // (reprise, mise à jour du pack) ne doit jamais écraser un niveau
  // réglé à la main par Lorenzo
  const manifests = await listPackManifests(opts.store).catch(() => []);
  // même pack d'abord ; à défaut, tout autre pack installé contenant
  // le même chemin de preset (lot inst-suite : les lames VCSL
  // arrivent en sous-ensemble Essentiel puis dans VCSL complet —
  // un verrou posé sur le marimba du sous-ensemble doit survivre à
  // l'installation du pack complet, pas repartir en calibration auto)
  const locks = new Map<string, number>();
  for (const m of manifests) {
    if (m.packId === opts.packId) continue;
    for (const p of m.presets) {
      if (p.manualGainDb !== undefined && !locks.has(p.path)) locks.set(p.path, p.manualGainDb);
    }
  }
  const previous = manifests.find((m) => m.packId === opts.packId);
  if (previous) {
    for (const p of previous.presets) {
      if (p.manualGainDb !== undefined) locks.set(p.path, p.manualGainDb);
    }
  }
  for (const preset of presets) {
    const locked = locks.get(preset.path);
    if (locked !== undefined) preset.manualGainDb = locked;
  }
  if (!report.sfzFiles) {
    throw new Error('Aucun fichier .sfz dans ce pack : ce n’est pas une banque SFZ. Rien n’a été installé.');
  }
  if (!presets.length) {
    throw new Error(`Aucun preset jouable : ${report.sfzFiles} fichier(s) SFZ trouvés mais leurs samples sont absents (${report.missingSamples} manquants). Rien n’a été installé.`);
  }
  const manifest: PackManifest = {
    version: 1,
    packId: opts.packId,
    name: opts.name,
    licence: opts.licence,
    attribution: opts.attribution,
    source: opts.source,
    installedAt: Date.now(),
    totalBytes: session.totalBytes,
    dataDir: session.dataDir,
    files,
    presets,
    report,
  };
  // Étape dite (lot pcfix) : manifeste + ménage des anciennes
  // données peuvent durer sur un gros pack, pas de silence à 100 %.
  opts.onProgress?.({
    phase: 'indexation', files: files.length, bytes: session.totalBytes,
    current: 'écriture du manifeste et ménage',
  });
  // Annulation avant le point de commit (inf20) : avant, annuler
  // pendant l'indexation/calibration d'un pack à un seul .sfz
  // laissait l'installation se commettre quand même — le pack
  // apparaissait installé malgré l'annulation, et la file disait
  // « Contenu à jour ».
  checkSignal(opts);
  // point de commit : le manifeste, en dernier, en .part puis bascule
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  await opts.store.write(`${opts.packId}/manifest.json`, (async function* () { yield bytes; })());
  session.committedManifest = manifest;
  // ménage des anciennes données du même pack (réinstallation)
  const all = await opts.store.list('').catch(() => [] as string[]);
  const stale = new Set<string>();
  for (const f of all) {
    const dir = f.split('/')[0];
    if (dir.startsWith(`${opts.packId}~`) && dir !== session.dataDir) stale.add(dir);
  }
  for (const dir of stale) await opts.store.remove(dir).catch(() => undefined);
  opts.onProgress?.({ phase: 'termine', files: files.length, bytes: session.totalBytes });
  return manifest;
}

async function runInstall(
  opts: InstallOptions,
  feed: (session: WriteSession, quotas: InstallQuotas, opts: InstallOptions) => Promise<void>,
): Promise<PackManifest> {
  // Exclusivité d'installation par pack (inf20) : import manuel
  // pendant l'installation automatique du même pack = deux
  // manifestes en course, le dernier commettait sans le dire.
  return runExclusiveDownload(`install:${opts.packId}`, opts.name, () =>
    runInstallInner(opts, feed));
}

let installSessionSeq = 0;

async function runInstallInner(
  opts: InstallOptions,
  feed: (session: WriteSession, quotas: InstallQuotas, opts: InstallOptions) => Promise<void>,
): Promise<PackManifest> {
  // Écouteur de progression protégé (inf23) : inf22 ne protégeait
  // que l'échec après commit ; un onProgress qui lève pendant
  // l'extraction/indexation tuait toute l'installation et
  // supprimait le staging, alors que les données étaient saines.
  // La progression est un affichage, jamais un point de rupture.
  if (opts.onProgress) {
    const emit = opts.onProgress;
    opts = {
      ...opts,
      onProgress: (p) => { try { emit(p); } catch { /* affichage seulement */ } },
    };
  }
  const quotas = { ...DEFAULT_QUOTAS, ...opts.quotas };
  const session: WriteSession = {
    // Dossier staging unique (inf22) : timestamp seul = même
    // dossier qu'une installation commise à la même milliseconde
    // (petit pack réinstallé vite) ; l'échec de la réinstallation
    // supprimait alors les données du pack installé.
    dataDir: `${opts.packId}~${Date.now().toString(36)}-${(++installSessionSeq).toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    files: new Set(),
    seenLower: new Set(),
    totalBytes: 0,
    entries: 0,
  };
  try {
    checkSignal(opts);
    await feed(session, quotas, opts);
    checkSignal(opts);
    return await finishInstall(opts, session);
  } catch (e) {
    // Après le point de commit (inf22) : le pack EST installé,
    // un échec tardif (onProgress « termine » qui lève, ménage)
    // ne supprime ni les données ni le manifeste.
    if (session.committedManifest) return session.committedManifest;
    // échec ou annulation : les données partielles partent, l'ancien
    // manifeste (s'il existait) reste la vérité
    await opts.store.remove(session.dataDir).catch(() => undefined);
    throw e;
  }
}

/**
 * Échec d'installation dit en français : les erreurs de la lib zip
 * ou du stockage ne remontent jamais brutes en UI (audit vécu).
 * L'annulation garde son AbortError (classée par l'appelant), les
 * messages FR métier passent inchangés via errorFr.
 */
function failureFr(failure: Error): Error {
  if (failure.name === 'AbortError') return failure;
  return new Error(errorFr(failure), { cause: failure });
}

/**
 * Installe un zip SFZ depuis un flux d'octets (fichier importé ou
 * téléchargement CORS-ok). Décompression en flux, quotas vérifiés sur
 * les tailles déclarées ET sur les octets réellement écrits.
 */
export async function installZipPack(source: AsyncIterable<Uint8Array>, opts: InstallOptions): Promise<PackManifest> {
  return runInstall(opts, async (session, quotas, opts) => {
    let inputBytes = 0;
    let failure: Error | null = null;
    let chain: Promise<void> = Promise.resolve();
    let currentQueue: ChunkQueue | null = null;
    const queues: ChunkQueue[] = [];

    const unzip = new Unzip((file) => {
      if (failure) return;
      try {
        session.entries++;
        if (session.entries > quotas.maxEntries) throw new Error(`Zip trop complexe (plus de ${quotas.maxEntries} entrées) : import refusé.`);
        const isDir = file.name.endsWith('/') || file.name.endsWith('\\');
        const rel = safeEntryPath(file.name);
        if (!isDir && rel === null) throw new Error(`Chemin hostile dans le zip (« ${file.name} ») : import refusé, rien n’a été installé.`);
        // lien symbolique Unix dans le zip : jamais suivi, jamais écrit
        // (attrs exposé par fflate selon le mode ; absent = pas de signal)
        const attrs = (file as { attrs?: number }).attrs ?? 0;
        if (((attrs >>> 16) & 0o170000) === 0o120000) {
          throw new Error(`Lien symbolique dans le zip (« ${file.name} ») : import refusé.`);
        }
        if (file.compression !== 0 && file.compression !== 8) {
          throw new Error(`Compression zip non supportée pour « ${file.name} » (méthode ${file.compression}) : réexporte le zip en déflate ou stocké.`);
        }
        const skip = isDir || !rel || rel.startsWith('__MACOSX/') || rel.endsWith('/.DS_Store');
        const queue = new ChunkQueue();
        queues.push(queue);
        currentQueue = queue;
        file.ondata = (err, chunk, final) => {
          if (err) {
            queue.close(err instanceof Error ? err : new Error(String(err)));
            return;
          }
          if (chunk?.byteLength) queue.push(chunk);
          if (final) queue.close();
        };
        file.start();
        if (!skip && rel) {
          const declared = file.originalSize ?? 0;
          chain = chain.then(async () => {
            // Échec déjà survenu (inf22) : ne plus écrire les
            // entrées suivantes d'un import condamné (disque/CPU,
            // progression après échec) ; drainer quand même la
            // file pour ne pas bloquer la backpressure source.
            if (failure) {
              try {
                for await (const _chunk of queue) { /* drain */ }
              } catch { /* file fermée en erreur : déjà dit */ }
              return;
            }
            await writeEntry(opts, session, quotas, rel, queue, declared);
          });
        } else {
          chain = chain.then(async () => {
            for await (const _chunk of queue) { /* drain */ }
          });
        }
        chain = chain.catch((e: unknown) => {
          failure ??= e instanceof Error ? e : new Error(String(e));
        });
      } catch (e) {
        failure ??= e instanceof Error ? e : new Error(String(e));
      }
    });
    unzip.register(UnzipPassThrough);
    unzip.register(UnzipInflate);

    try {
      for await (const chunk of source) {
        checkSignal(opts);
        if (failure) throw failureFr(failure);
        inputBytes += chunk.byteLength;
        unzip.push(chunk, false);
        // backpressure : ne pas laisser fflate produire des Go en RAM
        // pendant qu'OPFS écrit
        const queue = currentQueue as ChunkQueue | null;
        if (queue) await queue.waitDrain(8 * 1024 * 1024);
        if (session.totalBytes > 500e6 && inputBytes > 0 && session.totalBytes / inputBytes > quotas.maxRatio) {
          throw new Error('Zip suspect (ratio de compression anormal, possible zip-bomb) : import refusé, rien n’a été installé.');
        }
      }
      unzip.push(new Uint8Array(0), true);
    } catch (e) {
      // Échec/annulation en cours de zip (inf21) : avant, on
      // levait sans attendre la chaîne d'écriture — le ménage
      // supprimait le dossier pendant qu'une écriture orpheline
      // y reposait des fichiers après coup (espace perdu, pack
      // fantôme). Files fermées en erreur, chaîne attendue,
      // puis seulement l'échec remonte.
      const err = e instanceof Error ? e : new Error(String(e));
      for (const q of queues) q.close(err);
      await chain;
      throw failure ? failureFr(failure) : err;
    }
    await chain;
    if (failure) throw failureFr(failure);
    if (!session.files.size) throw new Error('Zip vide ou illisible : rien n’a été installé.');
  });
}

export interface PackFileSource {
  path: string;
  open: () => AsyncIterable<Uint8Array>;
}

/** Installe un dossier importé (webkitdirectory) ou une liste de fichiers. */
export async function installFilesPack(files: PackFileSource[], opts: InstallOptions): Promise<PackManifest> {
  return runInstall(opts, async (session, quotas, opts) => {
    for (const f of files) {
      checkSignal(opts);
      session.entries++;
      if (session.entries > quotas.maxEntries) throw new Error(`Dossier trop complexe (plus de ${quotas.maxEntries} fichiers) : import refusé.`);
      const rel = safeEntryPath(f.path);
      if (rel === null) throw new Error(`Chemin hostile dans l’import (« ${f.path} ») : import refusé.`);
      if (rel.startsWith('__MACOSX/')) continue;
      await writeEntry(opts, session, quotas, rel, f.open(), 0);
    }
    if (!session.files.size) throw new Error('Aucun fichier importé : rien n’a été installé.');
  });
}

/* ------------------------------------------------------------------ */
/* Indexation + vérification, chargement pour les agents              */
/* ------------------------------------------------------------------ */

function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  // SFZ anciens en latin-1 : si l'UTF-8 produit des �, relire en latin-1
  if (utf8.includes('�')) return new TextDecoder('iso-8859-1').decode(bytes);
  return utf8;
}

/**
 * Index des fichiers du pack avec résolution tolérante : chemin exact
 * d'abord, puis nom de fichier unique. Un import en vrac depuis le
 * sélecteur Android (fichiers à plat, sans dossiers) retrouve ainsi
 * les samples référencés « samples/x.wav » par leur seul nom, tant
 * qu'il est unique dans le pack. Ambigu = non résolu, jamais deviné.
 */
interface FileIndex {
  resolve(relPath: string): string | null;
}

function fileIndex(files: string[]): FileIndex {
  const exact = new Map<string, string>();
  const byBasename = new Map<string, string | null>();
  for (const f of files) {
    const norm = normalizePackPath(f);
    exact.set(norm.toLowerCase(), f);
    const base = (norm.split('/').pop() ?? norm).toLowerCase();
    byBasename.set(base, byBasename.has(base) ? null : f);
  }
  return {
    resolve(relPath: string): string | null {
      const norm = normalizePackPath(relPath).toLowerCase();
      const hit = exact.get(norm);
      if (hit) return hit;
      const base = norm.split('/').pop() ?? norm;
      return byBasename.get(base) ?? null;
    },
  };
}

async function readPackText(
  store: PackStore, dataDir: string, index: FileIndex, relPath: string,
): Promise<string | null> {
  const actual = index.resolve(relPath);
  if (!actual) return null;
  const bytes = await store.read(`${dataDir}/${actual}`);
  return bytes ? decodeText(bytes) : null;
}

async function parsePackSfz(
  store: PackStore, dataDir: string, index: FileIndex, sfzPath: string,
) {
  const text = await readPackText(store, dataDir, index, sfzPath);
  if (text === null) return null;
  return parseSfz(text, {
    path: sfzPath,
    resolveInclude: (inc, from) => {
      const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
      return readPackText(store, dataDir, index, joinPackPath(dir, inc));
    },
  });
}

/* ------------------------------------------------------------------ */
/* Calibration mesurée à l'installation                               */
/* ------------------------------------------------------------------ */

/** Tête de sample lue pour mesurer : ~60 s stéréo 24 bits, borné RAM. */
const MEASURE_HEAD_BYTES = 16 * 1024 * 1024;
/** Zones mesurées par preset au maximum (réparties sur la tessiture). */
const MEASURE_ZONES_PER_PRESET = 8;
/** Fichiers mesurés par pack au maximum (packs de plusieurs Go). */
const MEASURE_FILES_PER_PACK = 6000;

function targetDbFor(preset: Pick<ManifestPreset, 'bank' | 'role'>): number {
  if (preset.bank === 128 || preset.role === 'batterie' || preset.role === 'percussions') {
    return CALIBRATION_TARGETS_DB.kit;
  }
  if (preset.role === 'basse') return CALIBRATION_TARGETS_DB.bass;
  return CALIBRATION_TARGETS_DB.melodic;
}

const MEASURE_DECODE_MAX_BYTES = 32 * 1024 * 1024;

/**
 * Niveau d'un sample compressé (FLAC/Ogg/MP3) via le décodeur de la
 * plateforme, borné en taille. Null sans décodeur (tests, plateforme
 * sans FLAC) : la calibration reste alors honnêtement absente.
 */
async function measureDecodedLevel(
  store: PackStore, path: string, zone: SfzZone,
): Promise<WavLevel | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;
  // Taille vérifiée AVANT lecture (inf23) : avant, un FLAC de
  // plusieurs centaines de Mo était chargé entier en RAM puis
  // jeté parce qu'il dépassait le plafond de mesure.
  const size = store.size ? await store.size(path).catch(() => null) : null;
  if (size !== null && size > MEASURE_DECODE_MAX_BYTES) return null;
  const bytes = await store.read(path).catch(() => null);
  if (!bytes || bytes.byteLength > MEASURE_DECODE_MAX_BYTES) return null;
  try {
    const ctx = new OfflineAudioContext(1, 1, 44100);
    // Échéance (lot pcfix) : un decodeAudioData qui ne répond jamais
    // (codec FLAC absent/bloqué) pendait la calibration — donc toute
    // la file — à 100 %. Passé le délai : non mesuré, dit comme tel.
    const buf = await withDeadline(
      ctx.decodeAudioData(bytes.slice().buffer as ArrayBuffer),
      20_000,
      'décodage de calibration sans réponse',
    );
    const from = Math.max(0, Math.min(buf.length, zone.start));
    const to = zone.end > from ? Math.min(buf.length, zone.end) : buf.length;
    const channels: Float32Array[] = [];
    for (let i = 0; i < Math.min(2, buf.numberOfChannels); i++) {
      channels.push(buf.getChannelData(i).subarray(from, to));
    }
    return measureSamplesLevel(channels, buf.sampleRate);
  } catch {
    return null;
  }
}

/**
 * Mesure un preset : zones forte (velHi >= 100, sinon la couche la
 * plus forte), réparties sur la tessiture, samples uniques. Rend la
 * calibration ou null si rien n'est mesurable en WAV (FLAC/Ogg,
 * samples absents) — jamais un niveau inventé.
 */
async function measurePreset(
  store: PackStore, dataDir: string, index: FileIndex,
  zones: SfzZone[], targetDb: number, budget: { files: number },
  signal?: AbortSignal,
): Promise<ManifestPreset['calibration']> {
  const playable = zones.filter((z) => z.trigger === 'attack' && index.resolve(z.samplePath));
  if (!playable.length) return null;
  const maxVelHi = Math.max(...playable.map((z) => z.velHi));
  const forte = playable.filter((z) => z.velHi >= Math.min(100, maxVelHi));
  const bySample = new Map<string, SfzZone>();
  for (const z of [...forte].sort((a, b) => a.root - b.root)) {
    if (!bySample.has(z.samplePath)) bySample.set(z.samplePath, z);
  }
  const unique = [...bySample.values()];
  const picked: SfzZone[] = [];
  if (unique.length <= MEASURE_ZONES_PER_PRESET) {
    picked.push(...unique);
  } else {
    for (let i = 0; i < MEASURE_ZONES_PER_PRESET; i++) {
      picked.push(unique[Math.floor((i * unique.length) / MEASURE_ZONES_PER_PRESET)]);
    }
  }
  const measurements: ZoneMeasurement[] = [];
  for (const zone of picked) {
    // Annulation entre zones mesurées (inf20) : jusqu'à 8 décodages
    // bornés à 20 s chacun ignoraient l'annulation.
    if (signal?.aborted) throw new DOMException('Installation annulée', 'AbortError');
    if (budget.files >= MEASURE_FILES_PER_PACK) break;
    const actual = index.resolve(zone.samplePath);
    if (!actual) continue;
    budget.files++;
    let level: WavLevel | null = null;
    if (/\.wav$/i.test(actual)) {
      const bytes = store.readHead
        ? await store.readHead(`${dataDir}/${actual}`, MEASURE_HEAD_BYTES).catch(() => null)
        : await store.read(`${dataDir}/${actual}`).catch(() => null);
      if (!bytes) continue;
      level = measureWavLevel(bytes, {
        startFrame: zone.start,
        endFrame: zone.end > 0 ? zone.end : undefined,
      });
    } else if (/\.(flac|ogg|mp3)$/i.test(actual)) {
      // FLAC/Ogg (piano Salamander) : mesuré après décodage plateforme
      // quand il existe ; sinon non mesuré, dit comme tel (pas deviné)
      level = await measureDecodedLevel(store, `${dataDir}/${actual}`, zone);
    }
    if (!level) continue;
    measurements.push({
      level,
      volumeDb: zone.gainDb - SFZ_CALIBRATION_DB,
      velTrack: zone.velTrack,
    });
  }
  return calibrateFromMeasurements(measurements, targetDb, playable.length, SFZ_CALIBRATION_DB);
}

async function indexPack(
  store: PackStore, dataDir: string, files: string[],
  opts: Pick<InstallOptions, 'onProgress' | 'signal' | 'presetOverrides' | 'calibrate' | 'gmHint'>,
  totalBytes = 0,
): Promise<{ presets: PackManifest['presets']; report: PackManifest['report'] }> {
  const index = fileIndex(files);
  const sfzFiles = files.filter((f) => /\.sfz$/i.test(f));
  const presets: PackManifest['presets'] = [];
  const ignoredOpcodes: Record<string, number> = {};
  let missingSamples = 0;
  let done = 0;
  const budget = { files: 0 };
  for (const sfzPath of sfzFiles) {
    if (opts.signal?.aborted) throw new DOMException('Installation annulée', 'AbortError');
    const instrument = await parsePackSfz(store, dataDir, index, sfzPath).catch(() => null);
    done++;
    opts.onProgress?.({ phase: 'verification', files: done, bytes: totalBytes, current: sfzPath });
    if (!instrument || !instrument.zones.length) continue;
    for (const [op, n] of Object.entries(instrument.report.ignored)) {
      ignoredOpcodes[op] = (ignoredOpcodes[op] ?? 0) + n;
    }
    let playableZones = 0;
    let missing = 0;
    const seenMissing = new Set<string>();
    for (const zone of instrument.zones) {
      if (index.resolve(zone.samplePath)) playableZones++;
      else if (!seenMissing.has(zone.samplePath)) {
        seenMissing.add(zone.samplePath);
        missing++;
      }
    }
    missingSamples += missing;
    if (!playableZones) continue;
    const override = opts.presetOverrides?.[sfzPath];
    const guess = guessGmProgramDetailed(sfzPath);
    // contenu kit au nom obscur : les zones parlent quand le nom se tait
    const kitConf = guess.kit ? 0 : kitContentConfidence(instrument.zones);
    const fromContent = kitConf > 0 && guess.confidence < 0.8;
    // contenu à keyswitches multiples (lot inst5) : même pénalité
    // que le nom « keyswitch/switched », même si le nom se tait —
    // seule l'articulation par défaut jouera
    const keyswitches = new Set(
      instrument.zones.map((z) => z.keyswitch).filter((k) => k != null),
    );
    const articulation = keyswitches.size > 1
      ? Math.max(articulationScore(sfzPath), 45)
      : articulationScore(sfzPath);
    // nom muet mais pack connu du catalogue vérifié (« 1-solo-mono.sfz »
    // = Bear Sax) : le hint donne le programme, confiance 0,85. Jamais
    // pour les presets de bruits/synthé démotionnés (articulation ≥ 60) :
    // un preset de souffle ne doit pas hériter du programme du sax.
    const fromHint = !override && !fromContent && guess.confidence < 0.5
      && !!opts.gmHint && articulation < 60;
    const hint = fromHint ? opts.gmHint! : null;
    const preset: ManifestPreset = {
      name: override?.name ?? sfzPresetName(sfzPath),
      bank: override?.bank ?? (fromContent ? 128 : hint ? (hint.bank ?? 1) : guess.bank),
      program: override?.program ?? (fromContent ? 0 : hint ? hint.program : guess.program),
      path: sfzPath,
      zones: playableZones,
      missing,
      articulation,
      confidence: override?.confidence ?? (fromContent ? kitConf : hint ? 0.85 : guess.confidence),
      role: override?.role ?? (fromContent ? 'batterie' : hint ? roleOfProgram(hint.program, (hint.bank ?? 1) === 128) : guess.role),
      mappingReason: override?.reason ?? (fromContent
        ? 'kit reconnu au contenu (une touche par zone, tessiture batterie)'
        : hint
          ? `instrument du pack connu du catalogue vérifié (${hint.label}), nom de preset muet`
          : guess.reason),
      // couverture clavier mesurée (lot inst7) : zones d'attaque dont
      // le sample existe — le finder strict exclut les presets troués
      keyCoverage: keyCoverageOf(instrument.zones.filter(
        (z) => z.trigger === 'attack' && index.resolve(z.samplePath),
      )),
      calibration: null,
    };
    if (opts.calibrate !== false) {
      opts.onProgress?.({ phase: 'calibration', files: done, bytes: totalBytes, current: sfzPath });
      preset.calibration = await measurePreset(
        store, dataDir, index, instrument.zones, targetDbFor(preset), budget, opts.signal,
      ).catch((e: unknown) => {
        // L'annulation n'est pas un échec de mesure (inf20).
        if (e instanceof DOMException && e.name === 'AbortError') throw e;
        return null;
      });
    }
    presets.push(preset);
  }
  // sustain d'abord, puis confiance : le finder des agents choisit
  // le meilleur candidat, pas le premier venu
  presets.sort((a, b) =>
    a.articulation - b.articulation
    || (b.confidence ?? 0.5) - (a.confidence ?? 0.5)
    || a.name.localeCompare(b.name));
  const calibrated = presets.filter((p) => p.calibration).length;
  return {
    presets,
    report: {
      sfzFiles: sfzFiles.length,
      playable: presets.length,
      missingSamples,
      ignoredOpcodes,
      calibrated,
      unmeasured: presets.length - calibrated,
      meanConfidence: presets.length
        ? Math.round((presets.reduce((a, p) => a + (p.confidence ?? 0.5), 0) / presets.length) * 100) / 100
        : 0,
      uncertain: presets.filter((p) => (p.confidence ?? 0.5) < 0.5).length,
    },
  };
}

/** Manifestes des packs installés (état dérivé du disque, pas de localStorage). */
export async function listPackManifests(store: PackStore): Promise<PackManifest[]> {
  const all = await store.list('').catch(() => [] as string[]);
  const out: PackManifest[] = [];
  for (const f of all) {
    if (!/^[^/]+\/manifest\.json$/.test(f)) continue;
    const bytes = await store.read(f).catch(() => null);
    if (!bytes) continue;
    try {
      const m = JSON.parse(decodeText(bytes)) as PackManifest;
      // Manifeste validé (inf21) : un manifeste corrompu/modifié
      // pointant dataDir vers un autre dossier (cache de reprise,
      // autre pack) était cru — retrait = suppression du mauvais
      // dossier, chargement = samples étrangers. Le packId doit
      // être celui du dossier, dataDir le sien, fichiers sains.
      const dir = f.split('/')[0];
      if (m.version === 1 && m.packId === dir
        && typeof m.dataDir === 'string'
        && m.dataDir.startsWith(`${dir}~`) && !m.dataDir.includes('/')
        && Array.isArray(m.presets) && Array.isArray(m.files)
        && m.files.every((x) => typeof x === 'string' && safeEntryPath(x) === x)
        && Number.isFinite(m.totalBytes) && m.totalBytes >= 0) out.push(m);
    } catch {
      /* manifeste illisible = pack non installé, on le dit en l'ignorant */
    }
  }
  return out.sort((a, b) => a.installedAt - b.installedAt);
}

/** Retrait réel : manifeste + données, rien ne reste sur l'appareil. */
export async function removePack(store: PackStore, packId: string): Promise<void> {
  // Exclusivité réelle (inf23) : inf20 vérifiait isDownloadInFlight
  // puis attendait list() sans tenir de verrou — une installation
  // démarrée pendant cette attente commettait, puis le retrait
  // supprimait ses données/manifeste. Le retrait tient maintenant
  // les deux clés (pack + install) pendant tout son travail ;
  // un téléchargement/installation concurrent est refusé dit,
  // et réciproquement. Acquisition synchrone des deux clés :
  // pas de fenêtre entre le contrôle et la prise.
  if (isDownloadInFlight(`pack:${packId}`) || isDownloadInFlight(`install:${packId}`)) {
    throw new Error(
      'Ce pack est en cours de téléchargement ou d’installation : '
      + 'laisse-le finir ou annule-le d’abord, puis retire-le.',
    );
  }
  return runExclusiveDownload(`pack:${packId}`, packId, () =>
    runExclusiveDownload(`install:${packId}`, packId, () =>
      removePackInner(store, packId)));
}

async function removePackInner(store: PackStore, packId: string): Promise<void> {
  const manifests = await listPackManifests(store);
  const mine = manifests.find((m) => m.packId === packId);
  if (mine) await store.remove(mine.dataDir);
  const all = await store.list('').catch(() => [] as string[]);
  const dirs = new Set<string>();
  for (const f of all) {
    const dir = f.split('/')[0];
    if (dir.startsWith(`${packId}~`)) dirs.add(dir);
  }
  for (const dir of dirs) await store.remove(dir).catch(() => undefined);
  await store.remove(packId);
}

export interface LoadedSfzBank {
  presets: SfPreset[];
  /** chemins store des samples, indexés par zone.sample */
  samplePaths: string[];
}

/**
 * Charge un pack installé pour jouer : reparse les .sfz du manifeste,
 * indexe les samples uniques (décodage seulement des notes jouées,
 * comme les banques SF2). Les zones dont le sample a disparu sont
 * écartées plutôt que silencieuses au milieu d'un morceau.
 */
export async function loadSfzBank(store: PackStore, manifest: PackManifest): Promise<LoadedSfzBank> {
  const index = fileIndex(manifest.files);
  const sampleIndex = new Map<string, number>();
  const samplePaths: string[] = [];
  const presets: SfPreset[] = [];
  for (const entry of manifest.presets) {
    const instrument = await parsePackSfz(store, manifest.dataDir, index, entry.path).catch(() => null);
    if (!instrument) continue;
    // niveau calibré appliqué au rendu : verrou manuel d'abord,
    // sinon delta mesuré à l'installation, sinon offset générique
    const deltaDb = entry.manualGainDb ?? entry.calibration?.deltaDb ?? 0;
    const zones: SfzZone[] = [];
    for (const zone of instrument.zones) {
      const actual = index.resolve(zone.samplePath);
      if (!actual) continue;
      const storePath = `${manifest.dataDir}/${actual}`;
      let idx = sampleIndex.get(storePath);
      if (idx === undefined) {
        idx = samplePaths.length;
        sampleIndex.set(storePath, idx);
        samplePaths.push(storePath);
      }
      zones.push({ ...zone, sample: idx, gainDb: zone.gainDb + deltaDb });
    }
    if (zones.length) {
      presets.push({ name: entry.name, bank: entry.bank, program: entry.program, zones, path: entry.path, kind: 'sfz' });
    }
  }
  return { presets, samplePaths };
}

async function writeManifest(store: PackStore, manifest: PackManifest): Promise<void> {
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  await store.write(`${manifest.packId}/manifest.json`, (async function* () { yield bytes; })());
}

/**
 * Verrou manuel de niveau pour un preset : delta en dB par-dessus
 * l'offset générique, ou null pour revenir à la calibration
 * automatique. Le verrou prime sur l'automatique et survit aux
 * réinstallations/recalibrations. Rend le manifeste à jour.
 */
export async function setPresetManualGain(
  store: PackStore, packId: string, presetPath: string, deltaDb: number | null,
): Promise<PackManifest> {
  // Même exclusivité que l'installation/recalibration (inf22) :
  // avant, verrouiller un niveau pendant une réinstallation
  // écrivait le manifeste en course avec le commit — le dernier
  // écrivain gagnait, le verrou disparaissait sans un mot.
  return runExclusiveDownload(`install:${packId}`, packId, () =>
    setPresetManualGainInner(store, packId, presetPath, deltaDb));
}

async function setPresetManualGainInner(
  store: PackStore, packId: string, presetPath: string, deltaDb: number | null,
): Promise<PackManifest> {
  const manifest = (await listPackManifests(store)).find((m) => m.packId === packId);
  if (!manifest) throw new Error('Pack introuvable sur cet appareil : rien à verrouiller.');
  const preset = manifest.presets.find((p) => p.path === presetPath);
  if (!preset) throw new Error(`Instrument « ${presetPath} » introuvable dans ce pack.`);
  if (deltaDb === null) {
    delete preset.manualGainDb;
  } else {
    if (!Number.isFinite(deltaDb)) throw new Error('Niveau manuel illisible : donne un nombre de dB.');
    preset.manualGainDb = Math.round(Math.max(-24, Math.min(24, deltaDb)) * 10) / 10;
  }
  await writeManifest(store, manifest);
  return manifest;
}

/**
 * Recalibre un pack déjà installé (installé avant la calibration
 * mesurée, ou après un changement de cible) sans réextraire des Go :
 * re-mesure les samples en place, réécrit le manifeste. Les verrous
 * manuels sont respectés. Rend le manifeste à jour.
 */
export async function recalibratePack(
  store: PackStore, packId: string,
  onProgress?: InstallOptions['onProgress'], signal?: AbortSignal,
): Promise<PackManifest> {
  // Même exclusivité que l'installation (inf20) : recalibrer
  // pendant une réinstallation du même pack écrivait le manifeste
  // en course avec le commit de l'installeur.
  return runExclusiveDownload(`install:${packId}`, packId, () =>
    recalibratePackInner(store, packId, onProgress, signal));
}

async function recalibratePackInner(
  store: PackStore, packId: string,
  onProgress?: InstallOptions['onProgress'], signal?: AbortSignal,
): Promise<PackManifest> {
  const manifest = (await listPackManifests(store)).find((m) => m.packId === packId);
  if (!manifest) throw new Error('Pack introuvable sur cet appareil : rien à recalibrer.');
  const index = fileIndex(manifest.files);
  const budget = { files: 0 };
  let done = 0;
  for (const preset of manifest.presets) {
    if (signal?.aborted) throw new DOMException('Recalibration annulée', 'AbortError');
    done++;
    onProgress?.({ phase: 'calibration', files: done, bytes: manifest.totalBytes, current: preset.path });
    const instrument = await parsePackSfz(store, manifest.dataDir, index, preset.path).catch(() => null);
    if (!instrument) continue;
    preset.calibration = await measurePreset(
      store, manifest.dataDir, index, instrument.zones, targetDbFor(preset), budget, signal,
    ).catch((e: unknown) => {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      return preset.calibration ?? null;
    });
  }
  const calibrated = manifest.presets.filter((p) => p.calibration).length;
  manifest.report = {
    ...manifest.report,
    calibrated,
    unmeasured: manifest.presets.length - calibrated,
  };
  // Annulation avant écriture (inf20) : niveaux inchangés si annulé
  // pendant la mesure du dernier preset, comme promis à l'écran.
  if (signal?.aborted) throw new DOMException('Recalibration annulée', 'AbortError');
  await writeManifest(store, manifest);
  onProgress?.({ phase: 'termine', files: done, bytes: manifest.totalBytes });
  return manifest;
}
