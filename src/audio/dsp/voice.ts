// Voix réelle, 100 % locale : détection F0 (autocorrélation normalisée),
// correction douce vers la gamme du projet, harmonies tierce/quinte/octave,
// vocoder interne (bandes spectrales, porteuse accord du projet), niveau
// auto, denoise spectral et de-esser — équivalents originaux, aucun
// modèle externe, aucune parole écrite (piste audio seulement).
import type { AudioData, AudioTrackSettings, KeySignature } from '../../core/types';
import { degreePitch, midiToFreq, scalePitchClasses, snapToScale } from '../../core/theory';
import { fft, peakOf, rmsOf, toMono } from './analysis';
import { cloneAudio, pitchShift } from './edit';

export interface F0Frame {
  /** centre de la trame, secondes */
  t: number;
  /** Hz, 0 si non voisé */
  f0: number;
  /** hauteur MIDI fractionnaire, NaN si non voisé */
  midi: number;
  confidence: number;
  rms: number;
}

/**
 * F0 d'une trame par autocorrélation normalisée (50–1000 Hz), interpolation
 * parabolique du pic, rejet des sous-harmoniques par seuil relatif.
 */
export function detectF0Frame(frame: Float32Array, sampleRate: number): { f0: number; confidence: number } {
  const n = frame.length;
  const rms = rmsOf(frame);
  if (rms < 0.004 || n < 256) return { f0: 0, confidence: 0 };
  const minLag = Math.max(2, Math.floor(sampleRate / 1000));
  const maxLag = Math.min(n - 2, Math.ceil(sampleRate / 50));
  // énergie cumulée pour normaliser chaque lag
  const corr = new Float64Array(maxLag + 2);
  let best = 0;
  let bestLag = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0;
    let denA = 0;
    let denB = 0;
    const m = n - lag;
    for (let i = 0; i < m; i++) {
      const a = frame[i]!;
      const b = frame[i + lag]!;
      num += a * b;
      denA += a * a;
      denB += b * b;
    }
    const c = denA > 0 && denB > 0 ? num / Math.sqrt(denA * denB) : 0;
    corr[lag] = c;
    if (c > best) { best = c; bestLag = lag; }
  }
  if (best < 0.55 || bestLag === 0) return { f0: 0, confidence: Math.max(0, best) };
  // sous-harmonique : un pic presque aussi fort à lag/2 est la vraie période
  for (let lag = minLag; lag < bestLag; lag++) {
    if (corr[lag]! > best * 0.92 && corr[lag]! >= (corr[lag - 1] ?? 0) && corr[lag]! >= (corr[lag + 1] ?? 0)) {
      bestLag = lag;
      best = corr[lag]!;
      break;
    }
  }
  const a = corr[bestLag - 1] ?? best;
  const b = corr[bestLag]!;
  const c = corr[bestLag + 1] ?? best;
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? 0.5 * (a - c) / denom : 0;
  const lag = bestLag + Math.max(-1, Math.min(1, shift));
  return { f0: sampleRate / lag, confidence: Math.max(0, Math.min(1, best)) };
}

/** Piste F0 complète (fenêtre ~46 ms, hop ~12 ms), médiane glissante anti-octave. */
export function trackF0(audio: AudioData): F0Frame[] {
  const mono = toMono(audio);
  const sr = audio.sampleRate;
  const win = Math.pow(2, Math.round(Math.log2(sr * 0.046)));
  const hop = Math.max(64, Math.round(sr * 0.012));
  const frames: F0Frame[] = [];
  const buf = new Float32Array(win);
  for (let start = 0; start + win <= mono.length; start += hop) {
    buf.set(mono.subarray(start, start + win));
    // fenêtre de Hann douce pour l'autocorrélation
    for (let i = 0; i < win; i++) buf[i]! *= 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win);
    const { f0, confidence } = detectF0Frame(buf, sr);
    frames.push({
      t: (start + win / 2) / sr, f0,
      midi: f0 > 0 ? 69 + 12 * Math.log2(f0 / 440) : NaN,
      confidence, rms: rmsOf(mono, start, start + win),
    });
  }
  // médiane 5 trames sur les hauteurs voisées : tue les sauts d'octave isolés
  const midis = frames.map((f) => f.midi);
  for (let i = 0; i < frames.length; i++) {
    if (!Number.isFinite(midis[i])) continue;
    const around = midis.slice(Math.max(0, i - 2), i + 3).filter(Number.isFinite).sort((x, y) => x - y);
    const med = around[Math.floor(around.length / 2)]!;
    if (Math.abs(midis[i]! - med) > 6) {
      frames[i]!.midi = med;
      frames[i]!.f0 = midiToFreq(med);
    }
  }
  return frames;
}

