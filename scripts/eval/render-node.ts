// Rendu WAV Node (DSP pur) pour preuves d'écoute quand aucun Chromium
// n'est disponible dans la VM (Playwright non installé, téléchargement
// impossible, Chromium système bloqué par policy — constaté 2026-12-17).
//
// Fidèle : mêmes projets générés par produceBeat, même timeline
// (collectEvents : sections, swing, humanize, mutes), mêmes drums
// (renderDrum + variantes), mêmes instruments modélisés
// (renderModelNote), patchs synthé (oscillateurs/unison/FM/sub/noise,
// filtre, ADSR), envois reverb/delay du mixeur, retours fx du projet
// (taille de reverb du sous-genre comprise, convolution FFT sur
// l'impulsion interne makeImpulse).
// Simplifié (dit dans le README des preuves) : pas le graphe WebAudio
// complet — EQ/comp/sidechain par piste, effets de section, inserts
// worklet et mastering mesuré de l'app ne sont pas reproduits ; les
// niveaux par rôle sont approchés puis normalisés au plafond master.
// Le rendu de référence reste celui de l'app (demos.mjs / export WAV).
//
// Usage : npx jiti scripts/eval/render-node.ts <outDir> <seed> <subgenre...>

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { produceBeat } from '../../src/agents/producer';
import { SampleStore } from '../../src/audio/samples';
import { collectEvents, playLength } from '../../src/core/timeline';
import { renderDrum, drumVariant, hitVariant } from '../../src/audio/dsp/drums';
import { renderModelNote, modelLayer, modelRoot, MODEL_SR } from '../../src/audio/dsp/instruments';
import { makeImpulse } from '../../src/audio/dsp/impulse';
import { Biquad, saturate } from '../../src/audio/dsp/filters';
import { encodeWav } from '../../src/audio/dsp/wav';
import type { Project, Track } from '../../src/core/types';

const SR = 44100;
const ROLE_GAIN: Record<string, number> = {
  kick: 0.95, snare: 0.7, clap: 0.5, hat: 0.32, openhat: 0.3, perc: 0.4,
  cymbal: 0.3, bass: 0.85, chords: 0.5, melody: 0.55, counter: 0.4,
  pad: 0.45, arp: 0.45, sample: 0.6, chops: 0.6, fx: 0.4, voice: 0.6, audio: 0.6,
};
const db = (v: number) => Math.pow(10, v / 20);
const freq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

function wave(kind: string, phase: number): number {
  const p = phase - Math.floor(phase);
  switch (kind) {
    case 'sine': return Math.sin(2 * Math.PI * p);
    case 'triangle': return 2 * Math.abs(2 * p - 1) - 1;
    case 'square': return p < 0.5 ? 0.7 : -0.7;
    case 'sawtooth': return 2 * p - 1;
    default: return Math.sin(2 * Math.PI * p);
  }
}

