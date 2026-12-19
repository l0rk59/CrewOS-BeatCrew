// Lot inst10 (inf14) : paires clones dans le pool réel de l'app,
// attaque archet inversée, souffle des vents absent, membranes
// monde clones, téléchargement manuel de modèle sans service
// premier plan, verdict verbal aux formes naturelles.
// Mesures avant (scripts/eval/inst10-diag.ts, pool app racines
// 48/60/72 couche 0,66) : pire paire celesta/wurli 0,98,
// xylophone 0,97, piano 0,96, mbira 0,95 ; HF attaque archet
// doux 0,16 / fort 0,02 ; air sustain fort flûte 0,03 %,
// clarinette 0,01 % ; conga corr moy 0,33, timbale 0,33.
// Aucun instrument déclaré au niveau : seuils sous les mesures
// après, pas des preuves d'oreille.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderModelNote, type InstrumentModel } from '../src/audio/dsp/instruments';
import { modelBaseSeed, modelVariants, RoundRobin } from '../src/audio/engine/buffers';
import { renderBowedString, renderWind } from '../src/audio/dsp/realistic';
import { drumVariant, renderDrum } from '../src/audio/dsp/drums';
import { drumSound } from '../src/core/presets';
import { crewChatIntent } from '../src/integration/crew-chat';

const SR = 44100;
function corr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.max(1e-12, Math.sqrt(aa * bb));
}
function poolStats(model: InstrumentModel, root: number): [number, number] {
  const pool = modelVariants(model);
  const takes = Array.from({ length: pool }, (_, v) =>
    renderModelNote(model, root, 0.66, SR, { seed: modelBaseSeed(model, root, 0.66), variant: v, pool }));
  let sum = 0, mx = -1, n = 0;
  for (let i = 0; i < pool; i++) for (let j = i + 1; j < pool; j++) {
    const c = corr(takes[i], takes[j]); sum += c; mx = Math.max(mx, c); n++;
  }
  return [sum / n, mx];
}
function attackHf(x: Float32Array): number {
  const n = Math.round(0.012 * SR); let d = 0, s = 0;
  for (let i = 1; i < n; i++) { d += (x[i] - x[i - 1]) ** 2; s += x[i] ** 2; }
  return Math.sqrt(d / Math.max(s, 1e-12));
}
function airShare(x: Float32Array): number {
  const N = 8192, re = new Float64Array(N), im = new Float64Array(N);
  const start = Math.round(0.4 * SR);
  const n = Math.min(N, Math.round(0.5 * SR), x.length - start);
  for (let i = 0; i < n; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len) for (let j = 0; j < len / 2; j++) {
      const wr = Math.cos(ang * j), wi = Math.sin(ang * j);
      const ur = re[i + j], ui = im[i + j];
      const vr = re[i + j + len / 2] * wr - im[i + j + len / 2] * wi;
      const vi = re[i + j + len / 2] * wi + im[i + j + len / 2] * wr;
      re[i + j] = ur + vr; im[i + j] = ui + vi;
      re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
    }
  }
  let den = 0, air = 0;
  for (let k = 2; k < N / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    den += p; if ((k * SR) / N > 6000) air += p;
  }
  return air / Math.max(den, 1e-12);
}

describe('inst10 pool stratifié : plus de paire clone dans le pool app', () => {
  it('pool 4 (claviers) : pire paire sous 0,80, moyenne basse', () => {
    for (const m of ['piano', 'epiano', 'wurli', 'handpan'] as InstrumentModel[]) {
      for (const root of [48, 60, 72]) {
        const [mean, mx] = poolStats(m, root);
        expect(mx, `${m}@${root} pire paire`).toBeLessThan(0.8);
        expect(mean, `${m}@${root} moyenne`).toBeLessThan(0.35);
      }
    }
  });

  it('pool 8 (lames) : pire paire sous 0,95, moyenne quasi nulle', () => {
    // avant : 0,93-0,98 sur ces familles ; le fondamental dominant
    // d'une lame garde une paire haute, dite honnêtement
    for (const m of ['celesta', 'xylophone', 'mbira', 'musicbox', 'marimba'] as InstrumentModel[]) {
      for (const root of [48, 60, 72]) {
        const [mean, mx] = poolStats(m, root);
        expect(mx, `${m}@${root} pire paire`).toBeLessThan(0.95);
        expect(Math.abs(mean), `${m}@${root} moyenne`).toBeLessThan(0.3);
      }
    }
  });

  it('round-robin en pas de 3 : jamais deux prises adjacentes de suite', () => {
    const rr = new RoundRobin();
    const seq8 = Array.from({ length: 8 }, () => rr.next('k', 8));
    expect(new Set(seq8).size).toBe(8);
    for (let i = 1; i < seq8.length; i++) {
      expect(Math.abs(seq8[i] - seq8[i - 1])).not.toBe(1);
    }
    const rr2 = new RoundRobin();
    expect(Array.from({ length: 4 }, () => rr2.next('k', 2))).toEqual([0, 1, 0, 1]);
  });

  it('déterminisme : même base + même prise = même buffer', () => {
    const a = renderModelNote('marimba', 60, 0.66, SR, { seed: 1234, variant: 3, pool: 8 });
    const b = renderModelNote('marimba', 60, 0.66, SR, { seed: 1234, variant: 3, pool: 8 });
    expect(b).toEqual(a);
  });
});

