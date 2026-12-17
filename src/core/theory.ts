import type { KeySignature, ScaleName } from './types';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_NAMES_FR = ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
export const NOTE_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/**
 * Whether a key is written with flats (F, Bb, Eb, Ab, Db major; D, G, C, F,
 * Bb, Eb minor...): its chords are then spelled Ab, Bb, Eb rather than G#, A#, D#.
 */
export function prefersFlats(key: { root: number; scale: string }): boolean {
  const minor = ['minor', 'harmonicMinor', 'melodicMinor', 'dorian', 'phrygian', 'minorPentatonic', 'blues'].includes(key.scale);
  return (minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 1, 3, 5, 8, 10]).includes(((key.root % 12) + 12) % 12);
}

export const SCALES: Record<ScaleName, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  minorPentatonic: [0, 3, 5, 7, 10],
  majorPentatonic: [0, 2, 4, 7, 9],
  blues: [0, 3, 5, 6, 7, 10],
};

export const SCALE_LABELS: Record<ScaleName, string> = {
  major: 'majeur',
  minor: 'mineur',
  harmonicMinor: 'mineur harmonique',
  melodicMinor: 'mineur mélodique',
  dorian: 'dorien',
  phrygian: 'phrygien',
  lydian: 'lydien',
  mixolydian: 'mixolydien',
  minorPentatonic: 'penta mineure',
  majorPentatonic: 'penta majeure',
  blues: 'blues',
};

export const SCALE_NAMES = Object.keys(SCALES) as ScaleName[];

/** Seven-note scale used to build chords (pentatonic and blues borrow one). */
export function heptatonic(scale: ScaleName): ScaleName {
  if (scale === 'minorPentatonic' || scale === 'blues') return 'minor';
  if (scale === 'majorPentatonic') return 'major';
  return scale;
}

export function isMinorScale(scale: ScaleName): boolean {
  return SCALES[heptatonic(scale)][2] === 3;
}

