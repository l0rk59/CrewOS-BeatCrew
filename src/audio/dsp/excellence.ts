// Audio Excellence : DSP pur, testable hors navigateur.
//
// Ces briques complètent la chaîne existante sans changer le format des
// projets : oscillateurs PolyBLEP, saturation sur-échantillonnée, blocage
// DC, fondus anti-clic, gain staging, true-peak approximatif et contrôle
// qualité avant export. Les mesures sont des aides de production, pas une
// certification broadcast.

import type { AudioData, MasterSettings } from '../../core/types';
import { clamp, finiteOr as finite } from '../../core/util';


/** Correction PolyBLEP autour d'une discontinuité de phase. */
export function polyBlep(phase: number, dt: number): number {
  const t = ((phase % 1) + 1) % 1;
  const d = clamp(Math.abs(dt), 1e-9, 0.5);
  if (t < d) {
    const x = t / d;
    return x + x - x * x - 1;
  }
  if (t > 1 - d) {
    const x = (t - 1) / d;
    return x * x + x + x + 1;
  }
  return 0;
}

/**
 * Échantillon d'oscillateur anti-aliasé. `phase` et `dt` sont en cycles :
 * dt = fréquence / sampleRate. Sine/triangle n'ont pas de discontinuité
 * comparable ; square/saw reçoivent la correction PolyBLEP.
 */
export function oscillatorSample(wave: 'sine' | 'square' | 'sawtooth' | 'triangle', phase: number, dt: number): number {
  const t = ((phase % 1) + 1) % 1;
  switch (wave) {
    case 'sine':
      return Math.sin(2 * Math.PI * t);
    case 'triangle':
      return 2 * Math.abs(2 * t - 1) - 1;
    case 'square':
      return (t < 0.5 ? 1 : -1) + polyBlep(t, dt) - polyBlep(t + 0.5, dt);
    case 'sawtooth':
      return 2 * t - 1 - polyBlep(t, dt);
  }
}

/** Filtre passe-haut très bas (blocage DC), copie non destructive. */
export function dcBlock(channel: Float32Array, coefficient = 0.995): Float32Array {
  const out = new Float32Array(channel.length);
  const r = clamp(coefficient, 0.9, 0.9999);
  let xPrev = 0;
  let yPrev = 0;
  for (let i = 0; i < channel.length; i++) {
    const x = finite(channel[i]);
    const y = x - xPrev + r * yPrev;
    out[i] = y;
    xPrev = x;
    yPrev = y;
  }
  return out;
}

/** Index réfléchi aux bords : le clamp créait une discontinuité et un
 *  faux overshoot d'interpolation sur les premiers/derniers échantillons. */
function reflect(i: number, n: number): number {
  if (n <= 1) return 0;
  const period = 2 * n - 2;
  const j = ((i % period) + period) % period;
  return j < n ? j : period - j;
}

function interpTaps(phase: number, half = 12): number[] {
  const taps: number[] = [];
  let sum = 0;
  for (let k = -half + 1; k <= half; k++) {
    const d = phase - k;
    const sinc = Math.sin(Math.PI * d) / (Math.PI * d);
    // fenêtre centrée sur le point interpolé, pas sur la grille
    const u = (k - phase + half) / (2 * half);
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u);
    taps.push(sinc * w);
    sum += sinc * w;
  }
  return taps.map((t) => t / sum);
}
const SAT_PHASES = [0.25, 0.5, 0.75].map((phase) => interpTaps(phase, 12));
const SAT_DECIM: number[] = (() => {
  const taps: number[] = [];
  let sum = 0;
  for (let k = -24; k <= 24; k++) {
    const sinc = k === 0 ? 0.25 : Math.sin(Math.PI * k / 4) / (Math.PI * k);
    const u = (k + 24) / 48;
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u);
    taps.push(sinc * w);
    sum += sinc * w;
  }
  return taps.map((t) => t / sum);
})();

