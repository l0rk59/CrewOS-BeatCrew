import { describe, expect, it } from 'vitest';
import { produceBeat } from '../producer';
import { SampleStore } from '../../audio/samples';
import { normalizeProject } from '../../core/project';
import { collectEvents, playLength } from '../../core/timeline';
import { projectToMidi } from '../../audio/midi';
import { explicitWorldBlueprint } from './worldDeep';
import { critiqueVeto } from './critic';
import type { Brief } from '../types';

const ctx = () => ({ log: () => undefined, samples: new SampleStore() });
const brief = (prompt: string, extra: Partial<Brief> = {}): Brief => ({
  genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off',
  complexity: 0.5, energy: 0.6, seed: 4242, prompt, ...extra,
});
const allNotes = (p: Awaited<ReturnType<typeof produceBeat>>) =>
  p.patterns.flatMap((pt) => Object.values(pt.notes).flat());

describe('musique du monde profonde propagée dans produceBeat', () => {
  it('détection explicite seulement (zéro régression trap)', () => {
    expect(explicitWorldBlueprint('trap sombre 140 bpm')).toBeNull();
    expect(explicitWorldBlueprint('maqâm bayati oud')?.id).toBe('maghreb-levant');
    expect(explicitWorldBlueprint(undefined, { worldBlueprintId: 'inde' })?.id).toBe('inde');
  });

  it('maqâm : microtons -50 cents survivent projet → normalize → timeline → MIDI bend', async () => {
    const project = await produceBeat(brief('maqâm bayati oud darbuka contemplatif'), ctx());
    expect(project.crew?.worldDeep?.blueprintId).toBe('maghreb-levant');
    expect(project.crew?.worldDeep?.scaleCents).toContain(150);
    expect(project.patterns.every((p) => p.cycle?.cycleSteps === 16)).toBe(true);
    const micro = allNotes(project).filter((n) => Math.abs(n.cents ?? 0) >= 40);
    expect(micro.length).toBeGreaterThan(0);
    expect(micro.some((n) => n.cents === -50)).toBe(true);

    const roundTrip = normalizeProject(JSON.parse(JSON.stringify(project)));
    expect(allNotes(roundTrip).some((n) => n.cents === -50)).toBe(true);
    expect(roundTrip.patterns[0].cycle?.name).toContain('maqsum');
    expect(roundTrip.crew?.worldDeep?.microtonalNotes).toBeGreaterThan(0);

    const events = collectEvents(roundTrip, { mode: 'pattern', from: 0, to: roundTrip.patterns[0].length });
    expect(events.some((e) => e.cents === -50)).toBe(true);

    const midi = projectToMidi(roundTrip, 'pattern');
    // pitch-bend -50 cents (plage ±2 demi-tons) = 8192 - 2048 = 6144 = 0x00,0x30
    let bendFound = false;
    for (let i = 0; i + 2 < midi.length; i++) {
      if ((midi[i] & 0xf0) === 0xe0 && midi[i + 1] === 0x00 && midi[i + 2] === 0x30) bendFound = true;
    }
    expect(bendFound).toBe(true);
  });

  it('raga/tala : cycle teental 16, sam accentué, bourdon présent', async () => {
    const project = await produceBeat(brief('raga du soir tala tabla sitar'), ctx());
    expect(project.crew?.worldDeep?.blueprintId).toBe('inde');
    expect(project.patterns[0].cycle?.accents).toEqual([0, 4, 8, 12]);
    const perc = project.tracks.find((t) => t.role === 'perc');
    const hits = perc ? project.patterns[0].notes[perc.id] ?? [] : [];
    expect(hits.some((n) => Math.round(n.step) % 16 === 0)).toBe(true);
    const bass = project.tracks.find((t) => t.role === 'bass');
    expect((bass ? project.patterns[0].notes[bass.id] ?? [] : []).length).toBeGreaterThan(0);
  });

  it('clave 3-2 : accents 0/6/12/20/24 sur 32 pas, basse jamais sur le temps 1', async () => {
    const project = await produceBeat(brief('salsa clave 3-2 montuno cuivres'), ctx());
    expect(project.crew?.worldDeep?.blueprintId).toBe('latin-caraibes');
    expect(project.patterns[0].cycle?.accents).toEqual([0, 6, 12, 20, 24]);
    const bass = project.tracks.find((t) => t.role === 'bass');
    const bassNotes = bass ? project.patterns.flatMap((p) => p.notes[bass.id] ?? []) : [];
    expect(bassNotes.length).toBeGreaterThan(0);
    expect(bassNotes.every((n) => Math.round(n.step) % 16 !== 0)).toBe(true);
  });

  it('compás flamenco : pattern aligné 24 pas, sections en cycles, playLength cohérent', async () => {
    const project = await produceBeat(brief('flamenco compas palmas guitare', { structure: 'song' }), ctx());
    expect(project.crew?.worldDeep?.blueprintId).toBe('flamenco-celtique-balkan');
    expect(project.patterns.every((p) => p.length % 24 === 0)).toBe(true);
    expect(project.patterns[0].cycle?.accents).toEqual([4, 10, 14, 18, 22]);
    expect(project.sections.every((s) => (s.cycles ?? 0) >= 1)).toBe(true);
    const expected = project.sections.reduce((a, s) => a + (s.cycles ?? 0) * 24, 0);
    expect(playLength(project, 'song')).toBe(expected);
  });

  it('flamenco : humanisation jamais hors pattern (pas 0 non accentué, graines éval)', async () => {
    // Régression vague 2 : le pas 0 n'est pas un accent du compás
    // (4/10/14/18/22), l'humanisation le poussait à −0,033 (4 hard gates
    // notes-valides en baseline éval). Toutes les notes livrées doivent
    // rester dans [0, longueur du pattern), sur les graines de la suite.
    for (const seed of [11, 2027, 31337]) {
      const project = await produceBeat(brief('', {
        genre: 'house', mood: '', structure: 'song', seed,
        worldBlueprintId: 'flamenco-celtique-balkan',
      }), ctx());
      expect(project.crew?.worldDeep?.blueprintId).toBe('flamenco-celtique-balkan');
      for (const pattern of project.patterns) {
        for (const notes of Object.values(pattern.notes)) {
          for (const n of notes) {
            expect(n.step, `graine ${seed}`).toBeGreaterThanOrEqual(0);
            expect(n.step, `graine ${seed}`).toBeLessThan(pattern.length);
          }
        }
      }
    }
  });

  it('flamenco soleá : cadence andalouse Am–G–F–E, palmas/cajón sur le compás, rasgueado', async () => {
    // Régression verdict d'écoute 2026-12-17 (« ça sonne n'importe
    // comment ») : accord III sur mauvaise fondamentale, palmas et
    // cajón inversés, backbeat 4/4, nappe d'accords, tempo double.
    const project = await produceBeat(brief('flamenco sombre compas palmas guitare nuit', {
      structure: 'song', seed: 19,
    }), ctx());
    expect(project.crew?.worldDeep?.blueprintId).toBe('flamenco-celtique-balkan');
    expect(project.bpm).toBe(52); // soleá : ~104 temps de compás/min
    expect(project.key.root).toBe(4); // por arriba, mi
    const tones = project.chords[project.patterns[0].id]!.map((c) =>
      [...c.tones].sort((a, b) => a - b));
    expect(tones).toEqual([[0, 4, 9], [2, 7, 11], [0, 5, 9], [4, 8, 11]]);
    const drumTypes = new Set(project.tracks.map((t) => t.drum?.type).filter(Boolean));
    expect(drumTypes.has('palmas')).toBe(true);
    expect(drumTypes.has('cajon-bass')).toBe(true);
    expect(drumTypes.has('cajon-slap')).toBe(true);
    for (const pattern of project.patterns) {
      for (const t of project.tracks) {
        for (const n of pattern.notes[t.id] ?? []) {
          const pos = ((Math.round(n.step) % 24) + 24) % 24;
          if (t.drum?.type === 'cajon-bass') expect([4, 14, 22]).toContain(pos);
          if (t.drum?.type === 'cajon-slap') expect([10, 18]).toContain(pos);
          if (t.drum?.type === 'palmas' && n.vel > 0.5) {
            expect([4, 10, 14, 18, 22]).toContain(pos);
          }
          if (t.role === 'chords') {
            expect(n.ornament).toBe('rasgueado');
            expect(n.len).toBeLessThanOrEqual(4);
            expect([4, 10, 14, 18, 22]).toContain(pos);
          }
          if (t.role === 'melody') {
            expect(n.pitch).toBeLessThanOrEqual(79);
            expect([20, 21]).not.toContain(pos);
          }
        }
      }
    }
    const ornaments = allNotes(project).map((n) => n.ornament ?? '').join(' ');
    expect(ornaments).not.toMatch(/fiddle|aksak/);
  });

  it('flamenco bulerías : palo rapide por medio, même compás', async () => {
    const project = await produceBeat(brief('flamenco bulerías fiesta palmas guitare', {
      structure: 'song', mood: 'joyeux', energy: 0.85, seed: 23,
    }), ctx());
    expect(project.bpm).toBe(105); // ~210 temps de compás/min
    expect(project.key.root).toBe(9); // por medio, la
    expect(project.patterns[0].cycle?.accents).toEqual([4, 10, 14, 18, 22]);
  });

  it('gamelan pelog : cents dans le système, gong de fin de cycle', async () => {
    const project = await produceBeat(brief('gamelan pelog cycle metallophones'), ctx());
    expect(project.crew?.worldDeep?.blueprintId).toBe('gamelan');
    const cents = new Set(allNotes(project).map((n) => n.cents ?? 0));
    expect([...cents].some((c) => Math.abs(c) >= 15)).toBe(true);
    const perc = project.tracks.find((t) => t.role === 'perc');
    const hits = perc ? project.patterns[0].notes[perc.id] ?? [] : [];
    expect(hits.some((n) => Math.round(n.step) % 16 === 15)).toBe(true);
  });

  it('brief trap sans mot-clé monde : aucun overlay, aucun cents', async () => {
    const project = await produceBeat(brief('trap sombre piano 140 bpm'), ctx());
    expect(project.crew?.worldDeep).toBeUndefined();
    expect(allNotes(project).every((n) => !n.cents)).toBe(true);
    expect(project.patterns.every((p) => !p.cycle)).toBe(true);
  });
});

