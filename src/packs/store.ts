// Stockage des packs de contenu sur l'appareil : OPFS (packs/<id>/),
// interface injectable pour les tests (store mémoire). Un pack de
// plusieurs Go ne passe jamais entièrement en RAM : écriture en flux,
// fichier .part puis bascule, manifeste écrit en dernier = point de
// commit atomique (un pack sans manifeste complet n'existe pas pour
// les agents, même si des fichiers traînent après un crash).

import type { PresetCalibration } from './calibrate';
import { errorFr } from '../core/util';
import type { SfzRole } from '../audio/sfz';

export type { PresetCalibration };

export interface ManifestPreset {
  name: string;
  /** bank GM approchée : 1 = mélodique SFZ, 128 = kit */
  bank: number;
  program: number;
  /** chemin du .sfz dans le pack (discriminant BankRef.preset) */
  path: string;
  zones: number;
  /** zones dont le sample est absent du pack */
  missing: number;
  /** score d'articulation : sustain d'abord (voir sfz.ts) */
  articulation: number;
  /** confiance du mapping automatique 0..1 (absent = pack d'avant v4) */
  confidence?: number;
  /** rôle musical déduit (batterie/basse/mélodie…) */
  role?: SfzRole;
  /** raison lisible du mapping, affichée dans le rapport d'import */
  mappingReason?: string;
  /**
   * Couverture clavier mesurée à l'installation (lot inst7) : touches
   * couvertes par au moins une zone d'attaque jouable, bornes et
   * densité (couvertes / étendue). Un hang accordé en ré mineur ne
   * couvre que 10 touches trouées : assigné à une piste handpan, le
   * reste serait silencieux — le finder strict l'exclut du choix
   * automatique mélodique. Absent = pack installé avant ce lot,
   * couverture inconnue (pas prétendue pleine).
   */
  keyCoverage?: { lo: number; hi: number; covered: number; density: number };
  /**
   * Calibration mesurée à l'installation (voir calibrate.ts).
   * null/absent = non mesurable (FLAC/Ogg, samples absents) :
   * l'offset générique -2 dB s'applique, dit dans le rapport.
   */
  calibration?: PresetCalibration | null;
  /**
   * Verrou manuel : delta en dB choisi par l'utilisateur. Quand il
   * existe, il prime sur la calibration automatique, y compris
   * après réinstallation ou recalibration du pack.
   */
  manualGainDb?: number;
}

export interface PackManifest {
  version: 1;
  packId: string;
  name: string;
  licence: string;
  attribution: string;
  source: string;
  installedAt: number;
  /** octets installés sur l'appareil */
  totalBytes: number;
  /** dossier de données sous packs/ (le manifeste vit dans packs/<packId>/) */
  dataDir: string;
  /** tous les fichiers du pack, chemins relatifs à dataDir */
  files: string[];
  presets: ManifestPreset[];
  report: {
    sfzFiles: number;
    /** presets avec au moins une zone dont le sample existe */
    playable: number;
    missingSamples: number;
    ignoredOpcodes: Record<string, number>;
    /** presets dont le niveau a été mesuré et calibré (v4) */
    calibrated?: number;
    /** presets jouables mais non mesurables (FLAC/Ogg…) : offset générique */
    unmeasured?: number;
    /** confiance moyenne du mapping automatique 0..1 (v4) */
    meanConfidence?: number;
    /** presets reconnus à faible confiance (< 0,5), jouables par nom */
    uncertain?: number;
  };
}

export interface PackStore {
  /** Écrit un fichier en flux (.part puis bascule), rend les octets écrits. */
  write(path: string, chunks: AsyncIterable<Uint8Array>): Promise<number>;
  read(path: string): Promise<Uint8Array | null>;
  /**
   * Lit au plus maxBytes du début d'un fichier (mesure de niveau
   * sans charger un sample entier en RAM). Optionnel : sans lui,
   * l'appelant lit le fichier entier.
   */
  readHead?(path: string, maxBytes: number): Promise<Uint8Array | null>;
  /**
   * Lecture en flux (lot inst5) : l'installation depuis le cache de
   * téléchargement ne charge plus chaque sample entier en RAM.
   * Optionnel : sans lui, l'appelant retombe sur read().
   */
  readChunks?(path: string): AsyncIterable<Uint8Array>;
  /** Taille d'un fichier sans le charger, null si absent (reprise de téléchargement). */
  size?(path: string): Promise<number | null>;
  /**
   * Reprise intra-fichier (lot inst3) : un gros FLAC/WAV coupé à
   * 90 % repartait de zéro (le .part était supprimé en cas d'erreur).
   * partSize = octets déjà reçus du fichier partiel, writePart écrit
   * à partir de `offset` dans le partiel (0 = repart de zéro) et rend
   * la taille totale du partiel, commitPart bascule partiel -> final.
   * Optionnel : sans ces méthodes, l'appelant retélécharge le fichier.
   */
  partSize?(path: string): Promise<number | null>;
  writePart?(path: string, chunks: AsyncIterable<Uint8Array>, offset: number): Promise<number>;
  commitPart?(path: string): Promise<void>;
  /** Chemins de fichiers sous un préfixe (récursif), relatifs à la racine packs/. */
  list(prefix: string): Promise<string[]>;
  /** Supprime un fichier ou un dossier entier (récursif). */
  remove(path: string): Promise<void>;
}

