// Démos avant/après lot inst9 (inf13 lot E) : partitions identiques,
// rendu DSP direct (renderModelNote / renderBowedString / renderWind /
// renderDrum — les mêmes fonctions que le moteur met en cache),
// variantes round-robin 0..3 comme le pool de l'app. Aucun pack
// enregistré : c'est la synthèse seule qu'on compare.
// Usage : npx jiti scripts/eval/inst9-wav.ts <outDir>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderModelNote, type InstrumentModel } from '../../src/audio/dsp/instruments';
import { renderBowedString, renderWind } from '../../src/audio/dsp/realistic';
import { drumVariant, renderDrum } from '../../src/audio/dsp/drums';
import { drumSound } from '../../src/core/presets';
import { encodeWav } from '../../src/audio/dsp/wav';
import type { DrumType } from '../../src/core/types';

const SR = 44100;
const outDir = process.argv[2];
if (!outDir) { console.error('outDir requis'); process.exit(2); }
mkdirSync(outDir, { recursive: true });

interface Ev { t: number; buf: Float32Array; gain: number }
function mix(name: string, seconds: number, events: Ev[]): void {
  const out = new Float32Array(Math.round(seconds * SR));
  for (const e of events) {
    const s = Math.round(e.t * SR);
    for (let i = 0; i < e.buf.length && s + i < out.length; i++) out[s + i] += e.buf[i] * e.gain;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const g = peak > 0 ? 0.89 / peak : 1;
  for (let i = 0; i < out.length; i++) out[i] *= g;
  writeFileSync(join(outDir, `${name}.wav`), encodeWav({ sampleRate: SR, channels: [out] }, 16));
  console.log(name, `${seconds}s`);
}

/** Phrase modèle : arpège + répétitions même note (round-robin), nuances. */
function modelPhrase(model: InstrumentModel, base: number): Ev[] {
  const ev: Ev[] = [];
  const arp = [0, 4, 7, 12, 7, 4];
  arp.forEach((d, i) => ev.push({
    t: i * 0.42, gain: 0.9,
    buf: renderModelNote(model, base + d, 0.35 + (i % 3) * 0.3, SR, { variant: i % 4 }),
  }));
  for (let i = 0; i < 8; i++) ev.push({
    t: 2.7 + i * 0.3, gain: 0.9,
    buf: renderModelNote(model, base + 12, 0.66, SR, { variant: i % 4 }),
  });
  [0, 4, 7].forEach((d) => ev.push({
    t: 5.3, gain: 0.7, buf: renderModelNote(model, base + d, 0.85, SR, { variant: 1 }),
  }));
  return ev;
}

mix('01-piano', 8, modelPhrase('piano', 57));
mix('02-epiano-wurli', 8, [
  ...modelPhrase('epiano', 57),
  ...modelPhrase('wurli', 45).map((e) => ({ ...e, gain: e.gain * 0.55 })),
]);
mix('03-lames', 8, [
  ...modelPhrase('marimba', 60),
  ...modelPhrase('bell', 72).map((e) => ({ ...e, gain: e.gain * 0.5 })),
  ...modelPhrase('kalimba', 48).map((e) => ({ ...e, gain: e.gain * 0.5 })),
]);
mix('04-monde-modal', 8, [
  ...modelPhrase('mbira', 48),
  ...modelPhrase('balafon', 60).map((e) => ({ ...e, gain: e.gain * 0.55 })),
  ...modelPhrase('steelpan', 65).map((e) => ({ ...e, gain: e.gain * 0.45 })),
]);
{ // soutenus : cordes frottées + vents, nuances doux→fort
  const ev: Ev[] = [];
  [57, 60, 64, 62].forEach((midi, i) => ev.push({
    t: i * 1.5, gain: 0.8,
    buf: renderBowedString(midi, {
      seconds: 1.7, velocity: [0.35, 0.65, 0.9, 0.65][i], seed: 10 + i,
      vibrato: 0.75, bowPressure: 0.28 + [0.35, 0.65, 0.9, 0.65][i] * 0.38, body: 0.55,
    }),
  }));
  [69, 72, 76, 74].forEach((midi, i) => ev.push({
    t: i * 1.5 + 0.05, gain: 0.55,
    buf: renderWind(midi, 'flute', { seconds: 1.6, velocity: [0.35, 0.65, 0.9, 0.65][i], seed: 20 + i, vibrato: 0.65 }),
  }));
  [57, 60, 64, 62].forEach((midi, i) => ev.push({
    t: i * 1.5 + 6.1, gain: 0.7,
    buf: renderWind(midi, 'sax', { seconds: 1.6, velocity: [0.35, 0.65, 0.9, 0.65][i], seed: 30 + i, vibrato: 0.65 }),
  }));
  [48, 45, 43, 45].forEach((midi, i) => ev.push({
    t: i * 1.5 + 6.1, gain: 0.7,
    buf: renderBowedString(midi, {
      seconds: 1.7, velocity: 0.7, seed: 40 + i, vibrato: 0.75,
      bowPressure: 0.28 + 0.7 * 0.38, body: 0.75,
    }),
  }));
  mix('05-soutenus', 12.6, ev);
}
{ // membranes : pattern répété, variantes round-robin, ghost→accent
  const ev: Ev[] = [];
  const step = 0.24;
  const hits: Array<[DrumType, number[], number]> = [
    ['kick', [0, 4, 8, 12, 16, 20, 24, 28], 0.85],
    ['rim', [4, 12, 20, 28], 0.8],
    ['conga', [2, 6, 10, 14, 18, 22, 26, 30], 0.75],
    ['conga-muted', [3, 11, 19, 27], 0.5],
    ['cowbell', [0, 6, 12, 18, 24, 30], 0.55],
    ['tabla-bayan', [0, 8, 16, 24], 0.8],
    ['djembe-tone', [4, 10, 20, 26], 0.7],
    ['cajon-bass', [0, 16], 0.8],
  ];
  for (const [type, steps, vel] of hits) {
    steps.forEach((s, i) => ev.push({
      t: s * step, gain: 0.9,
      buf: renderDrum(drumVariant(drumSound(type), i % 4, vel), SR),
    }));
  }
  mix('06-membranes', 8.4, ev);
}
{ // couleur reggaeton : piano + nylon + cordes, boucle dembow-ish lente
  const ev: Ev[] = [];
  const chords = [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 55, 59]];
  chords.forEach((ch, bar) => {
    ch.forEach((midi) => ev.push({
      t: bar * 1.6, gain: 0.55, buf: renderModelNote('piano', midi, 0.66, SR, { variant: bar }),
    }));
    [0, 0.4, 0.8, 1.2].forEach((dt, i) => ev.push({
      t: bar * 1.6 + dt, gain: 0.6,
      buf: renderModelNote('nylon', ch[i % 3] + 12, 0.55 + i * 0.1, SR, { variant: i }),
    }));
    ch.forEach((midi) => ev.push({
      t: bar * 1.6, gain: 0.4,
      buf: renderBowedString(midi + 12, {
        seconds: 1.7, velocity: 0.65, seed: 50 + bar, vibrato: 0.75,
        bowPressure: 0.28 + 0.65 * 0.38, body: 0.55,
      }),
    }));
  });
  mix('07-reggaeton-sources', 7.6, ev);
}
