// Diagnostic harnais v14 : cache projet produit (produceBeat coûteux)
// puis rendus stem variantes pour isoler l'explosion de gain rap.
// Usage: V7_WEB_AUDIO=... jiti scripts/eval/v14-diag.ts save <id> <file>
//        ... variants <file> <role> [sr]
import { readFileSync, writeFileSync } from 'node:fs';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { bandShares, measureLoudness } from '../../src/audio/dsp/analysis';
import { V7_UNIVERSES } from './v7-son';
import type { Project } from '../../src/core/types';

const UNIVERSES = [
  ...V7_UNIVERSES,
  { id: 'libre', file: 'libre', toStep: 24 * 16,
    brief: { genre: '', mood: '', structure: 'song' as const, sampling: 'off' as const,
      complexity: 0.6, energy: 0.6, seed: 1000, free: true } },
];

import { loadNodeWebAudio, polyfillStats } from './node-audio-polyfill';
const loadWa = loadNodeWebAudio;

async function save(id: string, file: string) {
  const u = UNIVERSES.find((x) => x.id === id);
  if (!u) { console.error(`univers inconnu ${id}`); process.exit(2); }
  const { renderProject } = await loadWa();
  const samples = new SampleStore();
  const lines: string[] = [];
  const p = await produceBeat(u.brief, {
    log: (_a: string, _k: string, text: string, detail?: string) => lines.push(detail ? `${text} :: ${detail}` : text),
    samples,
    render: (proj, o) => renderProject(proj, { ...o, samples, progressive: false }),
  });
  writeFileSync(file, JSON.stringify(p));
  writeFileSync(`${file}.log`, lines.join('\n'));
  console.log(`sauvé ${file} bpm=${p.bpm} master=${JSON.stringify(p.master)}`);
  for (const t of p.tracks) {
    console.log(`  ${t.role} ${t.name} preset=${t.synth?.preset ?? t.bass?.type ?? t.drum?.type ?? t.kind}`
      + ` timbre=${t.synth?.timbre ?? '-'} model=${t.synth?.model ?? '-'} unison=${t.synth?.unison ?? '-'}`
      + ` gain=${t.synth?.gain ?? t.bass?.gain ?? '-'} vol=${t.mixer.volume} rev=${t.mixer.reverb} dly=${t.mixer.delay}`
      + ` chorus=${t.mixer.chorus} width=${t.mixer.width ?? 0} drive=${t.mixer.drive} comp=${t.mixer.comp}`
      + ` plugins=${JSON.stringify((t as { plugins?: unknown }).plugins ?? null)}`);
  }
}

function stats(audio: { channels: Float32Array[]; sampleRate: number }) {
  let peak = 0; let sum = 0; let nan = 0; let dc = 0;
  const n = audio.channels[0].length;
  for (const ch of audio.channels) {
    for (let i = 0; i < ch.length; i++) {
      if (!Number.isFinite(ch[i])) { nan++; continue; }
      peak = Math.max(peak, Math.abs(ch[i])); sum += ch[i] * ch[i]; dc += ch[i];
    }
  }
  const rms = Math.sqrt(sum / (n * audio.channels.length));
  const loud = measureLoudness(audio as never);
  // RMS par seconde pour voir silence/oscillation
  const perSec: string[] = [];
  for (let s = 0; s * audio.sampleRate < n; s++) {
    let ss = 0; let cnt = 0;
    for (const ch of audio.channels) {
      for (let i = s * audio.sampleRate; i < Math.min(n, (s + 1) * audio.sampleRate); i++) { ss += ch[i] * ch[i]; cnt++; }
    }
    perSec.push((10 * Math.log10(ss / cnt + 1e-12)).toFixed(0));
  }
  return `LUFS=${loud.lufs.toFixed(1)} peak=${(20 * Math.log10(peak + 1e-12)).toFixed(1)}dB`
    + ` rms=${(20 * Math.log10(rms + 1e-12)).toFixed(1)}dB dc=${(dc / (n * 2)).toFixed(4)} nan=${nan}`
    + ` rms/s=[${perSec.join(',')}]`;
}

