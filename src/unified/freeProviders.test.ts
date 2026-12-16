import { describe, expect, it } from 'vitest';
import { FREE_PROVIDERS, routeFreeProvider } from './freeProviders';
describe('fournisseurs IA gratuits', () => {
  it('matrice complète avec quotas, production, sources datées', () => {
    expect(FREE_PROVIDERS.length).toBeGreaterThanOrEqual(15);
    for (const p of FREE_PROVIDERS) { expect(p.quota.length).toBeGreaterThan(10); expect(p.source.length).toBeGreaterThan(5); expect(p.verified).toBe('2026-12-16'); }
    const nv = FREE_PROVIDERS.find(p=>p.id==='nvidia-nim')!;
    expect(nv.production).toContain('AI Enterprise'); expect(nv.quota).toContain('40 rpm');
  });
  it('routeur budget 0, sensible local, quota épuisé sans contournement', () => {
    expect(routeFreeProvider({sensitive:true,consentCloud:true,budgetEur:0,providerId:'groq'}).allowed).toBe(false);
    expect(routeFreeProvider({sensitive:false,consentCloud:true,budgetEur:0,providerId:'groq',quotaLeft:0}).reason).toContain('aucun multi-compte');
    expect(routeFreeProvider({sensitive:false,consentCloud:true,budgetEur:0,providerId:'nvidia-nim',keyRef:'keyref://nvidia-nim'}).allowed).toBe(true);
  });
});
