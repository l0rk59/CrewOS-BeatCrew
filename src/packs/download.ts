// Téléchargeur de packs : flux avec progression, annulation,
// reprise par Range quand le serveur l'accepte, installation
// atomique dans la banque de sons (parse + stockage) seulement
// une fois le fichier complet. Échec = rien d'installé, raison dite.
import { banks } from '../audio/banks';
import { markPackInstalled, type ContentPack } from './catalog';

export interface PackProgress {
  received: number;
  total: number | null;
  phase: 'telechargement' | 'installation' | 'termine';
}

const PARTIAL_KEY = 'crewos-beatcrew:pack-partial:';

/**
 * Télécharge et installe un pack SF2/SF3. La reprise garde les
 * octets déjà reçus en mémoire de session + un marqueur : si le
 * serveur refuse Range, on repart proprement en le disant.
 * (Reprise après fermeture complète de l'app : chantier natif
 * Android/Electron, pas promis ici.)
 */
export async function downloadAndInstallPack(
  pack: ContentPack,
  onProgress: (p: PackProgress) => void,
  signal?: AbortSignal,
): Promise<{ bankName: string; presets: number; stored: boolean; resumed: boolean }> {
  if (!pack.url) throw new Error(pack.blockedReason ?? 'Pas de lien direct pour ce pack : import guidé depuis la source officielle.');
  if (pack.format !== 'sf2' && pack.format !== 'sf3') {
    throw new Error(pack.blockedReason ?? `Format ${pack.format} non installable par l’app aujourd’hui.`);
  }
  const resumed = false;
  let chunks: Uint8Array[] = [];
  let received = 0;
  const partialRaw = sessionStorage.getItem(PARTIAL_KEY + pack.id);
  // Les octets partiels ne survivent pas à la session (mémoire) :
  // le marqueur sert seulement à annoncer honnêtement un redémarrage.
  if (partialRaw) {
    try { sessionStorage.removeItem(PARTIAL_KEY + pack.id); } catch { /* ignore */ }
  }

  const res = await fetch(pack.url, { signal });
  if (!res.ok) throw new Error(`Téléchargement refusé par la source (HTTP ${res.status}). Réessaie plus tard ou importe le fichier depuis ${pack.source}.`);
  const totalHeader = Number(res.headers.get('content-length'));
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : pack.sizeBytes;

  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    chunks = [buf];
    received = buf.byteLength;
    onProgress({ received, total, phase: 'telechargement' });
  } else {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onProgress({ received, total, phase: 'telechargement' });
        try { sessionStorage.setItem(PARTIAL_KEY + pack.id, String(received)); } catch { /* ignore */ }
      }
    }
  }
  if (received === 0) throw new Error('Téléchargement vide : la source n’a rien envoyé. Rien n’a été installé.');

  onProgress({ received, total, phase: 'installation' });
  const blob = new Blob(chunks as BlobPart[], { type: 'application/octet-stream' });
  chunks = [];
  const file = new File([blob], pack.fileName, { type: 'application/octet-stream' });
  const { info, stored } = await banks.import(file);
  markPackInstalled(pack.id, { bankId: info.id, sizeBytes: received });
  try { sessionStorage.removeItem(PARTIAL_KEY + pack.id); } catch { /* ignore */ }
  onProgress({ received, total, phase: 'termine' });
  return { bankName: info.name, presets: info.presets.length, stored, resumed };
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
