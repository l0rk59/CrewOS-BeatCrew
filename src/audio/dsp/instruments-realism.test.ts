// Réalisme des instruments (vague 2026-12-17, verdict Lorenzo « trop
// faux instruments ») : propriétés mesurées du timbre lui-même —
// inharmonicité, bruit d'excitation, variation seedée anti-mitraillette,
// timbre selon vélocité (pas que volume), décroissances par famille,
// articulations, archet/souffle. Pas de scores d'écoute : des mesures
// physiques bornées, à valider à l'oreille en A/B mêmes graines.
import { describe, expect, it } from 'vitest';
import {
  MODELS, modelVariantSeed, pianoInharmonicityB, renderModelNote,
} from './instruments';
import { timbreHarmonics, timbrePerformance, timbreWaveform } from './timbres';
import { renderBowedString, renderPluckedString, renderWind } from './realistic';

const SR = 44100;

function rms(x: Float32Array, start = 0, end = x.length): number {
  let s = 0;
  const a = Math.max(0, start);
  const b = Math.min(x.length, end);
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
}

function peak(x: Float32Array): number {
  let p = 0;
  for (const v of x) p = Math.max(p, Math.abs(v));
  return p;
}

/** Centroïde spectral (puissance) sur une fenêtre, FFT radix-2 maison. */
function centroid(x: Float32Array, startMs: number, durMs: number): number {
  const N = 8192;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const start = Math.round((startMs / 1000) * SR);
  const n = Math.min(N, Math.round((durMs / 1000) * SR), x.length - start);
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    re[i] = x[start + i] * win;
  }
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len) {
      for (let j = 0; j < len / 2; j++) {
        const wr = Math.cos(ang * j);
        const wi = Math.sin(ang * j);
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + len / 2] * wr - im[i + j + len / 2] * wi;
        const vi = re[i + j + len / 2] * wi + im[i + j + len / 2] * wr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr;
        im[i + j + len / 2] = ui - vi;
      }
    }
  }
  let num = 0;
  let den = 0;
  for (let k = 2; k < N / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    num += ((k * SR) / N) * p;
    den += p;
  }
  return num / Math.max(den, 1e-12);
}

/** Amplitude d'une composante (Goertzel fenêtré). */
function ampAt(x: Float32Array, f: number, startMs = 400, durMs = 400): number {
  const start = Math.round((startMs / 1000) * SR);
  const n = Math.min(Math.round((durMs / 1000) * SR), x.length - start);
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    re += x[start + i] * win * Math.cos((2 * Math.PI * f * i) / SR);
    im -= x[start + i] * win * Math.sin((2 * Math.PI * f * i) / SR);
  }
  return (2 * Math.hypot(re, im)) / (n / 2);
}

/** Énergie aiguë relative de l'attaque (bruit d'excitation/jeu). */
function attackHf(x: Float32Array): number {
  const n = Math.round(0.012 * SR);
  let d = 0;
  let s = 0;
  for (let i = 1; i < n; i++) {
    d += (x[i] - x[i - 1]) ** 2;
    s += x[i] ** 2;
  }
  return Math.sqrt(d / Math.max(s, 1e-12));
}

/** Temps pour tomber de 30 dB sous la fenêtre RMS max (50 ms). */
function tMinus30(x: Float32Array): number {
  const win = Math.round(0.05 * SR);
  const levels: number[] = [];
  for (let i = 0; i + win <= x.length; i += win) levels.push(rms(x, i, i + win));
  const mx = Math.max(...levels);
  const idx = levels.findIndex((l, i) => i > 2 && l < mx * Math.pow(10, -30 / 20));
  return idx < 0 ? x.length / SR : idx * 0.05;
}

function correlation(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return ab / Math.max(1e-12, Math.sqrt(aa * bb));
}

