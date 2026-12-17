// Harnais passe sonore v7 (2026-12-17) : mêmes briefs et mêmes graines
// que les preuves v6 (rap trap mélancolique 11/143, afrobeat 5/108,
// amapiano 7/114, maqâm sombre 13/100, raga du soir 17/100, flamenco
// soleá 19/52, bulerías 23/105 ; song, sampling off, complexité/énergie
// 0,6, extrait 24 mesures — soleá 8 compás, bulerías 16 compás —
// + queue 1,5 s, 44,1 kHz).
//
// Modes :
//   npx jiti scripts/eval/v7-son.ts notes [out.json]
//     diagnostic notes des 7 univers (pistes mortes, registres,
//     doublons preset/pan, durées d'accords, écarts-types de vélocité,
//     densité par section) — sans rendu audio.
//   V7_WEB_AUDIO=/chemin/node-web-audio-api npx jiti scripts/eval/v7-son.ts wav <outDir> <label>
//     preuves WAV par le vrai pipeline : produceBeat avec le rendu
//     offline injecté (mix/master mesurés actifs) puis renderProject.
//     node-web-audio-api n'est pas une dépendance de l'app : il est
//     installé hors dépôt pour les preuves, comme en v3-v6.
//   npx jiti scripts/eval/v7-son.ts train [seeds]
//     scores effectifs des 33 sous-genres + fusions dosées (notes).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { scoreProject } from '../../src/agents/music/scoring';
import { genreById } from '../../src/agents/genres';
import { SUBGENRES, applySubgenre } from '../../src/agents/subgenres';
import { fuseGenreProfiles } from '../../src/agents/music/fusion';
import type { Brief } from '../../src/agents/types';
import type { Project } from '../../src/core/types';

export interface Universe { id: string; file: string; brief: Brief; toStep: number }

const base = (over: Partial<Brief>): Brief => ({
  genre: 'trap', mood: '', structure: 'song', sampling: 'off',
  complexity: 0.6, energy: 0.6, ...over,
});

export const V7_UNIVERSES: Universe[] = [
  { id: 'rap-fr-melancolique', file: 'rap-fr-melancolique', toStep: 24 * 16,
    brief: base({ genre: 'trap', mood: 'mélancolique', seed: 11, bpm: 143 }) },
  { id: 'afrobeat', file: 'afrobeat', toStep: 24 * 16,
    brief: base({ genre: 'afrobeats', seed: 5, bpm: 108, worldBlueprintId: 'afrobeat' }) },
  { id: 'amapiano', file: 'amapiano', toStep: 24 * 16,
    brief: base({ genre: 'amapiano', seed: 7, bpm: 114, worldBlueprintId: 'amapiano' }) },
  { id: 'maqam-sombre', file: 'maqam-sombre', toStep: 24 * 16,
    brief: base({ genre: 'trap', mood: 'sombre', seed: 13, bpm: 100, worldBlueprintId: 'maghreb-levant' }) },
  { id: 'raga-soir', file: 'raga-soir', toStep: 24 * 16,
    brief: base({ genre: 'trap', seed: 17, bpm: 100, worldBlueprintId: 'inde' }) },
  { id: 'flamenco-solea', file: 'flamenco-solea', toStep: 8 * 24,
    brief: base({ genre: 'trap', mood: 'sombre', seed: 19, bpm: 52, worldBlueprintId: 'flamenco-celtique-balkan' }) },
  { id: 'flamenco-bulerias', file: 'flamenco-bulerias', toStep: 16 * 24,
    brief: base({ genre: 'trap', mood: 'fiesta', seed: 23, bpm: 105, worldBlueprintId: 'flamenco-celtique-balkan' }) },
];

const sd = (xs: number[]): number => {
  if (!xs.length) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};
const r2 = (x: number) => Math.round(x * 100) / 100;

