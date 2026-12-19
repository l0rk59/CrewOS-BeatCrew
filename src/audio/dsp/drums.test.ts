// Réalisme des instruments — lot B (drums, percussions du monde, 808).
// Verdict Lorenzo 2026-12-17 : « trop faux instruments ». Ces tests mesurent
// ce qui sonnait faux, avec les valeurs d'avant en commentaire :
//   * variantes round-robin quasi identiques sur les percussions tonales
//     (corrélation 0,87-0,97 : modes en phase 0, seul le bruit changeait) ;
//   * ghost notes à peine plus sombres que les accents (centroïde -2 %) ;
//   * aucun bruit de contact sur membranes/slaps (1 % d'énergie > 2 kHz
//     dans l'attaque d'un slap de djembé) ;
//   * hats/cymbales à 99 % au-dessus de 6 kHz, sans corps ni ping ;
//   * queues tronquées (t-40 dB = durée du buffer) et openhat de 2 s.
// Seuils posés avec marge sous les mesures après correction.

import { describe, expect, it } from 'vitest';
import { drumKey, drumVariant, hitVariant, renderDrum } from './drums';
import type { DrumModel, DrumSound, DrumType } from '../../core/types';

const SR = 44100;
const base = (type: DrumType, model?: DrumModel): DrumSound => ({
  type, tune: 0, decay: 1, tone: 0.5, punch: 0.6, drive: 0.2, noise: 0.5, seed: 42, model,
});

/** Spectre de magnitude (FFT 8192, fenêtre de Hann) sur une fenêtre ms. */
function spectrum(x: Float32Array, fromMs: number, lenMs: number): Float64Array {
  const N = 8192;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const from = Math.floor((fromMs / 1000) * SR);
  const n = Math.min(Math.floor((lenMs / 1000) * SR), N, x.length - from);
  for (let i = 0; i < n; i++) {
    re[i] = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1)));
  }
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const ang = (-2 * Math.PI) / size;
    for (let i = 0; i < N; i += size) {
      for (let k = 0; k < size / 2; k++) {
        const c = Math.cos(ang * k);
        const s = Math.sin(ang * k);
        const a = i + k;
        const b = a + size / 2;
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
  const mag = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

/** Part d'énergie (%) dans [lo, hi) Hz sur la fenêtre donnée. */
function bandShare(x: Float32Array, lo: number, hi: number, fromMs = 0, lenMs = 400): number {
  const mag = spectrum(x, fromMs, lenMs);
  let e = 0;
  let tot = 0;
  for (let i = 0; i < mag.length; i++) {
    const f = (i / 8192) * SR;
    const v = mag[i] * mag[i];
    tot += v;
    if (f >= lo && f < hi) e += v;
  }
  return tot > 0 ? (e / tot) * 100 : 0;
}

function centroid(x: Float32Array): number {
  const mag = spectrum(x, 0, 300);
  let num = 0;
  let den = 0;
  for (let i = 1; i < mag.length; i++) {
    num += ((i / 8192) * SR) * mag[i];
    den += mag[i];
  }
  return num / Math.max(1e-9, den);
}

/** Dernier instant (ms) où l'enveloppe RMS 5 ms dépasse -40 dB de son max. */
function t40(x: Float32Array): number {
  const win = Math.floor(0.005 * SR);
  const env: number[] = [];
  let max = 0;
  for (let i = 0; i + win <= x.length; i += win) {
    let e = 0;
    for (let j = i; j < i + win; j++) e += x[j] * x[j];
    const r = Math.sqrt(e / win);
    env.push(r);
    max = Math.max(max, r);
  }
  let last = 0;
  env.forEach((r, i) => { if (r > max * 0.01) last = i; });
  return ((last + 1) * win / SR) * 1000;
}

function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.max(1e-12, Math.sqrt(aa * bb));
}

/** Corrélation moyenne entre les 4 variantes round-robin (anti-mitraillette). */
function meanVariantCorr(type: DrumType, model?: DrumModel): number {
  const vs = [0, 1, 2, 3].map((v) => renderDrum(drumVariant(base(type, model), v, 0.95), SR));
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) { sum += Math.abs(corr(vs[i], vs[j])); cnt++; }
  }
  return sum / cnt;
}

