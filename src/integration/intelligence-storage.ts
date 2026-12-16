// Stockage d'intelligence par niveaux pour le Xiaomi 15T Pro 1 To de
// Lorenzo et la synchronisation sélective avec le PC.
//
// Le stockage sert la mémoire/connaissance (index, goût, features,
// patterns, samples libres, stems, snapshots), pas la puissance de calcul.
// Aucun gros modèle externe n'est imposé : le socle intégré léger reste
// dans BeatCrew, et les budgets ci-dessous bornent ce qui est conservé.

export type IntelligenceTier = 'hot' | 'warm' | 'cold';

export interface IntelligenceStorageBudgets {
  /** Capacité totale envisagée, ex. 1024 Go sur le Xiaomi 1 To. */
  deviceCapacityGb: number;
  /** Espace libre à toujours préserver sur l'appareil. */
  reserveFreeGb: number;
  hotGb: number;
  warmGb: number;
  coldGb: number;
}

export const XIAOMI_1TB_STORAGE_BUDGETS: IntelligenceStorageBudgets = {
  deviceCapacityGb: 1024,
  reserveFreeGb: 128,
  hotGb: 4,
  warmGb: 64,
  coldGb: 384,
};

export const TIER_DESCRIPTIONS: Record<IntelligenceTier, { label: string; contents: string; sync: string }> = {
  hot: {
    label: 'Chaud',
    contents: 'Index RAG, goût, règles agents, cache distillé, statistiques personnelles',
    sync: 'Toujours synchronisé en priorité PC ↔ Xiaomi',
  },
  warm: {
    label: 'Tiède',
    contents: 'Features audio, patterns, presets, références, empreintes et métadonnées enrichies',
    sync: 'Synchronisé en Wi-Fi, par lots reprenables',
  },
  cold: {
    label: 'Froid',
    contents: 'Samples/ressources libres, stems, snapshots, archives Legacy Vault',
    sync: 'Sélectif : à la demande, par projet ou pack',
  },
};

const clamp = (v: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;

export function normalizeStorageBudgets(raw: Partial<IntelligenceStorageBudgets> | null | undefined): IntelligenceStorageBudgets {
  const base = XIAOMI_1TB_STORAGE_BUDGETS;
  const deviceCapacityGb = clamp(raw?.deviceCapacityGb ?? base.deviceCapacityGb, 16, 4096, base.deviceCapacityGb);
  const reserveFreeGb = clamp(raw?.reserveFreeGb ?? base.reserveFreeGb, 8, Math.max(8, deviceCapacityGb * 0.5), base.reserveFreeGb);
  const usable = Math.max(1, deviceCapacityGb - reserveFreeGb);
  let hotGb = clamp(raw?.hotGb ?? base.hotGb, 0.1, usable, base.hotGb);
  let warmGb = clamp(raw?.warmGb ?? base.warmGb, 0.1, usable, base.warmGb);
  let coldGb = clamp(raw?.coldGb ?? base.coldGb, 0.1, usable, base.coldGb);
  const total = hotGb + warmGb + coldGb;
  if (total > usable) {
    const scale = usable / total;
    hotGb *= scale;
    warmGb *= scale;
    coldGb *= scale;
  }
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    deviceCapacityGb: round(deviceCapacityGb),
    reserveFreeGb: round(reserveFreeGb),
    hotGb: round(hotGb),
    warmGb: round(warmGb),
    coldGb: round(coldGb),
  };
}

export interface IntelligenceStorageEntry {
  id: string;
  tier: IntelligenceTier;
  kind: string;
  title: string;
  bytes: number;
  /** SHA-256 hex de préférence ; à défaut empreinte stable fournie par l'appelant. */
  hash: string;
  updatedAt: string;
  lastUsedAt?: string;
  expiresAt?: string;
  protected?: boolean;
  rightsCritical?: boolean;
  compressible?: boolean;
  encrypted?: boolean;
  synced?: boolean;
}

export interface TierUsage {
  tier: IntelligenceTier;
  budgetGb: number;
  usedGb: number;
  percent: number;
  entries: number;
  overBudget: boolean;
}

export interface StorageDashboard {
  budgets: IntelligenceStorageBudgets;
  tiers: TierUsage[];
  totalUsedGb: number;
  totalBudgetGb: number;
  estimatedFreeGb: number;
  duplicateBytes: number;
  duplicateEntries: number;
  alerts: string[];
}

const gb = (bytes: number) => bytes / 1024 ** 3;

export function deduplicateEntries(entries: IntelligenceStorageEntry[]): {
  unique: IntelligenceStorageEntry[];
  duplicates: IntelligenceStorageEntry[];
  savedBytes: number;
} {
  const byHash = new Map<string, IntelligenceStorageEntry>();
  const duplicates: IntelligenceStorageEntry[] = [];
  for (const entry of [...entries].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))) {
    const key = entry.hash.trim().toLowerCase();
    if (!key) {
      byHash.set(`id:${entry.id}`, entry);
      continue;
    }
    if (byHash.has(key)) duplicates.push(entry);
    else byHash.set(key, entry);
  }
  return {
    unique: [...byHash.values()],
    duplicates,
    savedBytes: duplicates.reduce((sum, e) => sum + Math.max(0, e.bytes), 0),
  };
}