export function f0Summary(frames: F0Frame[]): { medianMidi: number; voicedRatio: number; medianF0: number } {
  const voiced = frames.filter((f) => f.f0 > 0 && f.confidence > 0.6);
  if (!voiced.length) return { medianMidi: NaN, voicedRatio: 0, medianF0: 0 };
  const midis = voiced.map((f) => f.midi).sort((a, b) => a - b);
  const medianMidi = midis[Math.floor(midis.length / 2)]!;
  return { medianMidi, voicedRatio: voiced.length / Math.max(1, frames.length), medianF0: midiToFreq(medianMidi) };
}

/** Note auto d'une prise : niveau, clipping, silence, voisement. */
export function rateTake(audio: AudioData): number {
  const mono = toMono(audio);
  if (!mono.length) return 0;
  const peak = peakOf(mono);
  const rms = rmsOf(mono);
  let clipped = 0;
  let silent = 0;
  for (let i = 0; i < mono.length; i++) {
    if (Math.abs(mono[i]!) > 0.99) clipped++;
    if (Math.abs(mono[i]!) < 0.005) silent++;
  }
  const clipRatio = clipped / mono.length;
  const silentRatio = silent / mono.length;
  let score = 1;
  score -= Math.min(0.6, clipRatio * 30);
  score -= Math.max(0, silentRatio - 0.35) * 0.8;
  if (rms < 0.01) score -= 0.35;
  else if (rms < 0.03) score -= 0.15;
  if (peak > 0.98) score -= 0.1;
  return Math.max(0, Math.min(1, score));
}

// --- STFT utilitaire (denoise + vocoder) ---

function ifft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < im.length; i++) im[i] = -im[i]!;
  fft(re, im);
  const n = re.length;
  for (let i = 0; i < n; i++) { re[i]! /= n; im[i] = -im[i]! / n; }
}

interface StftFrame { re: Float64Array; im: Float64Array; start: number }

function stft(data: Float32Array, size: number, hop: number): StftFrame[] {
  const frames: StftFrame[] = [];
  for (let start = 0; start < data.length; start += hop) {
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size && start + i < data.length; i++) {
      re[i] = data[start + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    }
    fft(re, im);
    frames.push({ re, im, start });
    if (start + size >= data.length) break;
  }
  return frames;
}

function istft(frames: StftFrame[], size: number, hop: number, length: number): Float32Array {
  const out = new Float32Array(length + size);
  const norm = new Float32Array(length + size);
  for (const f of frames) {
    const re = new Float64Array(f.re);
    const im = new Float64Array(f.im);
    ifft(re, im);
    for (let i = 0; i < size; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
      out[f.start + i]! += re[i]! * w;
      norm[f.start + i]! += w * w;
    }
  }
  const res = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    // bords : la norme de fenêtre y est quasi nulle, diviser par elle
    // amplifierait toute incohérence spectrale (vocoder) en pic énorme.
    // Plancher + fondu de bord court : reconstruction stable partout.
    const edge = Math.min(1, i / 256, (length - i) / 256);
    res[i] = (out[i]! / Math.max(norm[i]!, 0.5)) * Math.max(0, edge);
  }
  void hop;
  return res;
}

/**
 * Denoise spectral : plancher de bruit estimé par percentile bas de chaque
 * bin, soustraction douce avec plancher résiduel (pas d'artefact musical
 * agressif). amount 0..1.
 */
