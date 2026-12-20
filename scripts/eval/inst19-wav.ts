// Démos avant/après lot inst19 (inf23) : gender/wurli/bell/handpan,
// partitions identiques (grave doux, répétitions doux/moyen, phrase
// doux→fort), enchaînement
// RoundRobin pas de 3 dans les deux modes, niveau égalisé en RMS
// par paire (même RMS avant/après, plafond crête commun).
// Avant = base fe1b8ed, après = ce worktree.
// Usage : jiti scripts/eval/inst18-wav.ts <outDir> <baseRoot>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SR = 44100;
const outDir = process.argv[2];
const baseRoot = process.argv[3];
if (!outDir || !baseRoot) {
  console.error('usage: inst19-wav.ts <outDir> <baseRoot>'); process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const here = new URL('../../', import.meta.url).pathname;

async function load(root: string) {
  const inst = await import(join(root, 'src/audio/dsp/instruments.ts'));
  const buf = await import(join(root, 'src/audio/engine/buffers.ts'));
  return { render: inst.renderModelNote, baseSeed: buf.modelBaseSeed, variants: buf.modelVariants };
}
const avant = await load(baseRoot);
const apres = await load(here);
const { encodeWav } = await import(join(here, 'src/audio/dsp/wav.ts'));

type Side = Awaited<ReturnType<typeof load>>;
interface Ev { t: number; midi: number; layer: number; take: number }

function renderMix(side: Side, model: string, seconds: number, events: Ev[]): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (const e of events) {
    const root = Math.round(e.midi / 3) * 3;
    const buf = side.render(model, root, e.layer, SR,
      { seed: side.baseSeed(model, root, e.layer), variant: e.take, pool: side.variants(model) });
    const s = Math.round(e.t * SR);
    for (let i = 0; i < buf.length && s + i < out.length; i++) out[s + i] += buf[i];
  }
  return out;
}

function stats(x: Float32Array): { rms: number; peak: number } {
  let e = 0, peak = 0;
  for (const v of x) { e += v * v; peak = Math.max(peak, Math.abs(v)); }
  return { rms: Math.sqrt(e / x.length), peak };
}

/** Paire égalisée RMS : même RMS cible, gain borné par la crête des deux. */
function pair(name: string, model: string, seconds: number, events: Ev[]): void {
  const a = renderMix(avant, model, seconds, events);
  const b = renderMix(apres, model, seconds, events);
  const sa = stats(a), sb = stats(b);
  const targetRms = Math.min(sa.rms, sb.rms);
  const gA = Math.min(targetRms / sa.rms, 0.89 / sa.peak);
  const gB = Math.min(targetRms / sb.rms, 0.89 / sb.peak);
  // si le plafond crête mord d'un côté, redescendre l'autre au même RMS
  const rmsA = sa.rms * gA, rmsB = sb.rms * gB;
  const common = Math.min(rmsA, rmsB);
  const fA = gA * (common / rmsA), fB = gB * (common / rmsB);
  for (let i = 0; i < a.length; i++) a[i] *= fA;
  for (let i = 0; i < b.length; i++) b[i] *= fB;
  writeFileSync(join(outDir, `${name}-avant.wav`), encodeWav({ sampleRate: SR, channels: [a] }, 16));
  writeFileSync(join(outDir, `${name}-apres.wav`), encodeWav({ sampleRate: SR, channels: [b] }, 16));
  console.log(name, `${seconds}s`,
    `RMS ${(20 * Math.log10(common)).toFixed(1)} dBFS`,
    `crêtes ${(20 * Math.log10(stats(a).peak)).toFixed(1)}/${(20 * Math.log10(stats(b).peak)).toFixed(1)} dBFS`);
}

/** 8 répétitions même note doux puis moyen (test clone), phrase doux→fort. */
function repeats(midi: number, gap = 0.42): Ev[] {
  const ev: Ev[] = [];
  // grave doux/moyen d'abord : c'est là que vivaient les pires paires
  for (let i = 0; i < 6; i++) ev.push({ t: i * gap, midi: midi - 12, layer: 0.3, take: (i * 3) % 4 });
  for (let i = 0; i < 8; i++) ev.push({ t: 6 * gap + 0.3 + i * gap, midi, layer: 0.15, take: (i * 3) % 4 });
  for (let i = 0; i < 8; i++) ev.push({ t: 14 * gap + 0.6 + i * gap, midi, layer: 0.66, take: (i * 3) % 4 });
  [0, 4, 7, 12, 7, 4, 0].forEach((d, i) => {
    ev.push({ t: 22 * gap + 0.9 + i * 0.34, midi: midi + d, layer: 0.15 + i * 0.14, take: (i * 3) % 4 });
  });
  return ev;
}

pair('inf23-gender', 'gender', 14.6, repeats(60, 0.5));
pair('inf23-wurli', 'wurli', 13.4, repeats(60));
pair('inf23-bell', 'bell', 14.6, repeats(60, 0.5));
pair('inf23-handpan', 'handpan', 14.6, repeats(60, 0.5));