export function storageDashboard(
  entries: IntelligenceStorageEntry[],
  rawBudgets: Partial<IntelligenceStorageBudgets> = XIAOMI_1TB_STORAGE_BUDGETS,
  actualFreeGb?: number,
): StorageDashboard {
  const budgets = normalizeStorageBudgets(rawBudgets);
  const dedup = deduplicateEntries(entries);
  const budgetByTier: Record<IntelligenceTier, number> = {
    hot: budgets.hotGb,
    warm: budgets.warmGb,
    cold: budgets.coldGb,
  };
  const tiers = (Object.keys(budgetByTier) as IntelligenceTier[]).map((tier) => {
    const tierEntries = dedup.unique.filter((e) => e.tier === tier);
    const usedGb = gb(tierEntries.reduce((sum, e) => sum + Math.max(0, e.bytes), 0));
    return {
      tier,
      budgetGb: budgetByTier[tier],
      usedGb: Math.round(usedGb * 1000) / 1000,
      percent: Math.round((usedGb / Math.max(0.001, budgetByTier[tier])) * 1000) / 10,
      entries: tierEntries.length,
      overBudget: usedGb > budgetByTier[tier],
    };
  });
  const totalUsedGb = tiers.reduce((sum, t) => sum + t.usedGb, 0);
  const totalBudgetGb = budgets.hotGb + budgets.warmGb + budgets.coldGb;
  const estimatedFreeGb = actualFreeGb ?? Math.max(0, budgets.deviceCapacityGb - totalUsedGb);
  const alerts: string[] = [];
  for (const tier of tiers) {
    if (tier.overBudget) alerts.push(`${TIER_DESCRIPTIONS[tier.tier].label} dépasse son budget (${tier.usedGb} / ${tier.budgetGb} Go).`);
    else if (tier.percent >= 85) alerts.push(`${TIER_DESCRIPTIONS[tier.tier].label} à ${tier.percent} % de son budget.`);
  }
  if (estimatedFreeGb < budgets.reserveFreeGb) {
    alerts.push(`Espace libre estimé ${Math.round(estimatedFreeGb)} Go sous la réserve de ${budgets.reserveFreeGb} Go.`);
  }
  if (dedup.duplicates.length) {
    alerts.push(`${dedup.duplicates.length} doublon(s) dédupliquables, ${(gb(dedup.savedBytes)).toFixed(2)} Go récupérables.`);
  }
  return {
    budgets,
    tiers,
    totalUsedGb: Math.round(totalUsedGb * 1000) / 1000,
    totalBudgetGb: Math.round(totalBudgetGb * 10) / 10,
    estimatedFreeGb: Math.round(estimatedFreeGb * 10) / 10,
    duplicateBytes: dedup.savedBytes,
    duplicateEntries: dedup.duplicates.length,
    alerts,
  };
}

export interface CleanupPlan {
  remove: IntelligenceStorageEntry[];
  keepProtected: IntelligenceStorageEntry[];
  reclaimBytes: number;
  reasons: Record<string, string>;
}

/**
 * Nettoyage intelligent et sûr : expirés, doublons, cache froid ancien.
 * Ne propose jamais de supprimer projet, droits critiques ou entrée protégée.
 */
export function planIntelligentCleanup(
  entries: IntelligenceStorageEntry[],
  rawBudgets: Partial<IntelligenceStorageBudgets> = XIAOMI_1TB_STORAGE_BUDGETS,
  now = new Date(),
): CleanupPlan {
  const dashboard = storageDashboard(entries, rawBudgets);
  const dedup = deduplicateEntries(entries);
  const remove = new Map<string, IntelligenceStorageEntry>();
  const reasons: Record<string, string> = {};
  const add = (entry: IntelligenceStorageEntry, reason: string) => {
    if (entry.protected || entry.rightsCritical || entry.kind === 'project') return;
    remove.set(entry.id, entry);
    reasons[entry.id] = reason;
  };
  for (const duplicate of dedup.duplicates) add(duplicate, 'Doublon exact par hash');
  for (const entry of dedup.unique) {
    if (entry.expiresAt && Date.parse(entry.expiresAt) <= now.getTime()) add(entry, 'Cache expiré');
  }
  for (const tier of dashboard.tiers.filter((t) => t.overBudget)) {
    const candidates = dedup.unique
      .filter((e) => e.tier === tier.tier && !remove.has(e.id))
      .sort((a, b) => Date.parse(a.lastUsedAt ?? a.updatedAt) - Date.parse(b.lastUsedAt ?? b.updatedAt));
    let overBytes = (tier.usedGb - tier.budgetGb) * 1024 ** 3;
    for (const candidate of candidates) {
      if (overBytes <= 0) break;
      if (candidate.protected || candidate.rightsCritical || candidate.kind === 'project') continue;
      add(candidate, `Quota ${tier.tier} dépassé, élément le moins récemment utilisé`);
      overBytes -= Math.max(0, candidate.bytes);
    }
  }
  return {
    remove: [...remove.values()],
    keepProtected: entries.filter((e) => e.protected || e.rightsCritical || e.kind === 'project'),
    reclaimBytes: [...remove.values()].reduce((sum, e) => sum + Math.max(0, e.bytes), 0),
    reasons,
  };
}

