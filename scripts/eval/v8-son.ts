// Harnais passe sonore v8 (2026-12-17) : mêmes briefs/graines que v7
// (voir v7-son.ts). Modes : diag (log pipeline + mixer/master finaux,
// rendu mesuré actif, sans écrire de WAV), wav <outDir> <label> [ids],
// notes, train — réutilise les univers v7.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { V7_UNIVERSES, universeMetrics } from './v7-son';

async function loadWa() {
  const modPath = process.env.V7_WEB_AUDIO;
  if (!modPath) { console.error('V7_WEB_AUDIO requis'); process.exit(2); }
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
  return import('../../src/audio/engine/render');
}

async function diag(only?: string) {
  const { renderProject } = await loadWa();
  for (const u of V7_UNIVERSES) {
    if (only && !only.split(',').includes(u.id)) continue;
    const lines: string[] = [];
    const samples = new SampleStore();
    const p = await produceBeat(u.brief, {
      log: (_a: string, _k: string, text: string, detail?: string) => lines.push(detail ? `${text} :: ${detail}` : text), samples,
      render: (proj, o) => renderProject(proj, { ...o, samples, progressive: false }),
    });
    console.log('  sections: ' + p.sections.map((sec) => `${sec.name}[${sec.patternId} ${sec.bars}mes mute:${sec.muted.length} fx:${JSON.stringify(sec.fx)}]`).join(' '));
    console.log('  patterns: ' + p.patterns.map((pat) => `${pat.id}:${pat.part ?? ''}len${pat.length}`).join(' '));
    console.log(`\n=== ${u.id} score=${universeMetrics(p).scoreGlobal} master=${JSON.stringify(p.master)} fx=${JSON.stringify(p.fx)}`);
    for (const t of p.tracks) {
      const m = t.mixer;
      console.log(`  ${t.role}:${t.synth?.preset ?? t.bass?.type ?? t.drum?.type ?? t.kind} vol=${m.volume} pan=${m.pan} width=${m.width ?? 0} lowCut=${m.lowCut} highCut=${m.highCut} eqLow=${m.eqLow} eqMid=${m.eqMid} eqHigh=${m.eqHigh} rev=${m.reverb} delay=${m.delay} chorus=${m.chorus}`);
    }
    for (const l of lines) if (/sub|corps|boue|présence|aigus|largeur|air|grave|bas-médium|Gain|LUFS|Comparé|fader/.test(l)) console.log(`  | ${l}`);
  }
}

async function wav(outDir: string, label: string, only?: string) {
  const { renderProject } = await loadWa();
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
      seconds: Math.round(audio.channels[0].length / audio.sampleRate * 100) / 100,
      metrics: universeMetrics(project), ms: Date.now() - t0,
    };
    manifest.push(row);
    console.log(`${file} ${row.seconds}s bpm=${row.bpm} score=${row.metrics.scoreGlobal}`
      + ` mortes=${row.metrics.deadTracks.length} collisions=${row.metrics.collisions.length}`
      + ` (${Math.round(row.ms / 1000)}s)`);
  }
  writeFileSync(join(outDir, `manifest-${label}.json`), JSON.stringify(manifest, null, 2));
}

const [mode, a1, a2] = process.argv.slice(2);
if (mode === 'wav') await wav(a1 ?? '.', a2 ?? 'v8', process.argv[5]);
else await diag(a1);