export function denoiseAudio(audio: AudioData, amount: number): AudioData {
  if (amount <= 0.01) return cloneAudio(audio);
  const size = 1024;
  const hop = 256;
  const channels = audio.channels.map((ch) => {
    const frames = stft(ch, size, hop);
    if (frames.length < 4) return new Float32Array(ch);
    const bins = size / 2;
    const noise = new Float64Array(bins);
    // Plancher estimé sur les trames calmes (pauses de la voix). Sans
    // pause (signal stationnaire), le percentile bas EST le signal :
    // on ne soustrait alors qu'une fraction, sinon on mange la voix.
    const energies = frames.map((f) => {
      let e = 0;
      for (let k = 0; k < bins; k += 4) e += f.re[k]! ** 2 + f.im[k]! ** 2;
      return e;
    });
    const sortedE = [...energies].sort((a, b) => a - b);
    const medianE = sortedE[Math.floor(sortedE.length / 2)]!;
    const quiet = frames.filter((_, i) => energies[i]! < medianE * 0.08);
    const source = quiet.length >= 3 ? quiet : frames;
    const scale = quiet.length >= 3 ? 1 : 0.18;
    for (let k = 0; k < bins; k++) {
      const mags = source.map((f) => Math.hypot(f.re[k]!, f.im[k]!)).sort((a, b) => a - b);
      noise[k] = mags[Math.floor(mags.length * 0.25)]! * scale;
    }
    for (const f of frames) {
      for (let k = 0; k < size; k++) {
        const bin = k <= bins ? k : size - k;
        const mag = Math.hypot(f.re[k]!, f.im[k]!);
        if (mag <= 0) continue;
        const floor = 0.12 * mag;
        const reduced = Math.max(floor, mag - amount * 1.4 * (noise[bin] ?? 0));
        const g = reduced / mag;
        f.re[k]! *= g;
        f.im[k]! *= g;
      }
    }
    return istft(frames, size, hop, ch.length);
  });
  return { sampleRate: audio.sampleRate, channels };
}

/** De-esser : réduction de gain pilotée par l'énergie aiguë (> 5 kHz approx). */
export function deessAudio(audio: AudioData, amount: number): AudioData {
  if (amount <= 0.01) return cloneAudio(audio);
  const sr = audio.sampleRate;
  const channels = audio.channels.map((ch) => {
    const out = new Float32Array(ch.length);
    let lp = 0;
    let env = 0;
    let gain = 1;
    const lpCoef = 1 - Math.exp((-2 * Math.PI * 5000) / sr);
    const envCoef = 1 - Math.exp(-1 / (0.004 * sr));
    const gainCoef = 1 - Math.exp(-1 / (0.008 * sr));
    for (let i = 0; i < ch.length; i++) {
      lp += lpCoef * (ch[i]! - lp);
      const hf = ch[i]! - lp;
      env += envCoef * (Math.abs(hf) - env);
      const target = env > 0.06 ? Math.max(1 - amount * 0.75, 0.06 / env) : 1;
      gain += gainCoef * (target - gain);
      out[i] = lp + hf * gain;
    }
    return out;
  });
  return { sampleRate: sr, channels };
}

/** Niveau auto : vise -18 dBFS RMS voisé, plafond crête -1 dB, gain lent. */
export function autoLevelAudio(audio: AudioData, targetRmsDb = -18): AudioData {
  const mono = toMono(audio);
  const block = Math.max(256, Math.round(audio.sampleRate * 0.05));
  const gains: number[] = [];
  let smoothed = 1;
  const target = Math.pow(10, targetRmsDb / 20);
  for (let start = 0; start < mono.length; start += block) {
    const rms = rmsOf(mono, start, Math.min(mono.length, start + block));
    const wanted = rms > 0.004 ? Math.max(0.25, Math.min(4, target / rms)) : smoothed;
    smoothed += (wanted - smoothed) * 0.18;
    gains.push(smoothed);
  }
  const channels = audio.channels.map((ch) => {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) {
      const b = Math.min(gains.length - 1, Math.floor(i / block));
      const next = gains[Math.min(gains.length - 1, b + 1)] ?? gains[b]!;
      const frac = (i % block) / block;
      out[i] = ch[i]! * (gains[b]! * (1 - frac) + next * frac);
    }
    return out;
  });
  const peak = Math.max(...channels.map((c) => peakOf(c)), 0);
  const ceiling = Math.pow(10, -1 / 20);
  if (peak > ceiling) {
    const g = ceiling / peak;
    for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i]! *= g;
  }
  return { sampleRate: audio.sampleRate, channels };
}