export function universeMetrics(p: Project) {
  const tracks = p.tracks.map((t) => {
    const notes = p.patterns.flatMap((pat) => pat.notes[t.id] ?? []);
    return {
      role: t.role,
      preset: t.synth?.preset ?? t.bass?.type ?? t.drum?.type ?? t.kind,
      notes: notes.length,
      velSd: r2(sd(notes.map((n) => n.vel))),
      pitch: notes.length
        ? [Math.min(...notes.map((n) => n.pitch)), Math.max(...notes.map((n) => n.pitch))]
        : null,
      pitchMedian: notes.length
        ? [...notes.map((n) => n.pitch)].sort((a, b) => a - b)[notes.length >> 1]
        : null,
      lenMean: notes.length ? r2(notes.reduce((a, n) => a + n.len, 0) / notes.length) : 0,
      pan: t.mixer.pan, reverb: r2(t.mixer.reverb), volume: r2(t.mixer.volume),
    };
  });
  const played = tracks.filter((t) => t.notes > 0);
  const collisions: string[] = [];
  for (let i = 0; i < played.length; i++) {
    for (let j = i + 1; j < played.length; j++) {
      if (played[i].preset === played[j].preset
        && Math.abs(played[i].pan - played[j].pan) < 0.08
        && ['melody', 'counter', 'chords', 'arp', 'pad'].includes(played[i].role)) {
        collisions.push(`${played[i].role}/${played[j].role}:${played[i].preset}@${played[i].pan}`);
      }
    }
  }
  const sectionDensity = p.sections.map((s) => {
    const pat = p.patterns.find((x) => x.id === s.patternId);
    if (!pat) return 0;
    const n = Object.entries(pat.notes)
      .filter(([id]) => !s.muted.includes(id))
      .reduce((a, [, ns]) => a + ns.length, 0);
    return r2(n / Math.max(1, pat.length / 16));
  });
  const score = scoreProject(p);
  return {
    bpm: p.bpm, key: p.key, mood: p.mood, name: p.name,
    tracksTotal: tracks.length,
    deadTracks: tracks.filter((t) => t.notes === 0).map((t) => `${t.role}:${t.preset}`),
    collisions,
    sectionDensity,
    scoreGlobal: score.global,
    scoreRoles: Object.fromEntries(
      Object.entries(score.roles).map(([k, v]) => [k, v.score])),
    master: p.master, fx: p.fx,
    tracks,
  };
}

async function notesMode(out?: string) {
  const rows: Record<string, unknown> = {};
  for (const u of V7_UNIVERSES) {
    const p = await produceBeat(u.brief, { log: () => {}, samples: new SampleStore() });
    rows[u.id] = universeMetrics(p);
    const m = rows[u.id] as ReturnType<typeof universeMetrics>;
    console.log(`${u.id} bpm=${m.bpm} score=${m.scoreGlobal} pistes=${m.tracksTotal}`
      + ` mortes=${m.deadTracks.length} [${m.deadTracks.join(', ')}]`
      + ` collisions=[${m.collisions.join(', ')}] densités=${m.sectionDensity.join('/')}`);
    for (const t of m.tracks) {
      console.log(`  ${t.role}:${t.preset} n=${t.notes} velSd=${t.velSd}`
        + ` pitch=${t.pitch ? `${t.pitch[0]}-${t.pitch[1]}(méd ${t.pitchMedian})` : '—'}`
        + ` len=${t.lenMean} pan=${t.pan} rev=${t.reverb}`);
    }
  }
  if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
}

