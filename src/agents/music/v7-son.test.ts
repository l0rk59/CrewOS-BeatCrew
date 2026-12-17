// Passe sonore v7 (diagnostic mesuré vs v6, 2026-12-17) : bornes des
// corrections — registre basse monde, pistes mortes, collisions
// preset/pan, accords compés, contre-chant multi-hauteurs, scorer qui
// voit les défauts, reese ré-articulée, reverb mélodie sombre bornée.
import { describe, expect, it } from 'vitest';
import { produceBeat } from '../producer';
import { SampleStore } from '../../audio/samples';
import { scoreProject } from './scoring';
import { generateBass } from './bass';
import { chordPart } from './harmony';
import { Rng } from '../../core/random';
import type { Brief } from '../types';
import type { Project } from '../../core/types';

const brief = (over: Partial<Brief>): Brief => ({
  genre: 'trap', mood: '', structure: 'song', sampling: 'off',
  complexity: 0.6, energy: 0.6, ...over,
});
const produce = (over: Partial<Brief>) =>
  produceBeat(brief(over), { log: () => {}, samples: new SampleStore() });

function trackNotes(p: Project, role: string) {
  const t = p.tracks.find((x) => x.role === role);
  return t ? p.patterns.flatMap((pat) => pat.notes[t.id] ?? []) : [];
}

describe('v7 monde : registre, pistes mortes, collisions', () => {
  it('maqâm : basse repliée sous le ténor, aucune piste morte, contre-chant multi-hauteurs', async () => {
    const p = await produce({
      mood: 'sombre', seed: 13, bpm: 100, worldBlueprintId: 'maghreb-levant',
    });
    const bass = trackNotes(p, 'bass').map((n) => n.pitch).sort((a, b) => a - b);
    expect(bass.length).toBeGreaterThan(0);
    // v6 mesuré : 59-71, médiane 59
    expect(bass[bass.length >> 1]).toBeLessThanOrEqual(54);
    expect(Math.max(...bass)).toBeLessThanOrEqual(62);
    for (const t of p.tracks) {
      const n = p.patterns.reduce((a, pat) => a + (pat.notes[t.id]?.length ?? 0), 0);
      expect(n, `piste morte ${t.name}`).toBeGreaterThan(0);
    }
    const counter = new Set(trackNotes(p, 'counter').map((n) => n.pitch));
    expect(counter.size).toBeGreaterThan(2); // v6 : hauteur unique 69
    // accords qanun compés, plus un bloc de cycle entier
    const chords = trackNotes(p, 'chords');
    const meanLen = chords.reduce((a, n) => a + n.len, 0) / chords.length;
    expect(meanLen).toBeLessThan(10); // v6 : 12,5
  });

  it('amapiano : log drum dans son registre, pas de collision piano/pan', async () => {
    const p = await produce({
      genre: 'amapiano', seed: 7, bpm: 114, worldBlueprintId: 'amapiano',
    });
    const bass = trackNotes(p, 'bass').map((n) => n.pitch).sort((a, b) => a - b);
    expect(bass[bass.length >> 1]).toBeLessThanOrEqual(52); // v6 : 60
    const pitched = p.tracks.filter((t) =>
      ['melody', 'counter', 'chords', 'arp', 'pad'].includes(t.role) && t.synth);
    for (let i = 0; i < pitched.length; i++) {
      for (let j = i + 1; j < pitched.length; j++) {
        const samePreset = pitched[i].synth?.preset === pitched[j].synth?.preset;
        const samePan = Math.abs(pitched[i].mixer.pan - pitched[j].mixer.pan) < 0.08;
        expect(samePreset && samePan, `${pitched[i].role}/${pitched[j].role}`).toBe(false);
      }
    }
    const chords = trackNotes(p, 'chords');
    expect(chords.reduce((a, n) => a + n.len, 0) / chords.length).toBeLessThan(10); // v6 : 27,5
  });

  it('flamenco soleá : kit trap mort retiré, falseta et compás intacts', async () => {
    const p = await produce({
      mood: 'sombre', seed: 19, bpm: 52, worldBlueprintId: 'flamenco-celtique-balkan',
    });
    expect(p.tracks.length).toBeLessThanOrEqual(9); // v6 : 14 dont 7 mortes
    expect(trackNotes(p, 'melody').length).toBeGreaterThan(20);
    const palmas = p.tracks.filter((t) => t.drum?.type === 'palmas');
    expect(palmas.length).toBeGreaterThan(0);
  });
});

describe('v7 entraînement : le scorer voit les défauts mesurés', () => {
  it('métriques pistes-mortes / collisions / registre présentes et bornées', async () => {
    const p = await produce({
      genre: 'amapiano', seed: 7, bpm: 114, worldBlueprintId: 'amapiano',
    });
    const card = scoreProject(p);
    const sound = card.roles.sound.metrics;
    expect(sound.find((m) => m.id === 'pistes-mortes')?.value).toBe(0);
    expect(sound.find((m) => m.id === 'collisions')?.value).toBe(0);
    const registre = card.roles.bass.metrics.find((m) => m.id === 'registre');
    expect(registre?.value).toBeLessThanOrEqual(54);
    const sustain = card.roles.harmony.metrics.find((m) => m.id === 'sustain-accords');
    expect(sustain?.value).toBeLessThan(10);
  });

  it('reese ré-articulée par mesure (liquid)', () => {
    const { notes } = generateBass(
      { root: 2, scale: 'minor' },
      [{ tones: [2, 5, 9], name: 'i', bar: 0, bars: 2 }],
      [],
      {
        bars: 2, style: 'reese', glide: 0.25, octaveJumps: 0.15,
        low: 28, high: 43, complexity: 0.6, density: 0.1,
      },
      new Rng(7),
    );
    expect(notes.length).toBeGreaterThanOrEqual(2); // v6 : 1 tenue
    expect(notes.every((n) => n.len <= 16)).toBe(true);
  });

  it('accords sustain respirés : ré-attaque à mi-durée', () => {
    const notes = chordPart(
      [{ tones: [2, 5, 9], name: 'i', bar: 0, bars: 1 }],
      { rhythm: 'sustain', low: 53, high: 72, bars: 1 },
      new Rng(3),
    );
    const steps = [...new Set(notes.map((n) => Math.round(n.step)))].sort((a, b) => a - b);
    expect(steps).toEqual([0, 8]);
    expect(Math.max(...notes.map((n) => n.len))).toBeLessThan(9);
  });

  it('reverb mélodie sombre bornée devant (rap mélancolique)', async () => {
    const p = await produce({ mood: 'mélancolique', seed: 11, bpm: 143 });
    const mel = p.tracks.find((t) => t.role === 'melody');
    expect(mel?.mixer.reverb).toBeLessThanOrEqual(0.24); // v6 : 0,30
  });
});
