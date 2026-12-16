// What real songs do: chord phrases and transitions per style, counted on
// the Chordonomicon (666,000 songs with their chords, genres and parts; see
// trained/progressions.json for the source and licence). The harmonist draws
// some of its progressions from here, with their real frequency, and the ear
// uses the transitions to hear how expected each chord is.

import { trainedData } from '../trained-data';
import type { Rng } from '../../core/random';
import type { Grille } from './grilles';
import { isGenreId, type GenreId } from '../genres';

interface StyleStats {
  songs: number;
  minor: number;
  kinds: Record<string, number>;
  chorusDiffersFromVerse: number;
  phrases: Record<'minor' | 'major', Array<[string, number]>>;
  twoChord: Record<'minor' | 'major', Array<[string, number]>>;
  bigrams: Record<'minor' | 'major', Array<[string, string, number]>>;
}

function styles(): Record<string, StyleStats> {
  return (trainedData().progressions as { styles: Record<string, StyleStats> }).styles;
}

/** The measured style behind each of ours (small styles lean on a close, larger one). */
const SOURCE: Record<GenreId, string[]> = {
  trap: ['trap'],
  drill: ['drill', 'trap'],
  phonk: ['phonk', 'trap'],
  rage: ['trap'],
  boombap: ['boombap', 'rap'],
  lofi: ['lofi', 'rnb'],
  rnb: ['rnb'],
  afrobeats: ['afro'],
  amapiano: ['afro'],
  afrotrap: ['frenchrap', 'afro'],
  reggaeton: ['reggaeton'],
  house: ['house'],
  ukg: ['ukg', 'house'],
  dnb: ['dnb', 'house'],
  jerseyclub: ['rap'],
};

function statsOf(genreId: string): StyleStats[] {
  const all = styles();
  return (isGenreId(genreId) ? SOURCE[genreId] : ['rap']).map((s) => all[s]).filter((x): x is StyleStats => !!x);
}

/** Share of songs in minor in the style (as transcribed by musicians). */
export function learnedMinorShare(genreId: string): number | null {
  const s = statsOf(genreId)[0];
  return s ? s.minor : null;
}

/**
 * A phrase of four chords (or a two-chord loop) the way the style plays it,
 * drawn with its real frequency (a little flattened, so the less common ones
 * still come up). `avoid` lists progressions heard in the last beats.
 */
