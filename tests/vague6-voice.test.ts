// Vague 6 : voix réelle locale — F0, correction gamme, harmonies, vocoder.
import { describe, expect, it } from 'vitest';
import { defaultAudioSettings } from '../src/core/audio-track';
import type { AudioData } from '../src/core/types';
import { addHarmonies, correctPitchToScale, denoiseAudio, detectF0Frame, harmonyInterval, processVoice, rateTake, trackF0, f0Summary, vocodeVoice } from '../src/audio/dsp/voice';

const SR = 22050;
function tone(freq: number, seconds = 0.6, amp = 0.4, harmonics = true): AudioData {
  const n = Math.round(SR * seconds);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = Math.min(1, i / 500, (n - i) / 500);
    ch[i] = amp * env * (Math.sin(2 * Math.PI * freq * t)
      + (harmonics ? 0.4 * Math.sin(4 * Math.PI * freq * t) + 0.15 * Math.sin(6 * Math.PI * freq * t) : 0));
  }
  return { sampleRate: SR, channels: [ch] };
}
const key = { root: 5, scale: 'minor' as const }; // Fa mineur

describe('F0 locale', () => {
  it('détecte 220 Hz et 110 Hz sans saut d’octave', () => {
    for (const f of [110, 220, 330]) {
      const frames = trackF0(tone(f));
      const s = f0Summary(frames);
      expect(s.voicedRatio).toBeGreaterThan(0.7);
      expect(Math.abs(s.medianF0 - f) / f).toBeLessThan(0.03);
    }
    const silence = detectF0Frame(new Float32Array(2048), SR);
    expect(silence.f0).toBe(0);
  });

  it('rating : prise propre > prise clippée/silencieuse', () => {
    expect(rateTake(tone(220))).toBeGreaterThan(0.8);
    const clipped = tone(220, 0.6, 2);
    expect(rateTake(clipped)).toBeLessThan(rateTake(tone(220)));
  });
});

describe('correction + harmonies + vocoder', () => {
  it('corrige une note fausse vers la gamme (Fa mineur : Sol# -> Sol ou Lab)', () => {
    // 220 Hz = La, hors Fa mineur naturel ; correction forte -> proche Sol/Lab
    const { audio, meanCorrectionCents } = correctPitchToScale(tone(220, 0.8), key, 1, 40);
    expect(meanCorrectionCents).toBeGreaterThan(30);
    const after = f0Summary(trackF0(audio));
    const semisOff = Math.abs(after.medianMidi - Math.round(after.medianMidi));
    expect(semisOff).toBeLessThan(0.35);
  });

  it('intervalles harmonie dans la gamme', () => {
    // Fa (65) en Fa mineur : tierce = Lab (+3), quinte = Do (+7)
    expect(harmonyInterval(65, key, 2)).toBe(3);
    expect(harmonyInterval(65, key, 4)).toBe(7);
    const withH = addHarmonies(tone(174.61, 0.5), key, { third: 0.4, fifth: 0.3, octave: 0.2 });
    expect(withH.channels).toHaveLength(2);
    expect(Math.max(...withH.channels[0]!.map(Math.abs))).toBeLessThanOrEqual(0.99);
  });

  it('vocoder : sortie non silencieuse, bornée, différente de l’entrée', () => {
    const input = tone(196, 0.6);
    const out = vocodeVoice(input, key, 0.85, 16);
    const peak = Math.max(...out.channels[0]!.map(Math.abs));
    expect(peak).toBeGreaterThan(0.02);
    expect(peak).toBeLessThanOrEqual(1.01);
    let diff = 0;
    for (let i = 0; i < out.channels[0]!.length; i += 97) diff += Math.abs(out.channels[0]![i]! - input.channels[0]![i]!);
    expect(diff).toBeGreaterThan(0.1);
  });

  it('denoise réduit un bruit blanc ajouté sans tuer le ton', () => {
    // voix réaliste : phrases avec pauses (le plancher s'estime sur les pauses ;
    // un ton stationnaire sans pause est indiscernable du bruit, limite honnête)
    const clean = tone(220, 1.6, 0.35);
    for (let i = 0; i < clean.channels[0]!.length; i++) {
      const phrase = Math.floor(i / (SR * 0.4)) % 2 === 0;
      if (!phrase) clean.channels[0]![i] = 0;
    }
    let seed = 7;
    const noisy: AudioData = { sampleRate: SR, channels: [Float32Array.from(clean.channels[0]!, (v) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return v + (seed / 4294967296 - 0.5) * 0.12;
    })] };
    const err = (a: AudioData) => {
      let s = 0;
      for (let i = 2000; i < a.channels[0]!.length - 2000; i++) s += (a.channels[0]![i]! - clean.channels[0]![i]!) ** 2;
      return Math.sqrt(s);
    };
    expect(err(denoiseAudio(noisy, 0.8))).toBeLessThan(err(noisy));
  });

  it('chaîne complète automatique avec rapport honnête', () => {
    const settings = defaultAudioSettings('choeur');
    const { audio, report } = processVoice(tone(233, 0.7, 0.12), settings, key);
    expect(report.steps.join(' ')).toContain('denoise');
    expect(report.steps.join(' ')).toContain('niveau auto');
    expect(report.medianF0).toBeGreaterThan(180);
    expect(audio.channels[0]!.length).toBe(tone(233, 0.7).channels[0]!.length);
    const brute = processVoice(tone(233, 0.3), defaultAudioSettings('brute'), key);
    expect(brute.report.steps).toHaveLength(0);
  });
});

