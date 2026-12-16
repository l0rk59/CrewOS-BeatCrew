import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STORAGE_BUDGET, cleanupSuggestions, compressionPlan, contentHash,
  dedupePlan, nextIndexBatch, parseCheckpoint, selectiveSyncPlan,
  serializeCheckpoint, storageDashboard, validateStorageBudget,
} from './storageIntel';
import { createInitialState } from './workspace';

describe('stockage intelligence 1 To', () => {
  it('budgets par niveaux avec garde libre de sécurité', () => {
    const validation = validateStorageBudget(DEFAULT_STORAGE_BUDGET);
    expect(validation.ok).toBe(true);
    expect(DEFAULT_STORAGE_BUDGET.totalGb).toBe(1000);
    expect(DEFAULT_STORAGE_BUDGET.safetyFreeGb).toBeGreaterThanOrEqual(100);
    expect(validateStorageBudget({ ...DEFAULT_STORAGE_BUDGET, coldGb: 950 }).ok).toBe(false);
    const dashboard = storageDashboard(createInitialState(), DEFAULT_STORAGE_BUDGET, 80);
    expect(dashboard.safetyAlert).toContain('menacée');
    expect(dashboard.tiers.map((t) => t.tier)).toEqual(['chaud', 'tiède', 'froid']);
  });

  it('déduplication par hash, compression et nettoyage sans suppression auto', () => {
    const hash = contentHash('même contenu');
    const plan = dedupePlan([
      { id: 'a', name: 'kick.wav', sizeBytes: 1000, hash, tier: 'froid', updatedAt: 2 },
      { id: 'b', name: 'kick-copy.wav', sizeBytes: 1000, hash, tier: 'froid', updatedAt: 1 },
    ]);
    expect(plan.reclaimableBytes).toBe(1000);
    expect(plan.policy).toContain('ne jamais supprimer automatiquement');
    expect(compressionPlan([{ id: 'm', name: 'pattern.mid', sizeBytes: 1000, tier: 'tiède', updatedAt: 1 }])[0]!.savedBytes).toBeGreaterThan(0);
    expect(cleanupSuggestions(createInitialState()).suggestions.length).toBeGreaterThan(0);
  });

  it('reprise indexation par checkpoint et synchro sélective', () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ id: `doc-${i}` }));
    const first = nextIndexBatch(items, { cursor: 0, total: 5, indexedIds: [], updatedAt: 0 }, 2);
    expect(first.batch).toHaveLength(2);
    const restored = parseCheckpoint(serializeCheckpoint(first.checkpoint));
    expect(restored?.cursor).toBe(2);
    const second = nextIndexBatch(items, restored!, 10);
    expect(second.done).toBe(true);
    const sync = selectiveSyncPlan(createInitialState(), { wifi: true, charging: false, includeCold: true });
    expect(sync.tiers).not.toContain('froid');
    const coldSync = selectiveSyncPlan(createInitialState(), { wifi: true, charging: true, includeCold: true });
    expect(coldSync.tiers).toContain('froid');
  });
});