describe('critique adverse : veto borné branché dans produceBeat', () => {
  it('critiqueVeto : motifs durs seulement, 1 relance max, levable par Lorenzo', () => {
    expect(critiqueVeto({ harmonie: 90, arrangement: 80, groove: 90 }).active).toBe(false);
    const veto = critiqueVeto({ harmonie: 30, arrangement: 80 }, { lockExpected: true });
    expect(veto.active).toBe(true);
    expect(veto.maxIterations).toBe(1);
    expect(veto.overridableBy).toBe('user');
    // Basse décrochée sans lock exigé (clave/tala) : pas un motif de veto.
    expect(critiqueVeto({ harmonie: 90, arrangement: 80, basse: 0 }).active).toBe(false);
    expect(critiqueVeto({ harmonie: 90, arrangement: 80, basse: 0 }, { lockExpected: true }).active).toBe(true);
  });

  it('maqâm : tonique du système = tonique du projet, harmonie mesurée élevée, pas de lock basse', async () => {
    const project = await produceBeat(brief('maqâm bayati oud darbuka contemplatif'), ctx());
    expect(project.crew?.review?.harmonie).toBeGreaterThanOrEqual(90);
    expect(project.crew?.review?.basse).toBeUndefined();
    const scale = project.crew!.worldDeep!.scaleCents;
    const pitched = project.tracks.filter((t) => ['melody', 'counter', 'bass', 'chords', 'pad', 'arp'].includes(t.role));
    const notes = pitched.flatMap((t) => project.patterns.flatMap((pt) => pt.notes[t.id] ?? []));
    const inSystem = notes.filter((n) => {
      const cents = (((n.pitch - project.key.root) * 100 + (n.cents ?? 0)) % 1200 + 1200) % 1200;
      return Math.min(...scale.map((c) => { const d = Math.abs(c - cents); return Math.min(d, 1200 - d); })) <= 40;
    });
    expect(inSystem.length / notes.length).toBeGreaterThan(0.9);
  });

  it('produceBeat : arrangement figé mesuré → veto journalisé, une seule relance, prise finale livrée', async () => {
    // Le tournoi borné corrige ce cas au stade notes, le veto ne se
    // déclenche plus sur la prise par défaut. On teste donc le mécanisme
    // veto sur la première prise (tournoi désactivé) — graine 49.
    // Recalibrage anti-cartoon (2026-12-17) : la graine 3 ne déclenche
    // plus le veto parce que l'arrangement y est désormais mesuré à
    // 85/100 (mouvement du groove dans la zone saine 20-60 %, densité
    // retenue mais vivante) : comportement adulte voulu, pas un défaut
    // à corriger. Le seuil du garde-fou (arrangement < 35) est inchangé
    // et tire toujours, ex. graine 49 : arrangement 30/100 mesuré sur la
    // première prise, veto + une relance, tournoi actif = réparé.
    const repaired = await produceBeat(
      { genre: 'boombap', mood: '', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 49, prompt: '' },
      ctx(),
    );
    expect(repaired.crew?.veto?.active).toBe(false);
    const logs: string[] = [];
    const project = await produceBeat(
      { genre: 'boombap', mood: '', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 49, prompt: '', tournament: false },
      { log: (_agent: string, _kind: string, message: string) => { logs.push(message); }, samples: new SampleStore() } as never,
    );
    expect(logs.some((l) => /Veto critique borné/.test(l))).toBe(true);
    expect(logs.filter((l) => /Relance veto/.test(l))).toHaveLength(1);
    expect(project.crew?.review).toBeDefined();
    expect(project.patterns.length).toBeGreaterThan(0);
  });
});