/**
 * Saturation tanh sur-échantillonnée 4× : interpolation FIR polyphase,
 * shaping sur la grille 4×, décimation FIR sinc fenêtré Blackman
 * (49 taps). L'ancienne version (linéaire + moyenne, 2×) laissait
 * l'aliasing à -16 dB sous le fondamental à 16 kHz ; mesuré dans les
 * tests DSP, celle-ci descend sous -30 dB à 16 kHz, -36 dB à 12 kHz sans droop audible.
 */
export function oversampledSaturation(channel: Float32Array, drive = 0.35): Float32Array {
  const amount = 1 + clamp(drive, 0, 1) * 7;
  const norm = Math.tanh(amount);
  const n = channel.length;
  const at = (i: number) => finite(channel[reflect(i, n)]);
  // grille 4× shapée : interpolation FIR polyphase, puis décimation FIR
  const grid = new Float32Array(Math.max(0, 4 * n - 3));
  for (let i = 0; i < n; i++) {
    grid[4 * i] = Math.tanh(at(i) * amount) / norm;
    if (i < n - 1) {
      for (let ph = 0; ph < 3; ph++) {
        let v = 0;
        const taps = SAT_PHASES[ph];
        for (let k = -11; k <= 12; k++) v += taps[k + 11] * at(i + k);
        grid[4 * i + ph + 1] = Math.tanh(v * amount) / norm;
      }
    }
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let y = 0;
    for (let k = -24; k <= 24; k++) y += SAT_DECIM[k + 24] * grid[reflect(4 * i + k, grid.length)];
    out[i] = y;
  }
  return out;
}

/**
 * Soft-clip à genou : identité exacte sous 70 % du plafond (transparence
 * mesurable, THD nul à niveau modéré), bend tanh C1 au-dessus, asymptote
 * au plafond — jamais dépassé. Partagé mastering offline / plugin.
 */
export function softClipCeiling(x: number, ceiling: number): number {
  const c = Math.max(1e-6, Math.abs(finite(ceiling)) || 1e-6);
  const v = finite(x);
  const a = Math.abs(v);
  const knee = 0.7 * c;
  if (a <= knee) return v;
  return Math.sign(v) * (knee + (c - knee) * Math.tanh((a - knee) / (c - knee)));
}

/** Fondus d'entrée/sortie courts pour supprimer les clics de bord. */
export function antiClickFade(channel: Float32Array, sampleRate: number, fadeMs = 3): Float32Array {
  const out = Float32Array.from(channel, finite);
  const fade = Math.max(0, Math.min(Math.floor(out.length / 2), Math.round((sampleRate * fadeMs) / 1000)));
  for (let i = 0; i < fade; i++) {
    const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, fade));
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

export function samplePeakDb(audio: AudioData): number {
  let peak = 0;
  for (const ch of audio.channels) for (const x of ch) peak = Math.max(peak, Math.abs(finite(x)));
  return peak <= 0 ? -Infinity : 20 * Math.log10(peak);
}

/**
 * True-peak approximatif par interpolation polyphase FIR 4× (sinc
 * fenêtré Blackman, 24 taps par phase, gain DC exact par phase) — la
 * méthode BS.1770, pas un cubique : l'ancien Catmull-Rom sous-estimait
 * de 1,07 dB un sinus à fs/4 (le trim d'export laissait donc passer des
 * crêtes inter-échantillons au-dessus du plafond annoncé).
 * Reste étiqueté approximatif : 4× ne voit pas tout ce qu'un DAC voit.
 * Le FIR ne tourne que près des crêtes (> −7 dB sous le pic échantillon)
 * pour rester bon marché sur un morceau entier.
 */
const TP_HALF = 12;
const TP_PHASES: Float64Array[] = [0.25, 0.5, 0.75]
  .map((phase) => Float64Array.from(interpTaps(phase, TP_HALF)));

