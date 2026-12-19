// Bench inf15 : produceBeat libre même graine,
// chemin app (ctx.render réel), temps par log + rendus de mesure.
import { createHash } from 'node:crypto';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { loadNodeWebAudio } from './node-audio-polyfill';
import type { Project } from '../../src/core/types';

const { renderProject } = await loadNodeWebAudio();
const seeds = (process.argv[2] ?? '424242').split(',').map(Number);
const rounds = Number(process.argv[3] ?? '1');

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
const notesOnly = (p: Project) => {
  const strip = p.patterns.map((pt) => Object.entries(pt.notes).map(([id, ns]) =>
    [p.tracks.find((t) => t.id === id)?.role, ns.map((n) => [n.step, n.pitch, n.len])]));
  return createHash('sha256').update(JSON.stringify(strip)).digest('hex').slice(0, 16);
};

for (let r = 0; r < rounds; r++) {
  for (const seed of seeds) {
    const t0 = performance.now();
    let last = t0;
    const phases: Array<[string, number]> = [];
    let renders = 0; let renderMs = 0; const renderKinds = new Map<string, [number, number]>();
    const samples = new SampleStore();
    const ctx = {
      log: (agent: string, kind: string, text: string) => {
        const now = performance.now();
        phases.push([`${agent}/${kind}: ${text.slice(0, 60)}`, Math.round(now - last)]);
        last = now;
      },
      samples,
      render: async (p: Project, o: Record<string, unknown>) => {
        const s = performance.now();
        const audio = await renderProject(p, { ...o, samples } as never);
        const ms = performance.now() - s;
        renders++; renderMs += ms;
        const key = `${o.mode} pat=${o.patternId ?? '-'} sr=${o.sampleRate} warm=${o.warm} steps=${o.fromStep}-${o.toStep} tracks=${o.tracks ? (o.tracks as Set<string>).size : 'all'} tail=${o.tail}`;
        const cur = renderKinds.get(key) ?? [0, 0];
        renderKinds.set(key, [cur[0] + 1, cur[1] + ms]);
        return audio;
      },
    };
    const p = await produceBeat(
      { genre: '', mood: '', structure: 'song', sampling: 'auto', energy: 0.6, complexity: 0.55, seed, free: true } as never,
      ctx as never,
    );
    const total = performance.now() - t0;
    console.log(JSON.stringify({
      seed, round: r, totalMs: Math.round(total), renders, renderMs: Math.round(renderMs),
      genre: p.genre, bpm: p.bpm, tracks: p.tracks.length,
      sections: p.sections.map((s) => s.name),
      fingerprint: fingerprint(p), notes: notesOnly(p),
      master: p.master,
    }));
    console.log('rendus par type:');
    for (const [k, [n, ms]] of [...renderKinds].sort((a, b) => b[1][1] - a[1][1])) {
      console.log(`  ${n}x ${Math.round(ms)}ms (${Math.round(ms / n)}ms/u) ${k}`);
    }
    console.log('phases >150ms:');
    for (const [label, ms] of phases.filter(([, ms]) => ms > 150)) console.log(`  ${ms}ms ${label}`);
  }
}