describe('piano : inharmonicité et double décroissance', () => {
  it('coefficient B dans les ordres de grandeur publiés', () => {
    expect(pianoInharmonicityB(60)).toBeGreaterThan(5e-5);
    expect(pianoInharmonicityB(60)).toBeLessThan(1e-3);
    // aigus courts plus raides que le médium
    expect(pianoInharmonicityB(96)).toBeGreaterThan(pianoInharmonicityB(60));
  });

  it('le partiel 8 mesuré est étiré au-dessus de l\'harmonique exact', () => {
    const x = renderModelNote('piano', 60, 1);
    const harmonic = 8 * 261.63;
    let bestF = harmonic;
    let bestA = 0;
    for (let f = harmonic - 25; f <= harmonic + 45; f += 1) {
      const a = ampAt(x, f, 30, 700);
      if (a > bestA) { bestA = a; bestF = f; }
    }
    // étirement attendu ≈ +15 Hz (B≈2,3e-4) : nettement > 0, pas un harmonique pur
    expect(bestF).toBeGreaterThan(harmonic + 4);
    expect(bestF).toBeLessThan(harmonic + 40);
  });

  it('queue lente : encore audible après la chute rapide', () => {
    const x = renderModelNote('piano', 48, 0.66);
    const early = rms(x, Math.round(0.1 * SR), Math.round(0.3 * SR));
    const late = rms(x, Math.round(1.6 * SR), Math.round(2.2 * SR));
    expect(late).toBeGreaterThan(early * 0.04);
    expect(late).toBeLessThan(early * 0.6);
  });
});

describe('variation seedée anti-mitraillette', () => {
  it('même graine = clone exact (reproductible), graine différente = autre prise', () => {
    const a = renderModelNote('piano', 60, 0.66, SR, { seed: 1234 });
    const b = renderModelNote('piano', 60, 0.66, SR, { seed: 1234 });
    const c = renderModelNote('piano', 60, 0.66, SR, { seed: 9876 });
    expect(correlation(a, b)).toBeCloseTo(1, 6);
    const corr = correlation(a, c);
    expect(corr).toBeLessThan(0.999);
    expect(corr).toBeGreaterThan(0.3); // même note, pas un autre instrument
    expect(rms(c) / rms(a)).toBeGreaterThan(0.8);
    expect(rms(c) / rms(a)).toBeLessThan(1.25);
  });

  it('variant 0/1/2 donne des prises différentes et déterministes', () => {
    const v0 = renderModelNote('guitar', 57, 0.66, SR, { variant: 0 });
    const v1 = renderModelNote('guitar', 57, 0.66, SR, { variant: 1 });
    const v1bis = renderModelNote('guitar', 57, 0.66, SR, { variant: 1 });
    expect(correlation(v0, v1)).toBeLessThan(0.999);
    expect(correlation(v1, v1bis)).toBeCloseTo(1, 6);
    expect(modelVariantSeed(42, 0)).not.toBe(modelVariantSeed(42, 1));
    expect(modelVariantSeed(42, 1)).toBe(modelVariantSeed(42, 1));
  });
});

describe('vélocité = timbre, pas que volume', () => {
  it.each([
    ['piano', 1.25],
    ['epiano', 1.08],
    ['marimba', 1.05],
    ['bell', 1.15],
    ['guitar', 1.6],
    ['nylon', 1.4],
  ] as const)('%s : centroïde d\'attaque fort > doux', (model, ratio) => {
    const soft = renderModelNote(model, 60, 0);
    const hard = renderModelNote(model, 60, 1);
    expect(centroid(hard, 0, 45)).toBeGreaterThan(centroid(soft, 0, 45) * ratio);
  });

  it('niveau de couche : fort plus fort que doux (crête et RMS)', () => {
    const soft = renderModelNote('piano', 60, 0);
    const hard = renderModelNote('piano', 60, 1);
    expect(peak(hard)).toBeGreaterThan(peak(soft) * 1.35);
    expect(rms(hard)).toBeGreaterThan(rms(soft) * 0.92);
  });

  it('bruit d\'excitation présent et proportionnel à la force', () => {
    for (const model of ['piano', 'guitar'] as const) {
      const soft = renderModelNote(model, 60, 0);
      const hard = renderModelNote(model, 60, 1);
      expect(attackHf(hard)).toBeGreaterThan(0.02);
      expect(attackHf(hard)).toBeGreaterThan(attackHf(soft) * 1.3);
    }
  });
});