/**
 * Correction douce vers la gamme : courbe de correction par trame F0,
 * limitée en pente par retuneMs (pas d'effet robot sauf strength 1 et
 * retune court), appliquée par chunks WSOLA fondus.
 */
export function correctPitchToScale(
  audio: AudioData, key: KeySignature, strength: number, retuneMs = 90,
): { audio: AudioData; meanCorrectionCents: number; frames: F0Frame[] } {
  const frames = trackF0(audio);
  if (strength <= 0.01 || !frames.some((f) => f.f0 > 0)) {
    return { audio: cloneAudio(audio), meanCorrectionCents: 0, frames };
  }
  const hopSec = frames.length > 1 ? frames[1]!.t - frames[0]!.t : 0.012;
  const maxStepSemis = Math.max(0.02, (hopSec * 1000 / Math.max(5, retuneMs)) * 1.5);
  let current = 0;
  const corrections = frames.map((f) => {
    if (f.f0 <= 0 || f.confidence < 0.55) return current;
    const target = snapToScale(Math.round(f.midi), key);
    const wanted = Math.max(-2, Math.min(2, (target - f.midi) * strength));
    current += Math.max(-maxStepSemis, Math.min(maxStepSemis, wanted - current));
    return current;
  });
  const meanCorrectionCents = corrections.length
    ? corrections.reduce((a, c) => a + Math.abs(c), 0) / corrections.length * 100
    : 0;
  if (meanCorrectionCents < 2) return { audio: cloneAudio(audio), meanCorrectionCents, frames };
  // chunks de ~93 ms fondus en égal-puissance
  const sr = audio.sampleRate;
  const chunk = Math.round(sr * 0.093);
  const overlap = Math.round(chunk / 2);
  const outChannels = audio.channels.map(() => new Float32Array(audio.channels[0]!.length + chunk));
  const norm = new Float32Array(audio.channels[0]!.length + chunk);
  for (let start = 0, idx = 0; start < audio.channels[0]!.length; start += chunk - overlap, idx++) {
    const t = (start + chunk / 2) / sr;
    const fi = Math.max(0, Math.min(frames.length - 1, Math.round(t / Math.max(hopSec, 0.001))));
    const semis = corrections[fi] ?? 0;
    const slice: AudioData = {
      sampleRate: sr,
      channels: audio.channels.map((c) => c.slice(start, Math.min(c.length, start + chunk))),
    };
    const shifted = Math.abs(semis) < 0.02 ? slice : pitchShift(slice, semis);
    for (let c = 0; c < outChannels.length; c++) {
      const src = shifted.channels[Math.min(c, shifted.channels.length - 1)]!;
      for (let i = 0; i < src.length && start + i < outChannels[c]!.length; i++) {
        const w = Math.sin((i / Math.max(1, src.length)) * Math.PI);
        outChannels[c]![start + i]! += src[i]! * w;
        if (c === 0) norm[start + i]! += w;
      }
    }
    void idx;
  }
  const len = audio.channels[0]!.length;
  const channels = outChannels.map((ch) => {
    const res = new Float32Array(len);
    for (let i = 0; i < len; i++) res[i] = norm[i]! > 1e-4 ? ch[i]! / norm[i]! : ch[i]!;
    return res;
  });
  return { audio: { sampleRate: sr, channels }, meanCorrectionCents, frames };
}

/** Intervalle en demi-tons vers le degré de gamme au-dessus (tierce/quinte). */
export function harmonyInterval(medianMidi: number, key: KeySignature, degreeSteps: number): number {
  if (!Number.isFinite(medianMidi)) return degreeSteps === 2 ? 4 : 7;
  const snapped = snapToScale(Math.round(medianMidi), key);
  const pcs = scalePitchClasses(key);
  const idx = pcs.indexOf(((snapped % 12) + 12) % 12);
  // degré cible via la gamme heptatonique/pentatonique telle quelle
  const targetPc = pcs[(idx + degreeSteps) % pcs.length]!;
  let semis = ((targetPc - snapped) % 12 + 12) % 12;
  if (degreeSteps === 4 && semis < 5) semis += 12;
  if (degreeSteps === 2 && semis === 0) semis = 12;
  return semis;
}

