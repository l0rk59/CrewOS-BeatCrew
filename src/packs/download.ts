// Téléchargeur / importeur de packs : flux avec progression et
// annulation. SF2/SF3 -> banque IndexedDB ; SFZ (zip ou dossier) ->
// installeur OPFS en flux (chunk paresseux). Échec = rien d'installé,
// raison dite. L'état installé est dérivé de banks.list(), jamais
// d'un marqueur localStorage.
import { banks } from '../audio/banks';
import { CONTENT_PACKS, type ContentPack } from './catalog';
import { autoMapSamples, detectKind, planSelection } from './detect';
import {
  asQuotaError, OPFS_UNAVAILABLE, parseContentRange, quotaText, warnIfQuotaLow,
  type PackStore,
} from './store';
import { fetchWithHeaderTimeout, responseChunksWithStall, sleepAbortable } from './net';

export interface PackProgress {
  received: number;
  total: number | null;
  phase: 'telechargement' | 'extraction' | 'indexation' | 'verification' | 'calibration' | 'installation' | 'termine';
  current?: string;
  /** avancement en fichiers pendant l'installation (lot pcfix :
   *  après 100 % téléchargé, la copie x/y doit rester visible) */
  filesDone?: number;
  filesTotal?: number;
}

export interface PackInstallResult {
  bankName: string;
  presets: number;
  stored: boolean;
  /** rapport SFZ : presets jouables / samples manquants */
  playable?: number;
  missingSamples?: number;
  sfzFiles?: number;
  /** presets calibrés par mesure / non mesurables (v4) */
  calibrated?: number;
  unmeasured?: number;
  /** confiance moyenne du mapping automatique 0..1 (v4) */
  meanConfidence?: number;
  uncertain?: number;
  /** ce que l'app a compris du contenu, en français */
  detected?: string;
}

async function* streamChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    if (value?.byteLength) yield value;
  }
}

