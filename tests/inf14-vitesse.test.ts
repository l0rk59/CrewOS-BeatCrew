// Inf14 vitesse : optimisations génération/rendu à équivalence
// sonore prouvée — analyses allégées (mêmes valeurs lues), fenêtres
// livraison dédupliquées (même mesure poolée), plan de warm en cache
// (mêmes buffers), veto avant mix/master (un seul passage mesuré).
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureTrainedData } from '../src/agents/trained-data';
import { measureLoudness } from '../src/audio/dsp/analysis';
import { approximateTruePeakDb } from '../src/audio/dsp/excellence';
import { autoMaster, deliveryWindows, measuredMix } from '../src/agents/music/mixing';
import { genreById } from '../src/agents/genres';
import { SampleStore } from '../src/audio/samples';
import { warmEvents, warmInstruments, warmRemaining } from '../src/audio/engine/buffers';
import { makeBassTrack, makeDrumTrack, makeSynthTrack, newProject } from '../src/core/project';
import type { AudioData, Project } from '../src/core/types';

/** Audio déterministe dense (crêtes fréquentes : gate TP très actif). */
function denseAudio(sr = 44100, sec = 4): AudioData {
  const n = Math.floor(sr * sec);
  const mk = (ph: number) => {
    const c = new Float32Array(n);
    let s = 987654321 + ph * 7919;
    for (let i = 0; i < n; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      c[i] = 0.42 * Math.sin(2 * Math.PI * 55 * i / sr + ph)
        + 0.3 * Math.sin(2 * Math.PI * 1234 * i / sr)
        + 0.34 * (s / 4294967296 * 2 - 1);
    }
    return c;
  };
  return { sampleRate: sr, channels: [mk(0), mk(2)] };
}

describe('inf14 measureLoudness allégé : valeurs lues identiques', () => {
  it('lufs/blocks/peakDb au bit près sans true-peak ni short-term', () => {
    const audio = denseAudio();
    const full = measureLoudness(audio);
    const light = measureLoudness(audio, { truePeak: false, shortTerm: false });
    expect(light.lufs).toBe(full.lufs);
    expect(light.blocks).toEqual(full.blocks);
    expect(light.peakDb).toBe(full.peakDb);
    // champs non mesurés documentés : borne inférieure / repli
    expect(light.truePeakDb).toBe(light.peakDb);
    expect(light.shortTermMax).toBe(light.lufs);
    expect(light.lra).toBe(0);
    expect(full.truePeakDb).toBeGreaterThanOrEqual(full.peakDb);
  });

  it('shortTerm seul sauté : true-peak inchangé (fenêtres reps/livraison)', () => {
    const audio = denseAudio(22050, 3);
    const full = measureLoudness(audio);
    const noSt = measureLoudness(audio, { shortTerm: false });
    expect(noSt.truePeakDb).toBe(full.truePeakDb);
    expect(noSt.lufs).toBe(full.lufs);
    expect(noSt.blocks).toEqual(full.blocks);
  });

  it('audio court et silence : mêmes replis qu’avant', () => {
    const short = measureLoudness({ sampleRate: 44100, channels: [new Float32Array(1000).fill(0.1)] });
    const shortLight = measureLoudness(
      { sampleRate: 44100, channels: [new Float32Array(1000).fill(0.1)] },
      { truePeak: false, shortTerm: false },
    );
    expect(shortLight.lufs).toBe(short.lufs);
    expect(shortLight.blocks).toEqual(short.blocks);
    const silence = measureLoudness({ sampleRate: 44100, channels: [new Float32Array(44100), new Float32Array(44100)] });
    expect(silence.lufs).toBe(-70);
    expect(silence.truePeakDb).toBeLessThan(-100);
  });
});

describe('inf14 true-peak FIR partagé : même résultat', () => {
  it('valeur exacte sur signal dense déterministe (régression)', () => {
    // Valeur relevée sur l’implémentation historique (phases relues
    // séparément, finite() par tap) : le chemin rapide doit la
    // reproduire au bit près.
    expect(approximateTruePeakDb(denseAudio())).toBe(TP_DENSE_EXPECTED);
  });

  it('échantillons non finis : chemin historique, pas de NaN', () => {
    const audio = denseAudio(22050, 1);
    audio.channels[0][100] = Number.NaN;
    audio.channels[1][200] = Number.POSITIVE_INFINITY;
    const tp = approximateTruePeakDb(audio);
    expect(Number.isFinite(tp)).toBe(true);
  });

  it('silence : -Infinity', () => {
    expect(approximateTruePeakDb({ sampleRate: 44100, channels: [new Float32Array(100)] }))
      .toBe(Number.NEGATIVE_INFINITY);
  });
});

describe('inf14 deliveryWindows : fenêtres identiques fusionnées', () => {
  const span = (patternId: string, start: number, end: number, muted: string[] = []) => ({
    section: { patternId, muted }, start, end,
  });

  it('deux arrangements aboutissant à [0,64) : un rendu, poids additionnés', () => {
    // intro courte 0-32 (fenêtre clampée [0,32)) puis couplet 32-160
    // (fenêtre [0,64)) et hook 160-288 (fenêtre [128,192)) : pas de
    // doublon ici ; le doublon naît quand deux sections courtes en
    // tête clampent sur la même fenêtre.
    const w = deliveryWindows([
      span('intro', 0, 64),
      span('verse', 64, 96, ['hat']),
      span('hook', 96, 352),
    ]);
    const keys = w.map((x) => `${x.fromStep}|${x.toStep}`);
    expect(new Set(keys).size).toBe(keys.length);
    // poids total conservé (couverture mesurée inchangée)
    expect(w.reduce((a, x) => a + x.weight, 0)).toBe(64 + 32 + 256);
  });

  it('doublon exact fusionné, poids sommé', () => {
    // A : 0-64 -> fenêtre [0,64) ; B : 32-96 (autre arrangement,
    // section qui chevauche en coordonnées absolues synthétiques)
    // -> fenêtre [0,64) aussi.
    const w = deliveryWindows([
      span('a', 0, 64),
      span('b', 32, 96, ['kick']),
      span('c', 96, 352),
    ]);
    const zero = w.filter((x) => x.fromStep === 0 && x.toStep === 128); // v19 milieu-128
    expect(zero).toHaveLength(1);
    expect(zero[0].weight).toBe(64 + 64);
    expect(w.reduce((a, x) => a + x.weight, 0)).toBe(64 + 64 + 256);
  });
});