export function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** MIDI 60 = C4. */
export function midiToName(midi: number, french = false): string {
  const names = french ? NOTE_NAMES_FR : NOTE_NAMES;
  return `${names[mod(midi, 12)]}${Math.floor(midi / 12) - 1}`;
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SOLFEGE: Record<string, number> = { do: 0, re: 2, 'ré': 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };

/**
 * Parses "C4", "F#3", "Bb2", "Do4", "Ré#3" or a number ("60").
 * Returns null when it is not a note.
 */
export function nameToMidi(input: string | number): number | null {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input) : null;
  const s = input.trim();
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  let m = /^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(s);
  let pc: number | undefined;
  let acc: string;
  let oct: number;
  if (m) {
    pc = LETTERS[m[1].toUpperCase()];
    acc = m[2];
    oct = parseInt(m[3], 10);
  } else {
    m = /^(do|ré|re|mi|fa|sol|la|si)([#b♯♭]?)(-?\d)$/i.exec(s);
    if (!m) return null;
    pc = SOLFEGE[m[1].toLowerCase()];
    acc = m[2];
    oct = parseInt(m[3], 10);
  }
  if (pc === undefined) return null;
  if (acc === '#' || acc === '♯') pc += 1;
  if (acc === 'b' || acc === '♭') pc -= 1;
  return (oct + 1) * 12 + pc;
}

const scalePcCache = new Map<string, number[]>();
/** Classes de hauteur de la gamme. Tableau en cache partagé : lecture seule. */
export function scalePitchClasses(key: KeySignature): number[] {
  const id = `${key.root}|${key.scale}`;
  let pcs = scalePcCache.get(id);
  if (!pcs) {
    pcs = SCALES[key.scale].map((i) => mod(key.root + i, 12));
    if (scalePcCache.size > 64) scalePcCache.clear();
    scalePcCache.set(id, pcs);
  }
  return pcs;
}

export function isInScale(pitch: number, key: KeySignature): boolean {
  return scalePitchClasses(key).includes(mod(pitch, 12));
}

/** The closest pitch of the scale (ties go down unless direction is 1). */
export function snapToScale(pitch: number, key: KeySignature, direction: -1 | 0 | 1 = 0): number {
  const pcs = scalePitchClasses(key);
  if (pcs.includes(mod(pitch, 12))) return pitch;
  for (let d = 1; d < 12; d++) {
    if (direction !== 1 && pcs.includes(mod(pitch - d, 12))) return pitch - d;
    if (direction !== -1 && pcs.includes(mod(pitch + d, 12))) return pitch + d;
  }
  return pitch;
}

/** All MIDI pitches of the scale between low and high (inclusive). */
export function scaleRange(key: KeySignature, low: number, high: number): number[] {
  const pcs = scalePitchClasses(key);
  const out: number[] = [];
  for (let p = low; p <= high; p++) if (pcs.includes(mod(p, 12))) out.push(p);
  return out;
}

/** MIDI pitch of a scale degree (0 = tonic, 7 = tonic one octave up, -1 = below). */
export function degreePitch(key: KeySignature, degree: number, octave = 4): number {
  const steps = SCALES[key.scale];
  const n = steps.length;
  const o = Math.floor(degree / n);
  const d = mod(degree, n);
  return (octave + 1 + o) * 12 + key.root + steps[d];
}

export interface ChordSpec {
  /** scale degree 0..6 of the (heptatonic) scale */
  degree: number;
  /** 3 = triad, 4 = seventh, 5 = ninth */
  size?: number;
  /** borrow the chord from another scale (V in minor = harmonic minor) */
  scale?: ScaleName;
  /** replace the third: suspended chords */
  sus?: 2 | 4;
}

export interface BuiltChord {
  /** pitch class of the root */
  root: number;
  /** pitch classes, root first, stacked in thirds */
  tones: number[];
  name: string;
}

/** Builds a diatonic chord by stacking thirds on a degree of the key. */
export function buildChord(key: KeySignature, spec: ChordSpec): BuiltChord {
  const scaleName = spec.scale ?? heptatonic(key.scale);
  const steps = SCALES[heptatonic(scaleName)];
  const size = spec.size ?? 3;
  const tones: number[] = [];
  for (let i = 0; i < size; i++) {
    const idx = spec.degree + i * 2;
    const o = Math.floor(idx / 7);
    tones.push(mod(key.root + steps[mod(idx, 7)] + o * 12, 12));
  }
  if (spec.sus) {
    const rootPc = tones[0];
    tones[1] = mod(rootPc + (spec.sus === 2 ? 2 : 5), 12);
  }
  return { root: tones[0], tones, name: chordName(tones) };
}

/** Names a chord from its pitch classes (root first): Fm7, Ab, Cmaj9, Bdim... */
export function chordName(tones: number[], flats = false): string {
  if (tones.length === 0) return '';
  const root = tones[0];
  const ints = new Set(tones.map((t) => mod(t - root, 12)));
  const rootName = (flats ? NOTE_NAMES_FLAT : NOTE_NAMES)[root];
  const has = (i: number) => ints.has(i);
  let q: string;
  const third = has(4) ? 'maj' : has(3) ? 'min' : has(2) ? 'sus2' : has(5) ? 'sus4' : 'none';
  const fifth = has(7) ? 'p' : has(6) ? 'dim' : has(8) ? 'aug' : 'p';
  const seventh = has(11) ? 'maj7' : has(10) ? '7' : has(9) && fifth === 'dim' ? 'dim7' : '';
  const ninth = has(2) && third !== 'sus2';
  const sixth = has(9) && seventh === '';
  if (third === 'min') {
    if (fifth === 'dim') q = seventh === '7' ? 'm7b5' : seventh === 'dim7' ? 'dim7' : 'dim';
    else if (seventh === 'maj7') q = 'm(maj7)';
    else if (seventh === '7') q = ninth && has(5) ? 'm11' : ninth ? 'm9' : 'm7';
    else if (sixth) q = 'm6';
    else q = ninth ? 'm(add9)' : 'm';
  } else if (third === 'maj') {
    if (fifth === 'aug') q = 'aug';
    else if (seventh === 'maj7') q = ninth ? 'maj9' : 'maj7';
    else if (seventh === '7') q = has(1) ? '7b9' : ninth && has(9) ? '13' : ninth ? '9' : '7';
    else if (sixth) q = '6';
    else q = ninth ? 'add9' : '';
  } else if (third === 'sus2' || third === 'sus4') {
    q = seventh === '7' ? `7${third}` : third;
  } else {
    q = fifth === 'p' ? '5' : '';
  }
  return rootName + q;
}

/**
 * Places chord tones in a register, choosing the inversion closest to the
 * previous voicing (smooth voice leading).
 */
export function voiceChord(tones: number[], prev: number[] | null, low = 52, high = 76): number[] {
  const candidates: number[][] = [];
  const n = tones.length;
  for (let inv = 0; inv < n; inv++) {
    const order = [...tones.slice(inv), ...tones.slice(0, inv)];
    for (let base = low - 12; base <= high; base += 12) {
      const v: number[] = [];
      let last = -Infinity;
      for (const pc of order) {
        let p = base + mod(pc - base, 12);
        while (p <= last) p += 12;
        v.push(p);
        last = p;
      }
      if (v[0] >= low && v[v.length - 1] <= high + 2) candidates.push(v);
      // drop-2: the second voice from the top goes down an octave (how pianists open up 7th and 9th chords)
      if (v.length >= 4) {
        const d = [...v];
        const [dropped] = d.splice(d.length - 2, 1);
        const open = [dropped - 12, ...d].sort((a, b) => a - b);
        if (open[0] >= low - 2 && open[open.length - 1] <= high + 2) candidates.push(open);
      }
    }
  }
  if (candidates.length === 0) {
    const v: number[] = [];
    let last = low - 1;
    for (const pc of tones) {
      let p = low + mod(pc - low, 12);
      while (p <= last) p += 12;
      v.push(p);
      last = p;
    }
    return v;
  }
  const center = (low + high) / 2;
  // seconds below the middle of the keyboard are mud
  const mud = (v: number[]) => {
    let m = 0;
    for (let i = 1; i < v.length; i++) {
      if (v[i] - v[i - 1] <= 2 && v[i - 1] < 57) m += 3;
      if (v[i] - v[i - 1] === 1) m += 2.5;
    }
    return m;
  };
  const cost = (v: number[]) => mud(v) + baseCost(v);
  const baseCost = (v: number[]) => {
    if (!prev || prev.length === 0) {
      const avg = v.reduce((a, b) => a + b, 0) / v.length;
      return Math.abs(avg - center) + (v[v.length - 1] - v[0]) * 0.1;
    }
    let c = 0;
    for (const p of v) {
      let best = Infinity;
      for (const q of prev) best = Math.min(best, Math.abs(p - q));
      c += best;
    }
    const avg = v.reduce((a, b) => a + b, 0) / v.length;
    return c + Math.abs(avg - center) * 0.15;
  };
  candidates.sort((a, b) => cost(a) - cost(b));
  return candidates[0];
}

export function keyLabel(key: KeySignature): string {
  return `${NOTE_NAMES_FR[key.root]} ${SCALE_LABELS[key.scale]}`;
}

export function keyShort(key: KeySignature): string {
  return `${NOTE_NAMES[key.root]}${isMinorScale(key.scale) ? 'm' : ''}`;
}

/** Krumhansl-Kessler key profiles (major, minor), used by key detection. */
export const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
export const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Semitones to move pitches from one key to another, the shortest way. */
export function transposeInterval(fromRoot: number, toRoot: number): number {
  const d = mod(toRoot - fromRoot, 12);
  return d > 6 ? d - 12 : d;
}

/** Bounds x to [lo, hi] (0..1 by default). The one clamp of the codebase. */
export function clamp(x: number, lo = 0, hi = 1): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(g: number): number {
  return 20 * Math.log10(Math.max(g, 1e-9));
}
