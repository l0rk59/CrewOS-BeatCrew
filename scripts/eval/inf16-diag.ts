// Diag inf16 (2026-12-19) : cause de l'écart LUFS fenêtres→morceau
// et attribution stems boue/corps/air, sur les projets produits v18b
// (mêmes graines). Modes :
//   windows <project.json> : LUFS poolé fenêtres livraison (milieu-128,
//     froid) vs pré-roll 32 pas jeté vs +sonde frontière poolée,
//     bandes combinées, TP fenêtres/frontière.
//   stems <project.json> : fenêtre du hook (128 pas milieu de la plus
//     longue section pleine), chaque piste seule master neutre :
//     énergie relative et parts de bandes du stem.
// Usage : V7_WEB_AUDIO=.../index.mjs npx jiti scripts/eval/inf16-diag.ts windows|stems <projet.json>
import { readFileSync } from 'node:fs';
import { bandShares, combineBandShares, gatedLufsFromBlocks, measureLoudness } from '../../src/audio/dsp/analysis';
import { boundaryTpWindow, deliveryWindows } from '../../src/agents/music/mixing';
import { sectionSpans } from '../../src/core/timeline';
import { SampleStore } from '../../src/audio/samples';
import { loadNodeWebAudio } from './node-audio-polyfill';
import type { Project } from '../../src/core/types';

const [mode, file] = process.argv.slice(2);
const raw = JSON.parse(readFileSync(file, 'utf8')) as { project?: Project } | Project;
const p = ('project' in raw && raw.project ? raw.project : raw) as Project;
const { renderProject } = await loadNodeWebAudio();
const samples = new SampleStore();
const pct = (x: number) => Math.round(x * 1000) / 10;
const bands = (s: ReturnType<typeof bandShares>) =>
  [s.sub, s.low, s.lowMid, s.mid, s.presence, s.air].map(pct).join('/');

async function render(fromStep: number, toStep: number, extra: object = {}) {
  return renderProject(p, {
    mode: 'song', sampleRate: 44100, tail: 0.5, fromStep, toStep,
    warm: 'essential', samples, ...extra,
  } as never);
}

if (mode === 'windows') {
  const spans = sectionSpans(p);
  const windows = deliveryWindows(spans);
  const totalSteps = spans.reduce((a, s) => Math.max(a, s.end), 0);
  console.log(`${file} genre=${p.genre} bpm=${p.bpm} pas=${totalSteps} fenêtres=${windows.length} drive=${p.master.drive} plafond=${p.master.ceiling}`);
  const cold: Array<{ blocks: number[]; weight: number }> = [];
  const warm: Array<{ blocks: number[]; weight: number }> = [];
  const shareParts: Array<{ shares: ReturnType<typeof bandShares>; weight: number }> = [];
  let tpMax = -99;
  for (const w of windows) {
    const audio = await render(w.fromStep, w.toStep);
    const loud = measureLoudness(audio, { shortTerm: false });
    cold.push({ blocks: loud.blocks, weight: w.weight });
    shareParts.push({ shares: bandShares(audio), weight: w.weight });
    tpMax = Math.max(tpMax, loud.truePeakDb);
    // pré-roll : 32 pas avant, jetés (état compresseur/reverb stabilisé)
    const pre = Math.min(32, w.fromStep);
    if (pre > 0) {
      const a2 = await render(w.fromStep - pre, w.toStep);
      const secPerStep = 60 / p.bpm / 4;
      const cut = Math.floor(pre * secPerStep * 44100);
      const cropped = {
        sampleRate: 44100,
        channels: a2.channels.map((c) => c.slice(cut)),
      };
      const l2 = measureLoudness(cropped as never, { shortTerm: false });
      warm.push({ blocks: l2.blocks, weight: w.weight });
      console.log(`  fenêtre ${w.fromStep}-${w.toStep} poids=${w.weight} LUFS froid=${loud.lufs.toFixed(2)} pré-roll=${l2.lufs.toFixed(2)} TP=${loud.truePeakDb.toFixed(2)} bandes=${bands(bandShares(audio))}`);
    } else {
      warm.push({ blocks: loud.blocks, weight: w.weight });
      console.log(`  fenêtre ${w.fromStep}-${w.toStep} poids=${w.weight} LUFS froid=${loud.lufs.toFixed(2)} (pas de pré-roll) TP=${loud.truePeakDb.toFixed(2)} bandes=${bands(bandShares(audio))}`);
    }
  }
  const probe = boundaryTpWindow(spans);
  let probeTp = Number.NaN;
  if (probe) {
    const audio = await render(probe.fromStep, probe.toStep);
    const loud = measureLoudness(audio, { shortTerm: false });
    probeTp = loud.truePeakDb;
    console.log(`  sonde frontière ${probe.fromStep}-${probe.toStep} LUFS=${loud.lufs.toFixed(2)} TP=${probeTp.toFixed(2)} bandes=${bands(bandShares(audio))}`);
  }
  const shares = combineBandShares(shareParts);
  console.log(`  POOL froid=${gatedLufsFromBlocks(cold).toFixed(2)} pré-roll=${gatedLufsFromBlocks(warm).toFixed(2)} TPmax=${tpMax.toFixed(2)} sondeTP=${probeTp.toFixed(2)} bandes=${bands(shares)} side=${shares.sideMid.toFixed(3)}`);
} else if (mode === 'stems') {
  const spans = sectionSpans(p);
  const full = [...spans].sort((a, b) => (b.end - b.start) - (a.end - a.start))[0];
  const len = full.end - full.start;
  const fromStep = full.start + Math.max(0, Math.floor((len - 128) / 2));
  const toStep = fromStep + 128;
  console.log(`${file} genre=${p.genre} bpm=${p.bpm} fenêtre stems ${fromStep}-${toStep}`);
  const mix = await render(fromStep, toStep);
  const mixShares = bandShares(mix);
  console.log(`  MIX LUFS=${measureLoudness(mix, { shortTerm: false }).lufs.toFixed(2)} bandes=${bands(mixShares)} side=${mixShares.sideMid.toFixed(3)}`);
  const rows: Array<{ name: string; energy: number; shares: ReturnType<typeof bandShares>; lufs: number }> = [];
  for (const t of p.tracks) {
    const audio = await render(fromStep, toStep, { tracks: new Set([t.id]), neutralMaster: true });
    const shares = bandShares(audio);
    // énergie mono totale (midEnergy) × durée : comparable entre stems
    rows.push({
      name: `${t.role}:${t.synth?.preset ?? t.bass?.preset ?? t.drum?.type ?? t.kind}`,
      energy: shares.midEnergy,
      shares,
      lufs: measureLoudness(audio, { shortTerm: false, truePeak: false }).lufs,
    });
  }
  const totalE = rows.reduce((a, r) => a + r.energy, 0) || 1;
  // attribution : part de l'énergie de chaque bande portée par le stem
  const bandKeys = ['sub', 'low', 'lowMid', 'mid', 'presence', 'air'] as const;
  const bandTotals = Object.fromEntries(bandKeys.map((k) => [k, rows.reduce((a, r) => a + r.energy * r.shares[k], 0) || 1]));
  for (const r of rows.sort((a, b) => b.energy - a.energy)) {
    const attrib = bandKeys.map((k) => `${k}=${pct((r.energy * r.shares[k]) / bandTotals[k])}%`).join(' ');
    console.log(`  ${r.name} énergie=${pct(r.energy / totalE)}% LUFSsolo=${r.lufs.toFixed(1)} bandesStem=${bands(r.shares)} | attribution ${attrib}`);
  }
} else {
  console.error('mode windows|stems');
  process.exit(2);
}
