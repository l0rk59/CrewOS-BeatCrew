// Démos avant/après lot inst10 (inf14) : partitions identiques.
// Mode avant : anciennes graines de pool (seed = graine de prise,
// enchaînement 0,1,2,3…) rendu depuis la base d288546.
// Mode après : base + index de prise + pool (geste stratifié),
// enchaînement en pas de 3 comme le RoundRobin de l'app.
// Usage : jiti scripts/eval/inst10-wav.ts <avant|apres> <outDir>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { modelVariantSeed, renderModelNote, type InstrumentModel } from '../../src/audio/dsp/instruments';
import { renderBowedString, renderWind } from '../../src/audio/dsp/realistic';
import { drumVariant, renderDrum } from '../../src/audio/dsp/drums';
import { drumSound } from '../../src/core/presets';
import { hash32 } from '../../src/core/util';
import { encodeWav } from '../../src/audio/dsp/wav';
import type { DrumType } from '../../src/core/types';

const SR = 44100;
const mode = process.argv[2];
const outDir = process.argv[3];
if ((mode !== 'avant' && mode !== 'apres') || !outDir) {
  console.error('usage: inst10-wav.ts <avant|apres> <outDir>'); process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const POOL8 = new Set(['marimba', 'kalimba', 'xylophone', 'balafon', 'musicbox', 'mbira', 'saron', 'glockenspiel', 'celesta', 'steelpan', 'ngoni', 'pizzicato']);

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
  writeFileSync(join(outDir, `${name}-${mode}.wav`), encodeWav({ sampleRate: SR, channels: [out] }, 16));
  console.log(name, mode, `${seconds}s`);
}

function note(model: InstrumentModel, midi: number, layer: number, take: number): Float32Array {
  const root = Math.round(midi / 3) * 3;
  const pool = POOL8.has(model) ? 8 : 4;
  const base = hash32(`${model}|${root}|${layer}`);
  return mode === 'avant'
    ? renderModelNote(model, root, layer, SR, { seed: modelVariantSeed(base, take) })
    : renderModelNote(model, root, layer, SR, { seed: base, variant: take, pool });
}
const takeAt = (i: number, pool: number) => (mode === 'avant' ? i % pool : (i * 3) % pool);

/** Répétitions même note (le test clone) + arpège, deux nuances. */
function repeats(model: InstrumentModel, midi: number): Ev[] {
  const pool = POOL8.has(model) ? 8 : 4;
  const ev: Ev[] = [];
  for (let i = 0; i < 8; i++) {
    ev.push({ t: i * 0.42, buf: note(model, midi, 0.66, takeAt(i, pool)), gain: 1 });
  }
  [0, 4, 7, 12, 7, 4, 0].forEach((d, i) => {
    ev.push({ t: 3.6 + i * 0.34, buf: note(model, midi + d, i % 2 ? 1 : 0.33, takeAt(i, pool)), gain: 1 });
  });
  return ev;
}
mix('01-marimba-repetitions', 6.5, repeats('marimba', 60));
mix('02-celesta-repetitions', 6.5, repeats('celesta', 72));
mix('03-piano-repetitions', 6.5, repeats('piano', 60));
mix('04-mbira-repetitions', 6.5, repeats('mbira', 60));

// Archet doux puis fort (morsure) + flûte/clarinette fort (souffle)
mix('05-archet-doux-fort', 5, [
  { t: 0, buf: renderBowedString(57, { seconds: 2.2, velocity: 0.25, seed: 42, vibrato: 0.75, bowPressure: 0.375, body: 0.55 }), gain: 1 },
  { t: 2.4, buf: renderBowedString(57, { seconds: 2.2, velocity: 0.95, seed: 42, vibrato: 0.75, bowPressure: 0.64, body: 0.55 }), gain: 1 },
]);
mix('06-flute-clarinette-fort', 5, [
  { t: 0, buf: renderWind(72, 'flute', { seconds: 2.2, velocity: 0.95, seed: 42 }), gain: 0.8 },
  { t: 2.4, buf: renderWind(60, 'clarinet', { seconds: 2.2, velocity: 0.95, seed: 42 }), gain: 0.8 },
]);

// Membranes répétées variantes 0..3
function drumRepeats(kind: DrumType): Ev[] {
  const base = drumSound(kind);
  return Array.from({ length: 8 }, (_, i) => ({
    t: i * 0.4, buf: renderDrum(drumVariant(base, i % 4, 0.8), SR), gain: 1,
  }));
}
mix('07-conga-repetitions', 3.6, drumRepeats('conga'));
mix('08-kick-repetitions', 3.6, drumRepeats('kick'));
