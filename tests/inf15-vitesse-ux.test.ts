// Inf15 vitesse + audit vécu suite (cap excellent réaliste).
// Vitesse : FFT réelle packée (bandShares/spectralBalance/
// tonalBalance), analyses mortes supprimées du mastering (true-peak
// reps jamais lu, FFT balance/tonale selon référence, largeur de la
// sonde drive), concurrence navigateur bornée. Audit : erreurs
// brutes restantes du chemin vécu (toasts A/B/remix/lecture, logs
// réparation/sauvegarde, describeApiError, message update-check,
// réglages cloud) passées par errorFr ; sections monde capitalisées
// comme les sections genre. Aucune fonction nouvelle.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureTrainedData } from '../src/agents/trained-data';
import { bandShares, fft, realFramePower, spectralBalance } from '../src/audio/dsp/analysis';
import { tonalBalance } from '../src/audio/dsp/listen';
import { autoMaster, measureConcurrency, measuredMix } from '../src/agents/music/mixing';
import { genreById } from '../src/agents/genres';
import { SampleStore } from '../src/audio/samples';
import { makeBassTrack, makeDrumTrack, makeSynthTrack, newProject } from '../src/core/project';
import { errorFr } from '../src/core/util';
import type { AudioData, Project } from '../src/core/types';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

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

describe('inf15 FFT réelle packée : même puissance que la FFT pleine', () => {
  it('bins 0..N/2-1 à 1e-9 relatif près (trame fenêtrée dense)', () => {
    const size = 8192;
    const audio = denseAudio(44100, 1);
    const data = audio.channels[0];
    const w = Float64Array.from({ length: size },
      (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = data[1000 + i] * w[i];
    fft(re, im);
    const power = new Float64Array(size / 2);
    realFramePower(data, 1000, size, w,
      new Float64Array(size / 2), new Float64Array(size / 2), power);
    let worst = 0;
    for (let k = 0; k < size / 2; k++) {
      const expected = re[k] * re[k] + im[k] * im[k];
      worst = Math.max(worst, Math.abs(power[k] - expected) / Math.max(1, expected));
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it('bandShares/spectralBalance/tonalBalance : valeurs de référence inf14', () => {
    // Relevées sur l’implémentation FFT pleine (même signal dense,
    // 9 s à 44,1 kHz) : la FFT packée doit les reproduire à ~1e-9.
    const audio = denseAudio(44100, 9);
    const shares = bandShares(audio);
    expect(shares.sub).toBeCloseTo(0.29113647419529143, 9);
    expect(shares.mid).toBeCloseTo(0.5261540875905992, 9);
    expect(shares.air).toBeCloseTo(0.138353865522, 9);
    const balance = spectralBalance(audio, 80);
    expect(balance.sub).toBeCloseTo(0.13513601686832247, 9);
    expect(balance.centroid).toBeCloseTo(3005.433211210106, 6);
    const tone = tonalBalance(audio);
    expect(tone.db[0]).toBeCloseTo(-11.233389051161009, 9);
  });
});

describe('inf15 concurrence des rendus de mesure', () => {
  it('Node/harnais et petits appareils : 3 ; navigateur ≥6 cœurs : 4', () => {
    expect(measureConcurrency(false, 8)).toBe(3);
    expect(measureConcurrency(true, 4)).toBe(3);
    expect(measureConcurrency(true, undefined)).toBe(3);
    expect(measureConcurrency(true, 6)).toBe(4);
    expect(measureConcurrency(true, 8)).toBe(4);
  });
});

describe('inf15 mastering : analyses mortes supprimées, décisions mêmes', () => {
  beforeAll(async () => { await ensureTrainedData(); });
  it('measuredMix + autoMaster : rendus warm essential, master fini', async () => {
    const p = newProject('inf15-mesure');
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
    expect(seen.every((o) => o.warm === 'essential')).toBe(true);
    expect(Number.isFinite(mastered.project.master.drive)).toBe(true);
    // Le true-peak reps mort est bien retiré du code de mesure reps,
    // celui des fenêtres livraison (lu) reste.
    const mixing = read('src/agents/music/mixing.ts');
    // inf20 : LUFS reps mort aux passes 2+ du garde-fou (wantLufs),
    // le contrat suit le code, pas l'inverse.
    expect(mixing).toContain('measureLoudness(audio, { shortTerm: false, truePeak: false }).blocks');
    expect(mixing).toContain('tp: loud.truePeakDb, blocks: loud.blocks, weight: w.weight,');
  });
});

describe('inf15 audit vécu : erreurs jamais brutes sur le chemin vécu', () => {
  it('toasts/logs session + série A/B + update + API passent par errorFr', () => {
    for (const file of ['src/state/session.ts', 'src/state/blind-series.ts',
      'src/platform/update.ts']) {
      expect(read(file), file).not.toContain('e instanceof Error ? e.message');
    }
    const session = read('src/state/session.ts');
    for (const label of ['A/B aveugle impossible : ${errorFr(e)}',
      'Écoute A/B impossible : ${errorFr(e)}',
      'Remix impossible : ${errorFr(e)}',
      'Réparation ciblée impossible (${errorFr(e)})',
      'produit mais non sauvegardé (${errorFr(e)})']) {
      expect(session, label).toContain(label);
    }
    expect(read('src/agents/claude/crew.ts')).toContain('return errorFr(e);');
    expect(read('src/ui/views/SettingsView.tsx'))
      .toContain('⚠ {errorFr(error.message)}');
    // Le mécanisme : anglais technique → français, français intact.
    expect(errorFr(new Error('Failed to fetch'))).not.toContain('Failed');
    expect(errorFr(new Error('QuotaExceededError: storage full')))
      .toContain('stockage local plein');
    expect(errorFr('Projet introuvable dans la bibliothèque.'))
      .toBe('Projet introuvable dans la bibliothèque.');
  });

  it('sections monde capitalisées comme les sections genre', () => {
    const world = read('src/agents/music/worldDeep.ts');
    expect(world).toContain('const sectionLabel = section.name.charAt(0).toUpperCase()');
    expect(world).toContain('name: isSong ? sectionLabel');
    expect(world).toContain('isSong ? sectionLabel : \'Boucle monde\'');
  });
});