/** Harmonies tierce/quinte/octave mixées (tierce gauche, quinte droite). */
export function addHarmonies(
  audio: AudioData, key: KeySignature,
  levels: { third: number; fifth: number; octave: number },
): AudioData {
  if (levels.third <= 0.01 && levels.fifth <= 0.01 && levels.octave <= 0.01) return cloneAudio(audio);
  const summary = f0Summary(trackF0(audio));
  const len = audio.channels[0]!.length;
  const left = new Float32Array(audio.channels[0]!);
  const right = new Float32Array(audio.channels[1] ?? audio.channels[0]!);
  const mix = (semis: number, level: number, panL: number, panR: number) => {
    if (level <= 0.01) return;
    const shifted = pitchShift(audio, semis);
    const srcL = shifted.channels[0]!;
    const srcR = shifted.channels[1] ?? srcL;
    for (let i = 0; i < len; i++) {
      left[i]! += srcL[i]! * level * panL;
      right[i]! += srcR[i]! * level * panR;
    }
  };
  mix(harmonyInterval(summary.medianMidi, key, 2), levels.third, 0.9, 0.55);
  mix(harmonyInterval(summary.medianMidi, key, 4), levels.fifth, 0.55, 0.9);
  mix(12, levels.octave, 0.7, 0.7);
  const peak = Math.max(peakOf(left), peakOf(right));
  if (peak > 0.98) {
    const g = 0.98 / peak;
    for (let i = 0; i < len; i++) { left[i]! *= g; right[i]! *= g; }
  }
  return { sampleRate: audio.sampleRate, channels: [left, right] };
}

/**
 * Vocoder interne : enveloppes spectrales de la voix (bandes log) appliquées
 * à une porteuse en dents de scie sur l'accord tonique/quinte/octave du
 * projet. Original, sans échantillon ni modèle.
 */
export function vocodeVoice(audio: AudioData, key: KeySignature, mixAmount: number, bands = 16): AudioData {
  if (mixAmount <= 0.01) return cloneAudio(audio);
  const sr = audio.sampleRate;
  const mono = toMono(audio);
  const len = mono.length;
  const carrier = new Float32Array(len);
  const roots = [degreePitch(key, 0, 3), degreePitch(key, 4, 3), degreePitch(key, 0, 4)];
  for (let i = 0; i < len; i++) {
    let v = 0;
    for (const midi of roots) {
      const phase = (i * midiToFreq(midi)) / sr;
      v += 2 * (phase - Math.floor(phase + 0.5));
    }
    carrier[i] = v / roots.length * 0.6;
  }
  const size = 1024;
  const hop = 256;
  const modFrames = stft(mono, size, hop);
  const carFrames = stft(carrier, size, hop);
  const bins = size / 2;
  const bandOf = (k: number) => {
    const freq = (k * sr) / size;
    const lo = Math.log2(80);
    const hi = Math.log2(Math.min(12000, sr / 2));
    return Math.max(0, Math.min(bands - 1, Math.floor(((Math.log2(Math.max(80, freq)) - lo) / (hi - lo)) * bands)));
  };
  const env = new Float64Array(bands);
  for (let fi = 0; fi < carFrames.length; fi++) {
    const mod = modFrames[Math.min(fi, modFrames.length - 1)]!;
    const car = carFrames[fi]!;
    const bandMag = new Float64Array(bands);
    const bandCar = new Float64Array(bands);
    for (let k = 1; k < bins; k++) {
      const b = bandOf(k);
      bandMag[b]! += Math.hypot(mod.re[k]!, mod.im[k]!);
      bandCar[b]! += Math.hypot(car.re[k]!, car.im[k]!);
    }
    for (let b = 0; b < bands; b++) {
      const target = bandCar[b]! > 0 ? Math.min(3, bandMag[b]! / bandCar[b]!) : 0;
      env[b]! += (target - env[b]!) * 0.45;
    }
    for (let k = 0; k < size; k++) {
      const bin = k <= bins ? k : size - k;
      const g = env[bandOf(Math.max(1, bin))]!;
      car.re[k]! *= g;
      car.im[k]! *= g;
    }
  }
  const wet = istft(carFrames, size, hop, len);
  const channels = audio.channels.map((ch, ci) => {
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) out[i] = ch[i]! * (1 - mixAmount) + wet[i]! * mixAmount * (ci === 0 ? 1 : 0.92);
    return out;
  });
  return { sampleRate: sr, channels };
}