describe('décroissances par famille et articulations', () => {
  it('piano tient plus que marimba, qui tient plus que pizzicato', () => {
    const piano = tMinus30(renderModelNote('piano', 60, 0.66));
    const marimba = tMinus30(renderModelNote('marimba', 60, 0.66));
    const pizz = tMinus30(renderModelNote('pizzicato', 60, 0.66));
    expect(piano).toBeGreaterThan(marimba);
    expect(marimba).toBeGreaterThan(pizz);
    expect(pizz).toBeGreaterThan(0.1);
    expect(pizz).toBeLessThan(0.9);
  });

  it('epiano : pas de queue tronquée encore forte', () => {
    const x = renderModelNote('epiano', 60, 0.66);
    const tail = rms(x, x.length - Math.round(0.25 * SR));
    expect(tail).toBeLessThan(peak(x) * 0.16);
  });

  it('mute/staccato étouffent, accent ouvre', () => {
    const normal = renderModelNote('guitar', 57, 0.66);
    const mute = renderModelNote('guitar', 57, 0.66, SR, { articulation: 'mute' });
    const half = Math.floor(normal.length / 2);
    expect(rms(mute, half)).toBeLessThan(rms(normal, half) * 0.35);
    const accent = renderModelNote('piano', 60, 0.5, SR, { articulation: 'accent' });
    const plain = renderModelNote('piano', 60, 0.5);
    expect(centroid(accent, 0, 45)).toBeGreaterThan(centroid(plain, 0, 45));
  });

  it('tous les modèles : finis, bornés, audibles, rendu raisonnable', () => {
    // Temps CPU du processus, pas horloge murale (lot fiab2) : sous
    // charge parallèle, Date.now() mesure l'ordonnancement des
    // autres workers, pas le coût de rendu — flaky à 6 118 ms pour
    // une borne de 6 000. Même borne, grandeur mesurée = le travail.
    const c0 = process.cpuUsage();
    for (const model of MODELS) {
      const x = renderModelNote(model, 60, 0.66);
      expect(x.length).toBeGreaterThan(SR * 0.3);
      expect(peak(x)).toBeLessThanOrEqual(0.93);
      expect(rms(x)).toBeGreaterThan(0.004);
      for (let i = 0; i < x.length; i += 997) expect(Number.isFinite(x[i])).toBe(true);
    }
    const cpu = process.cpuUsage(c0);
    expect((cpu.user + cpu.system) / 1000).toBeLessThan(6000);
  });
});

describe('timbres soutenus : vélocité spectrale et exécution', () => {
  const harmCentroid = (amps: Float32Array, hz: number) => {
    let num = 0;
    let den = 0;
    for (let n = 1; n < amps.length; n++) {
      num += n * hz * amps[n] ** 2;
      den += amps[n] ** 2;
    }
    return num / den;
  };

  it('cuivres : enrichissement spectral quand on pousse', () => {
    const soft = harmCentroid(timbreHarmonics('brass', 261.6, SR, { velocity: 0.15 }), 261.6);
    const hard = harmCentroid(timbreHarmonics('brass', 261.6, SR, { velocity: 0.95 }), 261.6);
    expect(hard).toBeGreaterThan(soft * 1.35);
  });

  it('clarinette : harmoniques paires qui apparaissent en fort', () => {
    const ratio = (vel: number) => {
      const a = timbreHarmonics('clarinet', 261.6, SR, { velocity: vel });
      return (a[2] + a[4]) / (a[1] + a[3]);
    };
    expect(ratio(0.95)).toBeGreaterThan(ratio(0.15) * 1.8);
    expect(ratio(0.15)).toBeLessThan(0.35); // impaires dominantes en doux
  });

  it('orgue quasi insensible à la vélocité (comme le vrai)', () => {
    const soft = harmCentroid(timbreHarmonics('organ-gospel', 261.6, SR, { velocity: 0.1 }), 261.6);
    const hard = harmCentroid(timbreHarmonics('organ-gospel', 261.6, SR, { velocity: 1 }), 261.6);
    expect(Math.abs(hard / soft - 1)).toBeLessThan(0.18);
  });

  it('flûte : octave qui monte avec le souffle', () => {
    const soft = timbreHarmonics('flute', 523.25, SR, { velocity: 0.15 });
    const hard = timbreHarmonics('flute', 523.25, SR, { velocity: 0.95 });
    expect(hard[2] / hard[1]).toBeGreaterThan((soft[2] / soft[1]) * 1.4);
  });

  it('phases d\'harmoniques seedées : énergie préservée, prises différentes', () => {
    const a = timbreWaveform('strings', 261.6, SR, { seed: 7 });
    const b = timbreWaveform('strings', 261.6, SR, { seed: 8 });
    const a2 = timbreWaveform('strings', 261.6, SR, { seed: 7 });
    let ea = 0;
    let eb = 0;
    let diff = 0;
    let same = 0;
    for (let n = 1; n < a.real.length; n++) {
      ea += a.real[n] ** 2 + a.imag[n] ** 2;
      eb += b.real[n] ** 2 + b.imag[n] ** 2;
      diff = Math.max(diff, Math.abs(a.real[n] - b.real[n]));
      same = Math.max(same, Math.abs(a.real[n] - a2.real[n]));
    }
    expect(ea).toBeGreaterThan(0);
    expect(eb / ea).toBeCloseTo(1, 5);
    expect(diff).toBeGreaterThan(0.001);
    expect(same).toBe(0);
    // plus de pile cohérente : des phases non nulles existent
    expect(Math.max(...[...a.real].map(Math.abs))).toBeGreaterThan(0.01);
  });

  it('spécification d\'exécution : archet, souffle, vibrato retardé', () => {
    const strings = timbrePerformance('strings');
    expect(strings.noise.kind).toBe('bow');
    expect(strings.noise.level).toBeGreaterThan(0.05);
    expect(strings.vibrato.cents).toBeGreaterThan(10);
    expect(strings.vibrato.delayMs).toBeGreaterThan(150);
    expect(timbrePerformance('flute').noise.kind).toBe('breath');
    expect(timbrePerformance('organ-gospel').vibrato.cents).toBe(0);
    expect(timbrePerformance('brass').spectralEvolution.attackBright).toBeGreaterThan(1);
  });
});

