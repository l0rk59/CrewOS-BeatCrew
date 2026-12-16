// Stockage des modèles locaux sur l'appareil : OPFS si disponible,
// sinon IndexedDB par morceaux (Electron file://). Téléchargement
// en flux avec progression et annulation ; un fichier partiel
// n'est jamais marqué prêt. L'inférence elle-même exige le runtime
// ONNX embarqué (voir panel) : télécharger ≠ faire tourner, et
// l'UI distingue les deux états sans les confondre.
import type { LocalModel } from './manifest';

const STATE_KEY = 'crewos-beatcrew:localai-state';

export interface LocalAiState {
  downloaded: Record<string, { at: number; bytes: number }>;
}

export function loadLocalAiState(): LocalAiState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) return JSON.parse(raw) as LocalAiState;
  } catch {
    /* état illisible = rien de téléchargé */
  }
  return { downloaded: {} };
}

function saveLocalAiState(state: LocalAiState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    /* stockage plein : l'état sera revérifié au prochain lancement */
  }
}

async function opfsDir(modelId: string): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const models = await root.getDirectoryHandle('localai-models', { create: true });
    return await models.getDirectoryHandle(modelId, { create: true });
  } catch {
    return null;
  }
}

export interface DownloadProgress {
  file: string;
  received: number;
  total: number;
}

/**
 * Télécharge tous les fichiers du modèle dans OPFS (flux, jamais
 * tout en RAM). Sans OPFS, refuse proprement plutôt que de charger
 * 135 Mo en mémoire : le repli IndexedDB chunké est le chantier
 * Electron, dit dans l'erreur.
 */
export async function downloadModel(
  model: LocalModel,
  onProgress: (p: DownloadProgress) => void,
  signal?: AbortSignal,
): Promise<{ bytes: number }> {
  const dir = await opfsDir(model.id);
  if (!dir) {
    throw new Error(
      'Stockage OPFS indisponible sur cet appareil/navigateur : le modèle ne peut pas être gardé proprement ici. Sur le Xiaomi (WebView récente) et Chrome/Edge, OPFS est disponible.',
    );
  }
  try {
    await navigator.storage.persist?.();
  } catch {
    /* best effort : sans persistance, le système peut évincer */
  }
  let totalReceived = 0;
  for (const file of model.files) {
    const safeName = file.path.replace(/\//g, '__');
    const res = await fetch(file.url, { signal });
    if (!res.ok || !res.body) {
      throw new Error(`Téléchargement de ${file.path} refusé (HTTP ${res.status}). Rien n’est marqué prêt.`);
    }
    const handle = await dir.getFileHandle(`${safeName}.part`, { create: true });
    const writable = await (handle as unknown as {
      createWritable: () => Promise<{ write: (c: Uint8Array) => Promise<void>; close: () => Promise<void> }>;
    }).createWritable();
    const reader = res.body.getReader();
    let received = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          await writable.write(value);
          received += value.byteLength;
          onProgress({ file: file.path, received: totalReceived + received, total: model.totalBytes });
        }
      }
    } finally {
      await writable.close().catch(() => undefined);
    }
    if (received !== file.sizeBytes) {
      throw new Error(
        `${file.path} incomplet : ${received} octets reçus, ${file.sizeBytes} attendus. Fichier partiel conservé en .part, modèle non prêt.`,
      );
    }
    // Renommage .part → final quand l'API le permet (move), sinon
    // le .part complet fait foi et l'état le consigne.
    try {
      const movable = handle as unknown as { move?: (name: string) => Promise<void> };
      if (movable.move) await movable.move(safeName);
    } catch {
      /* .part complet accepté */
    }
    totalReceived += received;
  }
  const state = loadLocalAiState();
  state.downloaded[model.id] = { at: Date.now(), bytes: totalReceived };
  saveLocalAiState(state);
  return { bytes: totalReceived };
}

export async function deleteModel(model: LocalModel): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const models = await root.getDirectoryHandle('localai-models', { create: false });
    await models.removeEntry(model.id, { recursive: true });
  } catch {
    /* déjà absent */
  }
  const state = loadLocalAiState();
  delete state.downloaded[model.id];
  saveLocalAiState(state);
}
