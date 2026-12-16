/**
 * CrewOS — audio WebAudio : lecture, synthèse des samples de démo,
 * analyse (peaks, durée, niveau RMS), estimation BPM expérimentale,
 * tap tempo et tons pour EarLab.
 *
 * Honnêteté technique : l'estimation BPM est une heuristique d'onsets
 * (autocorrélation d'enveloppe d'énergie). Elle est étiquetée
 * « expérimentale » dans l'UI et toujours corrigeable à la main.
 * Aucune détection de tonalité n'est prétendue : champ manuel.
 */
import type { DemoRecipe } from './types';

let ctx: AudioContext | null = null;
export function audioCtx(): AudioContext {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

export interface Playback {
  stop: () => void;
  durationSec: number;
}

function noiseBuffer(ac: AudioContext, seconds: number): AudioBuffer {
  const buf = ac.createBuffer(1, Math.ceil(ac.sampleRate * seconds), ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function env(gain: GainNode, t0: number, peak: number, decay: number) {
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
}

/** Synthétise et joue un sample de démo (aucun fichier requis). */
export function playDemo(recipe: DemoRecipe): Playback {
  const ac = audioCtx();
  const t0 = ac.currentTime + 0.02;
  const master = ac.createGain();
  master.gain.value = 0.8;
  master.connect(ac.destination);
  const nodes: AudioScheduledSourceNode[] = [];
  let duration = 0.5;

  const osc = (type: OscillatorType, freq: number, start: number, dur: number, peak = 0.7) => {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    env(g, start, peak, dur);
    o.connect(g).connect(master);
    o.start(start);
    o.stop(start + dur + 0.05);
    nodes.push(o);
    return o;
  };
  const noise = (start: number, dur: number, filterType: BiquadFilterType, freq: number, peak = 0.6) => {
    const src = ac.createBufferSource();
    src.buffer = noiseBuffer(ac, dur + 0.1);
    const f = ac.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    const g = ac.createGain();
    env(g, start, peak, dur);
    src.connect(f).connect(g).connect(master);
    src.start(start);
    src.stop(start + dur + 0.05);
    nodes.push(src);
  };

  switch (recipe) {
    case 'kick': {
      duration = 0.45;
      const o = osc('sine', 150, t0, 0.45, 1);
      o.frequency.exponentialRampToValueAtTime(45, t0 + 0.12);
      noise(t0, 0.03, 'highpass', 2000, 0.25);
      break;
    }
    case 'snare':
      duration = 0.35;
      noise(t0, 0.22, 'bandpass', 1800, 0.8);
      osc('triangle', 190, t0, 0.12, 0.5);
      break;
    case 'hat':
      duration = 0.12;
      noise(t0, 0.09, 'highpass', 7500, 0.45);
      break;
    case 'clap':
      duration = 0.5;
      for (let i = 0; i < 3; i++) noise(t0 + i * 0.03, 0.06, 'bandpass', 1200, 0.5);
      noise(t0 + 0.09, 0.35, 'bandpass', 1200, 0.55);
      break;
    case 'bass': {
      duration = 1.2;
      const o = osc('sine', 55, t0, 1.2, 0.95); // La1
      o.frequency.setValueAtTime(55, t0);
      osc('triangle', 110, t0, 0.8, 0.25);
      break;
    }
    case 'pad': {
      duration = 2.4;
      // La mineur : La2 Do3 Mi3 La3, attaque douce
      for (const f of [110, 130.81, 164.81, 220]) {
        const o = ac.createOscillator();
        const g = ac.createGain();
        const filter = ac.createBiquadFilter();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = (Math.random() - 0.5) * 8;
        filter.type = 'lowpass';
        filter.frequency.value = 900;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.5);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.4);
        o.connect(filter).connect(g).connect(master);
        o.start(t0);
        o.stop(t0 + 2.45);
        nodes.push(o);
      }
      break;
    }
    case 'arp': {
      duration = 1.6;
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 659.25, 523.25, 659.25];
      notes.forEach((f, i) => osc('square', f, t0 + i * 0.2, 0.22, 0.22));
      break;
    }
    case 'pluck':
      duration = 0.9;
      osc('triangle', 293.66, t0, 0.9, 0.7); // Ré4
      osc('sine', 587.33, t0, 0.4, 0.25);
      break;
  }

  return {
    durationSec: duration,
    stop: () => {
      for (const n of nodes) {
        try { n.stop(); } catch { /* déjà arrêté */ }
      }
      master.disconnect();
    },
  };
}

/** Joue un blob audio (fichier importé ou enregistrement). */
export async function playBlob(blob: Blob): Promise<Playback> {
  const ac = audioCtx();
  const buf = await ac.decodeAudioData(await blob.arrayBuffer());
  const src = ac.createBufferSource();
  src.buffer = buf;
  const g = ac.createGain();
  g.gain.value = 0.9;
  src.connect(g).connect(ac.destination);
  src.start();
  return {
    durationSec: buf.duration,
    stop: () => { try { src.stop(); } catch { /* déjà arrêté */ } },
  };
}

/** Joue une note (EarLab) : fréquence MIDI → ton sinusoïdal doux. */
export function playMidi(midi: number, atOffsetSec = 0, durationSec = 0.9): void {
  const ac = audioCtx();
  const t0 = ac.currentTime + 0.03 + atOffsetSec;
  const freq = 440 * Math.pow(2, (midi - 69) / 12);
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = 'sine';
  o.frequency.value = freq;
  const o2 = ac.createOscillator();
  const g2 = ac.createGain();
  o2.type = 'triangle';
  o2.frequency.value = freq * 2;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.5, t0 + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
  g2.gain.setValueAtTime(0.0001, t0);
  g2.gain.exponentialRampToValueAtTime(0.08, t0 + 0.03);
  g2.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec * 0.7);
  o.connect(g).connect(ac.destination);
  o2.connect(g2).connect(ac.destination);
  o.start(t0); o.stop(t0 + durationSec + 0.05);
  o2.start(t0); o2.stop(t0 + durationSec + 0.05);
}

