// Bench inf23 : fenêtres types du chemin app (intro creuse, outro,
// hook plein master + neutre, solo mix) — compteurs déterministes
// (nœuds par type, shapers oversamplés, createBuffer + octets copiés
// par rendu), hash + LUFS/TP/boue d'équivalence, chronos ensuite
// (VM partagée : comparer les compteurs, pas les secondes).
// Usage : jiti scripts/eval/inf23-render-bench.ts <projet.json> [reps]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bandShares, measureLoudness } from '../../src/audio/dsp/analysis';
import { SampleStore } from '../../src/audio/samples';
import { loadNodeWebAudio } from './node-audio-polyfill';
import type { Project } from '../../src/core/types';

const { renderProject } = await loadNodeWebAudio();
const p = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Project;
const reps = Number(process.argv[3] ?? 2);
const samples = new SampleStore();
const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop') ?? p.patterns[0];
const totalSteps = p.sections.reduce((a, s) => a + s.bars * 16, 0);
const mid = Math.floor(totalSteps / 2 / 128) * 128;
const cases: Array<[string, Record<string, unknown>]> = [
  ['song intro 0-128 44,1k master', { mode: 'song', sampleRate: 44100, tail: 0.5, fromStep: 0, toStep: 128, warm: 'essential' }],
  ['song milieu 128 44,1k master', { mode: 'song', sampleRate: 44100, tail: 0.5, fromStep: mid, toStep: mid + 128, warm: 'essential' }],
  ['song outro fin-128 44,1k master', { mode: 'song', sampleRate: 44100, tail: 0.5, fromStep: totalSteps - 128, toStep: totalSteps, warm: 'essential' }],
  ['hook 64 pas 44,1k master', { mode: 'pattern', patternId: hook.id, loops: 1, sampleRate: 44100, tail: 0.5, toStep: Math.min(hook.length, 64), warm: 'essential' }],
  ['hook 64 pas 22,05k neutre', { mode: 'pattern', patternId: hook.id, loops: 1, sampleRate: 22050, tail: 0.5, toStep: Math.min(hook.length, 64), neutralMaster: true, warm: 'essential' }],
  ['solo kick hook 22,05k neutre', { mode: 'pattern', patternId: hook.id, loops: 1, sampleRate: 22050, tail: 0.5, toStep: Math.min(hook.length, 64), neutralMaster: true, warm: 'essential', tracks: new Set([p.tracks.find((t) => t.role === 'kick')!.id]) }],
];
const nodeCounts = new Map<string, number>();
const shapers: Array<{ oversample: string }> = [];
let bufferBytes = 0;
let proto = (globalThis as unknown as { OfflineAudioContext: { prototype: object } }).OfflineAudioContext.prototype as Record<string, (...args: unknown[]) => unknown> | null;
while (proto && !Object.getOwnPropertyNames(proto).some((n) => n.startsWith('create'))) {
  proto = Object.getPrototypeOf(proto) as typeof proto;
}
if (proto) {
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (!name.startsWith('create')) continue;
    const orig = proto[name]!;
    proto[name] = function (this: unknown, ...args: unknown[]) {
      nodeCounts.set(name, (nodeCounts.get(name) ?? 0) + 1);
      const node = orig.apply(this, args);
      if (name === 'createWaveShaper') shapers.push(node as { oversample: string });
      if (name === 'createBuffer') {
        const b = node as AudioBuffer;
        bufferBytes += b.length * b.numberOfChannels * 4;
      }
      return node;
    };
  }
}
for (const [label, opts] of cases) {
  for (let i = 0; i < reps; i++) {
    const t0 = Date.now();
    const audio = await renderProject(p, { ...opts, samples } as never);
    const ms = Date.now() - t0;
    const hash = createHash('sha256');
    for (const ch of audio.channels) hash.update(Buffer.from(ch.buffer, ch.byteOffset, ch.byteLength));
    const loud = measureLoudness(audio, { shortTerm: false });
    const shares = bandShares(audio);
    const nodes = [...nodeCounts].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.replace('create', '')}=${v}`).join(' ');
    const total = [...nodeCounts.values()].reduce((a, b) => a + b, 0);
    console.log(`${label} rep${i}: ${(ms / 1000).toFixed(2)}s hash=${hash.digest('hex').slice(0, 16)} LUFS=${loud.lufs.toFixed(3)} TP=${loud.truePeakDb.toFixed(3)} boue=${(shares.lowMid * 100).toFixed(3)}% air=${(shares.air * 100).toFixed(3)}% shapersOversamplés=${shapers.filter((x) => x.oversample !== 'none').length}/${shapers.length} buffers=${nodeCounts.get('createBuffer') ?? 0} bufferKo=${Math.round(bufferBytes / 1024)} nœuds=${total} (${nodes})`);
    nodeCounts.clear(); shapers.length = 0; bufferBytes = 0;
  }
}
console.log(`master=${JSON.stringify(p.master)} pistes=${p.tracks.map((t) => `${t.role}:cut${t.mixer.lowCut}/${t.mixer.highCut},pan${t.mixer.pan}`).join(' ')}`);
