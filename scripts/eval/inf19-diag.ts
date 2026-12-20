// Diag inf19 lot SON : expériences sur projets v22 sauvegardés (beat-v22-2026-12-19/apres).
// Modes :
//  song <project.json> [tweaks...]  rendu morceau complet mesuré
//  windows <project.json>           estimateur fenêtres vs morceau
// Tweaks song : master.<k>=<v> | role.<role>.<k>=<v> | mute.<role>
import { readFileSync } from 'node:fs';
import { bandShares, combineBandShares, gatedLufsFromBlocks, measureLoudness } from '../../src/audio/dsp/analysis';
import { SampleStore } from '../../src/audio/samples';
import { sectionSpans } from '../../src/core/timeline';
import { deliveryWindows, mapLimit } from '../../src/agents/music/mixing';
import { loadNodeWebAudio } from './node-audio-polyfill';
import type { Project } from '../../src/core/types';

const { renderProject } = await loadNodeWebAudio();
const [mode, file, ...tweaks] = process.argv.slice(2);
const base = JSON.parse(readFileSync(file, 'utf8')) as Project;

function applyTweaks(p: Project): Project {
  const q = JSON.parse(JSON.stringify(p)) as Project;
  for (const t of tweaks) {
    if (t.startsWith('mute.')) {
      const role = t.slice(5);
      for (const tr of q.tracks) if (tr.role === role) tr.mixer.volume = -60;
    } else if (t.startsWith('solo.')) {
      const role = t.slice(5);
      for (const tr of q.tracks) if (tr.role !== role) tr.mixer.volume = -60;
    } else if (t.startsWith('master.')) {
      const [k, v] = t.slice(7).split('=');
      (q.master as unknown as Record<string, number>)[k] = Number(v);
    } else if (t.startsWith('fx.')) {
      const [k, v] = t.slice(3).split('=');
      (q.fx as unknown as Record<string, number>)[k] = Number(v);
    } else if (t.startsWith('role.')) {
      const rest = t.slice(5);
      const dot = rest.indexOf('.');
      const role = rest.slice(0, dot);
      const [k, v] = rest.slice(dot + 1).split('=');
      for (const tr of q.tracks) if (tr.role === role) {
        (tr.mixer as unknown as Record<string, number>)[k] = Number(v);
      }
    } else if (t.startsWith('all.')) {
      const [k, v] = t.slice(4).split('=');
      for (const tr of q.tracks) (tr.mixer as unknown as Record<string, number>)[k] = Number(v);
    }
  }
  return q;
}

const fmt = (s: ReturnType<typeof bandShares>) =>
  [s.sub, s.low, s.lowMid, s.mid, s.presence, s.air].map((x) => (x * 100).toFixed(1)).join('/');

if (mode === 'song') {
  const p = applyTweaks(base);
  const t0 = Date.now();
  const toStep = process.env.TOSTEP ? Number(process.env.TOSTEP) : undefined;
  const audio = await renderProject(p, { mode: 'song', tail: 1.5, sampleRate: Number(process.env.SR ?? 44100), samples: new SampleStore(), ...(process.env.WARM ? { warm: process.env.WARM } : {}), ...(toStep ? { fromStep: 0, toStep } : {}) } as never);
  const s = bandShares(audio);
  const l = measureLoudness(audio);
  console.log(`${file.split('/').pop()} tweaks=[${tweaks.join(' ')}] LUFS=${l.lufs.toFixed(2)} TP=${l.truePeakDb.toFixed(2)} bandes=${fmt(s)} sideMid=${s.sideMid.toFixed(3)} midE=${s.midEnergy.toExponential(3)} (${Math.round((Date.now() - t0) / 1000)}s)`);
} else if (mode === 'windows') {
  const p = base;
  const spans = sectionSpans(p);
  const total = spans.length ? spans[spans.length - 1].end : 0;
  console.log(`sections=${spans.map((s) => `${s.start}-${s.end}`).join(' ')} total=${total} bpm=${p.bpm} genre=${p.genre}`);
  console.log('tracks', p.tracks.map((t) => `${t.role}:${t.synth?.preset ?? t.bass?.type ?? t.drum?.type ?? t.kind}@${t.mixer.volume}`).join(' '));
  console.log('master', JSON.stringify(p.master));
  const wins = deliveryWindows(spans);
  console.log('windows', wins.map((w) => `${w.fromStep}-${w.toStep}(w${w.weight})`).join(' '));
  const measured = await mapLimit(wins, 3, async (w) => {
    const audio = await renderProject(p, {
      mode: 'song', sampleRate: 44100, tail: 0.5,
      fromStep: w.fromStep, toStep: w.toStep, warm: 'essential', samples: new SampleStore(),
    } as never);
    const loud = measureLoudness(audio, { shortTerm: false });
    return { ...w, shares: bandShares(audio), blocks: loud.blocks, lufs: loud.lufs, tp: loud.truePeakDb };
  });
  for (const m of measured) {
    console.log(`  win ${m.fromStep}-${m.toStep} w=${m.weight} LUFS=${m.lufs.toFixed(2)} TP=${m.tp.toFixed(2)} bandes=${fmt(m.shares)}`);
  }
  const pooled = gatedLufsFromBlocks(measured.map((x) => ({ blocks: x.blocks, weight: x.weight })));
  const shares = combineBandShares(measured.map((x) => ({ shares: x.shares, weight: x.weight })));
  console.log(`POOL fenêtres LUFS=${pooled.toFixed(2)} bandes=${fmt(shares)} sideMid=${shares.sideMid.toFixed(3)}`);
  const audio = await renderProject(p, { mode: 'song', tail: 1.5, sampleRate: 44100, samples: new SampleStore() });
  const s = bandShares(audio);
  const l = measureLoudness(audio);
  console.log(`SONG LUFS=${l.lufs.toFixed(2)} TP=${l.truePeakDb.toFixed(2)} bandes=${fmt(s)} sideMid=${s.sideMid.toFixed(3)}`);
  console.log(`ÉCART fenêtres-morceau LUFS=${(pooled - l.lufs).toFixed(2)} boue=${((shares.lowMid - s.lowMid) * 100).toFixed(1)}pts corps=${((shares.low - s.low) * 100).toFixed(1)} sub=${((shares.sub - s.sub) * 100).toFixed(1)}`);
}