export function approximateTruePeakDb(
  audio: AudioData,
  // inf21 : crête déjà relevée par l'appelant dans sa propre passe
  // (measureLoudness/truePeakDbOf) — le re-scan complet des canaux
  // avant le FIR était payé à chaque fenêtre de mesure. Même gate,
  // même FIR, résultat au bit près.
  known?: { peak: number; allFinite: boolean },
): number {
  let peak = known?.peak ?? 0;
  let allFinite = known?.allFinite ?? true;
  if (!known) {
    for (const ch of audio.channels) {
      for (let i = 0; i < ch.length; i++) {
        const x = ch[i];
        if (!Number.isFinite(x)) { allFinite = false; continue; }
        const a = Math.abs(x);
        if (a > peak) peak = a;
      }
    }
  }
  if (peak <= 0) return -Infinity;
  const gate = peak * 0.45;
  let tp = peak;
  // Vitesse (inf14) : sur un rendu réel (tous échantillons finis), les
  // 3 phases partagent les mêmes 24 chargements au lieu de relire la
  // fenêtre 3 fois avec un appel finite() par tap — c'était le poste
  // d'analyse dominant de chaque mesure de rendu (FIR 72 multiplications
  // par échantillon au-dessus du gate, sur chaque fenêtre mesurée).
  // Ordre de sommation inchangé par phase : résultat au bit près.
  // Échantillons non finis (audio dégénéré) : chemin historique exact.
  const [t0, t1, t2] = TP_PHASES;
  for (const ch of audio.channels) {
    const n = ch.length;
    if (allFinite) {
      for (let i = TP_HALF; i < n - TP_HALF; i++) {
        const c = ch[i];
        if (c < gate && c > -gate) continue;
        let y0 = 0;
        let y1 = 0;
        let y2 = 0;
        const base = i - TP_HALF + 1;
        for (let k = 0; k < 2 * TP_HALF; k++) {
          const x = ch[base + k];
          y0 += t0[k] * x;
          y1 += t1[k] * x;
          y2 += t2[k] * x;
        }
        const a0 = Math.abs(y0);
        if (a0 > tp) tp = a0;
        const a1 = Math.abs(y1);
        if (a1 > tp) tp = a1;
        const a2 = Math.abs(y2);
        if (a2 > tp) tp = a2;
      }
    } else {
      for (let i = TP_HALF; i < n - TP_HALF; i++) {
        if (Math.abs(finite(ch[i])) < gate) continue;
        for (const taps of TP_PHASES) {
          let y = 0;
          for (let k = -TP_HALF + 1; k <= TP_HALF; k++) {
            y += taps[k + TP_HALF - 1] * finite(ch[i + k]);
          }
          tp = Math.max(tp, Math.abs(y));
        }
      }
    }
  }
  return 20 * Math.log10(tp);
}

export interface AudioQc {
  peakDb: number;
  truePeakDbApprox: number;
  rmsDb: number;
  crestDb: number;
  dcOffset: number;
  clippedSamples: number;
  silentRatio: number;
  stereoCorrelation: number | null;
  monoLossDb: number | null;
  issues: string[];
  score: number;
}