export function pickLearned(genreId: string, family: 'minor' | 'major', rng: Rng, avoid: string[] = []): Grille | null {
  const stats = statsOf(genreId);
  const pool = new Map<string, number>();
  stats.forEach((s, i) => {
    // the style's own songs count fully, the fallback style a quarter
    const w = i === 0 ? 1 : 0.25;
    for (const [p, c] of s.phrases[family] ?? []) pool.set(p, (pool.get(p) ?? 0) + c * w);
    for (const [p, c] of s.twoChord[family] ?? []) pool.set(p, (pool.get(p) ?? 0) + c * w * 0.8);
  });
  const entries = [...pool.entries()].filter(([p]) => !avoid.includes(p) && p.split(' ').every((t) => /^(b|#)?(i|ii|iii|iv|v|vi|vii|I|II|III|IV|V|VI|VII)/.test(t)));
  if (!entries.length) return null;
  const [chords] = rng.weighted(entries.map(([p, c]) => [[p, c] as const, Math.pow(c, 0.7)] as const));
  return { chords: chords.split(' '), family, feel: [], weight: 1 };
}

// ------------------------------------------------------------------ expectation

interface Model {
  next: Map<string, Map<string, number>>;
  totals: Map<string, number>;
  vocabulary: number;
  /** typical surprise and uncertainty of the style's own common phrases (the centre of the pleasure curve) */
  s0: number;
  u0: number;
}

const models = new Map<string, Model>();

function modelOf(genreId: string, family: 'minor' | 'major'): Model {
  const key = `${genreId}|${family}`;
  let m = models.get(key);
  if (!m) {
    m = { next: new Map(), totals: new Map(), vocabulary: 0, s0: 2.2, u0: 3 };
    const vocab = new Set<string>();
    statsOf(genreId).forEach((s, i) => {
      const w = i === 0 ? 1 : 0.25;
      for (const [a0, b0, c] of s.bigrams[family] ?? []) {
        const a = simpleNumeral(a0);
        const b = simpleNumeral(b0);
        if (a === b) continue;
        const row = m!.next.get(a) ?? new Map<string, number>();
        row.set(b, (row.get(b) ?? 0) + c * w);
        m!.next.set(a, row);
        m!.totals.set(a, (m!.totals.get(a) ?? 0) + c * w);
        vocab.add(a);
        vocab.add(b);
      }
    });
    m.vocabulary = Math.max(8, vocab.size);
    // calibration: what the style's own phrases sound like on average
    let sw = 0;
    let ss = 0;
    let su = 0;
    for (const [p, c] of statsOf(genreId)[0]?.phrases[family] ?? []) {
      for (const st of transitions(m, p.split(' '))) {
        ss += st.s * c;
        su += st.u * c;
        sw += c;
      }
    }
    if (sw > 0) {
      m.s0 = ss / sw;
      m.u0 = su / sw;
    }
    models.set(key, m);
  }
  return m;
}

function transitions(m: Model, numerals: string[]): Array<{ s: number; u: number }> {
  const seq = numerals.map(simpleNumeral);
  const out: Array<{ s: number; u: number }> = [];
  const k = 0.5;
  for (let i = 0; i < seq.length; i++) {
    const a = seq[i];
    const b = seq[(i + 1) % seq.length];
    if (a === b) continue;
    const row = m.next.get(a);
    const total = m.totals.get(a) ?? 0;
    const p = ((row?.get(b) ?? 0) + k) / (total + k * m.vocabulary);
    // uncertainty: entropy of what usually follows (smoothed)
    let h = 0;
    if (row && total > 0) {
      for (const c of row.values()) {
        const q = (c + k) / (total + k * m.vocabulary);
        h -= q * Math.log2(q);
      }
      const unseen = m.vocabulary - row.size;
      const q0 = k / (total + k * m.vocabulary);
      if (unseen > 0) h -= unseen * q0 * Math.log2(q0);
    } else h = Math.log2(m.vocabulary);
    out.push({ s: -Math.log2(p), u: h });
  }
  return out;
}

/** The chord as the model knows it: its numeral and triad quality, colours aside (i9 reads i, V7b9 reads V). */
export function simpleNumeral(symbol: string): string {
  const [head] = symbol.split('/');
  const m = /^((?:b|#)?(?:vii|vi|v|iv|iii|ii|i|VII|VI|V|IV|III|II|I))(.*)$/.exec(head);
  if (!m) return head;
  // expectation is heard at the level of the triads: sevenths and ninths colour a chord, they do
  // not change where it goes (and the songs' transcriptions often leave them out)
  const rest = m[2];
  if (rest.startsWith('°') || rest.startsWith('ø')) return `${m[1]}°`;
  if (rest.startsWith('+')) return `${m[1]}+`;
  return m[1];
}

export interface Expectation {
  /** mean surprise of each chord given the one before (bits) */
  surprise: number;
  /** mean uncertainty before each chord (bits) */
  uncertainty: number;
  /**
   * Cheung et al. (2019): pleasure is highest when a predictable context
   * brings a surprising chord, or an uncertain context an expected one; the
   * interaction of the two, 0..1.
   */
  pleasure: number;
  /** how usual the progression is in the style, 0..1 */
  familiarity: number;
}

/** How a loop of chords (numerals, played round) sounds to someone who knows the style. */
export function expectation(genreId: string, family: 'minor' | 'major', numerals: string[]): Expectation {
  const m = modelOf(genreId, family);
  const steps = transitions(m, numerals);
  if (!steps.length) return { surprise: 0, uncertainty: 0, pleasure: 0.5, familiarity: 1 };
  const surprise = steps.reduce((a, x) => a + x.s, 0) / steps.length;
  const uncertainty = steps.reduce((a, x) => a + x.u, 0) / steps.length;
  // the interaction, centred on the style's own common phrases: negative when
  // surprise and uncertainty go the same way (both high: lost; both low: bored)
  const inter = steps.reduce((a, x) => a + (x.s - m.s0) * (x.u - m.u0), 0) / steps.length;
  const pleasure = Math.max(0, Math.min(1, 0.5 - inter / 4));
  const familiarity = Math.max(0, Math.min(1, 1 - Math.max(0, surprise - m.s0) / 5));
  return {
    surprise: Math.round(surprise * 100) / 100,
    uncertainty: Math.round(uncertainty * 100) / 100,
    pleasure: Math.round(pleasure * 100) / 100,
    familiarity: Math.round(familiarity * 100) / 100,
  };
}