describe('realistic : frotté, vents, pincé étendu', () => {
  it('corde frottée : hauteur juste, dynamique, graine déterministe', () => {
    const soft = renderBowedString(57, { seconds: 1.6, velocity: 0.3, seed: 5 });
    const hard = renderBowedString(57, { seconds: 1.6, velocity: 0.9, seed: 5 });
    const hard2 = renderBowedString(57, { seconds: 1.6, velocity: 0.9, seed: 5 });
    expect(ampAt(hard, 220)).toBeGreaterThan(ampAt(hard, 220 * 1.06) * 2);
    expect(rms(hard)).toBeGreaterThan(rms(soft) * 1.3);
    expect(correlation(hard, hard2)).toBeCloseTo(1, 6);
    expect(peak(hard)).toBeLessThanOrEqual(0.9);
  });

  it('clarinette : impaires dominantes ; sax : paires présentes', () => {
    const clar = renderWind(60, 'clarinet', { seconds: 1.6, velocity: 0.7, seed: 3 });
    const sax = renderWind(60, 'sax', { seconds: 1.6, velocity: 0.7, seed: 3 });
    const odd = ampAt(clar, 261.6) + ampAt(clar, 784.9);
    const even = ampAt(clar, 523.3) + ampAt(clar, 1046.5);
    expect(odd).toBeGreaterThan(even * 5);
    expect(ampAt(sax, 523.3)).toBeGreaterThan(ampAt(sax, 261.6) * 0.25);
  });

  it('flûte : souffle et octave selon vélocité ; cuivres : enrichissement', () => {
    const fluteSoft = renderWind(72, 'flute', { seconds: 1.4, velocity: 0.25, seed: 4 });
    const fluteHard = renderWind(72, 'flute', { seconds: 1.4, velocity: 0.95, seed: 4 });
    const ratio = (x: Float32Array) => ampAt(x, 1046.5) / Math.max(1e-6, ampAt(x, 523.25));
    expect(ratio(fluteHard)).toBeGreaterThan(ratio(fluteSoft) * 1.3);
    const brassSoft = renderWind(60, 'brass', { seconds: 1.4, velocity: 0.2, seed: 4 });
    const brassHard = renderWind(60, 'brass', { seconds: 1.4, velocity: 0.95, seed: 4 });
    expect(centroid(brassHard, 400, 500)).toBeGreaterThan(centroid(brassSoft, 400, 500) * 1.05);
    expect(rms(brassHard)).toBeGreaterThan(rms(brassSoft));
  });

  it('corde pincée étendue : vélocité spectrale, mute, graine', () => {
    const soft = renderPluckedString(57, { seconds: 2, velocity: 0.25, seed: 9 });
    const hard = renderPluckedString(57, { seconds: 2, velocity: 0.95, seed: 9 });
    expect(centroid(hard, 0, 60)).toBeGreaterThan(centroid(soft, 0, 60) * 1.2);
    expect(attackHf(hard)).toBeGreaterThan(attackHf(soft));
    const mute = renderPluckedString(57, { seconds: 2, velocity: 0.8, seed: 9, articulation: 'mute' });
    const normal = renderPluckedString(57, { seconds: 2, velocity: 0.8, seed: 9 });
    expect(rms(mute, SR)).toBeLessThan(rms(normal, SR) * 0.6);
    const other = renderPluckedString(57, { seconds: 2, velocity: 0.8, seed: 10 });
    expect(correlation(normal, other)).toBeLessThan(0.999);
  });
});