async function variants(file: string, role: string, sr = 44100) {
  const { renderProject } = await loadWa();
  const base = JSON.parse(readFileSync(file, 'utf8')) as Project;
  const track = base.tracks.find((t) => t.role === role);
  if (!track) { console.error(`rôle inconnu ${role}`); process.exit(2); }
  const hook = base.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop') ?? base.patterns[0];
  console.log(`hook=${hook.name} len=${hook.length} track=${track.name} mixer=${JSON.stringify(track.mixer)}`);
  console.log(`synth=${JSON.stringify(track.synth)}`);
  const mods: Array<[string, (p: Project) => void]> = [
    ['base', () => {}],
    ['no-sends', (p) => { for (const t of p.tracks) { t.mixer.reverb = 0; t.mixer.delay = 0; } }],
    ['no-chorus-width', (p) => { for (const t of p.tracks) { t.mixer.chorus = 0; t.mixer.width = 0; } }],
    ['no-plugins', (p) => { for (const t of p.tracks) (t as { plugins?: unknown }).plugins = undefined; }],
    ['fx-bypass', (p) => { for (const t of p.tracks) t.mixer.fxBypass = true; }],
    ['dry-eq-comp-drive', (p) => {
      for (const t of p.tracks) {
        t.mixer.eqLow = 0; t.mixer.eqMid = 0; t.mixer.eqHigh = 0;
        t.mixer.comp = 0; t.mixer.drive = 0; t.mixer.lowCut = 10; t.mixer.highCut = 20000;
      }
    }],
    ['tout-sec', (p) => {
      for (const t of p.tracks) {
        t.mixer.reverb = 0; t.mixer.delay = 0; t.mixer.chorus = 0; t.mixer.width = 0;
        t.mixer.eqLow = 0; t.mixer.eqMid = 0; t.mixer.eqHigh = 0;
        t.mixer.comp = 0; t.mixer.drive = 0; t.mixer.lowCut = 10; t.mixer.highCut = 20000;
        (t as { plugins?: unknown }).plugins = undefined;
      }
    }],
    ['sans-timbre-soutenu', (p) => { for (const t of p.tracks) if (t.synth) t.synth.timbre = undefined; }],
    ['unison1', (p) => { for (const t of p.tracks) if (t.synth) t.synth.unison = 1; }],
  ];
  for (const [name, mod] of mods) {
    const p = JSON.parse(JSON.stringify(base)) as Project;
    mod(p);
    const t = p.tracks.find((x) => x.role === role)!;
    try {
      const audio = await renderProject(p, {
        mode: 'pattern', patternId: hook.id, loops: 1, toStep: Math.min(hook.length, 64),
        tracks: new Set([t.id]), neutralMaster: true, sampleRate: sr, tail: 0.5,
        samples: new SampleStore(), progressive: false,
      });
      console.log(`${name} sr=${sr} ${stats(audio)} ancres=${polyfillStats.anchors} curveNull=${polyfillStats.curveNullSkipped}`);
    } catch (e) {
      console.log(`${name} ERREUR ${(e as Error).message}`);
    }
  }
}

const [mode, a1, a2, a3] = process.argv.slice(2);
if (mode === 'save') await save(a1, a2);
else if (mode === 'variants') await variants(a1, a2, a3 ? Number(a3) : 44100);
else if (mode === 'stemsfile') await stemsFile(a1);
else if (mode === 'songvar') await songVariants(a1, Number(a2));
else { console.error('mode save|variants'); process.exit(2); }

