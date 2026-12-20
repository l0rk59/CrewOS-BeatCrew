// Profil inf20 lot SON : où part le temps de génération.
// Modes :
//  renders <project.json>   temps par type de rendu + analyses
//  automaster <project.json> <genreId>  compte/durée des rendus d'un autoMaster
import { readFileSync } from 'node:fs';
import { bandShares, measureLoudness, spectralBalance, truePeakDbOf } from '../../src/audio/dsp/analysis';
import { SampleStore } from '../../src/audio/samples';
import { sectionSpans } from '../../src/core/timeline';
import { deliveryWindows } from '../../src/agents/music/mixing';
import { loadNodeWebAudio } from './node-audio-polyfill';
import type { Project } from '../../src/core/types';

const { renderProject } = await loadNodeWebAudio();
const [mode, file, genreId] = process.argv.slice(2);
const p = JSON.parse(readFileSync(file, 'utf8')) as Project;
const samples = new SampleStore();
const t = async <T,>(label: string, fn: () => Promise<T> | T): Promise<T> => {
  const t0 = Date.now();
  const r = await fn();
  console.log(`${label}: ${((Date.now() - t0) / 1000).toFixed(2)}s`);
  return r;
};

if (mode === 'renders') {
  const spans = sectionSpans(p);
  const total = spans[spans.length - 1].end;
  const wins = deliveryWindows(spans);
  console.log(`genre=${p.genre} bpm=${p.bpm} steps=${total} fenêtres=${wins.map((w) => `${w.fromStep}-${w.toStep}`).join(' ')} pistes=${p.tracks.length}`);
  const w = wins[0];
  const audio = await t(`fenêtre ${w.fromStep}-${w.toStep} 44,1k`, () => renderProject(p, {
    mode: 'song', sampleRate: 44100, tail: 0.5, fromStep: w.fromStep, toStep: w.toStep, warm: 'essential', samples,
  } as never));
  await t('fenêtre même 44,1k (2e, caches chauds)', () => renderProject(p, {
    mode: 'song', sampleRate: 44100, tail: 0.5, fromStep: w.fromStep, toStep: w.toStep, warm: 'essential', samples,
  } as never));
  await t('fenêtre même 22,05k', () => renderProject(p, {
    mode: 'song', sampleRate: 22050, tail: 0.5, fromStep: w.fromStep, toStep: w.toStep, warm: 'essential', samples,
  } as never));
  const hook = p.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop') ?? p.patterns[0];
  await t('hook 64 pas 22,05k', () => renderProject(p, {
    mode: 'pattern', patternId: hook.id, loops: 1, sampleRate: 22050, tail: 0.5, toStep: Math.min(hook.length, 64), warm: 'essential', samples,
  } as never));
  await t('bandShares fenêtre', () => bandShares(audio));
  await t('measureLoudness fenêtre (TP, sans shortTerm)', () => measureLoudness(audio, { shortTerm: false }));
  await t('measureLoudness fenêtre (lite)', () => measureLoudness(audio, { shortTerm: false, truePeak: false }));
  await t('truePeakDbOf fenêtre', () => truePeakDbOf(audio));
  await t('spectralBalance fenêtre', () => spectralBalance(audio, 80));
  await t('morceau complet 44,1k (segmenté Node)', () => renderProject(p, {
    mode: 'song', sampleRate: 44100, tail: 0.5, fromStep: 0, toStep: total, warm: 'essential', samples,
  } as never));
} else if (mode === 'automaster') {
  const { autoMaster } = await import('../../src/agents/music/mixing');
  const { genreById } = await import('../../src/agents/genres');
  let renders = 0;
  let renderMs = 0;
  const byKind = new Map<string, { n: number; ms: number }>();
  const ctx = {
    log: () => undefined,
    samples,
    render: async (proj: Project, o: Record<string, unknown>) => {
      renders++;
      const kind = `${o.mode}@${o.sampleRate} ${o.fromStep ?? 0}-${o.toStep ?? 'fin'}${o.tracks ? ` pistes=${(o.tracks as Set<string>).size}` : ''}`;
      const t0 = Date.now();
      const audio = await renderProject(proj, { mode: 'song', ...o, samples } as never);
      const ms = Date.now() - t0;
      renderMs += ms;
      const e = byKind.get(kind) ?? { n: 0, ms: 0 };
      e.n++; e.ms += ms;
      byKind.set(kind, e);
      return audio;
    },
  };
  const t0 = Date.now();
  const r = await autoMaster(p, genreById(genreId as never), ctx as never);
  console.log(`autoMaster mur=${((Date.now() - t0) / 1000).toFixed(1)}s rendus=${renders} sommeRendus=${(renderMs / 1000).toFixed(1)}s`);
  for (const [k, e] of [...byKind].sort((a, b) => b[1].ms - a[1].ms)) {
    console.log(`  ${k} ×${e.n} ${(e.ms / 1000).toFixed(1)}s`);
  }
  console.log(r.lines.filter((l) => /post-drive|livraison|Garde-fou|True-peak|Après|trim|morceau complet/i.test(l)).join('\n'));
  console.log('master', JSON.stringify(r.project.master));
}