describe('lot inst3 : lames, dynamique de couche, répétitions', () => {
  it('lames : le fort est nettement plus brillant que le doux (avant ×1,13–1,27)', () => {
    for (const model of ['marimba', 'kalimba', 'celesta', 'musicbox', 'xylophone'] as const) {
      const soft = renderModelNote(model, 60, 0, SR, { seed: 42 });
      const hard = renderModelNote(model, 60, 1, SR, { seed: 42 });
      expect(centroid(hard, 5, 160), model).toBeGreaterThan(centroid(soft, 5, 160) * 1.18);
    }
  });

  it('dynamique de couche homogène entre familles (+2,5 à +6 dB RMS doux→fort)', () => {
    // avant : +1,5 dB (harpe) à +11,3 dB (qanun) — le fort écrasait
    // ou ne bougeait pas selon la famille, à vélocité égale
    for (const model of MODELS) {
      const soft = renderModelNote(model, 60, 0, SR, { seed: 42 });
      const hard = renderModelNote(model, 60, 1, SR, { seed: 42 });
      const db = 20 * Math.log10(rms(hard) / Math.max(1e-9, rms(soft)));
      expect(db, model).toBeGreaterThan(2.5);
      expect(db, model).toBeLessThan(6);
    }
  });

  it('répétitions modales : autre prise, pas un clone (avant 0,87–0,96)', () => {
    for (const model of ['epiano', 'bell', 'vibraphone', 'handpan', 'tubular'] as const) {
      const a = renderModelNote(model, 60, 0.66, SR, { seed: 42 });
      const b = renderModelNote(model, 60, 0.66, SR, { seed: 43 });
      expect(correlation(a, b), model).toBeLessThan(0.85);
      expect(correlation(a, b), model).toBeGreaterThan(0.3);
    }
  });
});

describe('lot inst4 : geste étendu, niveau round-robin stable', () => {
  // Familles mesurées les plus clones avant (corrélations moyennes
  // 8 prises 0,76-0,89) : le geste seedé doit les décorréler comme
  // les lames du lot inst-suite, sans saut de niveau entre prises.
  it.each(['musicbox', 'mbira', 'saron', 'steelpan', 'celesta', 'glockenspiel', 'epiano', 'wurli'] as const)(
    '%s : répétitions décorrélées, RMS stable',
    (model) => {
      const takes = [0, 1, 2, 3, 4, 5, 6, 7].map((v) =>
        renderModelNote(model, 60, 0.66, SR, { variant: v }));
      let sum = 0;
      let n = 0;
      for (let i = 0; i < 8; i++) {
        for (let j = i + 1; j < 8; j++) { sum += correlation(takes[i], takes[j]); n++; }
      }
      expect(sum / n).toBeLessThan(0.65);
      const levels = takes.map((t) => rms(t));
      expect(Math.max(...levels) / Math.min(...levels)).toBeLessThan(1.35);
    },
  );

  it('cordes pincées : le round-robin ne saute plus en volume (×1,5-1,7 avant)', () => {
    for (const model of ['guitar', 'kora', 'oud', 'qanun'] as const) {
      const levels = [0, 1, 2, 3, 4, 5, 6, 7].map((v) =>
        rms(renderModelNote(model, 60, 0.66, SR, { variant: v })));
      expect(Math.max(...levels) / Math.min(...levels)).toBeLessThan(1.3);
    }
  });

  it('vibraphone : moteur seedé, les prises ne partagent pas le trémolo', () => {
    const takes = [0, 1, 2, 3].map((v) =>
      renderModelNote('vibraphone', 60, 0.66, SR, { variant: v }));
    let sum = 0;
    for (let i = 0; i < 3; i++) sum += correlation(takes[i], takes[i + 1]);
    expect(sum / 3).toBeLessThan(0.65);
  });
});

