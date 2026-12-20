// Chantier « son adulte v4 », axe 1 : écarts mesurés v3 + coût du
// garde-fou. Parts v3 finales (README beat-anti-cartoon-2026-12-17) :
// trap corps 60-120 à 9,8 % (réf ~28), sub 47,1 % OK, 120-500
// 26,3 % ; amapiano air 1,67 % (intro hat-dominée) ; side/mid rap
// 0,084 / afro 0,082 (cible 0,04-0,08) ; garde-fou jusqu'à 8 rendus
// courts de 8 mesures à 44,1 kHz par génération.
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureTrainedData } from '../src/agents/trained-data';
import { makeDrumTrack, makeSynthTrack, newProject } from '../src/core/project';
import { Rng } from '../src/core/random';
import { genreById } from '../src/agents/genres';
import {
  autoMaster, representativePatterns, ruleMix, spectralClose,
  spectralGuardrail, spectralTargetsFor,
} from '../src/agents/music/mixing';
import { bandShares, type BandShares } from '../src/audio/dsp/analysis';
import { renderDrum } from '../src/audio/dsp/drums';
import { generateBass } from '../src/agents/music/bass';
import { tileProgression } from '../src/agents/music/harmony';
import type { Project } from '../src/core/types';

beforeAll(async () => { await ensureTrainedData(); });

const shares = (over: Partial<BandShares>): BandShares => ({
  sub: 0.5, low: 0.18, lowMid: 0.17, mid: 0.09, presence: 0.04, air: 0.008,
  sideMid: 0.06, midEnergy: 0.01, ...over,
});

const projectWith = () => {
  const p = newProject('test');
  const bass = makeSynthTrack('bass', 'piano');
  const kick = makeDrumTrack('kick');
  const hat = makeDrumTrack('hat');
  const mel = makeSynthTrack('melody', 'flute');
  const chords = makeSynthTrack('chords', 'epiano');
  for (const t of [bass, kick, hat, mel, chords]) {
    t.mixer.volume = -10;
    t.mixer.width = 0.65;
  }
  return { ...p, tracks: [kick, bass, hat, mel, chords] };
};
const byRole = (p: Project, r: string) => p.tracks.find((t) => t.role === r)!;

describe('corps 60-120 Hz trap (v4)', () => {
  it('parts v3 trap : eqLow basse/kick levés, boue coupée, sub non coupé', () => {
    const g = spectralGuardrail(projectWith(), genreById('trap'),
      shares({ sub: 0.471, low: 0.098, lowMid: 0.263, mid: 0.119, presence: 0.04, air: 0.0093, sideMid: 0.084 }));
    expect(g.moved).toBe(true);
    // le sub est dans la cible : aucun fader basse/kick reculé
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-10);
    expect(byRole(g.project, 'kick').mixer.volume).toBe(-10);
    // corps : shelf canal 110 Hz levé sur les deux sources du corps
    expect(byRole(g.project, 'bass').mixer.eqLow).toBeGreaterThan(1);
    expect(byRole(g.project, 'kick').mixer.eqLow).toBeGreaterThan(1);
    // tilt master + boue 120-500 en recul, pas en boost
    expect(g.project.master.eqLow).toBeLessThan(0);
    expect(g.project.master.eqLowMid ?? 0).toBeLessThan(0);
    expect(g.lines.join(' ')).toContain('corps 60-120');
  });

  it('cibles corps par genre : trap 16-32, afro/amapiano déjà sains, blueprint doux', () => {
    expect(spectralTargetsFor('trap').body).toEqual([0.16, 0.32]);
    expect(spectralTargetsFor('afrobeats').body[0]).toBeLessThanOrEqual(0.14);
    expect(spectralTargetsFor('trap', true).body[0]).toBeLessThanOrEqual(0.03);
    // Flamenco acoustique : aucun plancher de sub synthétique.
    const flam = spectralTargetsFor('trap', 'flamenco-celtique-balkan');
    expect(flam.sub[0]).toBe(0);
    expect(flam.body[1]).toBeGreaterThanOrEqual(0.6);
  });

  it('knock kick recentré : corps mesuré en boucle, hard et analog', () => {
    const sr = 44100;
    const loopShares = (model: 'hard' | 'analog' | 'digital') => {
      const buf = renderDrum(
        { type: 'kick', tune: 0, decay: 0.65, tone: 0.5, punch: 0.6, drive: 0.2, noise: 0.3, seed: 3, model }, sr);
      const L = new Float32Array(sr * 2);
      for (let hit = 0; hit < 4; hit++) {
        const off = Math.floor((0.25 + hit * 0.42) * sr);
        for (let i = 0; i < buf.length && off + i < L.length; i++) L[off + i] += buf[i];
      }
      return bandShares({ sampleRate: sr, channels: [L, L] });
    };
    // avant v4 : hard corps 3,4 % / sub 91,4 % ; analog 14,3 / 83,7
    const hard = loopShares('hard');
    expect(hard.low).toBeGreaterThan(0.08);
    expect(hard.sub).toBeLessThan(0.9);
    const analog = loopShares('analog');
    expect(analog.low).toBeGreaterThan(0.15);
    expect(analog.sub).toBeLessThan(0.84);
    expect(loopShares('digital').low).toBeGreaterThan(0.08);
  });

  it('808 : plus de quintes hors temps forts (fondamentale dans le corps)', () => {
    const chords = tileProgression([{ tones: [9, 0, 4], name: 'Am', bar: 0, bars: 8 }], 8);
    const kick = Array.from({ length: 32 }, (_, i) => ({ step: i * 4, len: 1, pitch: 60, vel: 1 }));
    let total = 0;
    let fifth = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const b = generateBass({ root: 9, scale: 'minor' }, chords, kick, {
        bars: 8, style: '808', glide: 0, octaveJumps: 0.3, low: 28, high: 43,
        complexity: 0.5, density: 0.5,
      }, new Rng(seed));
      for (const n of b.notes) {
        total++;
        if (n.pitch === 40) fifth++; // quinte de la fondamentale 33 (55 → 82,4 Hz)
      }
    }
    expect(fifth / total).toBeGreaterThan(0.11); // mesuré 0,132
  });
});

