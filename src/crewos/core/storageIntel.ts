/**
 * Stockage intelligence CrewOS — exploiter le Xiaomi 15T Pro 1 To comme
 * mémoire/connaissance, sans confondre stockage et puissance de calcul.
 * Aucun gros modèle externe requis.
 */
import { MODULE_COLLECTIONS } from './modules';
import type { WorkspaceState } from './types';

export type StorageTier = 'chaud' | 'tiède' | 'froid';
export interface StorageBudgetConfig {
  totalGb: number;
  safetyFreeGb: number;
  hotGb: number;
  warmGb: number;
  coldGb: number;
}

export const DEFAULT_STORAGE_BUDGET: StorageBudgetConfig = {
  totalGb: 1000,
  safetyFreeGb: 100,
  hotGb: 20,
  warmGb: 180,
  coldGb: 650,
};

export const STORAGE_TIERS: Record<StorageTier, { categories: string[]; sync: string; note: string }> = {
  chaud: {
    categories: ['index lexical/vectoriel', 'goût Spotify/Signature', 'règles symboliques', 'cache distillé', 'mémoire agents'],
    sync: 'PC ↔ Xiaomi prioritaire, petit volume',
    note: 'doit rester rapide et toujours disponible hors ligne',
  },
  tiède: {
    categories: ['embeddings/features audio', 'patterns MIDI', 'presets/patches', 'références', 'miniatures/waveforms'],
    sync: 'sélective Wi-Fi, par projet actif',
    note: 'accélère recherche et agents sans recalculer',
  },
  froid: {
    categories: ['samples/ressources libres', 'stems', 'snapshots', 'archives Legacy Vault', 'exports DAW'],
    sync: 'à la demande, Wi-Fi + charge recommandés',
    note: 'gros volume, déduplication/compression/chiffrement',
  },
};

export function validateStorageBudget(config: StorageBudgetConfig) {
  const allocated = config.safetyFreeGb + config.hotGb + config.warmGb + config.coldGb;
  const errors: string[] = [];
  if (config.totalGb <= 0) errors.push('total invalide');
  if (config.safetyFreeGb < 20) errors.push('garde libre de sécurité trop faible (<20 Go)');
  if (allocated > config.totalGb) errors.push(`budgets ${allocated} Go > total ${config.totalGb} Go`);
  if (config.hotGb > 50) errors.push('chaud trop gros : l’index doit rester léger');
  return { ok: errors.length === 0, allocatedGb: allocated, unallocatedGb: Math.max(0, config.totalGb - allocated), errors };
}

const gb = (bytes: number) => bytes / 1024 / 1024 / 1024;
const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

export function estimateStorageUsage(state: WorkspaceState) {
  const moduleBytes = (collections: string[]) => collections.reduce((acc, c) => acc + jsonBytes(state[c as keyof WorkspaceState] ?? []), 0);
  const hotBytes = jsonBytes({
    taste: state.learning.taste,
    feedback: state.learning.feedback,
    corrections: state.learning.corrections,
    notes: state.notes,
    tasks: state.tasks,
    genres: state.genres,
    signatures: state.signatures,
    searches: state.searches,
  });
  const warmBytes = moduleBytes(['kits', 'progressions', 'chops', 'midiPatterns', 'patches', 'references', 'basses', 'arrangements', 'melodies', 'textures', 'metadata', 'models'])
    + state.samples.reduce((acc, s) => acc + s.peaks.length * 8, 0);
  const coldBytes = state.samples.reduce((acc, s) => acc + s.sizeBytes, 0)
    + moduleBytes(['stems', 'snapshots', 'backups', 'legacyArchives', 'resourceHunts', 'dawExports', 'renderJobs']);
  return {
    chaud: { bytes: hotBytes, gb: gb(hotBytes) },
    tiède: { bytes: warmBytes, gb: gb(warmBytes) },
    froid: { bytes: coldBytes, gb: gb(coldBytes) },
    totalGb: gb(hotBytes + warmBytes + coldBytes),
  };
}