export interface IndexingState {
  version: 1;
  cursor: number;
  total: number;
  indexedIds: string[];
  failedIds: string[];
  updatedAt: string;
}

export function normalizeIndexingState(raw: unknown, total: number): IndexingState {
  const r = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const ids = (value: unknown) => Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === 'string').slice(0, 100000))]
    : [];
  return {
    version: 1,
    cursor: Math.max(0, Math.min(total, Math.floor(typeof r.cursor === 'number' ? r.cursor : 0))),
    total,
    indexedIds: ids(r.indexedIds),
    failedIds: ids(r.failedIds),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date(0).toISOString(),
  };
}

/** Indexation reprenable par lots bornés, compatible tranches CPU idle. */
export function nextIndexingBatch<T extends { id: string }>(
  items: T[],
  state: IndexingState,
  batchSize = 100,
): { batch: T[]; nextState: IndexingState; done: boolean } {
  const size = Math.max(1, Math.min(1000, Math.floor(batchSize)));
  const indexed = new Set(state.indexedIds);
  const remaining = items.filter((item) => !indexed.has(item.id));
  const batch = remaining.slice(0, size);
  const nextState: IndexingState = {
    ...state,
    cursor: Math.min(items.length, state.cursor + batch.length),
    total: items.length,
    indexedIds: [...indexed, ...batch.map((item) => item.id)],
    updatedAt: new Date().toISOString(),
  };
  return { batch, nextState, done: remaining.length <= batch.length };
}

export interface SelectiveSyncPlan {
  send: IntelligenceStorageEntry[];
  deferred: IntelligenceStorageEntry[];
  bytes: number;
  reason: string;
}

/** Synchro sélective PC ↔ Xiaomi : chaud d'abord, froid seulement sur demande. */
export function planSelectiveSync(
  entries: IntelligenceStorageEntry[],
  input: {
    direction: 'pc-to-xiaomi' | 'xiaomi-to-pc';
    wifi: boolean;
    charging: boolean;
    includeCold?: boolean;
    maxBytes?: number;
    targetFreeGb: number;
    reserveFreeGb: number;
  },
): SelectiveSyncPlan {
  const dedup = deduplicateEntries(entries).unique.filter((e) => !e.synced);
  const rank: Record<IntelligenceTier, number> = { hot: 0, warm: 1, cold: 2 };
  const sorted = [...dedup].sort((a, b) => rank[a.tier] - rank[b.tier] || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const send: IntelligenceStorageEntry[] = [];
  const deferred: IntelligenceStorageEntry[] = [];
  let bytes = 0;
  const maxBytes = input.maxBytes ?? Number.POSITIVE_INFINITY;
  const freeAfterReserve = Math.max(0, input.targetFreeGb - input.reserveFreeGb) * 1024 ** 3;
  for (const entry of sorted) {
    const blocked =
      (entry.tier === 'warm' && !input.wifi) ||
      (entry.tier === 'cold' && (!input.includeCold || !input.wifi || !input.charging)) ||
      bytes + entry.bytes > maxBytes ||
      bytes + entry.bytes > freeAfterReserve;
    if (blocked) deferred.push(entry);
    else {
      send.push(entry);
      bytes += Math.max(0, entry.bytes);
    }
  }
  return {
    send,
    deferred,
    bytes,
    reason: `${input.direction} : chaud prioritaire, tiède en Wi-Fi, froid ${input.includeCold ? 'sélectionné' : 'différé'}, réserve libre ${input.reserveFreeGb} Go respectée.`,
  };
}

/** SHA-256 hex via WebCrypto, pour déduplication/provenance. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compression gzip si l'environnement la fournit, sinon données inchangées. */
export async function compressBytes(bytes: Uint8Array): Promise<{ bytes: Uint8Array; compressed: boolean }> {
  const Compression = (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream;
  if (!Compression) return { bytes, compressed: false };
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new Compression('gzip'));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  return out.length < bytes.length ? { bytes: out, compressed: true } : { bytes, compressed: false };
}

export async function decompressBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const Decompression = (globalThis as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream;
  if (!Decompression) throw new Error('Décompression gzip indisponible dans cet environnement.');
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new Decompression('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Chiffrement AES-GCM des archives sensibles. La clé doit venir du coffre
 * système (Keystore Android / safeStorage desktop), jamais de CrewLink.
 */
export async function encryptBytes(bytes: Uint8Array, key: CryptoKey): Promise<{ iv: Uint8Array; cipher: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, bytes as BufferSource));
  return { iv, cipher };
}

export async function decryptBytes(cipher: Uint8Array, iv: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher as BufferSource));
}