/** FFT radix-2 itérative (convolution reverb). */
function fft(re: Float64Array, im: Float64Array, invert: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (invert ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi; cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function convolve(signal: Float32Array, impulse: Float32Array): Float32Array {
  let n = 1;
  while (n < signal.length + impulse.length) n <<= 1;
  const sr = new Float64Array(n), si = new Float64Array(n);
  const ir = new Float64Array(n), ii = new Float64Array(n);
  sr.set(signal); ir.set(impulse);
  fft(sr, si, false); fft(ir, ii, false);
  for (let i = 0; i < n; i++) {
    const r = sr[i] * ir[i] - si[i] * ii[i];
    si[i] = sr[i] * ii[i] + si[i] * ir[i]; sr[i] = r;
  }
  fft(sr, si, true);
  return Float32Array.from(sr.subarray(0, signal.length));
}

interface Buses { dryL: Float32Array; dryR: Float32Array; revL: Float32Array; revR: Float32Array; dlyL: Float32Array; dlyR: Float32Array }

function addNote(buses: Buses, track: Track, buf: Float32Array, startSample: number, gain: number): void {
  const pan = Math.max(-1, Math.min(1, track.mixer.pan));
  const gl = gain * Math.cos((pan + 1) * Math.PI / 4);
  const gr = gain * Math.sin((pan + 1) * Math.PI / 4);
  const rev = track.mixer.reverb, dly = track.mixer.delay;
  const n = buses.dryL.length;
  for (let i = 0; i < buf.length; i++) {
    const at = startSample + i;
    if (at < 0) continue;
    if (at >= n) break;
    const v = buf[i];
    buses.dryL[at] += v * gl; buses.dryR[at] += v * gr;
    if (rev > 0) { buses.revL[at] += v * gl * rev; buses.revR[at] += v * gr * rev; }
    if (dly > 0) { buses.dlyL[at] += v * gl * dly; buses.dlyR[at] += v * gr * dly; }
  }
}

const drumCache = new Map<string, Float32Array>();
function drumBuffer(track: Track, step: number, vel: number): Float32Array {
  const variant = hitVariant(track.id, step);
  const key = `${track.id}|${variant}|${Math.round(vel * 8)}`;
  let buf = drumCache.get(key);
  if (!buf) {
    buf = renderDrum(drumVariant(track.drum!, variant, vel), SR);
    drumCache.set(key, buf);
  }
  return buf;
}

const modelCache = new Map<string, Float32Array>();
function modelBuffer(track: Track, pitch: number, vel: number): Float32Array {
  const model = track.synth!.model!;
  const root = modelRoot(pitch);
  const layer = modelLayer(vel);
  const key = `${model}|${root}|${layer}`;
  let raw = modelCache.get(key);
  if (!raw) { raw = renderModelNote(model, root, layer, MODEL_SR); modelCache.set(key, raw); }
  const ratio = Math.pow(2, (pitch - root) / 12) * (MODEL_SR / SR);
  const out = new Float32Array(Math.floor(raw.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio, i0 = Math.floor(pos), frac = pos - i0;
    out[i] = raw[i0] * (1 - frac) + (raw[i0 + 1] ?? 0) * frac;
  }
  return out;
}

function synthBuffer(track: Track, pitch: number, vel: number, durSec: number): Float32Array {
  const s = track.synth!;
  const release = Math.min(2.5, s.release);
  const total = Math.ceil((durSec + release) * SR);
  const out = new Float32Array(total);
  const f0 = freq(pitch);
  const unison = Math.max(1, Math.min(7, Math.round(s.unison)));
  const filter = new Biquad(s.filterType, s.cutoff, Math.max(0.3, s.reso), SR);
  const noiseSeed = (pitch * 2654435761) >>> 0;
  let noiseState = noiseSeed || 1;
  const phases = new Float64Array(unison);
  let phase2 = 0, phaseSub = 0;
  for (let i = 0; i < total; i++) {
    const t = i / SR;
    // ADSR
    let env: number;
    if (t < s.attack) env = t / Math.max(0.001, s.attack);
    else if (t < s.attack + s.decay) env = 1 - (1 - s.sustain) * ((t - s.attack) / Math.max(0.001, s.decay));
    else if (t < durSec) env = s.sustain;
    else env = s.sustain * Math.exp(-(t - durSec) / Math.max(0.02, release / 3));
    // filtre : cutoff + enveloppe (octaves)
    const fEnv = t < s.fAttack ? t / Math.max(0.001, s.fAttack)
      : s.fSustain + (1 - s.fSustain) * Math.exp(-(t - s.fAttack) / Math.max(0.02, s.fDecay / 3));
    if (i % 64 === 0) {
      filter.set(s.filterType, Math.max(40, Math.min(18000, s.cutoff * Math.pow(2, s.envAmt * fEnv))), Math.max(0.3, s.reso), SR);
    }
    const vib = s.vibDepth ? Math.pow(2, (s.vibDepth * Math.sin(2 * Math.PI * s.vibRate * t)) / 1200) : 1;
    const fmIndex = s.fm ? s.fm * Math.exp(-t / Math.max(0.02, s.fmDecay)) : 0;
    phase2 += (f0 * s.fmRatio * Math.pow(2, s.oct2) * vib) / SR;
    const fmMod = fmIndex ? fmIndex * Math.sin(2 * Math.PI * phase2) / (2 * Math.PI) : 0;
    let v = 0;
    for (let u = 0; u < unison; u++) {
      const detune = unison === 1 ? 0 : (u / (unison - 1) - 0.5) * s.spread;
      phases[u] += (f0 * Math.pow(2, detune / 1200) * vib) / SR;
      v += wave(s.wave1, phases[u] + fmMod);
    }
    v /= unison;
    if (s.mix2 > 0) v = v * (1 - s.mix2 * 0.5) + wave(s.wave2, phase2) * s.mix2 * 0.5;
    if (s.sub > 0) { phaseSub += (f0 / 2) / SR; v += Math.sin(2 * Math.PI * phaseSub) * s.sub; }
    if (s.noise > 0) {
      noiseState = (noiseState * 1664525 + 1013904223) >>> 0;
      v += ((noiseState / 4294967296) * 2 - 1) * s.noise;
    }
    out[i] = filter.process(v) * env * vel;
  }
  return out;
}

function bassBuffer(track: Track, pitch: number, vel: number, durSec: number): Float32Array {
  const b = track.bass!;
  const tail = Math.min(3, Math.max(durSec, b.decay));
  const total = Math.ceil(tail * SR);
  const out = new Float32Array(total);
  const f0 = freq(pitch);
  let phase = 0;
  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const drop = 1 + b.punch * 1.5 * Math.exp(-t / 0.03);
    phase += (f0 * drop) / SR;
    let v = Math.sin(2 * Math.PI * phase);
    if (b.type === 'reese' || b.type === 'synth' || b.type === 'moog' || b.type === 'acid') {
      v = v * 0.6 + wave('sawtooth', phase * 1.003) * 0.4 * b.tone;
    } else if (b.tone > 0.3) {
      v += Math.sin(4 * Math.PI * phase) * (b.tone - 0.3) * 0.5;
    }
    const env = Math.min(1, t / 0.004) * Math.exp(-t / Math.max(0.05, b.decay / 2.2));
    out[i] = saturate(v * env * vel, b.drive);
  }
  return out;
}

export function renderProjectNode(project: Project): { sampleRate: number; channels: Float32Array[] } {
  const totalSteps = playLength(project, 'song');
  const secPerStep = 60 / project.bpm / 4;
  const seconds = totalSteps * secPerStep + 3;
  const n = Math.ceil(seconds * SR);
  const buses: Buses = {
    dryL: new Float32Array(n), dryR: new Float32Array(n),
    revL: new Float32Array(n), revR: new Float32Array(n),
    dlyL: new Float32Array(n), dlyR: new Float32Array(n),
  };
  const events = collectEvents(project, { mode: 'song', from: 0, to: totalSteps });
  for (const ev of events) {
    const track = ev.track;
    if (track.mixer.mute) continue;
    const start = Math.round(ev.step * secPerStep * SR);
    const dur = Math.max(0.03, (ev.end - ev.step) * secPerStep);
    const gain = (ROLE_GAIN[track.role] ?? 0.5) * db(track.mixer.volume);
    let buf: Float32Array | null = null;
    if (track.kind === 'drum' && track.drum) buf = drumBuffer(track, Math.round(ev.step), ev.vel);
    else if (track.kind === 'bass' && track.bass) buf = bassBuffer(track, ev.pitch, ev.vel, dur);
    else if (track.kind === 'synth' && track.synth) {
      buf = track.synth.model
        ? modelBuffer(track, ev.pitch, ev.vel)
        : synthBuffer(track, ev.pitch, ev.vel, dur);
      // enveloppe de durée pour les modèles (le patch garde la main)
      if (track.synth.model) {
        const keep = Math.min(buf.length, Math.ceil((dur + Math.min(1.5, track.synth.release)) * SR));
        buf = buf.subarray(0, keep);
      }
    }
    if (buf) addNote(buses, track, buf, start, gain * (track.kind === 'drum' ? ev.vel : 1));
  }
  // retours : reverb (convolution impulsion interne, taille du projet)
  const impulse = makeImpulse(SR, Math.max(0.3, project.fx.reverbSize), project.fx.reverbTone);
  const wetL = convolve(buses.revL, impulse.channels[0]);
  const wetR = convolve(buses.revR, impulse.channels[1] ?? impulse.channels[0]);
  // delay ping-pong tempo-sync, feedback du projet, passe-bas simple
  const delaySamples = Math.max(1, Math.round(project.fx.delaySteps * secPerStep * SR));
  const fb = Math.min(0.7, project.fx.delayFeedback);
  const dlyOutL = new Float32Array(n), dlyOutR = new Float32Array(n);
  let lpL = 0, lpR = 0;
  const lpCoef = 0.25 + project.fx.delayTone * 0.6;
  for (let i = 0; i < n; i++) {
    const inL = buses.dlyL[i] + (i >= delaySamples ? dlyOutR[i - delaySamples] * fb : 0);
    const inR = buses.dlyR[i] + (i >= delaySamples ? dlyOutL[i - delaySamples] * fb : 0);
    lpL += lpCoef * (inL - lpL); lpR += lpCoef * (inR - lpR);
    dlyOutL[i] = lpL; dlyOutR[i] = lpR;
  }
  const left = new Float32Array(n), right = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    left[i] = buses.dryL[i] + wetL[i] * 0.9 + dlyOutL[i] * 0.7;
    right[i] = buses.dryR[i] + wetR[i] * 0.9 + dlyOutR[i] * 0.7;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const ceiling = db(project.master.ceiling ?? -1.4);
  const norm = peak > 0 ? ceiling / peak : 1;
  const sat = project.master.saturation ?? 0;
  for (let i = 0; i < n; i++) {
    left[i] = saturate(left[i] * norm, sat * 0.4);
    right[i] = saturate(right[i] * norm, sat * 0.4);
  }
  return { sampleRate: SR, channels: [left, right] };
}

if (process.argv[1]?.includes('render-node')) {
  const [outDir, seedRaw, ...subs] = process.argv.slice(2);
  const seed = Number(seedRaw || 4242);
  mkdirSync(outDir, { recursive: true });
  for (const sub of subs) {
    const t0 = Date.now();
    const project = await produceBeat({
      genre: 'trap', mood: '', structure: 'song', sampling: 'off',
      complexity: 0.55, energy: 0.6, seed, subgenre: sub, subgenreIntensity: 0.85,
    }, { log: () => {}, samples: new SampleStore() });
    const audio = renderProjectNode(project);
    const file = join(outDir, `graine${seed}-${sub}.wav`);
    writeFileSync(file, encodeWav(audio, 16));
    console.log(JSON.stringify({
      subgenre: sub, file, name: project.name, bpm: project.bpm,
      key: project.key, mood: project.mood, lane: project.crew?.vision?.lane,
      progression: project.crew?.progression, ear: project.crew?.ear,
      reverbSize: project.fx.reverbSize, seconds: Math.round(audio.channels[0].length / SR),
      ms: Date.now() - t0,
    }));
  }
}