/* ------------------------------------------------------------------ */
/* Analyse pure (testable sans navigateur)                             */
/* ------------------------------------------------------------------ */

/** Crêtes normalisées par tranches. */
export function computePeaks(channel: Float32Array, buckets = 96): number[] {
  if (channel.length === 0) return Array.from({ length: buckets }, () => 0);
  const per = Math.max(1, Math.floor(channel.length / buckets));
  const peaks: number[] = [];
  let max = 0;
  for (let b = 0; b < buckets; b++) {
    let peak = 0;
    const start = b * per;
    const end = Math.min(channel.length, start + per);
    for (let i = start; i < end; i += 16) {
      const v = Math.abs(channel[i]!);
      if (v > peak) peak = v;
    }
    peaks.push(peak);
    if (peak > max) max = peak;
  }
  if (max > 0) for (let i = 0; i < peaks.length; i++) peaks[i] = peaks[i]! / max;
  return peaks;
}

/** Niveau RMS en dBFS (plafonné à -60). */
export function rmsDb(channel: Float32Array): number {
  if (channel.length === 0) return -60;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < channel.length; i += 8) {
    sum += channel[i]! * channel[i]!;
    n += 1;
  }
  const rms = Math.sqrt(sum / Math.max(1, n));
  if (rms <= 0) return -60;
  return Math.max(-60, 20 * Math.log10(rms));
}

/**
 * Estimation BPM expérimentale : autocorrélation de l'enveloppe d'énergie
 * (fenêtres de 10 ms), recherche de période entre 60 et 180 BPM.
 * Retourne undefined si le signal est trop court ou sans périodicité claire.
 */
export function estimateBpm(channel: Float32Array, sampleRate: number): number | undefined {
  const hopSec = 0.01;
  const hop = Math.floor(sampleRate * hopSec);
  const frames = Math.floor(channel.length / hop);
  if (frames < 300) return undefined; // < 3 s : pas fiable
  const envArr = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const start = f * hop;
    for (let i = 0; i < hop; i += 4) {
      const v = channel[start + i] ?? 0;
      sum += v * v;
    }
    envArr[f] = Math.sqrt(sum / (hop / 4));
  }
  // Flux d'onset : dérivée positive de l'enveloppe.
  const onset = new Float32Array(frames);
  let mean = 0;
  for (let f = 1; f < frames; f++) {
    onset[f] = Math.max(0, envArr[f]! - envArr[f - 1]!);
    mean += onset[f]!;
  }
  mean /= frames;
  if (mean <= 0) return undefined;
  for (let f = 0; f < frames; f++) onset[f] = onset[f]! - mean;

  const minLag = Math.floor(60 / 180 / hopSec); // 180 BPM
  const maxLag = Math.ceil(60 / 60 / hopSec); // 60 BPM
  let bestLag = -1;
  let bestScore = 0;
  let zeroScore = 0;
  for (let f = 0; f < frames; f++) zeroScore += onset[f]! * onset[f]!;
  if (zeroScore <= 0) return undefined;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let f = 0; f + lag < frames; f++) score += onset[f]! * onset[f + lag]!;
    score /= frames - lag;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  // Exiger une corrélation nette, sinon ne rien prétendre.
  if (bestLag < 0 || bestScore / (zeroScore / frames) < 0.08) return undefined;
  const bpm = 60 / (bestLag * hopSec);
  return Math.round(bpm);
}

/** Tap tempo : BPM moyen des derniers taps (fenêtre 2,5 s). Pur, testable. */
export function tapTempoBpm(taps: number[]): number | undefined {
  if (taps.length < 2) return undefined;
  const recent = taps.filter((t) => taps[taps.length - 1]! - t <= 2500);
  if (recent.length < 2) return undefined;
  const intervals: number[] = [];
  for (let i = 1; i < recent.length; i++) intervals.push(recent[i]! - recent[i - 1]!);
  const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  if (avg <= 0) return undefined;
  return Math.round(60000 / avg);
}

export interface AudioAnalysis {
  durationSec: number;
  peaks: number[];
  levelDb: number;
  bpmEstimate?: number;
}

/** Même plafond que l'import sample BeatCrew (state/files.ts) : refusé
 *  avant lecture/décodage, pas après épuisement mémoire (vague 2). */
export const MAX_ANALYZE_AUDIO_BYTES = 100 * 1024 * 1024;

/** Décode un fichier audio importé et l'analyse. Lève si non décodable. */
export async function analyzeAudioFile(file: File): Promise<AudioAnalysis> {
  if (file.size > MAX_ANALYZE_AUDIO_BYTES) {
    throw new Error(`« ${file.name} » est trop lourd pour l'analyse : ${(file.size / 1024 / 1024).toFixed(0)} Mo (maximum 100 Mo). Découpe-le d'abord.`);
  }
  const ac = audioCtx();
  const buf = await ac.decodeAudioData(await file.arrayBuffer());
  const channel = buf.getChannelData(0);
  return {
    durationSec: buf.duration,
    peaks: computePeaks(channel),
    levelDb: Math.round(rmsDb(channel) * 10) / 10,
    bpmEstimate: estimateBpm(channel, buf.sampleRate),
  };
}
