import { describe, expect, it } from 'vitest';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { normalizeProject } from '../src/core/project';
import { scoreProject } from '../src/agents/music/scoring';
import { presetForWorldInstrument } from '../src/agents/music/worldDeep';
import { blueprintById } from '../src/crewos/core/worldMusic';
import type { Brief } from '../src/agents/types';

const ctx = () => ({ log: () => undefined, samples: new SampleStore() });
const worldBrief = (id: string, extra: Partial<Brief> = {}): Brief => ({
  genre: 'trap', mood: '', structure: 'song', sampling: 'off',
  complexity: 0.6, energy: 0.6, seed: 11, worldBlueprintId: id, ...extra,
});

describe('arrangeur monde + WorldDeep complet (vague 3)', () => {
  it('la forme vient du blueprint : sections, arc et lift mesurés', async () => {
    const bp = blueprintById('asie-est')!;
    const p = await produceBeat(worldBrief('asie-est'), ctx());
    expect(p.sections.map((s) => s.name)).toEqual(
      expect.arrayContaining(bp.arrangement.map((s) => s.name.charAt(0).toUpperCase() + s.name.slice(1))), // inf15 capitalisation affichage
    );
    expect(p.patterns.length).toBe(bp.arrangement.length);
    expect(new Set(p.patterns.map((x) => x.id)).size).toBe(p.patterns.length);
    const card = scoreProject(p);
    const arc = card.roles.arranger.metrics.find((m) => m.id === 'arc');
    const lift = card.roles.arranger.metrics.find((m) => m.id === 'lift');
    expect(arc?.value ?? 0).toBeGreaterThan(0.25);
    expect(lift?.value ?? 0).toBeGreaterThan(0.05);
    expect(card.hardGates.every((g) => g.passed !== false)).toBe(true);
  });

  it('variation par section : les patterns ne sont pas des tuilages identiques', async () => {
    const p = await produceBeat(worldBrief('maghreb-levant'), ctx());
    const sigs = p.patterns.map((pt) => JSON.stringify(
      Object.entries(pt.notes).map(([id, ns]) => [id, ns.map((n) => [Math.round(n.step * 2), n.pitch])]),
    ));
    expect(new Set(sigs).size).toBe(sigs.length);
    // Identité du cycle : le groove se répète, variation bornée.
    const card = scoreProject(p);
    const mouvement = card.roles.arranger.metrics.find((m) => m.id === 'mouvement');
    expect(mouvement?.value ?? 1).toBeLessThanOrEqual(0.75);
  });

  it('presets par blueprint : guzheng pour asie-est (vague 4, vrai modèle), instruments persistés', async () => {
    const p = await produceBeat(worldBrief('asie-est'), ctx());
    const melody = p.tracks.find((t) => t.role === 'melody');
    expect(melody?.synth?.preset).toBe('guzheng');
    expect(p.crew?.worldDeep?.instruments?.length).toBe(4);
    const roundTrip = normalizeProject(JSON.parse(JSON.stringify(p)));
    expect(roundTrip.crew?.worldDeep?.instruments?.[0].preset).toBe('guzheng');
    expect(roundTrip.crew?.worldDeep?.sections?.length).toBeGreaterThanOrEqual(4);
    const bp = blueprintById('asie-est')!;
    expect(presetForWorldInstrument(bp.instruments[0])).toBe('guzheng');
  });

  it('palette mix complète appliquée avant mesure (master + retours + pistes)', async () => {
    const bp = blueprintById('inde')!;
    const p = await produceBeat(worldBrief('inde'), ctx());
    expect(p.master.saturation).toBeCloseTo(bp.mix.saturationDrive);
    expect(p.master.width).toBeCloseTo(Math.max(0.85, Math.min(1.3, bp.mix.width + 0.15)), 2);
    expect(p.master.eqPresence).toBeCloseTo(bp.mix.presenceDb);
    expect(p.master.eqHigh).toBeCloseTo(bp.mix.airDb);
    expect(p.fx.delayDucking).toBeCloseTo(Math.abs(bp.mix.sidechainDb) / 12, 2);
    const melody = p.tracks.find((t) => t.role === 'melody');
    expect(melody?.mixer.lowCut).toBeGreaterThanOrEqual(bp.mix.monoBelowHz - 1);
    expect(melody?.mixer.pan).toBeCloseTo(bp.instruments[0].pan, 2);
  });

  it('contre-chant réel : réponses séparées, pas la mélodie −12 homorythmique', async () => {
    const p = await produceBeat(worldBrief('celtique'), ctx());
    const melody = p.tracks.find((t) => t.role === 'melody')!;
    const counter = p.tracks.find((t) => t.role === 'counter')!;
    const melNotes = p.patterns.flatMap((pt) => pt.notes[melody.id] ?? []);
    const counterNotes = p.patterns.flatMap((pt) => pt.notes[counter.id] ?? []);
    expect(counterNotes.length).toBeGreaterThan(0);
    const melSteps = new Set(melNotes.map((n) => Math.round(n.step)));
    const sameStepShare = counterNotes.filter((n) => melSteps.has(Math.round(n.step))).length
      / counterNotes.length;
    expect(sameStepShare).toBeLessThan(0.85);
    expect(counterNotes.some((n) => n.ornament?.includes('réponse'))).toBe(true);
  });

  it('sample/chops incompatibles retirés en monde, digger non applicable', async () => {
    const p = await produceBeat(worldBrief('gamelan', { sampling: 'on' }), ctx());
    expect(p.tracks.some((t) => t.role === 'chops' || t.role === 'sample')).toBe(false);
    expect(p.crew?.dig).toBeUndefined();
    const card = scoreProject(p);
    expect(card.roles.digger.status).toBe('not-applicable');
    expect(card.hardGates.every((g) => g.passed !== false)).toBe(true);
  });
});
