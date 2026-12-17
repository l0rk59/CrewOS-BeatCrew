// Points 1-4 (2026-12-17) : album automatique, fusion au curseur,
// téléphone-instrument, fredonné/tapé. Tests sur le vrai pipeline
// (produceBeat) et les logiques pures ; capteurs/micro réels = Xiaomi.
import { describe, expect, it } from 'vitest';
import { planAlbum } from '../agents/album';
import { genreById } from '../agents/genres';
import { applyFusionDosage, fuseGenreProfiles } from '../agents/music/fusion';
import { interpretPrompt, produceBeat } from '../agents/producer';
import type { Brief } from '../agents/types';
import { applyHumToProject, applyTapToProject, estimateTapBpm, humToMelody, tapsToBeat } from '../audio/hum-tap';
import { SampleStore } from '../audio/samples';
import { ShakeDetector, tiltPitch, tiltToParams } from '../audio/sensors';
import { normalizeProject } from '../core/project';
import type { AudioData } from '../core/types';

const ctx = () => ({ log: () => undefined, samples: new SampleStore() });
const brief = (extra: Partial<Brief> = {}): Brief => ({
  genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off',
  complexity: 0.5, energy: 0.6, seed: 777, ...extra,
});

describe('point 2 — fusion de genres au curseur', () => {
  it('profil genre×genre : dosage réel (tempo, patterns, présence)', () => {
    const trap = genreById('trap');
    const afro = genreById('afrobeats');
    const at20 = fuseGenreProfiles(trap, afro, 0.2);
    const at80 = fuseGenreProfiles(trap, afro, 0.8);
    expect(at20.bpm[0]).toBeGreaterThan(at80.bpm[0]); // trap rapide → afro plus lent
    const conga = (p: typeof at20) => p.drums.find((d) => d.type === 'conga');
    expect(conga(at80)!.presence!).toBeGreaterThan(conga(at20)!.presence!);
    const kickPool = (p: typeof at20) => p.drums.find((d) => d.role === 'kick')!.patterns;
    expect(kickPool(at20)).toHaveLength(8);
    expect(at20.name).toContain('×');
    expect(at20.id).toBe('trap'); // lanes/goût du genre de base préservés
  });

  it('produceBeat genre×genre : projet fusionné, métadonnées persistées', async () => {
    const p = await produceBeat(brief({ fusion: { genreB: 'afrobeats', mix: 0.6 } }), ctx());
    expect(p.crew?.fusion).toMatchObject({ genreA: 'trap', genreB: 'afrobeats', mix: 0.6 });
    expect(normalizeProject(p).crew?.fusion?.genreB).toBe('afrobeats');
    expect(p.patterns.flatMap((pt) => Object.values(pt.notes).flat()).length).toBeGreaterThan(20);
  });

  it('prompt « flamenco × trap » et « raga + drill » lus comme fusions', () => {
    const f = interpretPrompt('flamenco × trap sombre');
    expect(f.fusion?.worldBlueprintId).toBe('flamenco-celtique-balkan');
    expect(f.genre).toBe('trap');
    const r = interpretPrompt('drill + raga 70%');
    expect(r.fusion?.worldBlueprintId).toBe('inde');
    expect(r.fusion?.mix).toBeCloseTo(0.7);
    expect(interpretPrompt('trap sombre 140 bpm').fusion).toBeUndefined();
  });

  it('monde×genre : dosage 50 % réinjecte le kit trap sous le compás, 100 % = monde pur', async () => {
    const pure = await produceBeat(brief({
      prompt: 'flamenco compas palmas guitare', structure: 'song',
      fusion: { worldBlueprintId: 'flamenco-celtique-balkan', mix: 1 },
    }), ctx());
    const half = await produceBeat(brief({
      prompt: 'flamenco compas palmas guitare', structure: 'song',
      fusion: { worldBlueprintId: 'flamenco-celtique-balkan', mix: 0.5 },
    }), ctx());
    expect(pure.crew?.fusion?.injectedNotes).toBe(0);
    expect(half.crew?.fusion?.injectedNotes).toBeGreaterThan(10);
    expect(half.crew?.worldDeep?.blueprintId).toBe('flamenco-celtique-balkan');
    const fusionNotes = half.patterns.flatMap((pt) => Object.values(pt.notes).flat())
      .filter((n) => n.ornament === 'fusion Trap');
    expect(fusionNotes.length).toBe(half.crew?.fusion?.injectedNotes);
    // tempo dosé entre trap (~145) et palo : la fusion est plus rapide que le pur
    expect(half.bpm).toBeGreaterThan(pure.bpm);
  });

  it('applyFusionDosage déterministe (même graine = même dosage)', async () => {
    const world = await produceBeat(brief({ prompt: 'raga du soir tala tabla sitar' }), ctx());
    const a = applyFusionDosage(world, world, 0.5, 'seed-x', { genreName: 'Drill', worldName: 'Raga' });
    const b = applyFusionDosage(world, world, 0.5, 'seed-x', { genreName: 'Drill', worldName: 'Raga' });
    expect(a.report.injectedNotes).toBe(b.report.injectedNotes);
  });
});