function goertzel(x: Float32Array, f: number, fromMs: number, toMs: number): number {
  const a = Math.floor((fromMs / 1000) * SR);
  const b = Math.min(x.length, Math.floor((toMs / 1000) * SR));
  const coeff = 2 * Math.cos((2 * Math.PI * f) / SR);
  let s1 = 0;
  let s2 = 0;
  for (let i = a; i < b; i++) {
    const s0 = x[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2)) / (b - a);
}

function peakFreq(x: Float32Array, lo: number, hi: number, fromMs: number, toMs: number): number {
  let best = lo;
  let bv = 0;
  for (let f = lo; f <= hi; f *= 1.01) {
    const v = goertzel(x, f, fromMs, toMs);
    if (v > bv) { bv = v; best = f; }
  }
  return best;
}

describe('drums — déterminisme et santé du rendu', () => {
  it('même graine = même échantillon, bit à bit', () => {
    for (const t of ['kick', 'snare', 'hat', 'djembe-slap', 'tabla-bayan'] as DrumType[]) {
      const a = renderDrum(base(t, 'acoustic'), SR);
      const b = renderDrum(base(t, 'acoustic'), SR);
      expect(a.length).toBe(b.length);
      expect(a.every((v, i) => v === b[i])).toBe(true);
    }
  });

  // Lot fiab2 : éclaté par machine — un seul test de 240 rendus
  // dépassait le timeout par défaut (30 s) sous charge parallèle
  // (31,9 s murales, aucune assertion en échec). Même couverture,
  // mêmes assertions, travail réparti entre workers.
  const types: DrumType[] = [
    'kick', 'kick808', 'snare', 'clap', 'snap', 'rim', 'hat', 'openhat', 'ride', 'crash',
    'tom', 'conga', 'perc', 'cowbell', 'shaker', 'woodblock', 'bongo', 'tambourine', 'clave',
    'triangle', 'riser', 'impact', 'darbuka-dum', 'darbuka-tek', 'darbuka-ka', 'tabla-dayan',
    'tabla-bayan', 'djembe-bass', 'djembe-tone', 'djembe-slap', 'cajon-bass', 'cajon-slap',
    'palmas', 'timbale', 'agogo', 'guiro', 'shekere', 'riq', 'conga-slap', 'conga-muted',
  ];
  const models: Array<DrumModel | undefined> = [undefined, 'analog', 'digital', 'acoustic', 'dusty', 'hard'];
  for (const m of models) {
    it(`tous les types × machine ${m ?? 'classic'} : fini, borné, non vide`, () => {
      for (const t of types) {
        const x = renderDrum(base(t, m), SR);
        expect(x.length, `${t}/${m}`).toBeGreaterThan(200);
        let peak = 0;
        let finite = true;
        for (const v of x) {
          if (!Number.isFinite(v)) finite = false;
          peak = Math.max(peak, Math.abs(v));
        }
        expect(finite, `${t}/${m}`).toBe(true);
        expect(peak, `${t}/${m}`).toBeGreaterThan(0.05);
        expect(peak, `${t}/${m}`).toBeLessThanOrEqual(0.96);
      }
    });
  }

  it('les percussions du monde changent de couleur selon la machine', () => {
    // avant : analog/digital/hard retombaient sur le rendu classic identique
    const classic = renderDrum(base('djembe-tone'), SR);
    for (const m of ['analog', 'digital', 'hard'] as DrumModel[]) {
      const x = renderDrum(base('djembe-tone', m), SR);
      expect(Math.abs(corr(classic, x)), m).toBeLessThan(0.98);
    }
  });
});

