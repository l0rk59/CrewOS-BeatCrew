import { describe, expect, it } from 'vitest';
import { HF_QUOTAS, hfAssetDecision, hfRouteAllowed } from './huggingFace';
describe('Hugging Face optionnel honnête', () => {
  it('quotas gratuits exacts, pas d illimité', () => {
    expect(HF_QUOTAS.zeroGpuFreeMinutesPerDay).toBe(5);
    expect(HF_QUOTAS.inferenceProvidersFreeMonthlyCreditsUsd).toBe(0);
  });
  it('licence NC bloquée en monétisé, MIT ACE-Step accepté vers 1 To', () => {
    expect(hfAssetDecision({id:'x/y',kind:'model',licence:'cc-by-nc-4.0'},{monetised:true,storageFreeBytes:1e12,consentDownload:true}).allowed).toBe(false);
    expect(hfAssetDecision({id:'ACE-Step/ACE-Step-v1-3.5B',kind:'model',licence:'mit',sizeBytes:7e9},{monetised:true,storageFreeBytes:9e11,consentDownload:true}).allowed).toBe(true);
  });
  it('sensible interdit, token brut refusé, quota épuisé fallback local', () => {
    expect(hfRouteAllowed({sensitive:true,consentCloud:true,quotaMinutesLeft:5,route:'zerogpu-space'}).allowed).toBe(false);
    expect(hfRouteAllowed({sensitive:false,consentCloud:true,quotaMinutesLeft:5,tokenRef:'hf_secret',route:'zerogpu-space'}).allowed).toBe(false);
    const q = hfRouteAllowed({sensitive:false,consentCloud:true,quotaMinutesLeft:0,route:'zerogpu-space'});
    expect(q.allowed).toBe(false); expect(q.fallback).toContain('local');
    expect(hfRouteAllowed({sensitive:false,consentCloud:true,quotaMinutesLeft:5,route:'inference-providers'}).reason).toContain('sans crédits');
  });
});
