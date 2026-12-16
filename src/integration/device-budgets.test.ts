import { describe, expect, it } from 'vitest';
import { deviceBudgetProfile } from './device-budgets';
import { performanceBudgets } from '../crewos/core/integratedIntel';
import { DEFAULT_SETTINGS, normalizeSettings } from '../state/settings';

describe('budgets par appareil', () => {
  it('téléphone puissant : stockage large, candidats bornés batterie', () => {
    const p = deviceBudgetProfile({ mobile: true, ramGb: 8, cores: 8 });
    expect(p.id).toBe('xiaomi-large');
    expect(p.intelligence.deviceCapacityGb).toBe(1024);
    expect(p.maxGenerationCandidates).toBeLessThan(32);
  });

  it('PC faible : pas les tiers 1 To du Xiaomi', () => {
    const p = deviceBudgetProfile({ mobile: false, ramGb: 4, cores: 4 });
    expect(p.id).toBe('pc-faible');
    expect(p.intelligence.coldGb).toBeLessThan(384);
    expect(p.maxIndexedDocsInMemory).toBeLessThan(20000);
  });

  it('inconnu : budgets historiques, aucune régression silencieuse', () => {
    const p = deviceBudgetProfile({});
    expect(p.id).toBe('inconnu');
    expect(p.ramMbTarget).toBe(150);
    expect(performanceBudgets({}).maxGenerationCandidates).toBe(32);
    expect(performanceBudgets({ mobile: false, ramGb: 2, cores: 2 }).profile).toBe('pc-faible');
  });

  it('frenchNotes : Do Ré Mi par défaut, choix explicite respecté', () => {
    expect(DEFAULT_SETTINGS.frenchNotes).toBe(true);
    expect(normalizeSettings({}).frenchNotes).toBe(true);
    expect(normalizeSettings({ frenchNotes: false }).frenchNotes).toBe(false);
  });
});
