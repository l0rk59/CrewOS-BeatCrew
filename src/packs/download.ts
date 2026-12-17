// Téléchargeur / importeur de packs : flux avec progression et
// annulation. SF2/SF3 -> banque IndexedDB ; SFZ (zip ou dossier) ->
// installeur OPFS en flux (chunk paresseux). Échec = rien d'installé,
// raison dite. L'état installé est dérivé de banks.list(), jamais
// d'un marqueur localStorage.
import { banks } from '../audio/banks';
import type { ContentPack } from './catalog';

export interface PackProgress {
  received: number;
  total: number | null;
  phase: 'telechargement' | 'extraction' | 'indexation' | 'verification' | 'installation' | 'termine';
  current?: string;
}

export interface PackInstallResult {
  bankName: string;
  presets: number;
  stored: boolean;
  /** rapport SFZ : presets jouables / samples manquants */
  playable?: number;
  missingSamples?: number;
  sfzFiles?: number;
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

async function installSfzStream(
  pack: { id: string; name: string; licence: string; attribution: string; source: string },
  source: AsyncIterable<Uint8Array>,
  total: number | null,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<PackInstallResult> {
  const store = await banks.packStore();
  if (!store) {
    throw new Error(
      'Stockage OPFS indisponible sur cet appareil/navigateur : un pack de plusieurs Go ne peut pas être gardé proprement ici (jamais chargé en RAM). Sur le Xiaomi (WebView récente) et Chrome/Edge, OPFS est disponible.',
    );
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
    onProgress: (p) => onProgress({ received: p.bytes, total, phase: p.phase, current: p.current }),
  });
  const info = banks.registerSfzPack(manifest);
  return {
    bankName: info.name,
    presets: info.presets.length,
    stored: true,
    playable: manifest.report.playable,
    missingSamples: manifest.report.missingSamples,
    sfzFiles: manifest.report.sfzFiles,
  };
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
export async function importPackFolder(
  pack: ContentPack,
  files: File[],
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<PackInstallResult> {
  const store = await banks.packStore();
  if (!store) {
    throw new Error('Stockage OPFS indisponible sur cet appareil/navigateur : le pack ne peut pas être gardé proprement ici.');
  }
  const { installFilesPack } = await import('./install');
  const total = files.reduce((a, f) => a + f.size, 0);
  const manifest = await installFilesPack(
    files.map((f) => ({
      path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
      open: () => fileChunks(f),
    })),
    {
      store, packId: pack.id, name: pack.name, licence: pack.licence,
      attribution: pack.attribution, source: pack.source, signal,
      onProgress: (p) => onProgress({ received: p.bytes, total, phase: p.phase, current: p.current }),
    },
  );
  const info = banks.registerSfzPack(manifest);
  return {
    bankName: info.name, presets: info.presets.length, stored: true,
    playable: manifest.report.playable, missingSamples: manifest.report.missingSamples,
    sfzFiles: manifest.report.sfzFiles,
  };
}

/**
 * Télécharge et installe un pack à URL directe CORS-ok. Pour les packs
 * SFZ, le flux réseau part directement dans l'installeur (jamais tout
 * en RAM) ; aujourd'hui aucun pack SFZ du catalogue n'a d'URL directe
 * (mur CORS GitHub), c'est l'import guidé qui sert.
 */
export async function downloadAndInstallPack(
  pack: ContentPack,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<PackInstallResult> {
  if (!pack.url) throw new Error(pack.blockedReason ?? 'Pas de lien direct pour ce pack : import guidé depuis la source officielle.');
  const res = await fetch(pack.url, { signal });
  if (!res.ok) throw new Error(`Téléchargement refusé par la source (HTTP ${res.status}). Réessaie plus tard ou importe le fichier depuis ${pack.source}.`);
  const totalHeader = Number(res.headers.get('content-length'));
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : pack.sizeBytes;

  if (pack.format === 'sfz' || pack.format === 'zip') {
    if (!res.body) throw new Error('Réponse sans flux : impossible d’installer ce pack proprement.');
    let received = 0;
    const counted = (async function* () {
      for await (const chunk of streamChunks(res.body!)) {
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
  const chunks: Uint8Array[] = [];
  let received = 0;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    chunks.push(buf);
    received = buf.byteLength;
    onProgress({ received, total, phase: 'telechargement' });
  } else {
    for await (const chunk of streamChunks(res.body)) {
      chunks.push(chunk);
      received += chunk.byteLength;
      onProgress({ received, total, phase: 'telechargement' });
    }
  }
  if (received === 0) throw new Error('Téléchargement vide : la source n’a rien envoyé. Rien n’a été installé.');
  onProgress({ received, total, phase: 'installation' });
  const file = new File(chunks as BlobPart[], pack.fileName, { type: 'application/octet-stream' });
  const { info, stored } = await banks.import(file, { packId: pack.id });
  onProgress({ received, total, phase: 'termine' });
  return { bankName: info.name, presets: info.presets.length, stored };
}

/** Espace réellement libre estimé par l'appareil (ou null si inconnu). */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    if (est && typeof est.quota === 'number') return { usage: est.usage ?? 0, quota: est.quota };
  } catch {
    /* inconnu */
  }
  return null;
}