describe('déclencheurs du garde-fou recalés (v4)', () => {
  it('afro v3 (sub 35,3 % dans la cible, air 0,61 %) : seule la largeur bouge', () => {
    const g = spectralGuardrail(projectWith(), genreById('afrobeats'),
      shares({ sub: 0.353, low: 0.243, lowMid: 0.247, mid: 0.066, presence: 0.085, air: 0.0061, sideMid: 0.082 }));
    expect(g.moved).toBe(true);
    // avant v4 : basse/kick reculés et eqLowMid master boosté
    // malgré un sub dans la cible 25-40
    expect(byRole(g.project, 'bass').mixer.volume).toBe(-10);
    expect(byRole(g.project, 'kick').mixer.volume).toBe(-10);
    expect(g.project.master.eqLow).toBe(0);
    // air afro préservé : hats intacts
    expect(byRole(g.project, 'hat').mixer.eqHigh).toBe(0);
    expect(byRole(g.project, 'hat').mixer.volume).toBe(-10);
    // largeur : master resserré et widths des rôles larges reculés
    expect(g.project.master.width).toBeLessThan(1);
    expect(byRole(g.project, 'chords').mixer.width).toBeLessThan(0.65);
    expect(byRole(g.project, 'chords').mixer.width).toBeGreaterThanOrEqual(0.25);
  });

  it('amapiano dans les cibles (largeur 0,040 au plancher) : rien ne bouge', () => {
    const g = spectralGuardrail(projectWith(), genreById('amapiano'),
      shares({ sub: 0.37, low: 0.195, lowMid: 0.158, mid: 0.214, presence: 0.047, air: 0.01, sideMid: 0.04 }));
    // avant v4 : side/mid <0,05 « élargissait » en remontant
    // mélodie/accords de +1 dB malgré une largeur dans la cible
    expect(g.moved).toBe(false);
  });

  it('largeur master : le plancher ×0,85 ne bloque plus la 2e passe', () => {
    const p = projectWith();
    p.master = { ...p.master, width: 0.85 };
    const g = spectralGuardrail(p, genreById('trap'),
      shares({ sub: 0.5, low: 0.2, air: 0.008, sideMid: 0.084 }));
    expect(g.project.master.width).toBeLessThan(0.85);
    expect(g.project.master.width).toBeGreaterThanOrEqual(0.7);
  });

  it('ruleMix : widths préventifs trap/afro, amapiano intact', () => {
    const p = newProject('test');
    const chords = makeSynthTrack('chords', 'epiano');
    const proj = { ...p, tracks: [chords] };
    const trap = ruleMix(proj, genreById('trap')).tracks[0]!;
    const afro = ruleMix(proj, genreById('afrobeats')).tracks[0]!;
    const ama = ruleMix(proj, genreById('amapiano')).tracks[0]!;
    expect(trap.mixer.width).toBeCloseTo(0.52); // 0,65 × 0,8
    expect(afro.mixer.width).toBeCloseTo(0.52);
    expect(ama.mixer.width).toBeCloseTo(0.65);
    // pans inchangés : l'image garde son dessin
    expect(Math.abs(afro.mixer.pan)).toBeCloseTo(0.3);
  });
});