describe('inst10 soutenus : morsure archet et souffle des vents', () => {
  it('archet fort mord plus que doux (HF attaque non inversé)', () => {
    for (const midi of [48, 57]) {
      const soft = renderBowedString(midi, { seconds: 1.2, velocity: 0.25, seed: 42, bowPressure: 0.375 });
      const hard = renderBowedString(midi, { seconds: 1.2, velocity: 0.95, seed: 42, bowPressure: 0.64 });
      expect(attackHf(hard), `bowed${midi}`).toBeGreaterThan(attackHf(soft));
    }
  });

  it('flûte/clarinette fort : air de souffle présent, doux quasi absent', () => {
    const fluteSoft = renderWind(72, 'flute', { seconds: 1.4, velocity: 0.25, seed: 42 });
    const fluteHard = renderWind(72, 'flute', { seconds: 1.4, velocity: 0.95, seed: 42 });
    expect(airShare(fluteHard)).toBeGreaterThan(0.001);
    expect(airShare(fluteHard)).toBeGreaterThan(airShare(fluteSoft) * 3);
    const clarHard = renderWind(60, 'clarinet', { seconds: 1.4, velocity: 0.95, seed: 42 });
    expect(airShare(clarHard)).toBeGreaterThan(0.0002);
  });
});

describe('inst10 drums membranes : dispersion de frappe élargie', () => {
  it('conga/timbale/bongo : corrélation moyenne des variantes basse', () => {
    for (const kind of ['conga', 'timbale', 'bongo', 'cajon-slap'] as const) {
      const base = drumSound(kind);
      const takes = [0, 1, 2, 3].map((v) => renderDrum(drumVariant(base, v, 0.8), SR));
      let sum = 0, n = 0;
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { sum += corr(takes[i], takes[j]); n++; }
      expect(sum / n, kind).toBeLessThan(0.25);
    }
  });
});

describe('inst10 téléchargements/cerveau : câblages', () => {
  it('téléchargement manuel de modèle sous bail foreground', () => {
    const store = readFileSync(new URL('../src/localai/store.ts', import.meta.url), 'utf8');
    expect(store).toContain('withDownloadForeground(`model:${model.id}`');
    const svc = readFileSync(new URL(
      '../android/app/src/main/java/app/beatcrew/studio/DownloadForegroundService.java',
      import.meta.url), 'utf8');
    expect(svc).toContain('wakeRenewal');
    expect(svc).toContain('removeCallbacks(wakeRenewal)');
  });

  it('verdict verbal formes naturelles, ambigu jamais verdict', () => {
    for (const t of ['on garde ce morceau', 'ok je le garde', "j'aime bien ce morceau",
      'ça me plaît', 'je kiffe ça', 'je le garde celui-là', "c'est validé"]) {
      expect(crewChatIntent(t), t).toBe('verdict-kept');
    }
    for (const t of ['on jette', 'vire-le', 'ça me plaît pas', 'je kiffe pas ça', 'non, je le jette']) {
      expect(crewChatIntent(t), t).toBe('verdict-discarded');
    }
    for (const t of ['bof', 'nul', 'garde ça en tête', "j'aime le sombre", 'pas ouf']) {
      expect(crewChatIntent(t), t).not.toBe('verdict-kept');
      expect(crewChatIntent(t), t).not.toBe('verdict-discarded');
    }
  });
});
