// Profil inf21 : création complète chemin app (produceBeat + rendus de
// mesure), compteurs déterministes d'abord (rendus, secondes audio
// rendues par taux, échantillons), chronos ensuite (VM partagée :
// comparer les compteurs, pas les secondes).
// Usage : jiti scripts/eval/inf21-profile.ts <seed> [genre] [sampling]
import { createHash } from 'node:crypto';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { loadNodeWebAudio } from './node-audio-polyfill';
import type { Project } from '../../src/core/types';
import type { RenderOptions } from '../../src/audio/engine/render';

const { renderProject } = await loadNodeWebAudio();
const seed = Number(process.argv[2] ?? 1000);
const genre = process.argv[3] ?? '';
const sampling = (process.argv[4] ?? 'auto') as 'auto' | 'off' | 'on';
const samples = new SampleStore();

let phase = 'composition';
const phaseMs = new Map<string, number>();
const phaseRenders = new Map<string, { n: number; audioSec: number; samples: number; renderMs: number }>();
let lastT = Date.now();
const t0 = lastT;
const mark = (next: string) => {
  const now = Date.now();
  phaseMs.set(phase, (phaseMs.get(phase) ?? 0) + (now - lastT));
  lastT = now;
  phase = next;
};

const byKind = new Map<string, { n: number; audioSec: number; ms: number }>();
const render = async (proj: Project, o: RenderOptions) => {
  const start = Date.now();
  const audio = await renderProject(proj, { ...o, samples, progressive: false });
  const ms = Date.now() - start;
  const sec = audio.channels[0].length / audio.sampleRate;
  const e = phaseRenders.get(phase) ?? { n: 0, audioSec: 0, samples: 0, renderMs: 0 };
  e.n++; e.audioSec += sec; e.samples += audio.channels[0].length * audio.channels.length; e.renderMs += ms;
  phaseRenders.set(phase, e);
  const kind = `${o.mode}@${o.sampleRate ?? 44100} pas=${o.fromStep ?? 0}-${o.toStep ?? 'fin'}${o.tracks ? ` pistes=${o.tracks.size}` : ''}${o.neutralMaster ? ' neutre' : ''}`;
  const k = byKind.get(kind) ?? { n: 0, audioSec: 0, ms: 0 };
  k.n++; k.audioSec += sec; k.ms += ms;
  byKind.set(kind, k);
  console.log(`[${phase}] rendu ${kind} audio=${sec.toFixed(1)}s mur=${(ms/1000).toFixed(1)}s cumul=${((Date.now()-t0)/1000).toFixed(0)}s`);
  return audio;
};

const lines: string[] = [];
const p = await produceBeat(
  { genre, mood: '', structure: 'song', sampling, complexity: 0.55, energy: 0.6, seed, free: genre === '' },
  {
    samples,
    render,
    log: (agent, kind, text) => {
      lines.push(`${agent}/${kind}: ${text}`);
      if (agent === 'mix' && kind === 'start') mark('mix mesuré');
      if (agent === 'master' && kind === 'start') mark('mastering');
    },
  },
);
mark('fin');
const { writeFileSync } = await import('node:fs');
writeFileSync(`/tmp/inf21-projet-${seed}-${genre||'libre'}.json`, JSON.stringify(p));
const totalMs = Date.now() - t0;
console.log(`seed=${seed} genre=${p.genre} bpm=${p.bpm} pistes=${p.tracks.length} patterns=${p.patterns.length} sections=${p.sections.map((s) => `${s.name}:${s.bars}`).join(',')}`);
console.log(`mur total=${(totalMs / 1000).toFixed(1)}s`);
let totN = 0; let totSec = 0; let totSamples = 0; let totRenderMs = 0;
for (const [name, ms] of phaseMs) {
  if (name === 'fin') continue;
  const r = phaseRenders.get(name);
  console.log(`  phase ${name}: mur=${(ms / 1000).toFixed(1)}s rendus=${r?.n ?? 0} audioRendu=${(r?.audioSec ?? 0).toFixed(1)}s échantillons=${((r?.samples ?? 0) / 1e6).toFixed(1)}M tempsRendu=${((r?.renderMs ?? 0) / 1000).toFixed(1)}s horsRendu=${((ms - (r?.renderMs ?? 0)) / 1000).toFixed(1)}s`);
  totN += r?.n ?? 0; totSec += r?.audioSec ?? 0; totSamples += r?.samples ?? 0; totRenderMs += r?.renderMs ?? 0;
}
console.log(`  TOTAL rendus=${totN} audioRendu=${totSec.toFixed(1)}s échantillons=${(totSamples / 1e6).toFixed(1)}M tempsRendu=${(totRenderMs / 1000).toFixed(1)}s horsRendu=${((totalMs - totRenderMs) / 1000).toFixed(1)}s`);
for (const [k, e] of [...byKind].sort((a, b) => b[1].audioSec - a[1].audioSec)) {
  console.log(`    ${k} ×${e.n} audio=${e.audioSec.toFixed(1)}s mur=${(e.ms / 1000).toFixed(1)}s`);
}
// Hash du projet livré (équivalence avant/après : paramètres exacts).
const hash = createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 16);
console.log(`hashProjet=${hash} master=${JSON.stringify(p.master)}`);
console.log(lines.filter((l) => /master|mix/i.test(l)).slice(-14).join('\n'));