// Quota de stockage accordé à l'app ≠ espace libre réel de
// l'appareil. navigator.storage.estimate() rend le quota que le
// navigateur/WebView accorde à l'origine (souvent ~10 Go sur
// Android, même avec 1 To libre) ; l'espace disque réel n'est pas
// lisible depuis la WebView. Bug terrain Lorenzo 2026-12-17 :
// « l'App me bloque un téléchargement car il dit que j'ai que
// 10go d'espace libre sur les 11 nécessaire alors que j'ai 1to ».
// Règle : ce quota n'arrête JAMAIS un téléchargement à lui seul.
// On demande la persistance (best effort, peut élargir le quota),
// on ré-estime, on avertit honnêtement si ça semble bas, et on
// continue fichier par fichier avec reprise. Seule une vraie
// QuotaExceededError en écriture arrête, proprement et reprenable.

/**
 * Content-Range d'une réponse 206 : « bytes début-fin/total »
 * (total peut être *). Null si absent/illisible — une reprise non
 * prouvée n'est jamais crue (lot inst5 ; déplacé ici lot inst6 pour
 * que le téléchargeur direct et GitHub partagent la même preuve
 * sans import circulaire).
 */
export function parseContentRange(
  header: string | null,
): { start: number; end: number; total: number | null } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(header?.trim() ?? '');
  if (!m) return null;
  return { start: Number(m[1]), end: Number(m[2]), total: m[3] === '*' ? null : Number(m[3]) };
}

/** Message unique OPFS absent (factorisé : packs, GitHub, modèles). */
export const OPFS_UNAVAILABLE =
  'OPFS indisponible sur cet appareil/navigateur : ce contenu ne peut pas être gardé proprement ici. Sur le Xiaomi (WebView récente) et Chrome/Edge, OPFS est disponible.';

export interface StorageLike {
  estimate?: () => Promise<{ usage?: number; quota?: number }>;
  persist?: () => Promise<boolean>;
}

function navStorage(): StorageLike | undefined {
  try {
    return navigator.storage;
  } catch {
    return undefined;
  }
}

/** Quota accordé à l'app (usage/quota), ou null si inconnu. */
export async function storageEstimate(
  storage: StorageLike | undefined = navStorage(),
): Promise<{ usage: number; quota: number } | null> {
  try {
    const est = await storage?.estimate?.();
    return typeof est?.quota === 'number' ? { usage: est.usage ?? 0, quota: est.quota } : null;
  } catch {
    return null;
  }
}

const go = (bytes: number) => (bytes / 1e9).toFixed(1);

/**
 * Avertissement non bloquant si le quota accordé à l'app semble
 * bas pour le besoin (facteur = coexistence téléchargement +
 * installé pendant l'installation). Null si inconnu ou suffisant.
 * Ne sert jamais à refuser : l'appelant continue toujours.
 */
export function quotaWarning(
  label: string, neededBytes: number, freeBytes: number | null, factor = 1,
): string | null {
  if (freeBytes === null || !neededBytes || freeBytes >= neededBytes * factor) return null;
  return `Quota accordé à l’app bas pour ${label} : ~${go(neededBytes * factor)} Go utiles, ${go(freeBytes)} Go annoncés dans ce quota — pas l’espace libre réel (non lisible ici). Le téléchargement continue tout seul, fichier par fichier, reprise si refus réel.`;
}

/** Persist + ré-estimation + avertissement éventuel. Ne bloque jamais. */
export async function warnIfQuotaLow(
  label: string,
  neededBytes: number,
  factor: number,
  onWarning?: (message: string) => void,
  storage?: StorageLike,
): Promise<string | null> {
  // Persistance demandée d'abord (best effort, peut élargir le
  // quota), ré-estimation ensuite.
  try {
    await (storage ?? navStorage())?.persist?.();
  } catch {
    /* sans persistance, le système peut évincer */
  }
  const est = await storageEstimate(storage);
  const free = est ? Math.max(0, est.quota - est.usage) : null;
  const warning = quotaWarning(label, neededBytes, free, factor);
  if (warning) onWarning?.(warning);
  return warning;
}