export function audioQc(audio: AudioData): AudioQc {
  const frames = audio.channels[0]?.length ?? 0;
  let sumSq = 0;
  let sum = 0;
  let count = 0;
  let clipped = 0;
  let silentFrames = 0;
  for (let i = 0; i < frames; i++) {
    let framePeak = 0;
    for (const ch of audio.channels) {
      const x = finite(ch[i]);
      sum += x;
      sumSq += x * x;
      count++;
      if (Math.abs(x) >= 0.999) clipped++;
      framePeak = Math.max(framePeak, Math.abs(x));
    }
    if (framePeak < 0.0001) silentFrames++;
  }
  const rms = count ? Math.sqrt(sumSq / count) : 0;
  const peakDb = samplePeakDb(audio);
  const truePeakDbApprox = approximateTruePeakDb(audio);
  const rmsDb = rms <= 0 ? -Infinity : 20 * Math.log10(rms);
  const dcOffset = count ? sum / count : 0;

  let stereoCorrelation: number | null = null;
  let monoLossDb: number | null = null;
  if (audio.channels.length >= 2 && frames > 0) {
    let ll = 0, rr = 0, lr = 0, monoSq = 0;
    for (let i = 0; i < frames; i++) {
      const l = finite(audio.channels[0][i]);
      const r = finite(audio.channels[1][i]);
      ll += l * l; rr += r * r; lr += l * r;
      const mono = (l + r) / 2;
      monoSq += mono * mono;
    }
    stereoCorrelation = ll > 0 && rr > 0 ? clamp(lr / Math.sqrt(ll * rr), -1, 1) : 0;
    const stereoRms = Math.sqrt((ll + rr) / (2 * frames));
    const monoRms = Math.sqrt(monoSq / frames);
    monoLossDb = stereoRms > 0 && monoRms > 0 ? 20 * Math.log10(monoRms / stereoRms) : null;
  }

  const issues: string[] = [];
  if (!frames || rms === 0) issues.push('Audio silencieux ou vide.');
  if (clipped > 0) issues.push(`${clipped} échantillon(s) au plafond numérique : risque de clipping.`);
  if (truePeakDbApprox > -0.3) issues.push(`True-peak approximatif ${truePeakDbApprox.toFixed(2)} dBTP : garder au moins 0,3 dB de marge.`);
  if (Math.abs(dcOffset) > 0.005) issues.push(`Offset DC ${(dcOffset * 100).toFixed(2)} % : appliquer un blocage DC.`);
  if (stereoCorrelation !== null && stereoCorrelation < 0) issues.push('Corrélation stéréo négative : le mix peut s’effondrer en mono.');
  if (monoLossDb !== null && monoLossDb < -6) issues.push(`Perte mono ${monoLossDb.toFixed(1)} dB : vérifier phase et largeur.`);
  const silentRatio = frames ? silentFrames / frames : 1;
  if (silentRatio > 0.5 && rms > 0) issues.push('Plus de la moitié du rendu est quasi silencieuse : vérifier la structure.');

  let score = 100;
  score -= Math.min(35, clipped > 0 ? 12 + Math.log10(clipped + 1) * 6 : 0);
  if (truePeakDbApprox > -0.3) score -= 12;
  if (Math.abs(dcOffset) > 0.005) score -= 10;
  if (stereoCorrelation !== null && stereoCorrelation < 0) score -= 18;
  if (monoLossDb !== null && monoLossDb < -6) score -= 10;
  if (!frames || rms === 0) score = 0;

  return {
    peakDb,
    truePeakDbApprox,
    rmsDb,
    crestDb: Number.isFinite(peakDb) && Number.isFinite(rmsDb) ? peakDb - rmsDb : 0,
    dcOffset,
    clippedSamples: clipped,
    silentRatio,
    stereoCorrelation,
    monoLossDb,
    issues,
    score: Math.round(clamp(score, 0, 100)),
  };
}

/** Gain staging prudent : ne relève jamais, baisse seulement vers le plafond. */
export function gainStageToCeiling(audio: AudioData, ceilingDb = -1): AudioData {
  const peakDb = approximateTruePeakDb(audio);
  if (!Number.isFinite(peakDb) || peakDb <= ceilingDb) {
    return { sampleRate: audio.sampleRate, channels: audio.channels.map((ch) => Float32Array.from(ch, finite)) };
  }
  const gain = Math.pow(10, (ceilingDb - peakDb) / 20);
  return {
    sampleRate: audio.sampleRate,
    channels: audio.channels.map((ch) => Float32Array.from(ch, (x) => finite(x) * gain)),
  };
}

export type SignaturePresetId = 'rap-fr-melancolique' | 'trap-cloud' | 'drill-sombre' | 'boom-bap-poussiereux';

