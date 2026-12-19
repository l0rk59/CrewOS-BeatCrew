// Démos avant/après lot inst11 (inf15) : partitions identiques,
// enchaînement RoundRobin pas de 3 dans les deux modes. Avant =
// code base afa3960 (arbre principal), après = ce worktree.
// Usage : jiti scripts/eval/inst11-wav.ts <avant|apres> <outDir> <srcRoot>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SR = 44100;
const mode = process.argv[2];
const outDir = process.argv[3];
const srcRoot = process.argv[4] ?? new URL('../../', import.meta.url).pathname;
if ((mode !== 'avant' && mode !== 'apres') || !outDir) {
  console.error('usage: inst11-wav.ts <avant|apres> <outDir> <srcRoot>'); process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const { renderModelNote } = await import(join(srcRoot, 'src/audio/dsp/instruments.ts'));
const { modelBaseSeed, modelVariants } = await import(join(srcRoot, 'src/audio/engine/buffers.ts'));
const { encodeWav } = await import(join(srcRoot, 'src/audio/dsp/wav.ts'));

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

function note(model: string, midi: number, layer: number, take: number): Float32Array {
  const root = Math.round(midi / 3) * 3;
  return renderModelNote(model, root, layer, SR,
    { seed: modelBaseSeed(model, root, layer), variant: take, pool: modelVariants(model) });
}

/** 8 répétitions même note doux puis moyen (test clone), arpège. */
function repeats(model: string, midi: number): Ev[] {
  const pool = modelVariants(model);
  const ev: Ev[] = [];
  for (let i = 0; i < 8; i++) {
    ev.push({ t: i * 0.42, buf: note(model, midi, 0.3, (i * 3) % pool), gain: 1 });
  }
  for (let i = 0; i < 8; i++) {
    ev.push({ t: 3.6 + i * 0.42, buf: note(model, midi, 0.66, (i * 3) % pool), gain: 1 });
  }
  [0, 4, 7, 12, 7, 4, 0].forEach((d, i) => {
    ev.push({ t: 7.3 + i * 0.34, buf: note(model, midi + d, i % 2 ? 1 : 0.33, (i * 3) % pool), gain: 1 });
  });
  return ev;
}
mix('01-marimba-repetitions', 10.2, repeats('marimba', 60));
mix('02-xylophone-repetitions', 10.2, repeats('xylophone', 72));
mix('03-kalimba-repetitions', 10.2, repeats('kalimba', 60));
mix('04-mbira-repetitions', 10.2, repeats('mbira', 60));
mix('05-musicbox-repetitions', 10.2, repeats('musicbox', 72));
mix('06-ngoni-repetitions', 10.2, repeats('ngoni', 60));
