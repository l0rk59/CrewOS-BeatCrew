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
  articulationScore, guessGmProgram, joinPackPath, normalizePackPath,
  parseSfz, sfzPresetName, type SfzZone,
} from '../audio/sfz';
import type { PackManifest, PackStore } from './store';

export interface InstallProgress {
  phase: 'extraction' | 'indexation' | 'verification' | 'termine';
  files: number;
  bytes: number;
  current?: string;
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
    this.done = true;
    if (error) this.error = error;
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
  files: Set<string>;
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
  let written = 0;
  const counted = (async function* () {
    for await (const c of chunks) {
      written += c.byteLength;
      if (written > quotas.maxEntryBytes) throw new Error(`« ${relPath} » dépasse la taille maximale d’un fichier de pack : import refusé.`);
      if (session.totalBytes + written > quotas.maxTotalBytes) {
        throw new Error(`Pack trop gros (maximum ${Math.round(quotas.maxTotalBytes / 1e9)} Go installés) : import refusé, rien n’a été installé.`);
      }
      yield c;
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
  const { presets, report } = await indexPack(opts.store, session.dataDir, files, opts.onProgress, session.totalBytes);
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
  // point de commit : le manifeste, en dernier, en .part puis bascule
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  await opts.store.write(`${opts.packId}/manifest.json`, (async function* () { yield bytes; })());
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
  feed: (session: WriteSession, quotas: InstallQuotas) => Promise<void>,
): Promise<PackManifest> {
  const quotas = { ...DEFAULT_QUOTAS, ...opts.quotas };
  const session: WriteSession = {
    dataDir: `${opts.packId}~${Date.now().toString(36)}`,
    files: new Set(),
    totalBytes: 0,
    entries: 0,
  };
  try {
    checkSignal(opts);
    await feed(session, quotas);
    checkSignal(opts);
    return await finishInstall(opts, session);
  } catch (e) {
    // échec ou annulation : les données partielles partent, l'ancien
    // manifeste (s'il existait) reste la vérité
    await opts.store.remove(session.dataDir).catch(() => undefined);
    throw e;
  }
}

/**
 * Installe un zip SFZ depuis un flux d'octets (fichier importé ou
 * téléchargement CORS-ok). Décompression en flux, quotas vérifiés sur
 * les tailles déclarées ET sur les octets réellement écrits.
 */
export async function installZipPack(source: AsyncIterable<Uint8Array>, opts: InstallOptions): Promise<PackManifest> {
  return runInstall(opts, async (session, quotas) => {
    let inputBytes = 0;
    let failure: Error | null = null;
    let chain: Promise<void> = Promise.resolve();
    let currentQueue: ChunkQueue | null = null;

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
          chain = chain.then(() => writeEntry(opts, session, quotas, rel, queue, declared));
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

    for await (const chunk of source) {
      checkSignal(opts);
      if (failure) throw failure;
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
    await chain;
    if (failure) throw failure;
    if (!session.files.size) throw new Error('Zip vide ou illisible : rien n’a été installé.');
  });
}

export interface PackFileSource {
  path: string;
  open: () => AsyncIterable<Uint8Array>;
}

/** Installe un dossier importé (webkitdirectory) ou une liste de fichiers. */
export async function installFilesPack(files: PackFileSource[], opts: InstallOptions): Promise<PackManifest> {
  return runInstall(opts, async (session, quotas) => {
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

function fileIndex(files: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const f of files) map.set(normalizePackPath(f).toLowerCase(), f);
  return map;
}

async function readPackText(
  store: PackStore, dataDir: string, index: Map<string, string>, relPath: string,
): Promise<string | null> {
  const actual = index.get(normalizePackPath(relPath).toLowerCase());
  if (!actual) return null;
  const bytes = await store.read(`${dataDir}/${actual}`);
  return bytes ? decodeText(bytes) : null;
}

async function parsePackSfz(
  store: PackStore, dataDir: string, index: Map<string, string>, sfzPath: string,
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

async function indexPack(
  store: PackStore, dataDir: string, files: string[],
  onProgress?: InstallOptions['onProgress'], totalBytes = 0,
): Promise<{ presets: PackManifest['presets']; report: PackManifest['report'] }> {
  const index = fileIndex(files);
  const sfzFiles = files.filter((f) => /\.sfz$/i.test(f));
  const presets: PackManifest['presets'] = [];
  const ignoredOpcodes: Record<string, number> = {};
  let missingSamples = 0;
  let done = 0;
  for (const sfzPath of sfzFiles) {
    const instrument = await parsePackSfz(store, dataDir, index, sfzPath).catch(() => null);
    done++;
    onProgress?.({ phase: 'verification', files: done, bytes: totalBytes, current: sfzPath });
    if (!instrument || !instrument.zones.length) continue;
    for (const [op, n] of Object.entries(instrument.report.ignored)) {
      ignoredOpcodes[op] = (ignoredOpcodes[op] ?? 0) + n;
    }
    let playableZones = 0;
    let missing = 0;
    const seenMissing = new Set<string>();
    for (const zone of instrument.zones) {
      if (index.has(normalizePackPath(zone.samplePath).toLowerCase())) playableZones++;
      else if (!seenMissing.has(zone.samplePath)) {
        seenMissing.add(zone.samplePath);
        missing++;
      }
    }
    missingSamples += missing;
    if (!playableZones) continue;
    const gm = guessGmProgram(sfzPath);
    presets.push({
      name: sfzPresetName(sfzPath),
      bank: gm.bank,
      program: gm.program,
      path: sfzPath,
      zones: playableZones,
      missing,
      articulation: articulationScore(sfzPath),
    });
  }
  // sustain d'abord : le finder des agents prend le premier programme égal
  presets.sort((a, b) => a.articulation - b.articulation || a.name.localeCompare(b.name));
  return {
    presets,
    report: { sfzFiles: sfzFiles.length, playable: presets.length, missingSamples, ignoredOpcodes },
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
      if (m.version === 1 && m.packId && m.dataDir && Array.isArray(m.presets)) out.push(m);
    } catch {
      /* manifeste illisible = pack non installé, on le dit en l'ignorant */
    }
  }
  return out.sort((a, b) => a.installedAt - b.installedAt);
}

/** Retrait réel : manifeste + données, rien ne reste sur l'appareil. */
export async function removePack(store: PackStore, packId: string): Promise<void> {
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
    const zones: SfzZone[] = [];
    for (const zone of instrument.zones) {
      const actual = index.get(normalizePackPath(zone.samplePath).toLowerCase());
      if (!actual) continue;
      const storePath = `${manifest.dataDir}/${actual}`;
      let idx = sampleIndex.get(storePath);
      if (idx === undefined) {
        idx = samplePaths.length;
        sampleIndex.set(storePath, idx);
        samplePaths.push(storePath);
      }
      zones.push({ ...zone, sample: idx });
    }
    if (zones.length) {
      presets.push({ name: entry.name, bank: entry.bank, program: entry.program, zones, path: entry.path, kind: 'sfz' });
    }
  }
  return { presets, samplePaths };
}