describe('drums — variation par frappe (anti-mitraillette)', () => {
  it('les variantes round-robin diffèrent vraiment, même tonales', () => {
    // avant : kick acoustic 0,97 · tabla-bayan 0,87 · conga-slap 0,87 · riq 0,87
    expect(meanVariantCorr('kick', 'acoustic')).toBeLessThan(0.65);
    expect(meanVariantCorr('snare', 'acoustic')).toBeLessThan(0.55);
    expect(meanVariantCorr('tabla-bayan')).toBeLessThan(0.7);
    expect(meanVariantCorr('djembe-tone')).toBeLessThan(0.55);
    expect(meanVariantCorr('conga-slap')).toBeLessThan(0.55);
    expect(meanVariantCorr('riq')).toBeLessThan(0.55);
    // lot inst9 : membranes classic encore clones (kick 0,66, rim
    // 0,70, cowbell paires 0,99, conga-muted 0,81 mesurés avant)
    expect(meanVariantCorr('kick')).toBeLessThan(0.45);
    expect(meanVariantCorr('rim')).toBeLessThan(0.45);
    expect(meanVariantCorr('cowbell')).toBeLessThan(0.45);
    expect(meanVariantCorr('tom')).toBeLessThan(0.45);
    expect(meanVariantCorr('conga-muted')).toBeLessThan(0.7);
    expect(meanVariantCorr('cajon-bass')).toBeLessThan(0.7);
  });

  it('hitVariant est déterministe et couvre les 4 variantes', () => {
    const seen = new Set<number>();
    for (let step = 0; step < 64; step++) {
      const v = hitVariant('track-1', step);
      expect(v).toBe(hitVariant('track-1', step));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(4);
      seen.add(v);
    }
    expect(seen.size).toBe(4);
  });
});

describe('drums — couches de vélocité timbrales (ghost feutré)', () => {
  it('drumVariant : le ghost est plus sombre, moins punchy, plus court', () => {
    const p = base('snare', 'acoustic');
    const ghost = drumVariant(p, 0, 0.22);
    const soft = drumVariant(p, 0, 0.5);
    const hard = drumVariant(p, 0, 0.95);
    expect(hard).toBe(p); // l'accent variante 0 = le son de référence
    expect(ghost.tone).toBeLessThan(soft.tone);
    expect(ghost.punch).toBeLessThan(soft.punch);
    expect(ghost.noise).toBeLessThan(soft.noise);
    expect(ghost.decay).toBeLessThan(soft.decay);
    // 4 variantes × 4 couches = 16 clés de cache distinctes
    const keys = new Set<string>();
    for (let v = 0; v < 4; v++) {
      for (const vel of [0.2, 0.5, 0.72, 0.95]) keys.add(drumKey(drumVariant(p, v, vel)));
    }
    expect(keys.size).toBe(16);
  });

  it('le ghost sonne plus sombre que l accent (centroïde)', () => {
    // avant : -2 % environ (hat 12217→12432 Hz, snare acoustic -1,7 %)
    for (const [t, m] of [['snare', undefined], ['hat', undefined], ['djembe-slap', undefined], ['kick', undefined]] as Array<[DrumType, DrumModel | undefined]>) {
      const ghost = renderDrum(drumVariant(base(t, m), 0, 0.22), SR);
      const hard = renderDrum(drumVariant(base(t, m), 0, 0.95), SR);
      expect(centroid(ghost), t).toBeLessThan(centroid(hard) * 0.95);
    }
  });
});