export interface VoiceProcessReport {
  medianF0: number;
  voicedRatio: number;
  meanCorrectionCents: number;
  rating: number;
  peakBeforeDb: number;
  peakAfterDb: number;
  steps: string[];
  /** limites mesurées de cette prise (silence, clipping, non-voisé) */
  warnings: string[];
}

/**
 * Chaîne voix automatique complète (ordre fixe, chaque étape réglable) :
 * denoise -> de-esser -> niveau auto -> correction gamme -> harmonies ->
 * vocoder. L'original reste dans la prise ; le résultat est un nouveau
 * sample, jamais destructif.
 */
export function processVoice(
  audio: AudioData, settings: AudioTrackSettings, key: KeySignature,
): { audio: AudioData; report: VoiceProcessReport } {
  const steps: string[] = [];
  const warnings: string[] = [];
  const peakBefore = Math.max(...audio.channels.map((c) => peakOf(c)), 1e-9);
  const seconds = (audio.channels[0]?.length ?? 0) / Math.max(1, audio.sampleRate);
  if (seconds < 0.15) warnings.push('prise très courte (< 0,15 s) : traitement minimal');
  if (peakBefore < 0.005) warnings.push('prise quasi silencieuse : vérifie le micro et le gain d’entrée');
  if (peakBefore > 0.99) warnings.push('prise clippée (crête > -0,1 dB) : baisse le gain d’entrée, la distorsion ne se répare pas');
  let current = cloneAudio(audio);
  if (settings.denoise > 0.01) { current = denoiseAudio(current, settings.denoise); steps.push(`denoise ${Math.round(settings.denoise * 100)} %`); }
  if (settings.deesser > 0.01) { current = deessAudio(current, settings.deesser); steps.push(`de-esser ${Math.round(settings.deesser * 100)} %`); }
  if (settings.autoLevel) { current = autoLevelAudio(current); steps.push('niveau auto -18 dBFS RMS'); }
  let meanCorrectionCents = 0;
  let frames = trackF0(current);
  // Non-voisé (bruit, percussion, silence) : corriger/harmoniser une F0
  // absente fabriquerait des artefacts. On saute et on le dit.
  const voicedBefore = f0Summary(frames).voicedRatio;
  const unvoiced = voicedBefore < 0.08;
  if (unvoiced && (settings.pitchCorrect.enabled || settings.harmonies.third > 0.01
    || settings.harmonies.fifth > 0.01 || settings.harmonies.octave > 0.01)) {
    warnings.push('voix chantée/parlée non détectée : correction et harmonies sautées (pas d’artefact fabriqué)');
  }
  if (!unvoiced && settings.pitchCorrect.enabled && settings.pitchCorrect.strength > 0.01) {
    const corrected = correctPitchToScale(current, key, settings.pitchCorrect.strength, settings.pitchCorrect.retuneMs);
    current = corrected.audio;
    meanCorrectionCents = corrected.meanCorrectionCents;
    frames = corrected.frames;
    steps.push(`correction gamme ${Math.round(settings.pitchCorrect.strength * 100)} % (${meanCorrectionCents.toFixed(0)} cents moy.)`);
  }
  const h = settings.harmonies;
  if (!unvoiced && (h.third > 0.01 || h.fifth > 0.01 || h.octave > 0.01)) {
    current = addHarmonies(current, key, h);
    steps.push('harmonies tierce/quinte/octave');
  }
  if (settings.vocoder.enabled && settings.vocoder.mix > 0.01) {
    current = vocodeVoice(current, key, settings.vocoder.mix, settings.vocoder.bands);
    steps.push(`vocoder maison ${settings.vocoder.bands} bandes`);
  }
  const summary = f0Summary(frames);
  const peakAfter = Math.max(...current.channels.map((c) => peakOf(c)), 1e-9);
  return {
    audio: current,
    report: {
      medianF0: summary.medianF0, voicedRatio: summary.voicedRatio,
      meanCorrectionCents, rating: rateTake(audio),
      peakBeforeDb: 20 * Math.log10(peakBefore), peakAfterDb: 20 * Math.log10(peakAfter),
      steps, warnings,
    },
  };
}