import { micErrorMessage, pickMicMimeType } from '../src/audio/mic-errors';
import { decodeWav, encodeWav } from '../src/audio/dsp/wav';
import { addTake, autoComp } from '../src/core/audio-track';

describe('vague 2 lot B : voix de bout en bout', () => {
  it('non-voisé : correction/harmonies sautées et dites, pas d’artefact', () => {
    let seed = 12345;
    const noise: AudioData = { sampleRate: SR, channels: [Float32Array.from(
      { length: SR / 2 }, () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return (seed / 4294967296 - 0.5) * 0.3;
      })] };
    const { report } = processVoice(noise, defaultAudioSettings('choeur'), key);
    expect(report.warnings.join(' ')).toContain('non détectée');
    expect(report.steps.join(' ')).not.toContain('harmonies');
  });

  it('silence et clipping signalés honnêtement', () => {
    const silent: AudioData = { sampleRate: SR, channels: [new Float32Array(SR / 2)] };
    expect(processVoice(silent, defaultAudioSettings('naturelle'), key).report.warnings.join(' '))
      .toContain('quasi silencieuse');
    const clipped = tone(220, 0.5, 1.4);
    expect(processVoice(clipped, defaultAudioSettings('naturelle'), key).report.warnings.join(' '))
      .toContain('clippée');
  });

  it('export WAV de la voix traitée : aller-retour décodable, harmonies présentes', () => {
    const { audio } = processVoice(tone(174.61, 0.5), defaultAudioSettings('choeur'), key);
    const wav = encodeWav(audio, 24);
    const back = decodeWav(wav);
    expect(back).not.toBeNull();
    expect(back!.channels).toHaveLength(2);
    expect(back!.channels[0]!.length).toBe(audio.channels[0]!.length);
    expect(Math.max(...back!.channels[0]!.map(Math.abs))).toBeGreaterThan(0.05);
  });

  it('comping auto : la meilleure prise gagne sur la plage', () => {
    let settings = defaultAudioSettings('naturelle');
    settings = addTake(settings, { id: 't1', name: 'A', sampleId: 's1', startStep: 0, lenSteps: 64, offsetSec: 0, rating: 0.4, createdAt: 1 });
    settings = addTake(settings, { id: 't2', name: 'B', sampleId: 's2', startStep: 0, lenSteps: 64, offsetSec: 0, rating: 0.9, createdAt: 2 });
    const comped = autoComp(settings, 0, 64);
    expect(comped.comp).toHaveLength(1);
    expect(comped.comp[0]!.takeId).toBe('t2');
  });

  it('erreurs micro FR actionnables + choix de format', () => {
    const err = (name: string) => Object.assign(new Error('x'), { name });
    expect(micErrorMessage(err('NotAllowedError'))).toContain('autorise le micro');
    expect(micErrorMessage(err('NotFoundError'))).toContain('Aucun micro');
    expect(micErrorMessage(err('NotReadableError'))).toContain('occupé');
    expect(micErrorMessage(err('SecurityError'))).toContain('https');
    expect(pickMicMimeType((m) => m === 'audio/mp4')).toBe('audio/mp4');
    expect(pickMicMimeType(() => false)).toBeUndefined();
  });
});
