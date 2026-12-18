// Diag écart preuves vs app (2026-12-18) : mêmes métriques sur brief
// harnais (libre graine 1000, sampling off) vs briefs app (libre,
// sampling auto, graines quelconques), rendu hook + song complet.
import { produceBeat } from '../../src/agents/producer';
import type { Brief } from '../../src/agents/types';
import { SampleStore } from '../../src/audio/samples';
import { bandShares, measureLoudness } from '../../src/audio/dsp/analysis';
import { loadNodeWebAudio } from './node-audio-polyfill';

async function run(label: string, brief: Brief, full = false) {
  const { renderProject } = await loadNodeWebAudio();
  const samples = new SampleStore();
  const lines: string[] = [];
  const t0 = Date.now();
  const p = await produceBeat(brief, {
    log: (_a, _k, text) => lines.push(text), samples,
    render: (proj, o) => renderProject(proj, { ...o, samples, progressive: false }),
  });
  const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop') ?? p.patterns[0];
  const audio = await renderProject(p, full
    ? { mode: 'song', tail: 1.5, sampleRate: 44100, samples, progressive: false }
    : { mode: 'pattern', patternId: hook.id, loops: 1, toStep: Math.min(hook.length, 64), tail: 0.5, sampleRate: 44100, samples, progressive: false });
  const s = bandShares(audio); const l = measureLoudness(audio);
  const bars = p.sections.reduce((a, x) => a + x.bars, 0);
  console.log(`\n${label} name=${p.name} genre=${p.genre} mood=${p.mood} bpm=${p.bpm} key=${JSON.stringify(p.key)} bars=${bars} sections=${p.sections.map((x) => `${x.name}:${x.bars}`).join(',')}`);
  console.log(`  rendu=${full?'song complet':'hook'} ${(audio.channels[0].length/44100).toFixed(1)}s LUFS=${l.lufs.toFixed(1)} TP=${l.truePeakDb.toFixed(1)} bandes sub/corps/boue/mid/prés/air=${[s.sub,s.low,s.lowMid,s.mid,s.presence,s.air].map(x=>(x*100).toFixed(1)).join('/')} sideMid=${s.sideMid.toFixed(3)}`);
  console.log(`  review=${JSON.stringify(p.crew?.review)} tournoi=${JSON.stringify(p.crew?.tournament && { c: p.crew.tournament.candidates, g: p.crew.tournament.winnerGlobal, stop: p.crew.tournament.stopReason, ms: p.crew.tournament.elapsedMs })} veto=${p.crew?.veto?.active} free=${JSON.stringify(p.crew?.free?.sources)}`);
  console.log(`  pistes=${p.tracks.map((t) => `${t.role}:${t.synth?.preset ?? t.bass?.preset ?? t.drum?.type ?? t.kind}@${t.mixer.volume}`).join(' ')}`);
  console.log(`  sample=${lines.filter(x=>/digger|sample|disque/i.test(x)).join(' | ').slice(0,300)} (${Math.round((Date.now()-t0)/1000)}s)`);
  return p;
}
const mode = process.argv[2];
if (mode === 'batch') {
  await run('PREUVE libre1000 off', { genre: '', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 1000, free: true });
  for (const seed of [164754812, 42, 777001, 20261218, 5555]) {
    await run(`APP libre seed${seed} auto`, { genre: '', mood: '', structure: 'song', sampling: 'auto', complexity: 0.55, energy: 0.6, seed, free: true });
  }
} else if (mode === 'seed') {
  const seed = Number(process.argv[3]);
  await run(`APP libre seed${seed} auto`, { genre: '', mood: '', structure: 'song', sampling: 'auto', complexity: 0.55, energy: 0.6, seed, free: true });
} else if (mode === 'app-full') {
  // Parité preuve/app : brief EXACT de l'auto-crew du jour
  // (chooseAutoBrief, sampling auto), morceau complet rendu,
  // pas l'extrait 24 mesures des harnais v7-v14.
  const { chooseAutoBrief } = await import('../../src/integration/auto-crew');
  const { emptyTaste } = await import('../../src/agents/taste');
  const { brief, label } = chooseAutoBrief(emptyTaste(), Date.now(), undefined, Number(process.argv[3] ?? 0));
  console.log('brief app:', label, JSON.stringify(brief));
  await run('APP auto-crew song complet', brief, true);
} else if (mode === 'full') {
  await run('PREUVE libre1000 song complet', { genre: '', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 1000, free: true }, true);
}