export function storageDashboard(state: WorkspaceState, config: StorageBudgetConfig = DEFAULT_STORAGE_BUDGET, deviceFreeGb?: number) {
  const usage = estimateStorageUsage(state);
  const budgets: Record<StorageTier, number> = { chaud: config.hotGb, tiède: config.warmGb, froid: config.coldGb };
  const tiers = (Object.keys(budgets) as StorageTier[]).map((tier) => {
    const usedGb = usage[tier].gb;
    const percent = budgets[tier] ? (usedGb / budgets[tier]) * 100 : 0;
    return {
      tier,
      usedGb,
      budgetGb: budgets[tier],
      percent,
      alert: percent >= 95 ? 'critique' : percent >= 85 ? 'élevée' : percent >= 70 ? 'à surveiller' : 'ok',
      categories: STORAGE_TIERS[tier].categories,
      sync: STORAGE_TIERS[tier].sync,
    };
  });
  const projectedFreeGb = deviceFreeGb ?? Math.max(0, config.totalGb - usage.totalGb);
  return {
    config,
    validation: validateStorageBudget(config),
    usage,
    tiers,
    projectedFreeGb,
    safetyAlert: projectedFreeGb < config.safetyFreeGb
      ? `Garde libre menacée : ${projectedFreeGb.toFixed(1)} Go libres projetés, cible ${config.safetyFreeGb} Go`
      : 'Garde libre de sécurité respectée dans la projection',
    note: 'Le stockage sert la mémoire/connaissance ; il ne remplace pas CPU/GPU/NPU et n’impose aucun gros modèle externe.',
  };
}