describe('point 1 — album complet automatique (plan)', () => {
  it('8 à 12 titres, arc, interludes, cohérence tonale/tempo', () => {
    for (const count of [8, 10, 12]) {
      const plan = planAlbum({ genre: 'trap', mood: 'sombre', trackCount: count, seed: 42 });
      expect(plan.tracks).toHaveLength(count);
      expect(plan.tracks[0]!.role).toBe('ouverture');
      expect(plan.tracks[count - 1]!.role).toBe('clôture');
      const interludes = plan.tracks.filter((t) => t.interlude);
      expect(interludes.length).toBeGreaterThanOrEqual(1);
      expect(interludes.every((t) => t.brief.structure === 'loop')).toBe(true);
      const peaks = plan.tracks.filter((t) => t.role.includes('sommet'));
      expect(peaks.length).toBeGreaterThanOrEqual(1);
      expect(Math.max(...peaks.map((t) => t.arcEnergy)))
        .toBeGreaterThan(Math.max(...interludes.map((t) => t.arcEnergy)));
      // cohérence : même genre, tonique commune ± déplacements relatifs,
      // tempo de base commun ± arc, titres uniques numérotés
      expect(new Set(plan.tracks.map((t) => t.brief.genre))).toEqual(new Set(['trap']));
      expect(new Set(plan.tracks.map((t) => t.brief.name)).size).toBe(count);
      for (const t of plan.tracks) {
        expect(Math.abs((t.brief.bpm ?? 0) - plan.baseBpm)).toBeLessThanOrEqual(8);
        expect(t.brief.key?.scale).toBe(plan.scale);
      }
    }
  });

  it('les briefs du plan produisent de vrais titres (ouverture + interlude)', async () => {
    const plan = planAlbum({ genre: 'trap', mood: 'sombre', trackCount: 8, seed: 1234 });
    const opening = await produceBeat({ ...plan.tracks[0]!.brief, sampling: 'off' }, ctx());
    expect(opening.name).toBe(plan.tracks[0]!.brief.name);
    expect(opening.sections.length).toBeGreaterThan(1);
    const interludePlan = plan.tracks.find((t) => t.interlude)!;
    const interlude = await produceBeat({ ...interludePlan.brief, sampling: 'off' }, ctx());
    expect(interlude.crew?.structure).toBe('loop');
    expect(interlude.name).toContain('Interlude');
  });

  it('déterministe par graine, fusion propagée à chaque titre', () => {
    const opts = { genre: 'drill', mood: 'sombre', seed: 9, fusion: { worldBlueprintId: 'inde', mix: 0.6 } };
    const a = planAlbum(opts);
    const b = planAlbum(opts);
    expect(a.title).toBe(b.title);
    expect(a.arcSummary).toBe(b.arcSummary);
    expect(a.tracks.every((t) => t.brief.fusion?.worldBlueprintId === 'inde')).toBe(true);
    expect(a.tracks.length).toBeGreaterThanOrEqual(8);
    expect(a.tracks.length).toBeLessThanOrEqual(12);
  });
});