async function stemsFile(file: string) {
  const { renderProject } = await loadWa();
  const base = JSON.parse(readFileSync(file, 'utf8')) as Project;
  const hook = base.patterns.find((x) => x.part === 'hook' || x.part === 'drop' || x.part === 'loop')
    ?? base.patterns.reduce((a, b) => (b.length > a.length ? b : a));
  console.log(`hook=${hook.name} part=${hook.part} len=${hook.length} master=${JSON.stringify(base.master)} fx=${JSON.stringify(base.fx)}`);
  const rows: Array<{ name: string; e: number; mud: number }> = [];
  for (const t of base.tracks) {
    const notes = hook.notes[t.id] ?? [];
    if (!notes.length) { console.log(`  ${t.role} ${t.name} muet`); continue; }
    const audio = await renderProject(base, {
      mode: 'pattern', patternId: hook.id, loops: 1, toStep: Math.min(hook.length, 64),
      tracks: new Set([t.id]), neutralMaster: true, sampleRate: 44100, tail: 0.5,
      samples: new SampleStore(), progressive: false,
    });
    const sh = bandShares(audio);
    const loud = measureLoudness(audio);
    rows.push({ name: `${t.role}:${t.name}`, e: sh.midEnergy, mud: sh.midEnergy * sh.lowMid });
    console.log(`  ${t.role} ${t.name} n=${notes.length} vol=${t.mixer.volume} lowCut=${t.mixer.lowCut} eqLow=${t.mixer.eqLow} eqMid=${t.mixer.eqMid} rev=${t.mixer.reverb}`
      + ` LUFS=${loud.lufs.toFixed(1)} bandes=${[sh.sub, sh.low, sh.lowMid, sh.mid, sh.presence, sh.air].map((x) => (x * 100).toFixed(1)).join('/')} midE=${sh.midEnergy.toExponential(2)}`);
  }
  const totE = rows.reduce((a, r) => a + r.e, 0);
  const totM = rows.reduce((a, r) => a + r.mud, 0);
  for (const r of [...rows].sort((a, b) => b.mud - a.mud)) {
    console.log(`  ${r.name}: ${(100 * r.e / totE).toFixed(1)}% énergie solo, ${(100 * r.mud / totM).toFixed(1)}% boue solo`);
  }
}

async function songVariants(file: string, toStep: number) {
  const { renderProject } = await loadWa();
  const { encodeWav } = await import('../../src/audio/dsp/wav');
  const { writeFileSync: wf } = await import('node:fs');
  const base = JSON.parse(readFileSync(file, 'utf8')) as Project;
  const mods: Array<[string, (p: Project) => void]> = [
    ['base', () => {}],
    ['eqLowMid-4', (p) => { p.master.eqLowMid = -4; }],
    ['eqLowMid-5', (p) => { p.master.eqLowMid = -5; }],
    ['eqLowMid-4+retours450', (p) => { p.master.eqLowMid = -4; p.fx.reverbLowCut = 450; p.fx.delayLowCut = 450; }],
    ['eqLowMid-4+retours450+lowcuts', (p) => {
      p.master.eqLowMid = -4; p.fx.reverbLowCut = 450; p.fx.delayLowCut = 450;
      for (const t of p.tracks) {
        if (t.role === 'perc') t.mixer.lowCut = Math.max(t.mixer.lowCut, 200);
        if (t.role === 'chords' || t.role === 'counter') t.mixer.lowCut = Math.max(t.mixer.lowCut, 240);
      }
    }],
    ['eqLowMid-5+retours450+lowcuts', (p) => {
      p.master.eqLowMid = -5; p.fx.reverbLowCut = 450; p.fx.delayLowCut = 450;
      for (const t of p.tracks) {
        if (t.role === 'perc') t.mixer.lowCut = Math.max(t.mixer.lowCut, 200);
        if (t.role === 'chords' || t.role === 'counter') t.mixer.lowCut = Math.max(t.mixer.lowCut, 240);
      }
    }],
  ];
  for (const [name, mod] of mods) {
    const p = JSON.parse(JSON.stringify(base)) as Project;
    mod(p);
    const audio = await renderProject(p, {
      mode: 'song', fromStep: 0, toStep, tail: 1.5, sampleRate: 44100,
      samples: new SampleStore(), progressive: false,
    });
    const out = `/tmp/sim-${name}.wav`;
    wf(out, encodeWav(audio, 16));
    console.log(name, out, stats(audio));
  }
}
