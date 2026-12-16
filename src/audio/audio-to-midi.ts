// Audio-to-MIDI basique et honnête : monophonique, depuis la piste F0
// locale existante. Segmentation par hauteur stable / silence / attaque,
// quantification douce optionnelle, recalage gamme optionnel. Les notes
// produites sont éditables comme n'importe quelle note du piano-roll.
// Polyphonie, percussions et voix très traitée : hors périmètre, dit tel quel.
import type { AudioData, KeySignature, Note } from '../core/types';
import { snapToScale } from '../core/theory';
import { trackF0, type F0Frame } from './dsp/voice';

export interface AudioToMidiOptions {
  bpm: number;
  key?: KeySignature;
  /** recaler chaque hauteur sur la gamme du projet (défaut oui si key) */
  snapToKey?: boolean;
  /** quantifier débuts/durées au pas (défaut oui) */
  quantize?: boolean;
  minNoteSec?: number;
  confidence?: number;
}

export interface AudioToMidiResult {
  notes: Note[];
  voicedRatio: number;
  message: string;
}

interface Segment { frames: F0Frame[] }

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? NaN;
};

export function audioToMidi(audio: AudioData, opts: AudioToMidiOptions): AudioToMidiResult {
  const frames = trackF0(audio);
  const bpm = Math.max(20, Math.min(400, opts.bpm || 120));
  const stepSec = 60 / bpm / 4;
  const minNoteSec = opts.minNoteSec ?? 0.08;
  const confidence = opts.confidence ?? 0.55;
  const hop = frames.length > 1 ? Math.max(0.001, frames[1]!.t - frames[0]!.t) : 0.012;
  const voiced = frames.filter((f) => f.f0 > 0 && f.confidence >= confidence && f.rms >= 0.008);
  const voicedRatio = frames.length ? voiced.length / frames.length : 0;
  if (!voiced.length) {
    return { notes: [], voicedRatio, message: 'Aucune hauteur monophonique détectée : essaie une voix ou un instrument solo, plus propre et plus fort.' };
  }

  const segments: Segment[] = [];
  let current: F0Frame[] = [];
  let gap = 0;
  let pendingShift: F0Frame[] = [];
  const flush = () => { if (current.length) segments.push({ frames: current }); current = []; pendingShift = []; };
  for (const frame of frames) {
    const isVoiced = frame.f0 > 0 && frame.confidence >= confidence && frame.rms >= 0.008;
    if (!isVoiced) {
      if (current.length && ++gap > 2) flush();
      continue;
    }
    gap = 0;
    if (!current.length) { current = [frame]; continue; }
    const med = median(current.map((f) => f.midi));
    const shifted = Math.abs(frame.midi - med) > 0.8;
    // attaque franche à hauteur égale : nouvelle note (répétition)
    const prev = current[current.length - 1]!;
    const attack = current.length * hop > 0.12 && frame.rms > Math.max(0.05, prev.rms * 2.6);
    if (attack && !shifted) { flush(); current = [frame]; continue; }
    if (shifted) {
      pendingShift.push(frame);
      if (pendingShift.length >= 2) {
        const carried = pendingShift;
        current = current.slice(0, Math.max(0, current.length - 0));
        flush();
        current = carried;
        pendingShift = [];
      }
      continue;
    }
    if (pendingShift.length) { current.push(...pendingShift); pendingShift = []; }
    current.push(frame);
  }
  flush();

  const snap = opts.snapToKey ?? !!opts.key;
  const quantize = opts.quantize ?? true;
  const notes: Note[] = [];
  for (const seg of segments) {
    const startSec = Math.max(0, seg.frames[0]!.t - hop / 2);
    const endSec = seg.frames[seg.frames.length - 1]!.t + hop / 2;
    if (endSec - startSec < minNoteSec) continue;
    let pitch = Math.round(median(seg.frames.map((f) => f.midi)));
    if (snap && opts.key) pitch = snapToScale(pitch, opts.key);
    pitch = Math.max(12, Math.min(108, pitch));
    const rms = median(seg.frames.map((f) => f.rms));
    const vel = Math.max(0.25, Math.min(1, Math.sqrt(rms / 0.22)));
    let step = startSec / stepSec;
    let len = (endSec - startSec) / stepSec;
    if (quantize) {
      step = Math.round(step);
      len = Math.max(1, Math.round(len));
    } else {
      len = Math.max(0.25, len);
    }
    const previous = notes[notes.length - 1];
    if (previous && step < previous.step + previous.len) {
      previous.len = Math.max(quantize ? 1 : 0.25, step - previous.step);
    }
    notes.push({ step, len, pitch, vel });
  }
  return {
    notes,
    voicedRatio,
    message: notes.length
      ? `${notes.length} note${notes.length > 1 ? 's' : ''} monophonique${notes.length > 1 ? 's' : ''} extraite${notes.length > 1 ? 's' : ''} (${Math.round(voicedRatio * 100)} % de trames voisées) — éditables dans le piano-roll.`
      : 'Hauteurs détectées mais trop brèves pour devenir des notes.',
  };
}
