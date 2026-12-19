// Bench inf16 : produceBeat chemin app (ctx.render réel Node),
// plusieurs univers/graines en un processus, sortie ligne par ligne
// (pas de buffer perdu si timeout), hash notes + empreinte complète
// pour prouver « même son » avant/après optimisation.
// Usage : V7_WEB_AUDIO=... jiti scripts/eval/inf16-bench.ts \
//   libre::424242:song trap:trap:7:song lofi:lofi:7:song ...
import { createHash } from 'node:crypto';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { loadNodeWebAudio } from './node-audio-polyfill';
import type { Project } from '../../src/core/types';

const { renderProject } = await loadNodeWebAudio();

export function fingerprint(p: Project): string {
  const strip = {
    bpm: p.bpm, swing: p.swing, key: p.key, genre: p.genre, mood: p.mood,
    tracks: p.tracks.map((t) => ({ role: t.role, kind: t.kind, name: t.name, synth: t.synth, bass: t.bass, drum: t.drum, mixer: t.mixer })),
    patterns: p.patterns.map((pt) => ({
      part: pt.part, length: pt.length,
      notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) => {
        const role = p.tracks.find((t) => t.id === id)?.role ?? id;
        return [role, ns.map((n) => [n.step, n.pitch, n.len, Math.round(n.vel * 1e6) / 1e6, n.cents ?? 0, n.slide ? 1 : 0])];
      })),
    })),
    sections: p.sections.map((s) => [s.name, s.bars, s.muted ?? []]),
    master: p.master, fx: p.fx,
  };
  return createHash('sha256').update(JSON.stringify(strip)).digest('hex').slice(0, 16);
}

const specs = process.argv.slice(2);
if (!specs.length) specs.push('libre::424242:song');
for (const spec of specs) {
  const [label, genre, seedRaw, structure] = spec.split(':');
  const seed = Number(seedRaw);
  const t0 = performance.now();
  let last = t0;
  const phases: Array<[string, number]> = [];
  let renders = 0;
  let renderMs = 0;
  let renderAudioSec = 0;
  const renderKinds = new Map<string, [number, number]>();
  const samples = new SampleStore();
  const ctx = {
    log: (agent: string, kind: string, text: string) => {
      const now = performance.now();
      phases.push([`${agent}/${kind}: ${text.slice(0, 70)}`, Math.round(now - last)]);
      last = now;
    },
    samples,
    render: async (p: Project, o: Record<string, unknown>) => {
      const s = performance.now();
      const audio = await renderProject(p, { ...o, samples } as never);
      const ms = performance.now() - s;
      renders++;
      renderMs += ms;
      renderAudioSec += (audio.channels[0]?.length ?? 0) / audio.sampleRate;
      const key = `${o.mode} sr=${o.sampleRate} steps=${o.fromStep ?? 0}-${o.toStep ?? '-'} tracks=${o.tracks ? (o.tracks as Set<string>).size : 'all'} neutral=${o.neutralMaster ? 1 : 0}`;
      const cur = renderKinds.get(key) ?? [0, 0];
      renderKinds.set(key, [cur[0] + 1, cur[1] + ms]);
      return audio;
    },
  };
  const brief = genre
    ? { genre, mood: 'sombre', structure: structure || 'song', sampling: 'auto', energy: 0.6, complexity: 0.55, seed }
    : { genre: '', mood: '', structure: structure || 'song', sampling: 'auto', energy: 0.6, complexity: 0.55, seed, free: true };
  const p = await produceBeat(brief as never, ctx as never);
  const total = performance.now() - t0;
  console.log(JSON.stringify({
    label, genre: p.genre, seed, structure: structure || 'song',
    totalMs: Math.round(total), renders, renderMs: Math.round(renderMs),
    analysisAndComposeMs: Math.round(total - renderMs),
    renderAudioSec: Math.round(renderAudioSec * 10) / 10,
    bpm: p.bpm, tracks: p.tracks.length,
    sections: p.sections.map((s) => s.name),
    fingerprint: fingerprint(p), master: p.master,
  }));
  for (const [k, [n, ms]] of [...renderKinds].sort((a, b) => b[1][1] - a[1][1])) {
    console.log(`  rendus ${n}x ${Math.round(ms)}ms (${Math.round(ms / n)}ms/u) ${k}`);
  }
  for (const [label2, ms] of phases.filter(([, ms]) => ms > 200)) {
    console.log(`  phase ${ms}ms ${label2}`);
  }
}
