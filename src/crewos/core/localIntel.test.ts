import { describe, expect, it, vi } from 'vitest';
import {
  LOCAL_MODEL_CATALOG, MUSIC_BENCHMARKS, distillSuccesses, ensembleRoute,
  modelDownloadGuard, ragContext, recommendModels, scoreBenchmark, type HardwareProfile,
} from './localIntel';
import { exchangeSpotifyCode, fetchSpotifyTasteMetadata } from './spotify';
import { createInitialState } from './workspace';

const hardware: HardwareProfile = {
  ramGb: 16, cpuThreads: 12, gpu: 'WebGPU test', npu: null,
  batteryLevel: 0.8, charging: true, thermal: 'normal', platform: 'test', limits: [],
};

describe('Local Intelligence Max', () => {
  it('recommande des modèles par tâche/matériel et bloque téléchargement sans consentement', () => {
    const recs = recommendModels(hardware, 'musique');
    expect(recs.length).toBeGreaterThan(0);
    expect(recs[0]!.model.tasks).toContain('musique');
    const model = LOCAL_MODEL_CATALOG[0]!;
    expect(modelDownloadGuard(model, { explicitConsent: false, sizeDisplayed: true, licenceDisplayed: true }).ok).toBe(false);
    expect(modelDownloadGuard(model, { explicitConsent: true, sizeDisplayed: true, licenceDisplayed: true, freeStorageGb: 100 }).ok).toBe(true);
  });

  it('route ensemble selon sensibilité, batterie et qualité', () => {
    expect(ensembleRoute({ task: 'musique', sensitive: true, heavy: true, cloudConfigured: true, quality: 'max' }).cloudFallback).toBe(false);
    expect(ensembleRoute({ task: 'musique', sensitive: false, heavy: true, cloudConfigured: true, quality: 'max', batteryLevel: 0.1, charging: false }).primary).toContain('petit');
    expect(ensembleRoute({ task: 'musique', sensitive: false, heavy: true, cloudConfigured: true, quality: 'max' }).cloudFallback).toBe(true);
  });

  it('RAG, distillation et benchmark local vs cloud', () => {
    const state = createInitialState();
    expect(ragContext(state, 'pad nocturne').length).toBeGreaterThan(0);
    const distilled = distillSuccesses(state);
    expect(distilled.loraPrep.method).toContain('LoRA');
    const scores = scoreBenchmark(MUSIC_BENCHMARKS.flatMap((c) => [
      { caseId: c.id, engine: 'local' as const, quality: 90, latencyMs: 800, energy: 30, privacy: 100 },
      { caseId: c.id, engine: 'cloud gratuit' as const, quality: 92, latencyMs: 1600, energy: 60, privacy: 50 },
    ]));
    expect(scores[0]!.engine).toBe('local');
  });

  it('Spotify OAuth échange code et métadonnées en mocks, sans audio', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/api/token')) {
        return { ok: true, json: async () => ({ access_token: 'token-test', token_type: 'Bearer', expires_in: 3600 }) };
      }
      if (String(url).includes('/me/top/tracks')) {
        return { ok: true, json: async () => ({ items: [{ name: 'Titre', artists: [{ name: 'So La Lune' }], album: { name: 'Album' } }] }) };
      }
      return { ok: true, json: async () => ({ items: [] }) };
    }) as unknown as typeof fetch;
    const token = await exchangeSpotifyCode('client', 'code', 'http://localhost', 'verifier-pkce-0123456789-abcdefghijklmnopqrstuv', fetchMock);
    expect(token.access_token).toBe('token-test');
    const tracks = await fetchSpotifyTasteMetadata(token.access_token, fetchMock);
    expect(tracks[0]?.artists).toEqual(['So La Lune']);
  });
});