async function wavMode(outDir: string, label: string, only?: string) {
  const modPath = process.env.V7_WEB_AUDIO;
  if (!modPath) {
    console.error('V7_WEB_AUDIO requis : chemin du module node-web-audio-api installé hors dépôt.');
    process.exit(2);
  }
  const wa = await import(modPath) as Record<string, unknown>;
  for (const k of ['OfflineAudioContext', 'AudioContext', 'AudioBuffer',
    'AudioBufferSourceNode', 'OscillatorNode', 'GainNode', 'BiquadFilterNode',
    'DynamicsCompressorNode', 'ConvolverNode', 'DelayNode', 'WaveShaperNode',
    'StereoPannerNode', 'PeriodicWave', 'AnalyserNode', 'ChannelMergerNode',
    'ChannelSplitterNode', 'ConstantSourceNode', 'IIRFilterNode', 'PannerNode',
    'AudioWorkletNode', 'AudioParam', 'AudioNode', 'AudioListener',
    'AudioScheduledSourceNode', 'MediaStreamAudioDestinationNode']) {
    if (wa[k]) (globalThis as Record<string, unknown>)[k] = wa[k];
  }
  const { renderProject } = await import('../../src/audio/engine/render');
  const { encodeWav } = await import('../../src/audio/dsp/wav');
  mkdirSync(outDir, { recursive: true });
  const manifest: unknown[] = [];
  let idx = 0;
  for (const u of V7_UNIVERSES) {
    idx++;
    if (only && !only.split(',').includes(u.id)) continue;
    const t0 = Date.now();
    const samples = new SampleStore();
    const project = await produceBeat(u.brief, {
      log: () => {}, samples,
      render: (p, o) => renderProject(p, { ...o, samples, progressive: false }),
    });
    const audio = await renderProject(project, {
      mode: 'song', fromStep: 0, toStep: u.toStep, tail: 1.5, sampleRate: 44100, samples, progressive: false,
    });
    const file = `${idx}-${label}-${u.file}.wav`;
    writeFileSync(join(outDir, file), encodeWav(audio, 16));
    const row = {
      universe: u.id, file, seed: u.brief.seed, bpm: project.bpm,
      key: project.key, mood: project.mood, name: project.name,
      seconds: r2(audio.channels[0].length / audio.sampleRate),
      metrics: universeMetrics(project),
      ms: Date.now() - t0,
    };
    manifest.push(row);
    console.log(`${file} ${row.seconds}s bpm=${row.bpm} score=${row.metrics.scoreGlobal}`
      + ` mortes=${row.metrics.deadTracks.length} collisions=${row.metrics.collisions.length}`
      + ` (${Math.round(row.ms / 1000)}s)`);
  }
  writeFileSync(join(outDir, `manifest-${label}.json`), JSON.stringify(manifest, null, 2));
}

async function trainMode(seedCount: number) {
  const seeds = [11, 4242, 777, 2026].slice(0, seedCount);
  const rows: Array<{ condition: string; kind: string; median: number; min: number }> = [];
  const run = async (condition: string, kind: string,
    brief: (s: number) => Brief, effective: ReturnType<typeof genreById>) => {
    const scores: number[] = [];
    for (const s of seeds) {
      const p = await produceBeat(brief(s), { log: () => {}, samples: new SampleStore() });
      scores.push(scoreProject(p, { genre: effective }).global ?? 0);
    }
    scores.sort((a, b) => a - b);
    rows.push({ condition, kind, median: scores[scores.length >> 1], min: scores[0] });
  };
  const baseBrief = (s: number): Brief => ({
    genre: 'trap', mood: '', structure: 'loop', sampling: 'off',
    complexity: 0.55, energy: 0.6, seed: s,
  });
  for (const sub of SUBGENRES) {
    await run(sub.id, 'sous-genre',
      (s) => ({ ...baseBrief(s), genre: sub.genre, subgenre: sub.id, subgenreIntensity: 0.85 }),
      applySubgenre(genreById(sub.genre), sub, 0.85).profile);
  }
  const pairs: Array<[string, string]> = [
    ['trap', 'afrobeats'], ['house', 'reggaeton'], ['boombap', 'lofi'],
    ['dnb', 'amapiano'], ['drill', 'phonk'], ['trap', 'house'],
  ];
  for (const [a, b] of pairs) {
    for (const mix of [0.25, 0.5, 0.75]) {
      await run(`fusion-${a}-${b}-${Math.round(mix * 100)}`, 'fusion',
        (s) => ({ ...baseBrief(s), genre: a, fusion: { genreB: b, mix } }),
        fuseGenreProfiles(genreById(a), genreById(b), mix));
    }
  }
  rows.sort((x, y) => x.median - y.median);
  for (const r of rows) console.log(`${r.kind} ${r.condition} méd=${r.median} min=${r.min}`);
  const med = (kind: string) => {
    const xs = rows.filter((r) => r.kind === kind).map((r) => r.median).sort((a, b) => a - b);
    return xs[xs.length >> 1];
  };
  console.log(`MÉDIANES sous-genres=${med('sous-genre')} fusions=${med('fusion')} (n=${seeds.length} graines)`);
}

if (process.argv[1]?.includes('v7-son')) {
  const [mode, a1, a2] = process.argv.slice(2);
  if (mode === 'wav') await wavMode(a1 ?? '.', a2 ?? 'v7', process.argv[5]);
  else if (mode === 'train') await trainMode(Number(a1 ?? 2));
  else await notesMode(a1);
}