/** Traduit une QuotaExceededError (vrai plein) en erreur FR reprenable. */
export function asQuotaError(e: unknown, label: string): Error | null {
  return !!e && typeof e === 'object'
    && (e as { name?: unknown }).name === 'QuotaExceededError'
    ? new Error(`Stockage accordé à l’app plein pendant ${label} : écriture refusée (quota dépassé), pas forcément le disque plein. Rien d’installé à moitié ni de déjà installé perdu ; la reprise repartira proprement (fichiers déjà reçus gardés) à la relance.`) : null;
}

/** Message d'échec affichable, quota traduit en FR reprenable. */
export function quotaText(e: unknown, label: string): string {
  return asQuotaError(e, label)?.message ?? errorFr(e);
}

/** Store mémoire : tests et preuves, jamais un repli silencieux en prod. */
export class MemoryPackStore implements PackStore {
  readonly files = new Map<string, Uint8Array>();

  async write(path: string, chunks: AsyncIterable<Uint8Array>): Promise<number> {
    const parts: Uint8Array[] = [];
    let total = 0;
    for await (const c of chunks) {
      parts.push(c);
      total += c.byteLength;
    }
    const all = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.byteLength;
    }
    this.files.set(path, all);
    return total;
  }

  async read(path: string): Promise<Uint8Array | null> {
    return this.files.get(path) ?? null;
  }

  async readHead(path: string, maxBytes: number): Promise<Uint8Array | null> {
    const all = this.files.get(path);
    return all ? all.subarray(0, Math.max(0, maxBytes)) : null;
  }

  async *readChunks(path: string): AsyncGenerator<Uint8Array> {
    const all = this.files.get(path);
    if (!all) throw new Error(`fichier absent : ${path}`);
    const step = 4 * 1024 * 1024;
    for (let i = 0; i < all.byteLength; i += step) yield all.subarray(i, i + step);
  }

  async size(path: string): Promise<number | null> {
    const all = this.files.get(path);
    return all ? all.byteLength : null;
  }

  async partSize(path: string): Promise<number | null> {
    const all = this.files.get(`${path}.part`);
    return all ? all.byteLength : null;
  }

  async writePart(path: string, chunks: AsyncIterable<Uint8Array>, offset: number): Promise<number> {
    // Partiel tronqué (inf21) : prolonger au-delà des octets
    // réellement présents créerait un trou de zéros silencieux
    // (taille juste, contenu faux). Refus dit, reprise recalculée.
    if (offset > 0 && (this.files.get(`${path}.part`)?.byteLength ?? 0) < offset) {
      throw new Error(`partiel tronqué pour ${path} : reprise recalculée depuis les octets réellement présents`);
    }
    const prev = offset > 0 ? this.files.get(`${path}.part`)?.subarray(0, offset) : undefined;
    const parts: Uint8Array[] = prev ? [new Uint8Array(prev)] : [];
    let total = prev?.byteLength ?? 0;
    const save = () => {
      const all = new Uint8Array(total);
      let at = 0;
      for (const part of parts) {
        all.set(part, at);
        at += part.byteLength;
      }
      this.files.set(`${path}.part`, all);
    };
    try {
      for await (const c of chunks) {
        parts.push(c);
        total += c.byteLength;
      }
    } catch (e) {
      // comme OPFS : ce qui est arrivé reste dans le partiel
      save();
      throw e;
    }
    save();
    return total;
  }

  async commitPart(path: string): Promise<void> {
    const all = this.files.get(`${path}.part`);
    if (!all) throw new Error(`partiel absent pour ${path}`);
    this.files.set(path, all);
    this.files.delete(`${path}.part`);
  }

  async list(prefix: string): Promise<string[]> {
    if (!prefix) return [...this.files.keys()].sort();
    const p = prefix.endsWith('/') ? prefix : `${prefix}/`;
    return [...this.files.keys()].filter((k) => k.startsWith(p)).sort();
  }

  async remove(path: string): Promise<void> {
    const p = `${path}/`;
    for (const k of [...this.files.keys()]) {
      if (k === path || k.startsWith(p)) this.files.delete(k);
    }
  }
}

/* ------------------------------------------------------------------ */
/* OPFS : racine packs/ dans le stockage privé de l'origine.          */
/* ------------------------------------------------------------------ */

