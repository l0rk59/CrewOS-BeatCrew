// What the crew learned by listening to real productions (training/listen-corpus.ts
// and training/train-references.ts): per style, how loud, how punchy, how wide,
// how bright, how much the energy moves, how long the sections are. The mixing
// and mastering engineers aim at these figures; nothing of the music itself is kept.

import { trainedData } from '../trained-data';
import type { ReferenceTrack } from '../types';
import { isGenreId, type GenreId } from '../genres';

export interface Spread {
  median: number;
  p25: number;
  p75: number;
}

export interface StyleReference {
  /** corpus style the figures come from */
  style: string;
  tracks: number;
  bpm: Spread;
  swing8: Spread;
  swing16: Spread;
  lufs: Spread;
  crestDb: Spread;
  /** true peak over the loudest 3 s: the punch the limiter left */
  psrDb: Spread;
  /** loudness range over the track, LU */
  lra: Spread;
  truePeakDb: Spread;
  /** side energy over mid energy */
  width: Spread;
  lowWidth: Spread;
  tilt: Spread;
  /** median share of the power per third octave, dB */
  spectrum: { bands: number[]; db: number[] };
  harmonicRhythm: Spread;
  minor: number;
  chordKinds: Record<string, number>;
  /** dB between the quiet and the loud bars */
  energyRangeDb: Spread;
  sectionBars: Spread;
  density: { kick: Spread; snare: Spread; hat: Spread };
}

interface ReferenceFile {
  source: string;
  analysed: number;
  styles: Record<string, Omit<StyleReference, 'style'>>;
}

function refs(): ReferenceFile {
  return trainedData().references as ReferenceFile;
}

/** The corpus style closest to each style of the app, in order of preference. */
const CLOSEST: Record<GenreId, string[]> = {
  trap: ['trap', 'hiphop'],
  drill: ['trap', 'hiphop'],
  phonk: ['trap', 'hiphop'],
  rage: ['trap', 'hiphop'],
  afrotrap: ['trap', 'afro', 'hiphop'],
  boombap: ['hiphop'],
  lofi: ['lofi', 'hiphop'],
  rnb: ['rnb', 'hiphop'],
  afrobeats: ['afro', 'reggaeton'],
  amapiano: ['afro', 'house'],
  reggaeton: ['reggaeton', 'afro'],
  house: ['house'],
  ukg: ['ukg', 'house'],
  jerseyclub: ['ukg', 'house'],
  dnb: ['dnb'],
};

/** Fewer productions than this and the figures are not trusted. */
const MIN_TRACKS = 8;

/** The reference figures for a style of the app, or null when the crew has not heard enough of it. */
export function referenceFor(genreId: string): StyleReference | null {
  for (const style of isGenreId(genreId) ? CLOSEST[genreId] : [genreId]) {
    const r = refs().styles[style];
    if (r && r.tracks >= MIN_TRACKS) return { style, ...r };
  }
  return null;
}

/** How many productions the crew has listened to. */
export function referencesHeard(): number {
  return refs().analysed;
}

/** A reference track the user brought, as figures the engineers can aim at. */
export function referenceFromTrack(track: ReferenceTrack): StyleReference {
  const p = track.profile;
  const one = (x: number): Spread => ({ median: x, p25: x, p75: x });
  return {
    style: `« ${track.name} »`,
    tracks: 1,
    bpm: one(p.bpm),
    swing8: one(p.swing8),
    swing16: one(p.swing16),
    lufs: one(p.loudness.lufs),
    crestDb: one(p.loudness.crestDb),
    psrDb: one(p.loudness.psrDb),
    lra: one(p.loudness.lra),
    truePeakDb: one(p.loudness.truePeakDb),
    width: one(p.stereo.width),
    lowWidth: one(p.stereo.lowWidth),
    tilt: one(p.spectrum.tilt),
    spectrum: { bands: p.spectrum.bands, db: p.spectrum.db },
    harmonicRhythm: one(p.harmonicRhythm),
    minor: p.key.minor ? 1 : 0,
    chordKinds: {},
    energyRangeDb: one(0),
    sectionBars: one(0),
    density: { kick: one(p.density.kick), snare: one(p.density.snare), hat: one(p.density.hat) },
  };
}