describe('lot inst9 : air d\'excitation, soutenus ouverts, sax non inversé', () => {
  /** Part d'énergie >6 kHz sur l'attaque (FFT rectangulaire 0-30 ms :
   * une fenêtre de Hann écrase le transitoire). */
  function attackAir(x: Float32Array): number {
    const N = 4096;
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    const n = Math.min(N, Math.round(0.03 * SR), x.length);
    for (let i = 0; i < n; i++) re[i] = x[i];
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= N; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      for (let i = 0; i < N; i += len) {
        for (let j = 0; j < len / 2; j++) {
          const wr = Math.cos(ang * j);
          const wi = Math.sin(ang * j);
          const ur = re[i + j];
          const ui = im[i + j];
          const vr = re[i + j + len / 2] * wr - im[i + j + len / 2] * wi;
          const vi = re[i + j + len / 2] * wi + im[i + j + len / 2] * wr;
          re[i + j] = ur + vr; im[i + j] = ui + vi;
          re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        }
      }
    }
    let den = 0;
    let air = 0;
    for (let k = 2; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      den += p;
      if ((k * SR) / N > 6000) air += p;
    }
    return air / Math.max(den, 1e-12);
  }

  it('piano/lames/claviers : air d\'attaque en fort, quasi absent en doux', () => {
    // avant : piano fort 0,41 %, bell/marimba/epiano 0,01-0,04 %
    // (sources « sans HF » type reggaeton mat) ; après : piano
    // ~2,5 %, lames ~0,5-0,7 %, doux inchangé (< 0,1 %)
    const pianoHard = attackAir(renderModelNote('piano', 60, 1, SR, { seed: 42 }));
    const pianoSoft = attackAir(renderModelNote('piano', 60, 0, SR, { seed: 42 }));
    expect(pianoHard).toBeGreaterThan(0.01);
    expect(pianoSoft).toBeLessThan(0.003);
    for (const model of ['bell', 'marimba', 'epiano', 'wurli', 'celesta'] as const) {
      expect(attackAir(renderModelNote(model, 60, 1, SR, { seed: 42 })), model)
        .toBeGreaterThan(0.0025);
    }
  });

  it('vents : centroïde sustain fort > doux (sax inversé avant)', () => {
    // avant : sax 369→378 Hz doux→fort (plat, puis inversé dès qu'on
    // ouvrait le pavillon), clarinette 267→284, cuivres 304→422
    for (const kind of ['sax', 'clarinet', 'brass'] as const) {
      const soft = renderWind(60, kind, { seconds: 1.4, velocity: 0.25, seed: 42, vibrato: 0.65 });
      const hard = renderWind(60, kind, { seconds: 1.4, velocity: 0.95, seed: 42, vibrato: 0.65 });
      expect(centroid(hard, 400, 500), kind).toBeGreaterThan(centroid(soft, 400, 500) * 1.15);
    }
  });

  it('cordes frottées : rayonnement ouvert en fort (paramètres app)', () => {
    // avant : centroïde la3 fort 566 Hz, air 0,18 % (cordes mates)
    const soft = renderBowedString(57, {
      seconds: 1.6, velocity: 0.35, seed: 42, vibrato: 0.75,
      bowPressure: 0.28 + 0.35 * 0.38, body: 0.55,
    });
    const hard = renderBowedString(57, {
      seconds: 1.6, velocity: 0.9, seed: 42, vibrato: 0.75,
      bowPressure: 0.28 + 0.9 * 0.38, body: 0.55,
    });
    expect(centroid(hard, 400, 500)).toBeGreaterThan(centroid(soft, 400, 500) * 1.5);
    expect(centroid(hard, 400, 500)).toBeGreaterThan(650); // mesuré 693 (avant ~520 à cette vélocité)
  });
});
