// Lot A « infinité » son/entraînement (2026-12-17) : sous-genres
// étendus à tous les genres, fusion dosée sans fuite aux extrémités,
// palette timbrale de B dans la direction, tournoi et rack d'effets
// alignés sur le profil effectif. Mesures avant/après : harnais
// scripts/eval/inf-son.ts (graines identiques).

import { describe, expect, it } from 'vitest';
import { GENRE_IDS, genreById } from '../src/agents/genres';
import {
  FAMILIES, SUBGENRES, applySubgenre, familyOfGenre, subgenreById, subgenresOf,
} from '../src/agents/subgenres';
import { fuseGenreProfiles } from '../src/agents/music/fusion';
import { interpretPrompt, produceBeat } from '../src/agents/producer';
import { fxContextOf } from '../src/integration/effects-rack';
import { SampleStore } from '../src/audio/samples';
import type { Brief } from '../src/agents/types';

const brief = (over: Partial<Brief> = {}): Brief => ({
  genre: 'trap', mood: '', structure: 'loop', sampling: 'off',
  complexity: 0.55, energy: 0.6, seed: 4242, ...over,
});
const run = (b: Brief) => produceBeat(b, { log: () => {}, samples: new SampleStore() });

describe('couverture sous-genres : les 15 genres', () => {
  it('chaque genre a au moins un sous-genre, aucune retombée rap', () => {
    for (const g of GENRE_IDS) {
      const subs = SUBGENRES.filter((s) => s.genre === g);
      expect(subs.length, g).toBeGreaterThanOrEqual(1);
      expect(familyOfGenre(g), g).toBe(subs[0].family);
    }
    expect(FAMILIES.map((f) => f.id)).toContain('soul');
    expect(subgenresOf('soul').length).toBeGreaterThanOrEqual(6);
    for (const f of FAMILIES) {
      expect(subgenreById(f.defaultSubgenre)?.mood, f.id).toBe('neutre');
    }
  });

  it('chaque nouveau sous-genre a une vraie grammaire (≥2 écarts journalisés)', () => {
    for (const s of SUBGENRES) {
      const applied = applySubgenre(genreById(s.genre), s, 0.85);
      expect(applied.summary.length, s.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('prompt : lo-fi / R&B / phonk / rage / jersey nommés → leur sous-domaine', () => {
    expect(interpretPrompt('lofi pour réviser').subgenre).toBe('soul-lofi-neutre');
    expect(interpretPrompt('lo-fi mélancolique sous la pluie').subgenre).toBe('soul-lofi-pluie');
    expect(interpretPrompt('r&b nocturne').subgenre).toBe('soul-nocturne');
    expect(interpretPrompt('trap soul guitare').subgenre).toBe('soul-trap-soul');
    expect(interpretPrompt('phonk drift').subgenre).toBe('rap-phonk-drift');
    expect(interpretPrompt('memphis phonk').subgenre).toBe('rap-phonk-memphis');
    expect(interpretPrompt('rage supersaw').subgenre).toBe('rap-rage');
    expect(interpretPrompt('jersey club').subgenre).toBe('club-jersey');
    // inchangé : afro/house génériques ne forcent pas de sous-genre
    expect(interpretPrompt('afro joyeux guitare').subgenre).toBeUndefined();
    expect(interpretPrompt('house énergique').subgenre).toBeUndefined();
  });

  it('nouveaux sous-domaines propagés : lane, mood, grammaire journalisée', async () => {
    const pluie = await run(brief({ genre: 'lofi', subgenre: 'soul-lofi-pluie', subgenreIntensity: 0.85 }));
    const neutre = await run(brief({ genre: 'lofi', subgenre: 'soul-lofi-neutre', subgenreIntensity: 0.85 }));
    expect(pluie.mood).toBe('mélancolique');
    expect(pluie.crew?.vision?.lane).toBe('Lo-fi mélancolique');
    expect(neutre.mood).toBe('neutre');
    expect(neutre.crew?.vision?.lane).toBe('Lo-fi neutre');
    expect(pluie.bpm).toBeLessThan(neutre.bpm);
    expect(pluie.fx.reverbSize).toBeGreaterThan(neutre.fx.reverbSize);
    expect(pluie.crew?.subgenre?.family).toBe('soul');
  });

  it('phonk drift vs memphis même graine : tempo et reverb contrastés', async () => {
    const drift = await run(brief({ genre: 'phonk', subgenre: 'rap-phonk-drift', subgenreIntensity: 0.85 }));
    const memphis = await run(brief({ genre: 'phonk', subgenre: 'rap-phonk-memphis', subgenreIntensity: 0.85 }));
    expect(drift.crew?.vision?.lane).toBe('Drift phonk');
    expect(memphis.crew?.vision?.lane).toBe('Memphis phonk');
    expect(drift.bpm).toBeGreaterThan(memphis.bpm);
    expect(memphis.fx.reverbSize).toBeGreaterThan(drift.fx.reverbSize);
  });
});

describe('fusion dosée sans fuite', () => {
  const pairs: Array<[string, string]> = [
    ['trap', 'afrobeats'], ['house', 'reggaeton'], ['dnb', 'amapiano'],
  ];

  it('mix=0 pur A et mix=1 pur B : voix, presets, dig, moods', () => {
    for (const [aId, bId] of pairs) {
      const a = genreById(aId);
      const b = genreById(bId);
      const at0 = fuseGenreProfiles(a, b, 0);
      const at1 = fuseGenreProfiles(a, b, 1);
      const foreignPresence = (fused: typeof at0, own: typeof a) => {
        const ownKeys = new Set(own.drums.map((d) => `${d.role}:${d.type}`));
        return fused.drums
          .filter((d) => !ownKeys.has(`${d.role}:${d.type}`))
          .reduce((s, d) => s + (d.presence ?? 1), 0);
      };
      expect(foreignPresence(at0, a), `${aId}×${bId} mix0`).toBe(0);
      expect(foreignPresence(at1, b), `${aId}×${bId} mix1`).toBe(0);
      expect(new Set(at0.melody?.presets)).toEqual(new Set(a.melody?.presets));
      expect(new Set(at1.melody?.presets)).toEqual(new Set(b.melody?.presets));
      expect(new Set(at0.digStyles)).toEqual(new Set(a.digStyles));
      expect(new Set(at1.moods)).toEqual(new Set(b.moods));
      expect(at0.paletteBlend).toBeUndefined();
      expect(at0.bpm).toEqual(a.bpm);
    }
  });

  it('présence des voix signature monotone au dosage', () => {
    const trap = genreById('trap');
    const afro = genreById('afrobeats');
    const conga = (mix: number) => fuseGenreProfiles(trap, afro, mix)
      .drums.find((d) => d.type === 'conga')?.presence ?? 0;
    expect(conga(0)).toBe(0);
    expect(conga(0.25)).toBeGreaterThan(0);
    expect(conga(0.25)).toBeLessThan(conga(0.5));
    expect(conga(0.5)).toBeLessThan(conga(0.75));
    expect(conga(1)).toBeCloseTo(1);
  });

  it('rack d’effets : la reverb fusionnée suit le dosage, pas le genre pur', async () => {
    const at25 = await run(brief({ fusion: { genreB: 'afrobeats', mix: 0.25 } }));
    const at75 = await run(brief({ fusion: { genreB: 'afrobeats', mix: 0.75 } }));
    // trap 2,2 s → afrobeats 1,8 s : interpolée dans le projet livré
    expect(at25.fx.reverbSize).toBeCloseTo(2.1, 5);
    expect(at75.fx.reverbSize).toBeCloseTo(1.9, 5);
    expect(fxContextOf(at75).genre?.mix.reverbSize).toBeCloseTo(1.9, 5);
  });

  it('palette B dans la direction : à 75 % afro, le timbre peut être afro', async () => {
    const afroPresets = new Set(genreById('afrobeats').melody?.presets ?? []);
    let afroTimbre = 0;
    for (const seed of [11, 4242, 777, 2026, 99, 12345]) {
      const p = await run(brief({ seed, fusion: { genreB: 'afrobeats', mix: 0.75 } }));
      const mel = p.tracks.find((t) => t.role === 'melody')?.synth?.preset ?? '';
      const chords = p.tracks.find((t) => t.role === 'chords')?.synth?.preset ?? '';
      if (afroPresets.has(mel) || ['guitar', 'pluck', 'epiano'].includes(chords)) afroTimbre++;
    }
    // avant le lot A : 0/6 (lane trap seule) sur ces graines
    expect(afroTimbre).toBeGreaterThanOrEqual(3);
  });
});
