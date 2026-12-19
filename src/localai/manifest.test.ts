import { describe, expect, it } from 'vitest';
import {
  LOCAL_MODELS, NATIVE_LLM_MODEL, localModelTierBlockReason,
  orderedLocalCandidates, type LocalAiCaps,
} from './manifest';
import { planAutoDownloads } from '../packs/auto';

const selectedLocalTier = (task: 'feature-extraction' | 'text-generation', c: LocalAiCaps) =>
  orderedLocalCandidates(task, c, new Set(LOCAL_MODELS.map((m) => m.id)))[0] ?? null;
const caps = (over: Partial<LocalAiCaps> = {}): LocalAiCaps => ({
  webGpu: true, shaderF16: true, wasm: true, opfs: true,
  storageQuota: 500_000_000,
  hardwareConcurrency: 8, deviceMemoryGb: 8, ...over,
});

describe('manifest paliers modèles locaux', () => {
  it('tailles totales = somme des fichiers, URLs épinglées, licences libres', () => {
    for (const model of LOCAL_MODELS) {
      expect(model.files.reduce((sum, f) => sum + f.sizeBytes, 0)).toBe(model.totalBytes);
      expect(model.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(['MIT', 'Apache-2.0']).toContain(model.licence);
      for (const f of model.files) {
        expect(f.url).toBe(`https://huggingface.co/${model.repoId}/resolve/${model.revision}/${f.path}`);
        if (f.sha256) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
    expect(NATIVE_LLM_MODEL.sizeBytes).toBe(3_032_091_584);
  });

  it('un palier par tâche et par niveau, base toujours présente (repli)', () => {
    for (const task of ['feature-extraction', 'text-generation'] as const) {
      const tiers = LOCAL_MODELS.filter((m) => m.task === task).map((m) => m.tier).sort();
      expect(tiers).toEqual([0, 1, 2]);
    }
  });

  it('appareil costaud : paliers max sélectionnés, quota estimé minuscule jamais bloquant', () => {
    // Quota OPFS estimé à 500 Mo sur un téléphone de 1 To : ignoré.
    expect(selectedLocalTier('text-generation', caps())?.id).toBe('qwen35-4b');
    expect(selectedLocalTier('feature-extraction', caps())?.id).toBe('e5-large');
    expect(selectedLocalTier('text-generation', caps({ storageQuota: 1 }))?.id).toBe('qwen35-4b');
  });

  it('RAM exposée faible ou inconnue : pas de palier max, repli plus/base', () => {
    expect(selectedLocalTier('text-generation', caps({ deviceMemoryGb: 4 }))?.id).toBe('qwen25-15b');
    expect(selectedLocalTier('text-generation', caps({ deviceMemoryGb: null }))?.id).toBe('qwen25-15b');
    expect(selectedLocalTier('text-generation', caps({ deviceMemoryGb: 2 }))?.id).toBe('qwen25-05b');
    expect(selectedLocalTier('feature-extraction', caps({ deviceMemoryGb: null }))?.id).toBe('e5-base');
    expect(selectedLocalTier('feature-extraction', caps({ hardwareConcurrency: 2 }))?.id).toBe('e5-small');
  });

  it('sans WebGPU/shader-f16 : aucun LLM, embeddings WASM quand même', () => {
    expect(selectedLocalTier('text-generation', caps({ webGpu: false }))).toBeNull();
    expect(selectedLocalTier('text-generation', caps({ shaderF16: false }))).toBeNull();
    expect(selectedLocalTier('feature-extraction', caps({ webGpu: false }))?.id).toBe('e5-large');
  });

  it('raison de blocage de palier dite en français, quota absent de la décision', () => {
    const max = LOCAL_MODELS.find((m) => m.id === 'qwen35-4b')!;
    expect(localModelTierBlockReason(max, caps({ deviceMemoryGb: 4 }))).toContain('RAM exposée 4 Go');
    expect(localModelTierBlockReason(max, caps({ deviceMemoryGb: null }))).toContain('RAM non exposée');
    expect(localModelTierBlockReason(max, caps())).toBeNull();
  });

  it('candidats ordonnés max → base, palier en pause écarté, base jamais écartée', () => {
    const ready = new Set(LOCAL_MODELS.map((m) => m.id));
    expect(orderedLocalCandidates('text-generation', caps(), ready).map((m) => m.id))
      .toEqual(['qwen35-4b', 'qwen25-15b', 'qwen25-05b']);
    expect(orderedLocalCandidates('text-generation', caps(), ready, new Set(['qwen35-4b'])).map((m) => m.id))
      .toEqual(['qwen25-15b', 'qwen25-05b']);
    expect(orderedLocalCandidates('feature-extraction', caps(), ready, new Set(['e5-large', 'e5-base', 'e5-small'])).map((m) => m.id))
      .toEqual(['e5-small']);
    // Palier supérieur pas encore téléchargé : le prêt inférieur sert.
    expect(orderedLocalCandidates('text-generation', caps(), new Set(['qwen25-05b'])).map((m) => m.id))
      .toEqual(['qwen25-05b']);
  });

  it('plan auto : bases avant paliers supérieurs, déjà prêts retirés', () => {
    const plan = planAutoDownloads({
      tier: 'complet',
      installedPackIds: new Set(['musescore-general-sf3', 'greg-sullivan-epianos', 'jlearman-steeldrum', 'vcsl-lames', 'freepats-spanish-nylon', 'vcsl-lames2', 'salamander-grand-piano',
        'vcsl', 'big-rusty-drums', 'karoryfer-shinyguitar',
        'karoryfer-swirly-drums', 'karoryfer-frankensnare', 'karoryfer-meatbass',
        'karoryfer-growlybass', 'karoryfer-black-and-blue-basses',
        'karoryfer-bigcat-cello', 'karoryfer-weresax', 'karoryfer-emilyguitar',
        'karoryfer-bear-sax', 'karoryfer-sneakybass', 'dsmolken-double-bass',
        'karoryfer-war-tuba', 'virtuosity-drums']),
      readyModelIds: new Set(),
      qwenRunnable: true,
      e5Runnable: true,
      extraModels: ['e5-large', 'qwen35-4b', 'qwen35-4b-gguf'],
    });
    // inst7 : piano droit KW + accordéon HN (Essentiel) avant les modèles
    expect(plan.map((i) => i.id)).toEqual(
      ['freepats-button-accordion-hn', 'freepats-upright-piano-kw', 'vcsl-harpe-clavecin',
        'e5-small', 'qwen25-05b', 'e5-large', 'qwen35-4b', 'qwen35-4b-gguf']);
    const done = planAutoDownloads({
      tier: 'complet', installedPackIds: new Set(), qwenRunnable: true, e5Runnable: true,
      readyModelIds: new Set(['e5-small', 'qwen25-05b', 'e5-large']),
      extraModels: ['e5-large'],
    });
    expect(done.some((i) => i.id === 'e5-large')).toBe(false);
  });
});