type DirHandle = FileSystemDirectoryHandle & {
  entries?: () => AsyncIterable<[string, FileSystemHandle]>;
  move?: (name: string) => Promise<void>;
};
type FileHandle = FileSystemFileHandle & {
  createWritable: (opts?: { keepExistingData?: boolean }) => Promise<{
    write: (c: BufferSource) => Promise<void>;
    seek?: (position: number) => Promise<void>;
    truncate?: (size: number) => Promise<void>;
    close: () => Promise<void>;
    abort?: () => Promise<void>;
  }>;
  move?: (name: string) => Promise<void>;
};

async function packsRoot(create: boolean): Promise<DirHandle | null> {
  try {
    const root = await navigator.storage.getDirectory();
    return (await root.getDirectoryHandle('packs', { create })) as DirHandle;
  } catch {
    return null;
  }
}

async function dirAt(root: DirHandle, segments: string[], create: boolean): Promise<DirHandle | null> {
  let dir = root;
  for (const seg of segments) {
    try {
      dir = (await dir.getDirectoryHandle(seg, { create })) as DirHandle;
    } catch {
      return null;
    }
  }
  return dir;
}

/**
 * Bascule .part -> final sans fenêtre de perte (lot inst5) : avant,
 * l'ancien final était supprimé AVANT move() — un crash ou un échec
 * entre les deux perdait l'ancien fichier (manifeste compris) sans
 * avoir le nouveau. On tente d'abord move() direct (remplacement
 * atomique quand la plateforme le permet) ; suppression préalable
 * seulement en repli si move() refuse une cible existante ; copie en
 * flux en dernier recours (pas de move du tout).
 */
async function movePart(dir: DirHandle, part: FileHandle, name: string): Promise<void> {
  if (part.move) {
    try {
      await part.move(name);
      return;
    } catch {
      // cible existante refusée par cette implémentation : repli
      // suppression + move (fenêtre courte, mais seulement là où
      // le remplacement atomique n'existe pas)
      await dir.removeEntry(name).catch(() => undefined);
      await part.move(name);
      return;
    }
  }
  const file = await part.getFile();
  const final = (await dir.getFileHandle(name, { create: true })) as FileHandle;
  const w = await final.createWritable();
  try {
    const reader = file.stream().getReader();
    let finished = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          finished = true;
          break;
        }
        if (value) await w.write(value as BufferSource);
      }
    } finally {
      // Écriture en échec en cours de copie (inf19) : le flux
      // source est annulé, pas laissé ouvert sur le fichier OPFS.
      if (!finished) await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    await w.close();
  } catch (e) {
    await w.abort?.().catch(() => undefined);
    throw e;
  }
  await dir.removeEntry(`${name}.part`).catch(() => undefined);
}

/**
 * Store OPFS, ou null si l'appareil/navigateur ne le propose pas
 * (l'installation refuse alors proprement plutôt que de charger
 * plusieurs Go en RAM ou en IndexedDB par morceaux).
 */