async function* fileChunks(file: File): AsyncGenerator<Uint8Array> {
  if (typeof file.stream === 'function') {
    yield* streamChunks(file.stream());
    return;
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  const step = 4 * 1024 * 1024;
  for (let i = 0; i < buf.byteLength; i += step) yield buf.subarray(i, i + step);
}

interface PackIdentity {
  id: string; name: string; licence: string; attribution: string; source: string;
}

export function resultOfManifest(
  manifest: Awaited<ReturnType<typeof import('./install').installZipPack>>,
  detected?: string,
): PackInstallResult {
  const info = banks.registerSfzPack(manifest);
  return {
    bankName: info.name,
    presets: info.presets.length,
    stored: true,
    playable: manifest.report.playable,
    missingSamples: manifest.report.missingSamples,
    sfzFiles: manifest.report.sfzFiles,
    calibrated: manifest.report.calibrated,
    unmeasured: manifest.report.unmeasured,
    meanConfidence: manifest.report.meanConfidence,
    uncertain: manifest.report.uncertain,
    ...(detected ? { detected } : {}),
  };
}

async function installSfzStream(
  pack: PackIdentity,
  source: AsyncIterable<Uint8Array>,
  total: number | null,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
  detected?: string,
): Promise<PackInstallResult> {
  const store = await banks.packStore();
  if (!store) {
    throw new Error(OPFS_UNAVAILABLE);
  }
  const { installZipPack } = await import('./install');
  const manifest = await installZipPack(source, {
    store,
    packId: pack.id,
    name: pack.name,
    licence: pack.licence,
    attribution: pack.attribution,
    source: pack.source,
    signal,
    onProgress: (p) => onProgress({ received: p.bytes, total, phase: p.phase, current: p.current, filesDone: p.files }),
  });
  return resultOfManifest(manifest, detected);
}

/** Import guidé : le zip SFZ téléchargé par l'utilisateur dans son navigateur. */
export async function importPackZip(
  pack: ContentPack,
  file: File,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<PackInstallResult> {
  if (pack.format === 'sf2' || pack.format === 'sf3') {
    onProgress({ received: 0, total: file.size, phase: 'installation' });
    const { info, stored } = await banks.import(file, { packId: pack.id });
    onProgress({ received: file.size, total: file.size, phase: 'termine' });
    return { bankName: info.name, presets: info.presets.length, stored };
  }
  return installSfzStream(pack, fileChunks(file), file.size, onProgress, signal);
}

/** Import guidé d'un dossier dézippé (webkitdirectory). */
export function importPackFolder(
  pack: ContentPack,
  files: File[],
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<PackInstallResult> {
  return installFilesGroup(pack, files, onProgress, signal);
}

/**
 * Télécharge et installe un pack à URL directe CORS-ok. Pour les packs
 * SFZ, le flux réseau part directement dans l'installeur (jamais tout
 * en RAM) ; aujourd'hui aucun pack SFZ du catalogue n'a d'URL directe
 * (mur CORS GitHub), c'est l'import guidé qui sert.
 */
export interface DirectDownloadDeps {
  /** injectables pour les tests (store mémoire + faux fetch) */
  store?: PackStore | null;
  fetchFn?: typeof fetch;
  /** pause coopérative entre morceaux (bannière / réglages) */
  waitIfPaused?: () => Promise<void>;
  /** délai sans octet avant coupure dite (tests) */
  stallMs?: number;
  /** base du backoff entre tentatives (tests) */
  retryBaseMs?: number;
}

export async function downloadAndInstallPack(
  pack: ContentPack,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
  onWarning?: (message: string) => void,
  deps: DirectDownloadDeps = {},
): Promise<PackInstallResult> {
  // Quota accordé à l'app : persist + ré-estimation + avertissement
  // non bloquant, jamais un refus (voir store.ts (quota)).
  if (pack.url) await warnIfQuotaLow(pack.name, pack.sizeBytes, 1.2, onWarning);
  try {
    return await downloadAndInstallPackInner(pack, onProgress, signal, deps);
  } catch (e) {
    throw asQuotaError(e, pack.name) ?? e;
  }
}

async function downloadAndInstallPackInner(
  pack: ContentPack,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
  deps: DirectDownloadDeps = {},
): Promise<PackInstallResult> {
  if (!pack.url) throw new Error(pack.blockedReason ?? 'Pas de lien direct pour ce pack : import guidé depuis la source officielle.');
  const fetchFn = deps.fetchFn ?? fetch;
  if (pack.format === 'sfz' || pack.format === 'zip') {
    const res = await fetchWithHeaderTimeout(fetchFn, pack.url, {}, { signal, headerMs: deps.stallMs });
    if (!res.ok) throw new Error(`Téléchargement refusé par la source (HTTP ${res.status}). Réessaie plus tard ou importe le fichier depuis ${pack.source}.`);
    const totalHeader = Number(res.headers.get('content-length'));
    const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : pack.sizeBytes;
    if (!res.body) throw new Error('Réponse sans flux : impossible d’installer ce pack proprement.');
    let received = 0;
    const counted = (async function* () {
      for await (const chunk of responseChunksWithStall(res, deps.stallMs)) {
        await deps.waitIfPaused?.();
        if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
        received += chunk.byteLength;
        onProgress({ received, total, phase: 'telechargement' });
        yield chunk;
      }
    })();
    return installSfzStream(pack, counted, total, onProgress, signal);
  }
  if (pack.format !== 'sf2' && pack.format !== 'sf3') {
    throw new Error(pack.blockedReason ?? `Format ${pack.format} non installable par l’app aujourd’hui.`);
  }
  const bytes = await fetchDirectBank(pack, onProgress, signal, deps);
  onProgress({ received: bytes.byteLength, total: bytes.byteLength, phase: 'installation' });
  const file = new File([bytes as BlobPart], pack.fileName, { type: 'application/octet-stream' });
  const { info, stored } = await banks.import(file, { packId: pack.id });
  onProgress({ received: bytes.byteLength, total: bytes.byteLength, phase: 'termine' });
  return { bankName: info.name, presets: info.presets.length, stored };
}

/**
 * Téléchargement direct d'une banque SF2/SF3 (MuseScore General,
 * ~40 Mo, premier contenu enregistré de l'Essentiel) avec reprise
 * intra-fichier (lot inst6). Avant : un seul fetch en RAM, aucune
 * reprise, aucune vérification de taille — une coupure à 90 %
 * repartait de zéro à la prochaine ouverture, et un flux tronqué
 * proprement (connexion fermée sans erreur) partait dans le parseur
 * SF3 qui échouait sans dire que c'était un téléchargement incomplet.
 * La source officielle répond Accept-Ranges: bytes (vérifié par
 * HEAD le 2026-12-18, Content-Length 39 900 972 = taille épinglée) :
 * le partiel vit dans le cache OPFS dl-<packId>/ comme les packs
 * GitHub, reprise prouvée par Content-Range, 416/206 mensonger =
 * repart de zéro, taille finale vérifiée à l'octet près quand elle
 * est épinglée. Sans OPFS : repli RAM avec tentatives et même
 * vérification de taille, dit honnêtement (pas de reprise).
 */
export async function fetchDirectBank(
  pack: ContentPack,
  onProgress: (p: PackProgress) => void,
  signal: AbortSignal | undefined,
  deps: DirectDownloadDeps,
): Promise<Uint8Array> {
  const fetchFn = deps.fetchFn ?? fetch;
  const expected = !pack.sizeApprox && pack.sizeBytes > 0 ? pack.sizeBytes : null;
  const store = deps.store !== undefined ? deps.store : await banks.packStore().catch(() => null);
  const cacheDir = `dl-${pack.id}`;
  const cachePath = `${cacheDir}/${pack.fileName}`;
  const canResume = !!(store?.partSize && store.writePart && store.commitPart && store.readChunks);
  let lastError: unknown = null;

  const readCached = async (): Promise<Uint8Array | null> => {
    if (!store?.readChunks || !store.size) return null;
    const size = await store.size(cachePath).catch(() => null);
    if (size === null || size === 0 || (expected !== null && size !== expected)) return null;
    const parts: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of store.readChunks(cachePath)) {
      parts.push(chunk);
      total += chunk.byteLength;
    }
    if (expected !== null && total !== expected) return null;
    const all = new Uint8Array(total);
    let at = 0;
    for (const part of parts) { all.set(part, at); at += part.byteLength; }
    return all;
  };

  // Progression conservée affichée dès le départ (lot dlfix) :
  // un partiel de 30 Mo ne doit pas réafficher 0 % à la reprise.
  if (canResume) {
    const part = await store!.partSize!(cachePath).catch(() => null);
    if (part && part > 0 && (expected === null || part < expected)) {
      onProgress({
        received: part,
        total: expected ?? pack.sizeBytes,
        phase: 'telechargement',
      });
    }
  }
  const already = await readCached().catch(() => null);
  if (already) {
    onProgress({ received: already.byteLength, total: already.byteLength, phase: 'telechargement' });
    await store?.remove(cacheDir).catch(() => undefined);
    return already;
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
    await deps.waitIfPaused?.();
    try {
      let offset = 0;
      if (canResume) {
        const part = await store!.partSize!(cachePath).catch(() => null);
        if (part && part > 0 && (expected === null || part < expected)) offset = part;
        else if (part && expected !== null && part >= expected) {
          await store!.remove(`${cachePath}.part`).catch(() => undefined);
        }
      }
      let res: Response | null = null;
      for (let restart = 0; restart < 2 && !res; restart++) {
        const r = await fetchWithHeaderTimeout(fetchFn, pack.url!, {
          ...(offset > 0 ? { headers: { Range: `bytes=${offset}-` } } : {}),
        }, { signal, headerMs: deps.stallMs });
        if (offset > 0 && r.status === 416) {
          await r.body?.cancel().catch(() => undefined);
          await store?.remove(`${cachePath}.part`).catch(() => undefined);
          offset = 0;
          continue;
        }
        if (!r.ok) {
          throw new Error(`Téléchargement refusé par la source (HTTP ${r.status}). Réessaie plus tard ou importe le fichier depuis ${pack.source}.`);
        }
        if (offset > 0 && r.status === 206) {
          const range = parseContentRange(r.headers.get('content-range'));
          if (!range || range.start !== offset
            || (expected !== null && range.total !== null && range.total !== expected)
            || range.end < range.start
            || (expected !== null && range.end >= expected)) {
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
      const totalHeader = Number(res.headers.get('content-length'));
      const total = expected
        ?? (Number.isFinite(totalHeader) && totalHeader > 0 ? offset + totalHeader : pack.sizeBytes);
      let received = offset;
      const counted = (async function* () {
        if (!res!.body) {
          const buf = new Uint8Array(await res!.arrayBuffer());
          received += buf.byteLength;
          onProgress({ received, total, phase: 'telechargement' });
          yield buf;
          return;
        }
        for await (const chunk of responseChunksWithStall(res!, deps.stallMs)) {
          await deps.waitIfPaused?.();
          if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
          received += chunk.byteLength;
          onProgress({ received, total, phase: 'telechargement' });
          yield chunk;
        }
      })();
      if (canResume) {
        await store!.writePart!(cachePath, counted, offset);
        if (expected !== null && received !== expected) {
          if (received > expected) await store!.remove(`${cachePath}.part`).catch(() => undefined);
          throw new Error(`téléchargement incomplet (${received} / ${expected} octets) : la reprise repartira de là`);
        }
        await store!.commitPart!(cachePath);
        const bytes = await readCached();
        if (!bytes) throw new Error('banque illisible dans le cache de téléchargement : relance, la reprise la retéléchargera');
        await store!.remove(cacheDir).catch(() => undefined);
        return bytes;
      }
      const parts: Uint8Array[] = [];
      for await (const chunk of counted) parts.push(chunk);
      if (received === 0) throw new Error('Téléchargement vide : la source n’a rien envoyé. Rien n’a été installé.');
      if (expected !== null && received !== expected) {
        throw new Error(`téléchargement incomplet (${received} / ${expected} octets) : rien n’a été installé, réessaie`);
      }
      const all = new Uint8Array(received);
      let at = 0;
      for (const part of parts) { all.set(part, at); at += part.byteLength; }
      return all;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      if (signal?.aborted) throw new DOMException('Téléchargement annulé', 'AbortError');
      const quota = asQuotaError(e, pack.name);
      if (quota) throw quota;
      // HTTP refusé : pas de retry aveugle contre la source officielle
      if (e instanceof Error && /HTTP \d/.test(e.message)) throw e;
      lastError = e;
      if (attempt < 2) {
        await sleepAbortable((deps.retryBaseMs ?? 800) * (attempt + 1), signal);
      }
    }
  }
  throw new Error(
    `« ${pack.name} » impossible à télécharger depuis la source officielle (${lastError instanceof Error ? lastError.message : String(lastError)}). Les octets déjà reçus sont gardés : reprise automatique de là, sans repartir de zéro.`,
  );
}

/* ------------------------------------------------------------------ */
/* Import universel 1 tap : détection automatique du contenu          */
/* ------------------------------------------------------------------ */

export interface UniversalImportResult {
  installed: PackInstallResult[];
  /** échecs par élément, en français ; le reste a pu réussir */
  errors: string[];
  /** fichiers annexes ignorés (licence, image…) */
  ignored: number;
}

function filePath(f: File): string {
  return (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
}

function cleanName(name: string): string {
  return name.replace(/\.(zip|sfz|sf2|sf3)$/i, '').replace(/[_-]+/g, ' ').trim() || name;
}

/**
 * Reconnaît un pack du catalogue depuis le nom du fichier importé
 * (VSCO2, VCSL, Karoryfer, MuseScore, Salamander) pour garder son
 * identité, sa licence et son attribution vérifiées. Sinon, identité
 * déduite du nom, licence « à vérifier » dite honnêtement.
 */
export function catalogIdentityFor(fileName: string): PackIdentity | null {
  const s = fileName.toLowerCase();
  const byId = (id: string) => CONTENT_PACKS.find((p) => p.id === id);
  const match =
    /vsco/.test(s) ? byId('vsco2-ce')
    : /vcsl/.test(s) ? byId('vcsl')
    : /big.?rusty/.test(s) ? byId('big-rusty-drums')
    : /karoryfer/.test(s) ? byId('karoryfer-kits')
    : /musescore/.test(s) ? byId('musescore-general-sf3')
    : /salamander/.test(s) ? byId('salamander-grand-piano')
    : undefined;
  if (!match) return null;
  return {
    id: match.id, name: match.name, licence: match.licence,
    attribution: match.attribution, source: match.source,
  };
}

async function identityFor(fileName: string): Promise<PackIdentity> {
  const known = catalogIdentityFor(fileName);
  if (known) return known;
  const { slugPackId } = await import('./install');
  return {
    id: slugPackId(fileName),
    name: cleanName(fileName),
    licence: 'à vérifier (pack importé par toi)',
    attribution: 'Pack importé par l’utilisateur',
    source: fileName,
  };
}

/**
 * Sniffe le contenu d'un zip sans l'installer : noms d'entrées en
 * flux (le fichier est relu ensuite pour l'installation réelle).
 * Décide SFZ / SoundFont embarquée / samples seuls / inconnu.
 */
export async function sniffZip(file: File): Promise<{
  sfz: number; soundfonts: string[]; audio: number; entries: number;
}> {
  const { Unzip, UnzipInflate, UnzipPassThrough } = await import('fflate');
  let sfz = 0;
  let audio = 0;
  let entries = 0;
  const soundfonts: string[] = [];
  const unzip = new Unzip((entry) => {
    entries++;
    const kind = detectKind(entry.name);
    if (kind === 'sfz') sfz++;
    else if (kind === 'soundfont') soundfonts.push(entry.name);
    else if (kind === 'audio') audio++;
    entry.ondata = () => undefined;
    entry.start();
  });
  unzip.register(UnzipPassThrough);
  unzip.register(UnzipInflate);
  for await (const chunk of fileChunks(file)) unzip.push(chunk, false);
  unzip.push(new Uint8Array(0), true);
  return { sfz, soundfonts, audio, entries };
}

/** Extrait une entrée d'un zip en File (banque SF2/SF3 embarquée). */
async function extractZipEntry(file: File, entryName: string): Promise<File> {
  const { Unzip, UnzipInflate, UnzipPassThrough } = await import('fflate');
  const parts: Uint8Array[] = [];
  let found = false;
  const unzip = new Unzip((entry) => {
    const wanted = entry.name === entryName;
    if (wanted) found = true;
    entry.ondata = (_err, chunk) => {
      if (wanted && chunk?.byteLength) parts.push(chunk.slice());
    };
    entry.start();
  });
  unzip.register(UnzipPassThrough);
  unzip.register(UnzipInflate);
  for await (const chunk of fileChunks(file)) unzip.push(chunk, false);
  unzip.push(new Uint8Array(0), true);
  if (!found || !parts.length) throw new Error(`« ${entryName} » introuvable dans le zip.`);
  return new File(parts as BlobPart[], entryName.split('/').pop() ?? entryName, {
    type: 'application/octet-stream',
  });
}

async function installFilesGroup(
  identity: PackIdentity,
  files: File[],
  onProgress: (p: PackProgress) => void,
  signal: AbortSignal | undefined,
  extra: {
    detected?: string;
    virtualSfz?: { path: string; text: string };
    presetOverrides?: Record<string, import('./install').PresetOverride>;
  } = {},
): Promise<PackInstallResult> {
  const store = await banks.packStore();
  if (!store) {
    throw new Error(OPFS_UNAVAILABLE);
  }
  const { installFilesPack } = await import('./install');
  const total = files.reduce((a, f) => a + f.size, 0);
  const sources = files.map((f) => ({ path: filePath(f), open: () => fileChunks(f) }));
  if (extra.virtualSfz) {
    const bytes = new TextEncoder().encode(extra.virtualSfz.text);
    sources.push({
      path: extra.virtualSfz.path,
      open: async function* () { yield bytes; },
    });
  }
  const manifest = await installFilesPack(sources, {
    store, packId: identity.id, name: identity.name, licence: identity.licence,
    attribution: identity.attribution, source: identity.source, signal,
    presetOverrides: extra.presetOverrides,
    onProgress: (p) => onProgress({ received: p.bytes, total, phase: p.phase, current: p.current, filesDone: p.files }),
  });
  return resultOfManifest(manifest, extra.detected);
}

async function importOneZip(
  file: File,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<PackInstallResult> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (detectKind(file.name, head) !== 'zip') {
    throw new Error(`« ${file.name} » n’est pas un zip lisible. Rien n’a été installé pour ce fichier.`);
  }
  onProgress({ received: 0, total: file.size, phase: 'indexation', current: file.name });
  const sniff = await sniffZip(file).catch(() => null);
  if (!sniff || sniff.entries === 0) {
    throw new Error(`« ${file.name} » : zip vide ou illisible. Rien n’a été installé pour ce fichier.`);
  }
  const identity = await identityFor(file.name);
  if (sniff.sfz > 0) {
    return installSfzStream(
      identity, fileChunks(file), file.size, onProgress, signal,
      `banque SFZ détectée dans le zip (${sniff.sfz} instruments, ${sniff.audio} samples)`,
    );
  }
  if (sniff.soundfonts.length) {
    const inner = await extractZipEntry(file, sniff.soundfonts[0]);
    onProgress({ received: file.size, total: file.size, phase: 'installation', current: inner.name });
    const { info, stored } = await banks.import(inner, { packId: identity.id });
    return {
      bankName: info.name, presets: info.presets.length, stored,
      detected: `banque SoundFont détectée dans le zip (${inner.name})`,
    };
  }
  if (sniff.audio > 0) {
    throw new Error(
      `« ${file.name} » contient ${sniff.audio} samples mais aucun instrument (.sfz/.sf2) : dézippe-le puis importe les samples en vrac, le mapping automatique s’en occupe. Rien n’a été installé pour ce fichier.`,
    );
  }
  throw new Error(
    `« ${file.name} » ne contient ni instrument SFZ, ni banque SoundFont, ni samples audio reconnaissables. Rien n’a été installé pour ce fichier.`,
  );
}

/**
 * Import 1 tap : l'utilisateur choisit ce qu'il a (un ou plusieurs
 * fichiers, un dossier) et l'app route toute seule — zip SFZ,
 * SoundFont, SFZ+WAV en vrac, samples seuls mappés automatiquement.
 * Chaque élément réussit ou échoue séparément, erreurs en français,
 * rien de partiel n'est installé (staging nettoyé par l'installeur).
 * Réimporter le même pack le remplace atomiquement : c'est la
 * reprise après interruption, sans état à gérer.
 */
export async function importAnything(
  files: File[],
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<UniversalImportResult> {
  if (!files.length) throw new Error('Aucun fichier choisi : rien à importer.');
  const byPath = new Map(files.map((f) => [filePath(f), f]));
  const plan = planSelection([...byPath.keys()]);
  const installed: PackInstallResult[] = [];
  const errors: string[] = [];
  const attempt = async (label: string, job: () => Promise<PackInstallResult>) => {
    if (signal?.aborted) throw new DOMException('Installation annulée', 'AbortError');
    try {
      installed.push(await job());
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      errors.push(`${label} : ${quotaText(e, label)}`);
    }
  };

  for (const path of plan.zips) {
    const file = byPath.get(path)!;
    await attempt(file.name, () => importOneZip(file, onProgress, signal));
  }
  for (const path of plan.soundfonts) {
    const file = byPath.get(path)!;
    await attempt(file.name, async () => {
      const identity = catalogIdentityFor(file.name);
      onProgress({ received: 0, total: file.size, phase: 'installation', current: file.name });
      const { info, stored } = await banks.import(file, identity ? { packId: identity.id } : {});
      onProgress({ received: file.size, total: file.size, phase: 'termine' });
      return {
        bankName: info.name, presets: info.presets.length, stored,
        detected: 'banque SoundFont détectée',
      };
    });
  }
  if (plan.sfzGroup?.length) {
    const group = plan.sfzGroup.map((p) => byPath.get(p)!).filter(Boolean);
    const root = filePath(group[0]).split('/')[0];
    const label = group.length === 1 ? group[0].name : root;
    await attempt(label, async () => {
      const identity = await identityFor(label);
      const sfzCount = plan.sfzGroup!.filter((p) => /\.sfz$/i.test(p)).length;
      const audioCount = plan.sfzGroup!.filter((p) => detectKind(p) === 'audio').length;
      return installFilesGroup(identity, group, onProgress, signal, {
        detected: `instruments SFZ en vrac détectés (${sfzCount} .sfz, ${audioCount} samples)`,
      });
    });
  }
  if (plan.looseAudio?.length) {
    const group = plan.looseAudio.map((p) => byPath.get(p)!).filter(Boolean);
    const root = filePath(group[0]).split('/')[0];
    const label = group.length === 1 ? cleanName(group[0].name) : root;
    await attempt(label, async () => {
      const mapped = autoMapSamples(plan.looseAudio!, cleanName(label));
      if (!mapped) throw new Error('Aucun sample audio lisible dans la sélection.');
      const identity = await identityFor(label);
      return installFilesGroup(identity, group, onProgress, signal, {
        detected: `samples libres détectés : ${mapped.reason} (confiance ${Math.round(mapped.confidence * 100)} %)`,
        virtualSfz: { path: mapped.sfzPath, text: mapped.sfzText },
        presetOverrides: {
          [mapped.sfzPath]: {
            name: mapped.name, bank: mapped.bank, program: mapped.program,
            confidence: mapped.confidence, role: mapped.role, reason: mapped.reason,
          },
        },
      });
    });
  }
  if (!installed.length && !errors.length) {
    throw new Error(
      'Rien de reconnaissable dans la sélection : ni zip SFZ, ni banque .sf2/.sf3, ni .sfz, ni samples audio. Rien n’a été installé.',
    );
  }
  return { installed, errors, ignored: plan.ignored.length };
}

/** Résumé français d'un import universel, pour toast/rapport. */
export function summarizeImport(result: UniversalImportResult): string {
  const parts: string[] = [];
  for (const r of result.installed) {
    let line = `${r.bankName} : ${r.presets} instrument${r.presets > 1 ? 's' : ''} jouable${r.presets > 1 ? 's' : ''}`;
    if (r.detected) line += ` (${r.detected})`;
    if (r.meanConfidence !== undefined) {
      line += `, mapping reconnu à ${Math.round(r.meanConfidence * 100)} % en moyenne`;
      if (r.uncertain) line += ` (${r.uncertain} incertain${r.uncertain > 1 ? 's' : ''}, jouable${r.uncertain > 1 ? 's' : ''} par nom)`;
    }
    if (r.calibrated !== undefined) {
      line += `, niveaux calibrés par mesure sur ${r.calibrated} instrument${r.calibrated > 1 ? 's' : ''}`;
      if (r.unmeasured) line += ` (${r.unmeasured} non mesurable${r.unmeasured > 1 ? 's' : ''} en WAV : niveau générique)`;
    }
    if (r.missingSamples) line += `, ${r.missingSamples} samples manquants dans le pack`;
    if (!r.stored) line += ' (session seulement : l’appareil n’a pas pu garder le fichier)';
    parts.push(`${line}. Les agents s’en servent dès le prochain morceau.`);
  }
  for (const e of result.errors) parts.push(`Échec — ${e}`);
  if (result.ignored) parts.push(`${result.ignored} fichier${result.ignored > 1 ? 's' : ''} annexe${result.ignored > 1 ? 's' : ''} ignoré${result.ignored > 1 ? 's' : ''}.`);
  return parts.join(' ');
}

/** Recalibre un pack SFZ installé et rafraîchit l'état des banques. */
export async function recalibrateInstalledPack(
  packId: string,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<PackInstallResult> {
  const store = await banks.packStore();
  if (!store) throw new Error('Stockage OPFS indisponible sur cet appareil.');
  const { recalibratePack } = await import('./install');
  const manifest = await recalibratePack(
    store, packId,
    (p) => onProgress({ received: p.bytes, total: p.bytes, phase: p.phase, current: p.current, filesDone: p.files }),
    signal,
  );
  return resultOfManifest(manifest, 'niveaux re-mesurés sur les samples installés');
}