describe('inf14 warmPlan en cache : mêmes buffers, invalidation notes', () => {
  function modelProject(pitch: number): Project {
    const p = newProject('inf14-warm');
    const track = makeSynthTrack('melody', 'piano');
    const pattern = {
      id: 'pat1', name: 'Hook', length: 64,
      notes: { [track.id]: [{ step: 0, pitch, len: 4, vel: 0.8 }] },
    };
    return {
      ...p, tracks: [track], patterns: [pattern as never],
      sections: [{ id: 's1', name: 'Drop', patternId: 'pat1', bars: 4 } as never],
    };
  }

  it('second warm = 0 rendu, changement mixer seul = toujours 0', () => {
    const project = modelProject(69);
    warmInstruments(project);
    expect(warmRemaining(project)).toBe(0);
    expect(warmInstruments(project)).toBe(0);
    // même patterns, mixer différent (cas mesures autoMaster) :
    // le plan en cache reste valide, aucun buffer re-rendu
    const remixed = {
      ...project,
      tracks: project.tracks.map((t) => ({ ...t, mixer: { ...t.mixer, volume: -9, eqHigh: 3 } })),
      master: { ...project.master, drive: 4 },
    };
    expect(warmRemaining(remixed)).toBe(0);
    expect(warmInstruments(remixed)).toBe(0);
  });

  it('nouvelle note (nouveaux patterns) : le plan se recalcule', () => {
    const project = modelProject(69);
    warmInstruments(project);
    const other = modelProject(41);
    // même id de piste ? makeSynthTrack génère un id : on force le
    // même pour isoler l’invalidation par les patterns
    const trackId = project.tracks[0].id;
    const changed: Project = {
      ...other,
      tracks: other.tracks.map((t) => ({ ...t, id: trackId })),
      patterns: other.patterns.map((pt) => ({
        ...pt,
        notes: { [trackId]: [{ step: 0, pitch: 41, len: 4, vel: 0.8 }] },
      })) as never,
    };
    expect(warmRemaining(changed)).toBeGreaterThan(0);
    warmInstruments(changed);
    expect(warmRemaining(changed)).toBe(0);
  });

  it('warmEvents : une répétition = une prise, pas tout le pool', () => {
    const project = modelProject(37);
    const track = project.tracks[0];
    const before = warmRemaining(project);
    expect(before).toBeGreaterThan(1);
    const rendered = warmEvents(project, [{ track, pitch: 37, vel: 0.8 }]);
    expect(rendered).toBe(1);
    expect(warmRemaining(project)).toBe(before - 1);
    // deuxième appel : déjà chaud, rien à rendre
    expect(warmEvents(project, [{ track, pitch: 37, vel: 0.8 }])).toBe(0);
    warmInstruments(project);
    expect(warmRemaining(project)).toBe(0);
  });
});

describe('inf14 rendus de mesure : warm essentiel partout', () => {
  beforeAll(async () => { await ensureTrainedData(); });
  it('measuredMix + autoMaster demandent le warm ciblé fenêtre', async () => {
    const p = newProject('inf14-mesure');
    const kick = makeDrumTrack('kick');
    const bass = makeBassTrack('808');
    const mel = makeSynthTrack('melody', 'piano');
    const notes = (pitch: number, count: number) => Array.from(
      { length: count }, (_, i) => ({ step: i * 4, pitch, len: 2, vel: 0.8 }),
    );
    const pattern = {
      id: 'pat1', name: 'Hook', part: 'hook', length: 64,
      notes: { [kick.id]: notes(36, 16), [bass.id]: notes(36, 8), [mel.id]: notes(69, 8) },
    };
    const project: Project = {
      ...p, genre: 'trap', tracks: [kick, bass, mel],
      patterns: [pattern as never],
      sections: [{ id: 's1', name: 'Drop', patternId: 'pat1', bars: 4, muted: [] } as never],
    };
    const seen: Array<Record<string, unknown>> = [];
    const ctx = {
      log: () => undefined,
      samples: new SampleStore(),
      render: async (_proj: Project, o: Record<string, unknown>) => {
        seen.push(o);
        return denseAudio((o.sampleRate as number) ?? 44100, 2);
      },
    };
    const genre = genreById('trap');
    const mixed = await measuredMix(project, genre, ctx as never, 'pat1');
    const mastered = await autoMaster(mixed.project, genre, ctx as never);
    expect(seen.length).toBeGreaterThan(5);
    // aucun rendu de mesure ne pré-rend tout le pool round-robin :
    // warm ciblé sur les prises demandées par la fenêtre, audio identique
    expect(seen.every((o) => o.warm === 'essential')).toBe(true);
    expect(mastered.project.master.drive).toBeTypeOf('number');
  });
});

// Relevé sur l’implémentation d’avant inf14 (voir test ci-dessus).
const TP_DENSE_EXPECTED = 1.9444440169852797;
