// Démos avant/après lot inst16 (inf20) : piano/epiano/oud/sitar/
// tanpura/kora/gender (pires enchaînées RR de l'audit 34 familles),
// partitions identiques, enchaînement RoundRobin pas de 3 dans les
// deux modes. Avant = base db5e4fb, après = ce worktree. Usage :
// jiti scripts/eval/inst16-wav.ts <avant|apres> <outDir> <srcRoot>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SR = 44100;
const mode = process.argv[2];
const outDir = process.argv[3];
const srcRoot = process.argv[4] ?? new URL('../../', import.meta.url).pathname;
if ((mode !== 'avant' && mode !== 'apres') || !outDir) {
  console.error('usage: inst16-wav.ts <avant|apres> <outDir> <srcRoot>'); process.exit(2);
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

/** 8 répétitions même note doux puis moyen (test clone), phrase doux→fort. */
function repeats(model: string, midi: number, gap = 0.42): Ev[] {
  const pool = modelVariants(model);
  const ev: Ev[] = [];
  for (let i = 0; i < 8; i++) {
    ev.push({ t: i * gap, buf: note(model, midi, 0.15, (i * 3) % pool), gain: 1 });
  }
  for (let i = 0; i < 8; i++) {
    ev.push({ t: 8 * gap + 0.3 + i * gap, buf: note(model, midi, 0.66, (i * 3) % pool), gain: 1 });
  }
  [0, 4, 7, 12, 7, 4, 0].forEach((d, i) => {
    ev.push({ t: 16 * gap + 0.6 + i * 0.34, buf: note(model, midi + d, 0.15 + i * 0.14, (i * 3) % pool), gain: 1 });
  });
  return ev;
}
mix('inf20-piano', 10.2, repeats('piano', 60));
mix('inf20-epiano', 10.2, repeats('epiano', 60));
mix('inf20-oud', 10.2, repeats('oud', 60));
mix('inf20-sitar', 10.2, repeats('sitar', 60));
mix('inf20-tanpura', 11.4, repeats('tanpura', 48, 0.5));
mix('inf20-kora', 10.2, repeats('kora', 60));
mix('inf20-gender', 11.4, repeats('gender', 60, 0.5));
