import { describe, expect, it } from 'vitest';
import {
  applySignature, deriveSignature, normalizeSignature, NEUTRAL_SIGNATURE,
  type SignatureProfile,
} from '../src/agents/signature';
import { emptyTaste, mergeTaste, normalizeTaste } from '../src/agents/taste';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';

function fake(): Project {
  const p = newProject('Test signature');
  p.genre = 'trap';
  p.crew = { energy: 0.6, complexity: 0.5, seed: 1, structure: 'song' };
  return p;
}

const PROFILE: SignatureProfile = {
  enabled: true, locked: false, amount: 1,
  warmth: 0.8, brightness: 0.5, space: 0.7, punch: 0.6, width: 0.5,
};

describe('point 2 : signature sonore personnelle', () => {
  it('applique des deltas bornés et dosés, idempotente, réversible', () => {
    const p = fake();
    const once = applySignature(p, PROFILE);
    expect(once.changed).toBeGreaterThan(0);
    expect(once.project.master.eqLow).toBeGreaterThan(p.master.eqLow);
    expect(once.project.master.width).toBeGreaterThan(p.master.width);
    const melodic = once.project.tracks.find((t) => t.role === 'melody');
    const melodicBefore = p.tracks.find((t) => t.role === 'melody');
    if (melodic && melodicBefore) expect(melodic.mixer.reverb).toBeGreaterThan(melodicBefore.mixer.reverb);
    // réappliquer le même profil ne double rien
    const twice = applySignature(once.project, PROFILE);
    expect(twice.project.master.eqLow).toBe(once.project.master.eqLow);
    expect(twice.project.master.width).toBe(once.project.master.width);
    // dosage moitié = deltas moitié (master)
    const half = applySignature(p, { ...PROFILE, amount: 0.5 });
    expect(half.project.master.eqLow - p.master.eqLow)
      .toBeCloseTo((once.project.master.eqLow - p.master.eqLow) / 2, 2);
    // désactiver défait tout
    const off = applySignature(once.project, { ...PROFILE, enabled: false });
    expect(off.project.master.eqLow).toBe(p.master.eqLow);
    expect(off.project.master.width).toBe(p.master.width);
    // changer de profil repart de la base, pas d'empilement
    const changedProfile = applySignature(once.project, { ...PROFILE, warmth: -0.8 });
    expect(changedProfile.project.master.eqLow).toBeLessThan(p.master.eqLow);
  });

  it('respecte les verrous manuels par piste et les compte', () => {
    const p = fake();
    const melodic = p.tracks.find((t) => t.role === 'melody') ?? p.tracks[0];
    melodic.mixer.lockedFxParams = ['reverb', 'eqHigh'];
    const before = melodic.mixer.reverb;
    const result = applySignature(p, PROFILE);
    const after = result.project.tracks.find((t) => t.id === melodic.id)!;
    expect(after.mixer.reverb).toBe(before);
    expect(result.sparedByLocks).toBeGreaterThanOrEqual(2);
  });

  it('dérivation depuis un morceau : bornée, non verrouillée', () => {
    const p = fake();
    p.master.eqLow = 3; p.master.saturation = 0.6; p.master.width = 1.5;
    const derived = deriveSignature(p);
    expect(derived.enabled).toBe(true);
    expect(derived.locked).toBe(false);
    expect(derived.warmth).toBeGreaterThan(0);
    expect(derived.width).toBeGreaterThan(0);
    for (const v of [derived.warmth, derived.brightness, derived.space, derived.punch, derived.width]) {
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });

  it('normalize hostile + verrou force activé + persistance Taste', () => {
    const hostile = normalizeSignature({ enabled: false, locked: true, amount: 99, warmth: -99, space: 'x' });
    expect(hostile?.enabled).toBe(true);
    expect(hostile?.amount).toBe(1);
    expect(hostile?.warmth).toBe(-1);
    expect(hostile?.space).toBe(0);
    const taste = normalizeTaste(JSON.parse(JSON.stringify({ ...emptyTaste(), signature: PROFILE })));
    expect(taste.signature?.warmth).toBe(0.8);
    const merged = mergeTaste(taste, { ...emptyTaste(), signature: { ...NEUTRAL_SIGNATURE, enabled: true, warmth: -1 } });
    expect(merged.signature?.warmth).toBe(0.8); // le profil local prime
  });

  it('branchée à la génération : même graine, signature chaude = master plus chaud', async () => {
    const ctx = { log: () => {}, samples: new SampleStore() };
    const brief = {
      genre: 'trap', mood: 'sombre', structure: 'loop' as const, sampling: 'off' as const,
      complexity: 0.5, energy: 0.6, seed: 4242,
    };
    const plain = await produceBeat(brief, ctx);
    const signed = await produceBeat({ ...brief, signature: PROFILE }, ctx);
    expect(signed.master.eqLow).toBeGreaterThan(plain.master.eqLow);
    expect(signed.crew?.signatureApplied?.profileHash).toBeTruthy();
  }, 60000);
});

describe('récursif point 1 → point 2', () => {
  it('le gagnant aveugle nourrit la signature, sauf verrouillée', async () => {
    const { signatureFromBlindWin } = await import('../src/agents/signature');
    const winner = fake();
    winner.master.eqLow = 3; winner.master.width = 1.5;
    const created = signatureFromBlindWin(undefined, winner);
    expect(created?.amount).toBe(0.4);
    expect(created?.warmth).toBeGreaterThan(0);
    const pulled = signatureFromBlindWin({ ...PROFILE, warmth: 0 }, winner);
    expect(pulled!.warmth).toBeGreaterThan(0);
    expect(pulled!.warmth).toBeLessThan(created!.warmth + 0.01);
    expect(signatureFromBlindWin({ ...PROFILE, locked: true }, winner)).toBeNull();
  });
});