describe('point 3 — téléphone comme instrument (logique pure)', () => {
  it('secousse franche détectée, marche et repos ignorés, anti-rebond', () => {
    const d = new ShakeDetector();
    const frame = (t: number, mag: number) => ({ t, ax: 0, ay: 0, az: mag, beta: 45, gamma: 0 });
    expect(d.feed(frame(0, 9.81))).toBeNull();
    expect(d.feed(frame(100, 11.5))).toBeNull(); // marche
    const hit = d.feed(frame(300, 24));
    expect(hit).not.toBeNull();
    expect(hit!.velocity).toBeGreaterThan(0.4);
    expect(d.feed(frame(350, 24))).toBeNull(); // réfractaire
    expect(d.feed(frame(700, 26))).not.toBeNull();
    expect(d.feed({ t: 900, ax: null, ay: null, az: null, beta: null, gamma: null })).toBeNull();
  });

  it('inclinaison : zone morte, filtre/pan bornés, hauteur dans la gamme', () => {
    const neutral = tiltToParams(45, 0);
    expect(neutral.pan).toBe(0);
    expect(tiltToParams(90, 45).filter01).toBeGreaterThan(neutral.filter01);
    expect(tiltToParams(0, -45).filter01).toBeLessThan(neutral.filter01);
    expect(tiltToParams(45, 90).pan).toBe(1);
    const key = { root: 5, scale: 'minor' as const };
    const pitches = [0, 1, 2, 3, 4, 5, 6].map((deg) => tiltPitch(key, deg));
    expect([...pitches].sort((a, b) => a - b)).toEqual(pitches);
    expect(pitches[3]).toBe(65); // tonique Fa4 au centre
  });
});

describe('point 4 — fredonné / tapé', () => {
  it('tap : tempo estimé, orchestration kick/snare/hat, pose dans le projet', async () => {
    // 100 BPM : temps toutes les 600 ms, backbeat, contretemps
    const taps = [0, 300, 600, 900, 1200, 1500, 1800, 2100].map((t) => ({ t }));
    expect(estimateTapBpm(taps)).toBeGreaterThanOrEqual(95);
    expect(estimateTapBpm(taps)).toBeLessThanOrEqual(105);
    const result = tapsToBeat(taps, { bpm: 100 });
    expect(result.byRole.kick?.map((n) => n.step)).toContain(0);
    expect(result.byRole.snare?.map((n) => n.step)).toContain(4);
    expect((result.byRole.hat?.length ?? 0)).toBeGreaterThan(0);
    const project = await produceBeat(brief(), ctx());
    const applied = applyTapToProject(project, project.patterns[0]!.id, result);
    expect(applied.placed).toBeGreaterThan(0);
    const kick = applied.project.tracks.find((t) => t.role === 'kick')!;
    expect(applied.project.patterns[0]!.notes[kick.id]!.some((n) => n.ornament === 'tapé')).toBe(true);
  });

  it('fredonné : sinusoïdes chantées → mélodie recalée gamme, posée au pattern', async () => {
    const sr = 44100;
    const freqs = [349.23, 415.3, 523.25, 415.3]; // Fa, Lab, Do, Lab (Fa mineur)
    const seg = Math.floor(sr * 0.45);
    const data = new Float32Array(seg * freqs.length);
    freqs.forEach((f, i) => {
      for (let j = 0; j < seg; j++) {
        const env = Math.min(1, j / 2000) * Math.min(1, (seg - j) / 2000);
        data[i * seg + j] = 0.5 * env * (Math.sin((2 * Math.PI * f * j) / sr)
          + 0.3 * Math.sin((4 * Math.PI * f * j) / sr));
      }
    });
    const audio: AudioData = { sampleRate: sr, channels: [data] };
    const key = { root: 5, scale: 'minor' as const };
    const hum = humToMelody(audio, { bpm: 100, key });
    expect(hum.notes.length).toBeGreaterThanOrEqual(3);
    for (const n of hum.notes) {
      expect([5, 7, 8, 10, 0, 1, 3]).toContain(((n.pitch % 12) + 12) % 12);
    }
    const project = await produceBeat(brief(), ctx());
    const applied = applyHumToProject(project, project.patterns[0]!.id, hum.notes);
    const melody = applied.project.tracks.find((t) => t.role === 'melody')!;
    expect(applied.project.patterns[0]!.notes[melody.id]!.length).toBeGreaterThanOrEqual(3);
  });

  it('silence fredonné : message honnête, aucune note inventée', () => {
    const audio: AudioData = { sampleRate: 44100, channels: [new Float32Array(44100)] };
    const hum = humToMelody(audio, { bpm: 100, key: { root: 0, scale: 'minor' } });
    expect(hum.notes).toHaveLength(0);
    expect(hum.message).toMatch(/Aucune hauteur|trop brèves/);
  });
});
