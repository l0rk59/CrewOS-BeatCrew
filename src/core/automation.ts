// Drawn automation: curves of volume, pan and filter over a pattern, the way
// producers ride a fader, open a filter over an intro or fade an outro.
// Values are stored 0..1 and mapped here to what the audio graph needs.

import type { AutoParam, AutoPoint, AutomationLane, Pattern, Project } from './types';

export const AUTO_PARAMS: Record<AutoParam, { label: string; neutral: number }> = {
  volume: { label: 'Volume', neutral: 0.8 },
  pan: { label: 'Panoramique', neutral: 0.5 },
  filter: { label: 'Filtre', neutral: 1 },
  reverb: { label: 'Reverb', neutral: 0.25 },
  delay: { label: 'Delay', neutral: 0.25 },
};

export const AUTO_PARAM_LIST: AutoParam[] = ['volume', 'pan', 'filter', 'reverb', 'delay'];

/** The value of a curve at a step: straight lines between points, flat before the first and after the last. */
export function autoValueAt(points: AutoPoint[], step: number): number {
  if (points.length === 0) return NaN;
  if (step <= points[0].step) return points[0].value;
  const last = points[points.length - 1];
  if (step >= last.step) return last.value;
  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    if (step <= b.step) {
      const a = points[i - 1];
      const t = b.step === a.step ? 1 : (step - a.step) / (b.step - a.step);
      return a.value + (b.value - a.value) * t;
    }
  }
  return last.value;
}

/**
 * The audio value: volume as a gain (0.8 is unity, the top +6 dB, the
 * bottom silence), pan from -1 to 1, filter as a low-pass cutoff from 40 Hz
 * to 20 kHz (fully open at the top).
 */
export function autoToAudio(param: AutoParam, v: number): number {
  const x = Math.max(0, Math.min(1, v));
  if (param === 'volume') return x < 0.02 ? 0 : Math.pow(10, ((x - 0.8) * 30) / 20);
  if (param === 'pan') return x * 2 - 1;
  if (param === 'reverb' || param === 'delay') {
    // a multiplier of the track's send: a quarter up is the send as mixed, the top six times
    // more (a delay throw at the end of a phrase), the bottom none
    return x <= 0.25 ? x / 0.25 : 1 + ((x - 0.25) / 0.75) * 5;
  }
  return 40 * Math.pow(500, x);
}

/** How a value reads in the editor. */
export function autoLabel(param: AutoParam, v: number): string {
  const a = autoToAudio(param, v);
  if (param === 'volume') return a === 0 ? 'silence' : `${a >= 1 ? '+' : ''}${(20 * Math.log10(a)).toFixed(1).replace('.', ',')} dB`;
  if (param === 'pan') return Math.abs(a) < 0.03 ? 'centre' : `${a < 0 ? 'G' : 'D'} ${Math.round(Math.abs(a) * 100)} %`;
  if (param === 'reverb' || param === 'delay') return a === 0 ? 'coupé' : `envoi ${a >= 1 ? '+' : ''}${(20 * Math.log10(a)).toFixed(1).replace('.', ',')} dB`;
  return a >= 1000 ? `${(a / 1000).toFixed(1).replace('.', ',')} kHz` : `${Math.round(a)} Hz`;
}

export function laneOf(pattern: Pattern, trackId: string, param: AutoParam): AutomationLane | undefined {
  return pattern.automation?.[trackId]?.find((l) => l.param === param);
}

/** Tracks that have a curve somewhere in the project. */
export function automatedTracks(project: Project): Set<string> {
  const out = new Set<string>();
  for (const p of project.patterns) for (const [id, lanes] of Object.entries(p.automation ?? {})) if (lanes.some((l) => l.points.length)) out.add(id);
  return out;
}

/** Ready-made shapes, as producers draw them. */
export type AutoShape = 'rise' | 'fall' | 'fadeIn' | 'fadeOut' | 'swing' | 'dip' | 'throw';

export function autoShape(param: AutoParam, shape: AutoShape, length: number): AutoPoint[] {
  const end = Math.max(1, length - 1);
  const send = param === 'reverb' || param === 'delay';
  const top = param === 'volume' ? 0.8 : param === 'pan' ? 0.85 : send ? 0.85 : 1;
  const low = param === 'volume' ? 0 : param === 'pan' ? 0.15 : send ? 0.25 : 0.3;
  switch (shape) {
    case 'rise':
    case 'fadeIn':
      return [{ step: 0, value: low }, { step: end, value: top }];
    case 'fall':
    case 'fadeOut':
      return [{ step: 0, value: top }, { step: end, value: low }];
    case 'dip':
      return [{ step: 0, value: top }, { step: Math.round(length / 2), value: param === 'filter' ? 0.45 : low + (top - low) * 0.4 }, { step: end, value: top }];
    case 'throw': {
      // the classic delay (or reverb) throw: the last beat of every four bars sent hard
      const pts: AutoPoint[] = [];
      for (let e = 64; e <= length; e += 64) pts.push({ step: e - 6, value: 0.25 }, { step: e - 4, value: 0.85 }, { step: Math.min(end, e - 0.5), value: 0.85 }, { step: Math.min(end, e), value: 0.25 });
      if (!pts.length) pts.push({ step: Math.max(0, end - 4), value: 0.25 }, { step: end, value: 0.85 });
      return pts;
    }
    case 'swing': {
      // left and right every bar (or every half bar on short patterns)
      const every = length >= 64 ? 16 : 8;
      const pts: AutoPoint[] = [];
      for (let s = 0, i = 0; s <= end; s += every, i++) pts.push({ step: s, value: i % 2 === 0 ? 0.3 : 0.7 });
      return pts;
    }
  }
}

/** Sets (or removes, with no points) a curve of a track in a pattern. */
export function setLane(pattern: Pattern, trackId: string, param: AutoParam, points: AutoPoint[]): void {
  const sorted = [...points].sort((a, b) => a.step - b.step).map((p) => ({ step: Math.max(0, Math.min(pattern.length, Math.round(p.step * 4) / 4)), value: Math.round(Math.max(0, Math.min(1, p.value)) * 1000) / 1000 }));
  const all = { ...(pattern.automation ?? {}) };
  const lanes = (all[trackId] ?? []).filter((l) => l.param !== param);
  if (sorted.length) lanes.push({ param, points: sorted });
  if (lanes.length) all[trackId] = lanes;
  else delete all[trackId];
  pattern.automation = all;
}