export const SIGNATURE_MASTER_PRESETS: Record<SignaturePresetId, { label: string; master: Partial<MasterSettings>; notes: string }> = {
  'rap-fr-melancolique': {
    label: 'Rap FR mélancolique',
    master: { drive: 1.2, glue: 0.32, saturation: 0.18, eqLow: 0.6, eqLowMid: -0.8, eqPresence: 0.7, eqHigh: 0.8, ceiling: -1, width: 1.08, loudness: 'balanced' },
    notes: 'Bas propre, médiums creusés avec prudence, présence douce, largeur contenue pour garder le centre solide.',
  },
  'trap-cloud': {
    label: 'Trap cloud',
    master: { drive: 1.6, glue: 0.38, saturation: 0.24, eqLow: 0.9, eqLowMid: -1.1, eqPresence: 0.4, eqHigh: 1.2, ceiling: -1, width: 1.18, loudness: 'balanced' },
    notes: 'Air et espace, 808 lisible, aigus ouverts sans durcir les hats.',
  },
  'drill-sombre': {
    label: 'Drill sombre',
    master: { drive: 2.0, glue: 0.45, saturation: 0.3, eqLow: 1.1, eqLowMid: -0.6, eqPresence: 1.0, eqHigh: 0.4, ceiling: -0.8, width: 1.02, loudness: 'loud' },
    notes: 'Impact et densité, centre très solide, marge true-peak conservée.',
  },
  'boom-bap-poussiereux': {
    label: 'Boom bap poussiéreux',
    master: { drive: 0.8, glue: 0.28, saturation: 0.42, lofi: 0.18, eqLow: 0.4, eqLowMid: 0.5, eqPresence: -0.4, eqHigh: -0.8, ceiling: -1.2, width: 0.96, loudness: 'streaming' },
    notes: 'Chaleur et grain dosés, dynamique préservée, haut du spectre adouci.',
  },
};

/** Traduction casque/enceinte/téléphone/voiture + masquage approximatif. */
export function translationAudit(audio: AudioData) {
  const qc = audioQc(audio);
  const frames = audio.channels[0]?.length ?? 0;
  let low = 0, mid = 0, high = 0, prev = 0, lp = 0;
  const sr = audio.sampleRate || 44100;
  const aLow = Math.exp(-2 * Math.PI * 160 / sr);
  for (let i = 0; i < frames; i++) {
    const x = audio.channels.reduce((a, ch) => a + finite(ch[i]), 0) / Math.max(1, audio.channels.length);
    lp = aLow * lp + (1 - aLow) * x;
    const hp = x - prev; prev = x;
    low += lp * lp; high += hp * hp; mid += Math.max(0, x * x - lp * lp);
  }
  const total = Math.max(1e-12, low + mid + high);
  const bands = { low: low / total, mid: mid / total, high: high / total };
  const profiles = [
    { id: 'casque', ok: (qc.stereoCorrelation ?? 1) > 0.2 && bands.high < 0.55, advice: 'largeur et aigus contrôlés' },
    { id: 'enceintes', ok: bands.low < 0.72 && qc.monoLossDb === null || (qc.monoLossDb ?? 0) > -6, advice: 'centre et basse de pièce' },
    { id: 'telephone', ok: bands.mid > 0.22, advice: 'hook/basse harmoniques dans les médiums' },
    { id: 'voiture', ok: bands.mid > 0.18 && qc.crestDb > 5, advice: 'médiums devant, dynamique survivant au bruit de route' },
  ];
  return {
    bands: { low: Math.round(bands.low * 100) / 100, mid: Math.round(bands.mid * 100) / 100, high: Math.round(bands.high * 100) / 100 },
    maskingRisk: bands.low > 0.72 ? 'graves dominants : masquage kick/basse/voix probable'
      : bands.high > 0.55 ? 'aigus dominants : fatigue probable' : 'équilibre fréquentiel plausible (proxy)',
    phase: qc.stereoCorrelation, monoLossDb: qc.monoLossDb, profiles,
    label: 'Audit de traduction approximatif, à confirmer en écoute réelle niveau égal.',
  };
}
