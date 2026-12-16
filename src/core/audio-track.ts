// Piste audio/voix native : opérations pures sur clips, takes et comping.
// Aucun accès audio ici : la résolution en segments est testée en Node et
// partagée par lecture live, rendu/export et stems (même vérité partout).
import { uid } from './random';
import type { AudioClip, AudioTake, AudioTrackSettings, CompRegion, Track, VoicePresetId } from './types';

export const VOICE_PRESETS: Record<VoicePresetId, {
  label: string; denoise: number; deesser: number; strength: number;
  harmonies: { third: number; fifth: number; octave: number };
  vocoder: { enabled: boolean; mix: number }; reverb: number; delay: number; comp: number;
}> = {
  naturelle: { label: 'Naturelle (auto doux)', denoise: 0.5, deesser: 0.4, strength: 0.55, harmonies: { third: 0, fifth: 0, octave: 0 }, vocoder: { enabled: false, mix: 0 }, reverb: 0.22, delay: 0.1, comp: 0.35 },
  douce: { label: 'Douce feutrée', denoise: 0.65, deesser: 0.6, strength: 0.4, harmonies: { third: 0.12, fifth: 0, octave: 0 }, vocoder: { enabled: false, mix: 0 }, reverb: 0.34, delay: 0.16, comp: 0.3 },
  presence: { label: 'Présence claire', denoise: 0.45, deesser: 0.5, strength: 0.7, harmonies: { third: 0, fifth: 0.08, octave: 0 }, vocoder: { enabled: false, mix: 0 }, reverb: 0.14, delay: 0.08, comp: 0.5 },
  choeur: { label: 'Chœur tierce/quinte/octave', denoise: 0.5, deesser: 0.4, strength: 0.65, harmonies: { third: 0.32, fifth: 0.26, octave: 0.2 }, vocoder: { enabled: false, mix: 0 }, reverb: 0.3, delay: 0.12, comp: 0.35 },
  'robot-harmonique': { label: 'Robot harmonique (vocoder maison)', denoise: 0.4, deesser: 0.3, strength: 0.8, harmonies: { third: 0, fifth: 0.15, octave: 0.1 }, vocoder: { enabled: true, mix: 0.75 }, reverb: 0.18, delay: 0.14, comp: 0.45 },
  brute: { label: 'Brute (aucun traitement)', denoise: 0, deesser: 0, strength: 0, harmonies: { third: 0, fifth: 0, octave: 0 }, vocoder: { enabled: false, mix: 0 }, reverb: 0, delay: 0, comp: 0 },
};

export function defaultAudioSettings(preset: VoicePresetId = 'naturelle'): AudioTrackSettings {
  const p = VOICE_PRESETS[preset];
  return {
    clips: [], takes: [], comp: [], armed: true, monitor: false, inputGainDb: 0,
    autoLevel: preset !== 'brute', denoise: p.denoise, deesser: p.deesser,
    pitchCorrect: { enabled: preset !== 'brute', strength: p.strength, retuneMs: 90 },
    harmonies: { ...p.harmonies }, vocoder: { ...p.vocoder, bands: 16 },
    preset, punch: { enabled: false, startStep: 0, endStep: 64 }, countInBars: 1,
  };
}

export function applyVoicePreset(settings: AudioTrackSettings, preset: VoicePresetId): AudioTrackSettings {
  const p = VOICE_PRESETS[preset];
  return {
    ...settings, preset, denoise: p.denoise, deesser: p.deesser,
    pitchCorrect: { ...settings.pitchCorrect, enabled: preset !== 'brute', strength: p.strength },
    harmonies: { ...p.harmonies }, vocoder: { ...settings.vocoder, ...p.vocoder },
  };
}

export function makeClip(sampleId: string, startStep: number, lenSteps: number, opts: Partial<AudioClip> = {}): AudioClip {
  return {
    id: uid('clip'), sampleId, startStep: Math.max(0, startStep),
    lenSteps: Math.max(0.25, lenSteps), offsetSec: Math.max(0, opts.offsetSec ?? 0),
    gainDb: opts.gainDb ?? 0, fadeInSteps: opts.fadeInSteps ?? 0.25,
    fadeOutSteps: opts.fadeOutSteps ?? 0.25, ...opts,
  };
}