export function contentHash(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let h1 = 2166136261;
  let h2 = 424242;
  for (const byte of bytes) {
    h1 ^= byte;
    h1 = Math.imul(h1, 16777619);
    h2 = Math.imul(h2 ^ byte, 2654435761);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export interface StorageEntry {
  id: string;
  name: string;
  sizeBytes: number;
  hash?: string;
  tier: StorageTier;
  updatedAt: number;
}

export function dedupePlan(entries: StorageEntry[]) {
  const byHash = new Map<string, StorageEntry[]>();
  for (const entry of entries) {
    const hash = entry.hash ?? contentHash(`${entry.name}:${entry.sizeBytes}`);
    byHash.set(hash, [...(byHash.get(hash) ?? []), { ...entry, hash }]);
  }
  const duplicates = [...byHash.values()].filter((group) => group.length > 1);
  const reclaimableBytes = duplicates.reduce((acc, group) => {
    const sorted = [...group].sort((a, b) => b.updatedAt - a.updatedAt);
    return acc + sorted.slice(1).reduce((sum, e) => sum + e.sizeBytes, 0);
  }, 0);
  return {
    groups: duplicates.map((group) => ({
      hash: group[0]!.hash!,
      keep: [...group].sort((a, b) => b.updatedAt - a.updatedAt)[0]!.id,
      removeCandidates: [...group].sort((a, b) => b.updatedAt - a.updatedAt).slice(1).map((e) => e.id),
    })),
    reclaimableBytes,
    reclaimableGb: gb(reclaimableBytes),
    policy: 'ne jamais supprimer automatiquement : proposer, vérifier références, snapshot avant nettoyage',
  };
}

export function compressionPlan(entries: StorageEntry[]) {
  return entries.map((entry) => {
    const compressible = /\.(json|mid|midi|txt|csv|musicxml)$/i.test(entry.name);
    const alreadyCompressed = /\.(wav|flac|mp3|ogg|zip|png|jpg|webp|webm)$/i.test(entry.name);
    const ratio = compressible ? 0.35 : alreadyCompressed ? 0.98 : 0.8;
    return {
      id: entry.id,
      name: entry.name,
      estimatedBytes: Math.round(entry.sizeBytes * ratio),
      savedBytes: Math.round(entry.sizeBytes * (1 - ratio)),
      encryptionOverheadBytes: 64,
      method: compressible ? 'gzip/zstd métadonnées + AES-GCM si archive' : 'pas de recompression audio destructrice',
    };
  });
}

export function cleanupSuggestions(state: WorkspaceState) {
  const entries: StorageEntry[] = [
    ...state.samples.map((s) => ({ id: s.id, name: s.name, sizeBytes: s.sizeBytes, tier: 'froid' as const, updatedAt: s.updatedAt })),
    ...(state.snapshots ?? []).map((r) => ({ id: r.id, name: r.title, sizeBytes: jsonBytes(r), tier: 'froid' as const, updatedAt: r.updatedAt })),
    ...(state.stems ?? []).map((r) => ({ id: r.id, name: r.title, sizeBytes: jsonBytes(r), tier: 'froid' as const, updatedAt: r.updatedAt })),
  ];
  const dedupe = dedupePlan(entries);
  const oldSnapshots = [...(state.snapshots ?? [])].sort((a, b) => b.updatedAt - a.updatedAt).slice(10);
  return {
    dedupe,
    oldSnapshots: oldSnapshots.map((r) => r.id),
    suggestions: [
      ...(dedupe.reclaimableBytes > 0 ? [`Dédupliquer ${dedupe.reclaimableGb.toFixed(2)} Go potentiels après vérification des références`] : []),
      ...(oldSnapshots.length ? [`Archiver/compresser ${oldSnapshots.length} anciens snapshots au-delà des 10 plus récents`] : []),
      'Compresser métadonnées/MIDI/JSON, chiffrer archives froides, ne pas recompresser l’audio de façon destructrice',
      'Garder la garde libre de sécurité avant tout import massif de ressources',
    ],
  };
}

export interface IndexCheckpoint {
  cursor: number;
  total: number;
  indexedIds: string[];
  updatedAt: number;
}

export function nextIndexBatch<T extends { id: string }>(items: T[], checkpoint: IndexCheckpoint, batchSize = 100) {
  const batch = items.slice(checkpoint.cursor, checkpoint.cursor + batchSize);
  const next: IndexCheckpoint = {
    cursor: checkpoint.cursor + batch.length,
    total: items.length,
    indexedIds: [...new Set([...checkpoint.indexedIds, ...batch.map((i) => i.id)])],
    updatedAt: Date.now(),
  };
  return { batch, checkpoint: next, done: next.cursor >= items.length, progress: items.length ? next.cursor / items.length : 1 };
}

export function serializeCheckpoint(checkpoint: IndexCheckpoint): string {
  return JSON.stringify({ format: 'crewos-index-checkpoint', version: 1, checkpoint });
}

export function parseCheckpoint(raw: string): IndexCheckpoint | null {
  try {
    const parsed = JSON.parse(raw) as { format?: string; checkpoint?: IndexCheckpoint };
    if (parsed.format !== 'crewos-index-checkpoint' || !parsed.checkpoint) return null;
    return parsed.checkpoint;
  } catch {
    return null;
  }
}

export function selectiveSyncPlan(
  state: WorkspaceState,
  opts: { wifi?: boolean; charging?: boolean; includeCold?: boolean; maxGb?: number } = {},
) {
  const usage = estimateStorageUsage(state);
  const tiers: StorageTier[] = ['chaud', 'tiède'];
  if (opts.includeCold && opts.wifi && opts.charging) tiers.push('froid');
  const estimatedGb = tiers.reduce((acc, tier) => acc + usage[tier].gb, 0);
  return {
    direction: 'PC ↔ Xiaomi sélective',
    tiers,
    estimatedGb,
    withinBudget: opts.maxGb === undefined || estimatedGb <= opts.maxGb,
    rules: [
      'chaud toujours prioritaire',
      'tiède par projet actif',
      'froid seulement Wi-Fi + charge + demande explicite',
      'conflits par updatedAt + journal, jamais écrasement silencieux',
    ],
    moduleCollections: MODULE_COLLECTIONS.length,
  };
}