export async function opfsPackStore(): Promise<PackStore | null> {
  const root = await packsRoot(true);
  if (!root) return null;
  try {
    await navigator.storage.persist?.();
  } catch {
    /* best effort : sans persistance, le système peut évincer */
  }
  return {
    async write(path, chunks) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, true);
      if (!dir) throw new Error(`stockage du pack impossible (dossier ${segments.join('/')})`);
      const part = (await dir.getFileHandle(`${name}.part`, { create: true })) as FileHandle;
      const writable = await part.createWritable();
      let total = 0;
      try {
        for await (const chunk of chunks) {
          await writable.write(chunk as BufferSource);
          total += chunk.byteLength;
        }
        await writable.close();
      } catch (e) {
        await writable.abort?.().catch(() => undefined);
        await dir.removeEntry(`${name}.part`).catch(() => undefined);
        throw e;
      }
      // bascule .part -> final sans supprimer l'ancien d'abord
      try {
        await movePart(dir, part, name);
      } catch (e) {
        throw new Error(`bascule du fichier ${name} impossible sur cet appareil : ${errorFr(e)}`, { cause: e });
      }
      return total;
    },
    async partSize(path) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, false);
      if (!dir) return null;
      try {
        const handle = await dir.getFileHandle(`${name}.part`, { create: false });
        return (await handle.getFile()).size;
      } catch {
        return null;
      }
    },
    async writePart(path, chunks, offset) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, true);
      if (!dir) throw new Error(`stockage du pack impossible (dossier ${segments.join('/')})`);
      const part = (await dir.getFileHandle(`${name}.part`, { create: true })) as FileHandle;
      // keepExistingData + seek : on prolonge le partiel reçu, on ne
      // le réécrit pas. En cas d'erreur le .part RESTE (reprise
      // intra-fichier), contrairement à write() qui le supprime.
      if (offset > 0) {
        // Partiel tronqué (inf21) : éviction/crash entre partSize
        // et writePart — truncate(offset) comblerait le trou en
        // zéros, taille juste et contenu faux. Refus dit avant
        // d'ouvrir l'écriture, la reprise recalcule l'offset.
        const actual = (await part.getFile().catch(() => null))?.size ?? 0;
        if (actual < offset) {
          throw new Error(`partiel tronqué pour ${name} : reprise recalculée depuis les octets réellement présents`);
        }
      }
      const writable = await part.createWritable({ keepExistingData: offset > 0 });
      let total = offset;
      try {
        if (offset > 0) {
          // sans seek, écrire la suite écraserait la tête du partiel
          // en gardant sa queue : corruption silencieuse. Refuser
          // proprement plutôt que produire un fichier faux.
          if (!writable.seek) {
            await writable.abort?.().catch(() => undefined);
            throw new Error('reprise intra-fichier impossible sur cet appareil (seek OPFS absent) : relance le téléchargement');
          }
          // queue périmée au-delà d'offset supprimée : partSize ne
          // doit jamais annoncer plus que ce qui est vraiment reçu
          await writable.truncate?.(offset);
          await writable.seek(offset);
        }
        for await (const chunk of chunks) {
          await writable.write(chunk as BufferSource);
          total += chunk.byteLength;
        }
        await writable.close();
      } catch (e) {
        // Bug inst5 : abort() JETTAIT tout ce qui venait d'être écrit
        // (sémantique OPFS : annule les changements depuis
        // createWritable) — le commentaire promettait l'inverse et
        // la reprise Range repartait de l'ancien offset. close()
        // committe le partiel reçu : la reprise repart de là.
        await writable.close().catch(async () => {
          await writable.abort?.().catch(() => undefined);
        });
        throw e;
      }
      return total;
    },
    async commitPart(path) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, false);
      if (!dir) throw new Error(`bascule du fichier ${name} impossible : dossier absent`);
      const part = (await dir.getFileHandle(`${name}.part`, { create: false })) as FileHandle;
      try {
        await movePart(dir, part, name);
      } catch (e) {
        throw new Error(`bascule du fichier ${name} impossible sur cet appareil : ${errorFr(e)}`, { cause: e });
      }
    },
    async read(path) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, false);
      if (!dir) return null;
      try {
        const handle = await dir.getFileHandle(name, { create: false });
        const file = await handle.getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch {
        return null;
      }
    },
    async readHead(path, maxBytes) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, false);
      if (!dir) return null;
      try {
        const handle = await dir.getFileHandle(name, { create: false });
        const file = await handle.getFile();
        // slice : seuls les premiers octets sont lus depuis OPFS
        return new Uint8Array(await file.slice(0, Math.max(0, maxBytes)).arrayBuffer());
      } catch {
        return null;
      }
    },
    async *readChunks(path) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, false);
      if (!dir) throw new Error(`fichier absent : ${path}`);
      const handle = await dir.getFileHandle(name, { create: false });
      const file = await handle.getFile();
      const reader = file.stream().getReader();
      let finished = false;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            finished = true;
            return;
          }
          if (value?.byteLength) yield value;
        }
      } finally {
        // Sortie anticipée du consommateur (inf19 : break, throw,
        // annulation pendant l'installation) : le flux OPFS est
        // annulé au lieu de rester ouvert sur le sample.
        if (!finished) await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    },
    async size(path) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, false);
      if (!dir) return null;
      try {
        const handle = await dir.getFileHandle(name, { create: false });
        return (await handle.getFile()).size;
      } catch {
        return null;
      }
    },
    async list(prefix) {
      const segments = prefix.split('/').filter(Boolean);
      const dir = await dirAt(root, segments, false);
      if (!dir?.entries) return [];
      const out: string[] = [];
      const walk = async (d: DirHandle, rel: string): Promise<void> => {
        if (!d.entries) return;
        for await (const [name, handle] of d.entries()) {
          const p = rel ? `${rel}/${name}` : name;
          if (handle.kind === 'directory') await walk(handle as DirHandle, p);
          else out.push(p);
        }
      };
      await walk(dir, segments.join('/'));
      return out.sort();
    },
    async remove(path) {
      const segments = path.split('/').filter(Boolean);
      const name = segments.pop()!;
      const dir = await dirAt(root, segments, false);
      if (!dir) return;
      await dir.removeEntry(name, { recursive: true }).catch(() => undefined);
    },
  };
}