describe('air d’intro amapiano différencié (v4)', () => {
  const amaShares = shares({
    sub: 0.37, low: 0.195, lowMid: 0.158, mid: 0.214, presence: 0.047, air: 0.0167, sideMid: 0.04,
  });

  it('intro hat-dominée : hats corrigés en plus, master et mélodie épargnés', () => {
    const base = spectralGuardrail(projectWith(), genreById('amapiano'), amaShares);
    const withIntro = spectralGuardrail(projectWith(), genreById('amapiano'), amaShares, { sparseAir: 0.03 });
    expect(byRole(withIntro.project, 'hat').mixer.eqHigh)
      .toBeLessThan(byRole(base.project, 'hat').mixer.eqHigh);
    expect(byRole(withIntro.project, 'hat').mixer.highCut).toBeLessThanOrEqual(10000);
    // correction différenciée : ni eqHigh master ni mélodie en plus
    expect(withIntro.project.master.eqHigh).toBe(base.project.master.eqHigh);
    expect(byRole(withIntro.project, 'melody').mixer.eqHigh)
      .toBe(byRole(base.project, 'melody').mixer.eqHigh);
    expect(withIntro.lines.join(' ')).toContain('intro amapiano');
  });

  it('afro jamais concerné par la correction d’intro (air 0,61 % préservé)', () => {
    const g = spectralGuardrail(projectWith(), genreById('afrobeats'),
      shares({ sub: 0.353, low: 0.243, air: 0.0061, sideMid: 0.06 }), { sparseAir: 0.03 });
    expect(byRole(g.project, 'hat').mixer.eqHigh).toBe(0);
  });

  it('representativePatterns : intro toujours représentée, doublons fusionnés', () => {
    const p = newProject('test');
    const kickId = p.tracks[0]!.id;
    const pat = (id: string, part: string, pitch: number) => ({
      id, name: id, length: 64, part,
      notes: { [kickId]: [{ step: 0, len: 1, pitch, vel: 1 }] },
    });
    const proj = {
      ...p,
      patterns: [
        pat('hook', 'hook', 60), pat('verse', 'verse', 62), pat('verse2', 'verse', 62),
        pat('drop', 'drop', 64), pat('bridge', 'bridge', 65), pat('intro', 'intro', 66),
      ],
      sections: [
        { id: 's1', name: 'hook', patternId: 'hook', bars: 16, muted: [], fx: {} },
        { id: 's2', name: 'verse', patternId: 'verse', bars: 8, muted: [], fx: {} },
        { id: 's3', name: 'verse2', patternId: 'verse2', bars: 8, muted: [], fx: {} },
        { id: 's4', name: 'drop', patternId: 'drop', bars: 12, muted: [], fx: {} },
        { id: 's5', name: 'bridge', patternId: 'bridge', bars: 10, muted: [], fx: {} },
        { id: 's6', name: 'intro', patternId: 'intro', bars: 4, muted: [], fx: {} },
      ],
    } as unknown as Project;
    const reps = representativePatterns(proj);
    expect(reps.length).toBeLessThanOrEqual(6); // v16 : ≤6 (outro/pont mesurés, boue boom bap app)
    expect(reps.some((r) => r.sparse)).toBe(true);
    // verse + verse2 identiques : un seul rendu, mesures additionnées
    const verseRep = reps.find((r) => r.id === 'verse' || r.id === 'verse2');
    if (verseRep) expect(verseRep.bars).toBe(16);
    expect(reps.filter((r) => r.id === 'verse' || r.id === 'verse2').length).toBeLessThanOrEqual(1);
  });
});