/** Déplacer un clip (borné >= 0, snap optionnel en pas). */
export function moveClip(clip: AudioClip, deltaSteps: number, snap = 1): AudioClip {
  const raw = Math.max(0, clip.startStep + deltaSteps);
  return { ...clip, startStep: snap > 0 ? Math.round(raw / snap) * snap : raw };
}

/**
 * Couper un clip au pas donné : deux clips, offsets/fondus ajustés,
 * crossfade posé sur la jonction si demandé. Hors clip : null.
 */
export function splitClip(clip: AudioClip, atStep: number, crossfadeSteps = 0, stepSec = 0.125): [AudioClip, AudioClip] | null {
  const end = clip.startStep + clip.lenSteps;
  if (atStep <= clip.startStep + 0.01 || atStep >= end - 0.01) return null;
  const leftLen = atStep - clip.startStep;
  const rate = clip.rate ?? 1;
  const left: AudioClip = {
    ...clip, id: uid('clip'), lenSteps: leftLen,
    fadeOutSteps: Math.max(clip.fadeOutSteps, crossfadeSteps),
    ...(crossfadeSteps > 0 ? { crossfadeSteps } : {}),
  };
  const right: AudioClip = {
    ...clip, id: uid('clip'), startStep: atStep, lenSteps: clip.lenSteps - leftLen,
    offsetSec: clip.offsetSec + leftLen * stepSec * rate,
    fadeInSteps: Math.max(clip.fadeInSteps, crossfadeSteps),
    ...(crossfadeSteps > 0 ? { crossfadeSteps } : {}),
  };
  return [left, right];
}

/** Rogner début/fin en pas (offset suit le début). */
export function trimClip(clip: AudioClip, dStart: number, dEnd: number, stepSec = 0.125): AudioClip {
  const start = Math.max(0, clip.startStep + dStart);
  const applied = start - clip.startStep;
  const len = Math.max(0.25, clip.lenSteps - applied + dEnd);
  return {
    ...clip, startStep: start, lenSteps: len,
    offsetSec: Math.max(0, clip.offsetSec + applied * stepSec * (clip.rate ?? 1)),
  };
}

export interface ClipSegment {
  trackId: string;
  sampleId: string;
  startStep: number;
  lenSteps: number;
  offsetSec: number;
  gainDb: number;
  fadeInSteps: number;
  fadeOutSteps: number;
  rate: number;
  source: 'clip' | 'comp' | 'frozen';
}

/**
 * Résout clips + comping + gel en segments jouables. Le comping remplace
 * le clip de base sur sa plage (la prise joue à la place, fondus courts
 * aux jonctions) ; le gel remplace tout. Chevauchements de clips :
 * conservés tels quels (crossfades portés par les fondus des clips).
 */
export function resolveClipSegments(track: Track, stepSec = 0.125): ClipSegment[] {
  if (track.frozen) {
    return [{
      trackId: track.id, sampleId: track.frozen.sampleId,
      startStep: track.frozen.startStep, lenSteps: track.frozen.lenSteps,
      offsetSec: 0, gainDb: 0, fadeInSteps: 0.1, fadeOutSteps: 0.1, rate: 1, source: 'frozen',
    }];
  }
  const audio = track.audio;
  if (!audio) return [];
  const takes = new Map(audio.takes.map((t) => [t.id, t]));
  const regions = [...audio.comp]
    .filter((r) => takes.has(r.takeId) && r.endStep > r.startStep)
    .sort((a, b) => a.startStep - b.startStep);
  const out: ClipSegment[] = [];
  for (const clip of audio.clips) {
    if (clip.muted) continue;
    const end = clip.startStep + clip.lenSteps;
    // morceaux du clip hors régions de comping
    let cursor = clip.startStep;
    const pieces: Array<[number, number]> = [];
    for (const r of regions) {
      if (r.endStep <= cursor || r.startStep >= end) continue;
      if (r.startStep > cursor) pieces.push([cursor, Math.min(r.startStep, end)]);
      cursor = Math.max(cursor, Math.min(r.endStep, end));
    }
    if (cursor < end) pieces.push([cursor, end]);
    for (const [a, b] of pieces) {
      out.push({
        trackId: track.id, sampleId: clip.sampleId, startStep: a, lenSteps: b - a,
        offsetSec: clip.offsetSec + (a - clip.startStep) * stepSec * (clip.rate ?? 1),
        gainDb: clip.gainDb,
        fadeInSteps: a === clip.startStep ? Math.max(clip.fadeInSteps, clip.crossfadeSteps ?? 0) : 0.5,
        fadeOutSteps: b === end ? Math.max(clip.fadeOutSteps, clip.crossfadeSteps ?? 0) : 0.5,
        rate: clip.rate ?? 1, source: 'clip',
      });
    }
  }
  for (const r of regions) {
    const take = takes.get(r.takeId)!;
    const a = Math.max(r.startStep, take.startStep);
    const b = Math.min(r.endStep, take.startStep + take.lenSteps);
    if (b <= a) continue;
    out.push({
      trackId: track.id, sampleId: take.sampleId, startStep: a, lenSteps: b - a,
      offsetSec: take.offsetSec + (a - take.startStep) * stepSec,
      gainDb: 0, fadeInSteps: 0.5, fadeOutSteps: 0.5, rate: 1, source: 'comp',
    });
  }
  return out.sort((x, y) => x.startStep - y.startStep);
}