describe('évidence externe + verdict veto persistés dans le projet', () => {
  it('maqâm + feedback réel : feedback/QC mesurés dans crew.worldDeep, confiance relevée', async () => {
    const bare = await produceBeat(brief('maqâm bayati oud darbuka contemplatif'), ctx());
    const proven = await produceBeat(
      brief('maqâm bayati oud darbuka contemplatif', { feedback: { likes: 8, dislikes: 2 } }),
      ctx(),
    );
    const world = proven.crew!.worldDeep!;
    expect(world.externalEvidence?.feedbackScore).toBeCloseTo(9 / 12);
    // QC = review Critik mesurée sur la prise finale, pas un nombre inventé.
    const reviewValues = Object.values(proven.crew!.review!);
    expect(world.externalEvidence?.measuredQc)
      .toBeCloseTo(reviewValues.reduce((a, v) => a + v, 0) / reviewValues.length / 100);
    expect(world.externalEvidence?.referenceSimilarity).toBeUndefined();
    expect(world.evidence?.join(' ')).toMatch(/feedback utilisateur agrégé/);
    expect(world.evidence?.join(' ')).toMatch(/QC audio mesuré/);
    expect(world.evidence?.join(' ')).toMatch(/avis enregistré/);
    expect(world.scoreConfidence!).toBeGreaterThan(bare.crew!.worldDeep!.scoreConfidence!);
    // Round-trip stockage/import : évidence + sources/avoid survivent.
    const roundTrip = normalizeProject(JSON.parse(JSON.stringify(proven)));
    expect(roundTrip.crew?.worldDeep?.externalEvidence?.feedbackScore).toBeCloseTo(9 / 12);
    expect(roundTrip.crew?.worldDeep?.evidence?.length).toBeGreaterThan(0);
    expect(roundTrip.crew?.worldDeep?.sources?.length).toBeGreaterThan(0);
    expect(roundTrip.crew?.worldDeep?.avoid?.length).toBeGreaterThan(0);
  });

  it('sans feedback ni référence : pas d’évidence feedback/similarité fabriquée', async () => {
    const project = await produceBeat(brief('raga du soir tala tabla sitar'), ctx());
    const world = project.crew!.worldDeep!;
    expect(world.externalEvidence?.feedbackScore).toBeUndefined();
    expect(world.externalEvidence?.referenceSimilarity).toBeUndefined();
    expect(world.externalEvidence?.measuredQc).toBeGreaterThan(0);
  });

  it('verdict veto persisté dans crew, survit au round-trip, formes bornées à l’import', async () => {
    const project = await produceBeat(
      { genre: 'boombap', mood: '', structure: 'loop', sampling: 'off', complexity: 0.5, energy: 0.5, seed: 49, prompt: '', tournament: false },
      ctx(),
    );
    const veto = project.crew!.veto!;
    expect(veto.maxIterations).toBe(1);
    expect(veto.overridableBy).toBe('user');
    expect(veto.initialReasons?.length).toBeGreaterThan(0);
    expect(['retry-kept', 'retry-discarded', 'residual']).toContain(veto.outcome);
    expect(veto.scores).toEqual(project.crew!.review);
    const roundTrip = normalizeProject(JSON.parse(JSON.stringify(project)));
    expect(roundTrip.crew?.veto?.outcome).toBe(veto.outcome);
    expect(roundTrip.crew?.veto?.initialReasons).toEqual(veto.initialReasons);
    // Import hostile : outcome inconnu et scores hors bornes sont nettoyés.
    const tampered = JSON.parse(JSON.stringify(project)) as typeof project;
    (tampered.crew!.veto as unknown as Record<string, unknown>).outcome = 'boucle-infinie';
    tampered.crew!.veto!.scores = { harmonie: 9999 };
    const cleaned = normalizeProject(tampered);
    expect(cleaned.crew?.veto?.outcome).not.toBe('boucle-infinie' as never);
    expect(cleaned.crew?.veto?.scores.harmonie).toBe(100);
  });

  it('prise sans veto : verdict none persisté aussi', async () => {
    const project = await produceBeat(brief('maqâm bayati oud darbuka contemplatif'), ctx());
    expect(project.crew?.veto?.active).toBe(false);
    expect(project.crew?.veto?.outcome).toBe('none');
  });
});