describe('coût du garde-fou (v4)', () => {
  it('spectralClose : petits écarts oui, trap avant garde-fou non', () => {
    const trap = spectralTargetsFor('trap');
    expect(spectralClose(shares({ sub: 0.58, low: 0.17, air: 0.008, sideMid: 0.06 }), trap)).toBe(true);
    expect(spectralClose(shares({ sub: 0.684, low: 0.104, air: 0.036, sideMid: 0.02 }), trap)).toBe(false);
    // trap v3 final : sub/air proches mais corps à 9,8 % pour 16
    // visés — la 2e passe reste utile (eqLow cumulatif), pas sautée
    expect(spectralClose(shares({ sub: 0.471, low: 0.098, air: 0.0093, sideMid: 0.084 }), trap)).toBe(false);
  });

  /** Audio synthétique aux parts demandées (sinus par bande). */
  const fakeAudio = (sr: number, s: BandShares) => {
    const bands: Array<[number, number]> = [
      [49, s.sub], [90, s.low], [250, s.lowMid], [1000, s.mid], [4000, s.presence], [8000, s.air],
    ];
    const n = sr * 2;
    const L = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let x = 0;
      for (const [f, share] of bands) x += Math.sqrt(Math.max(share, 0)) * Math.sin((2 * Math.PI * f * i) / sr);
      L[i] = x * 0.3;
    }
    const d = (2 * Math.sqrt(s.sideMid)) / (1 + Math.sqrt(s.sideMid));
    const R = L.map((x) => x * (1 - d));
    return { sampleRate: sr, channels: [L, R] };
  };

  const countingMaster = async (s: BandShares) => {
    const p = newProject('test');
    const kickId = p.tracks[0]!.id;
    const pat = (id: string, pitch: number) => ({
      id, name: id, length: 128, part: 'hook' as const,
      notes: { [kickId]: [{ step: 0, len: 1, pitch, vel: 1 }] },
    });
    const proj = {
      ...p,
      patterns: [pat('a', 60), pat('b', 62), pat('c', 64)],
      sections: ['a', 'b', 'c'].map((id, i) => ({
        id: `s${i}`, name: id, patternId: id, bars: 8, muted: [], fx: {},
      })),
    } as unknown as Project;
    const guardrailRenders: Array<{ fromStep?: number; toStep?: number }> = [];
    const ctx = {
      log: () => {},
      samples: {} as never,
      render: async (_proj: Project, opts: { sampleRate?: number; fromStep?: number; toStep?: number }) => {
        if (opts.sampleRate === 44100) guardrailRenders.push(opts);
        return fakeAudio(opts.sampleRate ?? 44100, s);
      },
    };
    await autoMaster(proj, genreById('trap'), ctx as never);
    return guardrailRenders;
  };

  it('petit écart : 1 passe pré + mesure post-drive, fenêtres bornées (v16)', async () => {
    const renders = await countingMaster(
      shares({ sub: 0.58, low: 0.17, lowMid: 0.13, mid: 0.07, presence: 0.04, air: 0.008, sideMid: 0.06 }));
    // v16 : 3 reps x 2 fenêtres (début+fin, patterns 128 pas) en
    // pré-drive + même mesure au master final (post-drive/TP)
    expect(renders.length).toBe(15); // v23 : +1 rendu vérification LUFS morceau 44,1 kHz ; v17 : reps ≤4, livraison arrangements distincts, TP sans mesure reps dédiée (27 en inf12)
    // v23 : exactement 1 rendu morceau complet (vérification LUFS
    // 44,1 kHz, coût dit), toutes les autres fenêtres bornées 128.
    const full = renders.filter((r) => (r.toStep ?? 64) - (r.fromStep ?? 0) > 128);
    expect(full.length).toBe(1);
  });

  it('gros écart : jusqu’à 4 passes (écart app/preuves), rendus toujours bornés à 4 mesures', async () => {
    const renders = await countingMaster(
      shares({ sub: 0.72, low: 0.08, lowMid: 0.1, mid: 0.05, presence: 0.03, air: 0.02, sideMid: 0.02 }));
    expect(renders.length).toBe(33); // v23 : +1 rendu vérification LUFS ; v18 : 3e passe post-drive en écart sévère persistant (29 en v17, 45 en inf12), toujours borné
    // v23 : exactement 1 rendu morceau complet (vérification LUFS
    // 44,1 kHz, coût dit), toutes les autres fenêtres bornées 128.
    const full = renders.filter((r) => (r.toStep ?? 64) - (r.fromStep ?? 0) > 128);
    expect(full.length).toBe(1);
  }, 120_000); // v16 it3 : 50 rendus fenêtres, CPU partagé
});
