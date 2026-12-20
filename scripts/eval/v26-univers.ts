// Preuves v26 inf22 : univers non re-prouvés (rap pur, maqâm,
// flamenco), morceaux COMPLETS, sampling auto (régime app
// dirigé, pas libre zéro-geste : le libre ne force pas un
// blueprint), mêmes graines v7 (rap 11/143, maqâm 13/100,
// bulerías 23/105, soleá 19/52). Usage :
// V7_WEB_AUDIO=... npx jiti scripts/eval/v26-univers.ts <outDir> <id>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { bandShares, measureLoudness } from '../../src/audio/dsp/analysis';
import { encodeWav } from '../../src/audio/dsp/wav';
import { loadNodeWebAudio, polyfillStats } from './node-audio-polyfill';
import type { Brief } from '../../src/agents/types';

const UNIVERSES: Array<{ id: string; brief: Brief }> = [
  { id: 'rap-pur', brief: { genre: 'trap', mood: 'mélancolique', structure: 'song', sampling: 'auto', complexity: 0.6, energy: 0.6, seed: 11, bpm: 143 } },
  { id: 'maqam-sombre', brief: { genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'auto', complexity: 0.6, energy: 0.6, seed: 13, bpm: 100, worldBlueprintId: 'maghreb-levant' } },
  { id: 'flamenco-bulerias', brief: { genre: 'trap', mood: 'fiesta', structure: 'song', sampling: 'auto', complexity: 0.6, energy: 0.6, seed: 23, bpm: 105, worldBlueprintId: 'flamenco-celtique-balkan' } },
  { id: 'flamenco-solea', brief: { genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'auto', complexity: 0.6, energy: 0.6, seed: 19, bpm: 52, worldBlueprintId: 'flamenco-celtique-balkan' } },
];

const outDir = process.argv[2] ?? '.';
const only = process.argv[3];
const { renderProject } = await loadNodeWebAudio();
mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, 'projects'), { recursive: true });
for (const u of UNIVERSES) {
  if (only && u.id !== only) continue;
  const t0 = Date.now();
  const lines: string[] = [];
  const samples = new SampleStore();
  let renders = 0;
  const project = await produceBeat(u.brief, {
    log: (_a: string, _k: string, text: string, detail?: string) =>
      lines.push(detail ? `${text} :: ${detail}` : text),
    samples,
    render: (proj, o) => { renders++; return renderProject(proj, { ...o, samples, progressive: false } as never); },
  });
  const audio = await renderProject(project, {
    mode: 'song', tail: 1.5, sampleRate: 44100, samples, progressive: false,
  });
  const file = `${u.id}-graine${u.brief.seed}.wav`;
  writeFileSync(join(outDir, file), encodeWav(audio, 16));
  writeFileSync(join(outDir, 'projects', `${u.id}-graine${u.brief.seed}.json`), JSON.stringify(project));
  const loud = measureLoudness(audio);
  const s = bandShares(audio);
  const dead = project.tracks.filter((t) =>
    project.patterns.every((pt) => (pt.notes[t.id]?.length ?? 0) === 0)).length;
  const row = {
    id: u.id, file, seed: u.brief.seed, name: project.name, genre: project.genre,
    bpm: project.bpm, bars: project.sections.reduce((a, x) => a + x.bars, 0),
    seconds: Math.round(audio.channels[0].length / 44100 * 10) / 10,
    lufs: Math.round(loud.lufs * 100) / 100, tp: Math.round(loud.truePeakDb * 100) / 100,
    bands: [s.sub, s.low, s.lowMid, s.mid, s.presence, s.air].map((x) => Math.round(x * 1000) / 10),
    sideMid: Math.round(s.sideMid * 1000) / 1000, dead, tracks: project.tracks.length,
    renders, master: project.master, elapsedS: Math.round((Date.now() - t0) / 1000),
    lines: lines.filter((l) => /post-drive|livraison|Garde-fou|True-peak|trim|morceau complet/i.test(l)),
  };
  writeFileSync(join(outDir, `univers-${u.id}.json`), JSON.stringify(row, null, 2));
  console.log(`${u.id} « ${row.name} » ${row.seconds}s bars=${row.bars} bpm=${row.bpm} LUFS=${row.lufs} TP=${row.tp} bandes=${row.bands.join('/')} side=${row.sideMid} dead=${dead}/${row.tracks} renders=${renders} (${row.elapsedS}s)`);
}
console.log(`polyfill: ancres=${polyfillStats.anchors} curveNull=${polyfillStats.curveNullSkipped}`);