/** Ajoute une prise + son clip (la dernière prise devient le clip audible). */
export function addTake(settings: AudioTrackSettings, take: AudioTake, stepSec = 0.125): AudioTrackSettings {
  const clip = makeClip(take.sampleId, take.startStep, take.lenSteps, {
    offsetSec: take.offsetSec, takeId: take.id, name: take.name,
  });
  void stepSec;
  return { ...settings, takes: [...settings.takes, take], clips: [...settings.clips, clip] };
}

/** Choisit la meilleure prise d'une plage (rating auto) et pose le comping. */
export function autoComp(settings: AudioTrackSettings, startStep: number, endStep: number): AudioTrackSettings {
  const candidates = settings.takes.filter((t) => t.startStep < endStep && t.startStep + t.lenSteps > startStep);
  if (!candidates.length) return settings;
  const best = [...candidates].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))[0]!;
  const region: CompRegion = { id: uid('comp'), startStep, endStep, takeId: best.id };
  return { ...settings, comp: [...settings.comp.filter((r) => r.endStep <= startStep || r.startStep >= endStep), region] };
}

/** Fenêtre d'enregistrement punch-in : count-in avant, prise entre bornes. */
export function punchWindow(settings: AudioTrackSettings, stepsPerBar = 16): {
  countInSteps: number; recordFromStep: number; recordToStep: number; playFromStep: number;
} {
  const countInSteps = Math.max(0, settings.countInBars) * stepsPerBar;
  if (!settings.punch.enabled) {
    return { countInSteps, recordFromStep: 0, recordToStep: Infinity, playFromStep: 0 };
  }
  const from = Math.max(0, settings.punch.startStep);
  return {
    countInSteps, recordFromStep: from,
    recordToStep: Math.max(from + 1, settings.punch.endStep),
    playFromStep: Math.max(0, from - countInSteps),
  };
}

/**
 * Proposition d'alignement des agents : taux tempo (borné ±25 %, sinon
 * l'artefact dépasse le bénéfice) et transposition vers la tonalité du
 * projet (plus petit intervalle). Jamais appliquée sans validation.
 */
export function alignProposal(input: {
  clipBpm?: number; projectBpm: number; clipRoot?: number; projectRoot: number; confidence: number;
}): NonNullable<AudioTrackSettings['align']> {
  let tempoRate = 1;
  if (input.clipBpm && input.clipBpm > 0) {
    tempoRate = Math.max(0.8, Math.min(1.25, input.projectBpm / input.clipBpm));
  }
  let transposeSemis = 0;
  if (input.clipRoot !== undefined) {
    let d = ((input.projectRoot - input.clipRoot) % 12 + 12) % 12;
    if (d > 6) d -= 12;
    transposeSemis = d;
  }
  const parts: string[] = [];
  if (Math.abs(tempoRate - 1) > 0.01) parts.push(`tempo ×${tempoRate.toFixed(2)} vers ${Math.round(input.projectBpm)} BPM`);
  if (transposeSemis !== 0) parts.push(`transposition ${transposeSemis > 0 ? '+' : ''}${transposeSemis} demi-tons vers la tonalité du projet`);
  return {
    tempoRate, transposeSemis, confidence: Math.max(0, Math.min(1, input.confidence)),
    reason: parts.length ? `Les agents proposent : ${parts.join(' · ')}.` : 'Déjà aligné au tempo et à la tonalité du projet.',
  };
}