describe('similarité référence mesurée dans produceBeat', () => {
  it('morceau de référence fourni : similarité accords calculée et persistée', async () => {
    const profile = {
      seconds: 180, gridStart: 0, bpm: 100, bpmConfidence: 0.9, gridFit: 0.9,
      swing16: 50, swing8: 50, key: { root: 9, minor: true, confidence: 0.9 },
      chords: ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'], harmonicRhythm: 1,
      energy: [-6, -3], sections: [0],
      drums: {
        kick: Array(16).fill(0), snare: Array(16).fill(0), hat: Array(16).fill(0),
        kickVel: Array(16).fill(0), snareVel: Array(16).fill(0), hatVel: Array(16).fill(0),
        patterns: [],
      },
      density: { kick: 2, snare: 2, hat: 8 },
      spectrum: { bands: [100, 1000], db: [-10, -12], tilt: -2 },
      stereo: { width: 0.4, lowWidth: 0.1 },
      loudness: { lufs: -12, truePeakDb: -1, crestDb: 8, psrDb: 7, lra: 4 },
    };
    const project = await produceBeat(
      brief('maqâm bayati oud darbuka contemplatif', {
        reference: { name: 'Référence test', profile },
      }),
      ctx(),
    );
    const world = project.crew!.worldDeep!;
    expect(world.externalEvidence?.referenceSimilarity).toBeGreaterThanOrEqual(0);
    expect(world.externalEvidence?.referenceSimilarity).toBeLessThanOrEqual(1);
    expect(world.evidence?.join(' ')).toMatch(/similarité référence mesurée/);
    expect(world.evidence?.join(' ')).toMatch(/Référence test/);
  });
});