describe('drums — bruit de contact et corps', () => {
  it('les slaps ont un crack d attaque large bande', () => {
    // part d énergie > 2 kHz dans les 8 premières ms ; avant ~1 %
    for (const t of ['djembe-slap', 'conga-slap', 'darbuka-tek', 'cajon-slap'] as DrumType[]) {
      const x = renderDrum(base(t), SR);
      expect(bandShare(x, 2000, 22050, 0, 8), t).toBeGreaterThan(1.8);
    }
  });

  it('les hats ont un corps (chick) sous le shimmer', () => {
    // avant : 99 % de l énergie au-dessus de 6 kHz (classic/analog/digital)
    for (const m of [undefined, 'analog', 'acoustic'] as Array<DrumModel | undefined>) {
      const x = renderDrum(base('hat', m), SR);
      expect(bandShare(x, 250, 6000), String(m)).toBeGreaterThan(8);
    }
    for (const m of ['digital', 'hard'] as DrumModel[]) {
      const x = renderDrum(base('hat', m), SR);
      expect(bandShare(x, 250, 6000), m).toBeGreaterThan(4);
    }
  });

  it('la ride a un ping grave-médium, pas qu un souffle aigu', () => {
    for (const m of [undefined, 'analog', 'digital', 'acoustic'] as Array<DrumModel | undefined>) {
      const x = renderDrum(base('ride', m), SR);
      expect(bandShare(x, 250, 2000), String(m)).toBeGreaterThan(8);
    }
  });

  it('la snare analog a des timbres (avant 92 % sous 250 Hz)', () => {
    const x = renderDrum(base('snare', 'analog'), SR);
    expect(bandShare(x, 2000, 22050)).toBeGreaterThan(25);
    expect(bandShare(x, 60, 250)).toBeGreaterThan(12); // le corps reste là
  });

  it('le riq a des cymbalettes audibles (avant 0,1 % au-dessus de 6 kHz)', () => {
    const x = renderDrum(base('riq'), SR);
    expect(bandShare(x, 6000, 22050)).toBeGreaterThan(1.5);
  });
});

describe('drums — décroissances plausibles', () => {
  it('les percussions du monde s éteignent dans leur buffer', () => {
    // avant : t-40 dB = durée du buffer (queue tronquée par le fade)
    for (const t of ['djembe-tone', 'djembe-slap', 'tabla-dayan', 'cajon-bass', 'conga-slap', 'timbale'] as DrumType[]) {
      const x = renderDrum(base(t), SR);
      expect(t40(x), t).toBeLessThan((x.length / SR) * 1000 * 0.97);
    }
  });

  it('hat sec, openhat contenu, 808 long, muted plus court que slap', () => {
    expect(t40(renderDrum(base('hat'), SR))).toBeLessThan(200);
    // avant : openhat acoustic t-40 dB à 1995 ms
    expect(t40(renderDrum(base('openhat', 'acoustic'), SR))).toBeLessThan(1500);
    expect(t40(renderDrum(base('kick808'), SR))).toBeGreaterThan(700);
    expect(t40(renderDrum(base('conga-muted'), SR)))
      .toBeLessThan(t40(renderDrum(base('conga-slap'), SR)));
  });
});

describe('drums — articulations du monde et 808', () => {
  it('djembé : basse Helmholtz ~74 Hz, ton ~305, slap ~700', () => {
    // acoustique mesurée : basse 65-80 Hz (fût), ton 300-420, slap 700-1000.
    // Avant : ton 196 Hz, slap 340 Hz — un bongo.
    expect(peakFreq(renderDrum(base('djembe-bass'), SR), 40, 1600, 10, 200)).toBeLessThan(110);
    const tone = peakFreq(renderDrum(base('djembe-tone'), SR), 40, 1600, 10, 200);
    expect(tone).toBeGreaterThan(260);
    expect(tone).toBeLessThan(400);
    const slap = peakFreq(renderDrum(base('djembe-slap'), SR), 40, 1600, 10, 200);
    expect(slap).toBeGreaterThan(550);
    expect(slap).toBeLessThan(950);
  });

  it('bayan : le talon fait monter la hauteur (gamak)', () => {
    const x = renderDrum(base('tabla-bayan'), SR);
    const early = peakFreq(x, 80, 240, 20, 90);
    const late = peakFreq(x, 80, 260, 280, 430);
    expect(late).toBeGreaterThan(early * 1.03);
  });

  it('808 : harmoniques de saturation et soupir descendant', () => {
    const x = renderDrum(base('kick808'), SR);
    // grit : la 3e harmonique existe (une sinusoïde pure n en a pas)
    expect(goertzel(x, 138, 50, 300)).toBeGreaterThan(goertzel(x, 46, 50, 300) * 0.05);
    // sigh : la queue est plus grave que l attaque
    expect(peakFreq(x, 30, 200, 400, 800)).toBeLessThan(peakFreq(x, 30, 200, 5, 60));
  });
});
