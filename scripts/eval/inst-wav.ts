// Démos instrument par instrument, vague « réalisme des instruments »
// (2026-12-17) : mêmes partitions avant/après, rendu par le vrai
// pipeline (renderProject, OfflineAudioContext Node hors dépôt comme
// v7-v9). Chaque démo répète des notes identiques : c'est là que le
// round-robin et les gestes seedés s'entendent (ou pas).
//
// Usage : V7_WEB_AUDIO=<node-web-audio-api> npx jiti scripts/eval/inst-wav.ts <outDir> <label>

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeBassTrack, makeDrumTrack, makeSynthTrack, newProject } from '../../src/core/project';
import type { Note, Project, Track } from '../../src/core/types';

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

const n = (step: number, pitch: number, len = 4, vel = 0.75): Note => ({ step, len, pitch, vel });

function demo(name: string, bpm: number, tracks: Track[], notes: Record<string, Note[]>): Project {
  const p = newProject(name);
  p.bpm = bpm;
  p.swing = 50;
  p.tracks = tracks;
  p.patterns[0].length = 64;
  p.patterns[0].notes = notes;
  for (const t of tracks) { t.mixer.reverb = 0.18; t.mixer.delay = 0.05; }
  return p;
}

function demos(): Array<[string, Project]> {
  const out: Array<[string, Project]> = [];
  { // piano : accords + note répétée (mitraillette test)
    const t = makeSynthTrack('chords', 'piano', 'Piano');
    const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
    const notes: Note[] = [];
    chords.forEach((ch, bar) => {
      ch.forEach((pitch) => notes.push(n(bar * 16, pitch, 14, 0.72)));
      for (let i = 0; i < 4; i++) notes.push(n(bar * 16 + 8 + i * 2, ch[2] + 12, 2, 0.55 + i * 0.1));
    });
    out.push(['demo-piano', demo('Démo piano', 92, [t], { [t.id]: notes })]);
  }
  { // guitare nylon : arpège pincé répété, nuances
    const t = makeSynthTrack('melody', 'nylon', 'Guitare nylon');
    const notes: Note[] = [];
    const arp = [45, 52, 57, 60, 64, 60, 57, 52];
    for (let bar = 0; bar < 4; bar++) {
      arp.forEach((pitch, i) => notes.push(n(bar * 16 + i * 2, pitch + (bar === 2 ? 2 : 0), 3, 0.5 + (i % 4) * 0.12)));
    }
    out.push(['demo-guitare', demo('Démo guitare', 100, [t], { [t.id]: notes })]);
  }
  { // cordes : section soutenue + violoncelle
    const strings = makeSynthTrack('pad', 'strings', 'Cordes');
    const cello = makeSynthTrack('counter', 'cello', 'Violoncelle');
    const sNotes: Note[] = [];
    [[57, 64, 69], [53, 60, 65], [55, 62, 67], [52, 59, 64]].forEach((ch, bar) => {
      ch.forEach((pitch) => sNotes.push(n(bar * 16, pitch, 16, 0.68)));
    });
    const cNotes = [45, 41, 43, 40].map((pitch, bar) => n(bar * 16, pitch, 15, 0.8));
    out.push(['demo-cordes', demo('Démo cordes', 84, [strings, cello], { [strings.id]: sNotes, [cello.id]: cNotes })]);
  }
  { // vents : flûte legato + sax réponse
    const flute = makeSynthTrack('melody', 'flute', 'Flûte');
    const sax = makeSynthTrack('counter', 'sax', 'Saxophone');
    const fNotes = [69, 72, 76, 74, 72, 69, 67, 69].map((pitch, i) => n(i * 4, pitch, 4, 0.62 + (i % 3) * 0.12));
    fNotes.push(n(32, 76, 8, 0.85), n(40, 74, 8, 0.7), n(48, 72, 14, 0.66));
    const sNotes = [57, 60, 64, 62].map((pitch, i) => n(32 + i * 8, pitch, 7, 0.78));
    out.push(['demo-vents', demo('Démo vents', 96, [flute, sax], { [flute.id]: fNotes, [sax.id]: sNotes })]);
  }
  { // drums monde : darbuka, tabla, djembé, conga, shaker, riq, hat choke
    const types = ['darbuka-dum', 'darbuka-tek', 'darbuka-ka', 'tabla-dayan', 'tabla-bayan',
      'djembe-bass', 'djembe-slap', 'conga-slap', 'shaker', 'riq', 'openhat', 'hat'] as const;
    const tracks = types.map((type) => {
      const t = makeDrumTrack(type === 'hat' || type === 'openhat' ? type : 'perc', { name: type });
      if (t.drum) { t.drum.type = type; t.drum.model = 'acoustic'; }
      if (type === 'hat' || type === 'openhat') t.chokeGroup = 7;
      return t;
    });
    const byType = Object.fromEntries(tracks.map((t) => [t.drum!.type, t]));
    const notes: Record<string, Note[]> = {};
    const hit = (type: string, step: number, vel = 0.8) => {
      const t = byType[type];
      (notes[t.id] ??= []).push(n(step, 60, 1, vel));
    };
    for (let bar = 0; bar < 4; bar++) {
      const b = bar * 16;
      hit('darbuka-dum', b, 0.95); hit('darbuka-tek', b + 4, 0.8); hit('darbuka-ka', b + 6, 0.55);
      hit('darbuka-dum', b + 8, 0.9); hit('darbuka-tek', b + 12, 0.85); hit('darbuka-tek', b + 14, 0.7);
      hit('tabla-dayan', b + 2, 0.7); hit('tabla-bayan', b + 10, 0.75);
      hit('djembe-bass', b, 0.9); hit('djembe-slap', b + 7, 0.8); hit('conga-slap', b + 11, 0.75);
      for (let i = 0; i < 8; i++) hit('shaker', b + i * 2, i % 2 ? 0.45 : 0.65);
      hit('riq', b + 4, 0.6); hit('riq', b + 12, 0.65);
      hit('openhat', b + 14, 0.7); hit('hat', b + 15, 0.8); // choke de l'ouvert
    }
    out.push(['demo-drums-monde', demo('Démo drums monde', 104, tracks, notes)]);
  }
  { // 808 mélodique + basse doigts
    const b808 = makeBassTrack('808');
    const finger = makeBassTrack('finger');
    const aNotes = [33, 33, 36, 38, 33, 33, 41, 38].map((pitch, i) => n(i * 4, pitch, 4, 0.85));
    const fNotes = [33, 36, 38, 36, 33, 36, 43, 41].map((pitch, i) => n(32 + i * 4, pitch, 3, 0.8));
    out.push(['demo-808-basse', demo('Démo 808 et basse', 140, [b808, finger], { [b808.id]: aNotes, [finger.id]: fNotes })]);
  }
  return out;
}

const [outDir, label] = process.argv.slice(2);
mkdirSync(outDir ?? '.', { recursive: true });
const { renderProject } = await loadWa();
const { encodeWav } = await import('../../src/audio/dsp/wav');
for (const [name, project] of demos()) {
  const t0 = Date.now();
  const audio = await renderProject(project, {
    mode: 'pattern', patternId: project.patterns[0].id, loops: 1,
    tail: 1.5, sampleRate: 44100, progressive: false,
  });
  const file = `${label ?? 'demo'}-${name}.wav`;
  writeFileSync(join(outDir ?? '.', file), encodeWav(audio, 16));
  console.log(`${file} ${(audio.channels[0].length / audio.sampleRate).toFixed(1)}s (${Math.round((Date.now() - t0) / 1000)}s)`);
}
