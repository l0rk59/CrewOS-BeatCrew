// L'oreille musicale: how a musician hears a beat, beyond "no wrong note".
// It reads the notes of a part (chords, melody, counter-melody, bass) and
// says what they make a listener feel and whether that is what the beat is
// meant to be:
//   - valence: how bright or dark it sounds (-1 sombre .. +1 joyeux), from
//     the cues music psychology has measured (Gabrielsson & Lindström 2010,
//     Eerola et al. 2013): the mode, the quality of the chords heard most of
//     the time (major triads sound happy, minor and diminished dark), the
//     thirds the melody sings, the dark degrees of minor (b2, b6), the
//     register, the articulation, the falling semitone "sigh";
//   - tension: the notes that rub and resolve (appoggiaturas, suspensions,
//     diminished and dominant chords, notes borrowed from outside the key);
//   - colour: the harmony beyond plain triads (sevenths, ninths, sus), aimed
//     at what real productions of the style use (measured by the audio ear);
//   - interest: a melody that goes somewhere (its notes, its intervals, its
//     rhythms are varied) and is still a hook (it comes back);
//   - coherence: the hook repeats and develops, notes do not clash, leaps are
//     answered, phrases end at home.
// The crew writes several versions of the harmony and the hook and keeps the
// one this ear prefers for the style and mood of the beat.

import type { ChordInfo, KeySignature, Note, Project } from '../../core/types';
import { clamp, mod, scalePitchClasses } from '../../core/theory';
import { trainedData } from '../trained-data';
import { metricWeight } from './critic';
import { expectation, type Expectation } from './learned';
import { analyzeInstrumentRealism } from './instrument';
import { isGenreId, type GenreId } from '../genres';

export interface EarTarget {
  /** -1 dark .. +1 bright */
  valence: number;
  /** acceptable band of tension */
  tension: [number, number];
  /** share of chord time beyond triads (sevenths, ninths, sus) */
  color: number;
  /** how far from the target valence still sounds right */
  tolerance: number;
}

export interface EarReport {
  valence: number;
  tension: number;
  color: number;
  interest: number;
  coherence: number;
  /** chord time by kind (maj, m, 7, maj7, m7, dim, sus), 0..1 */
  chordKinds: Record<string, number>;
  /** the melody, measured */
  melody: { pitchClasses: number; meanPitch: number; nonChordStrong: number; sighs: number; darkDegrees: number };
  /** how the progression sounds to someone who knows the style (see learned.ts) */
  expectation?: Expectation;
  /** 0..100, jeu instrumental jouable (musicalEar seulement, lot D) */
  realism?: number;
  /** 0..1, how well it matches the target */
  score: number;
  target: EarTarget;
  /** what the ear says, in French */
  notes: string[];
}

export interface EarInput {
  key: KeySignature;
  chords: ChordInfo[];
  /** length of the part in steps */
  length: number;
  melody?: Note[];
  counter?: Note[];
  bass?: Note[];
  /** the progression in numerals and the style: the ear then hears how expected each chord is */
  numerals?: string[];
  genreId?: string;
}

// ------------------------------------------------------------------ targets

/** How dark or bright each style sits by default (before the mood says otherwise). */
const STYLE_VALENCE: Record<GenreId, number> = {
  trap: -0.45, drill: -0.65, phonk: -0.6, rage: -0.35, boombap: -0.3, lofi: -0.05, rnb: -0.15,
  afrobeats: 0.3, amapiano: 0.05, afrotrap: -0.1, reggaeton: -0.1, house: 0.1, ukg: -0.1, dnb: -0.3, jerseyclub: 0,
};

const MOOD_VALENCE: Record<string, number> = {
  neutre: 0, sombre: -0.72, agressif: -0.6, 'mélancolique': -0.5, 'épique': -0.3, planant: -0.05, chill: 0.05, romantique: 0, 'énergique': 0.3, joyeux: 0.62,
};

/** Tension each style lives with: drill and phonk rub, afrobeats and house flow. */
const STYLE_TENSION: Record<GenreId, [number, number]> = {
  trap: [0.18, 0.5], drill: [0.25, 0.6], phonk: [0.25, 0.6], rage: [0.15, 0.45], boombap: [0.2, 0.55], lofi: [0.2, 0.55], rnb: [0.2, 0.55],
  afrobeats: [0.08, 0.35], amapiano: [0.12, 0.45], afrotrap: [0.12, 0.42], reggaeton: [0.1, 0.4], house: [0.1, 0.42], ukg: [0.15, 0.5], dnb: [0.18, 0.5], jerseyclub: [0.1, 0.4],
};

/** The reference style (measured on real productions) behind each of ours. */
const REF_OF: Record<GenreId, string> = {
  trap: 'trap', drill: 'hiphop', phonk: 'hiphop', rage: 'hiphop', boombap: 'hiphop', afrotrap: 'hiphop', jerseyclub: 'hiphop',
  lofi: 'lofi', rnb: 'rnb', afrobeats: 'afro', amapiano: 'afro', reggaeton: 'reggaeton', house: 'house', ukg: 'ukg', dnb: 'dnb',
};

/** Styles whose harmony is plain triads by nature (orchestral drill, phonk's cowbell over minor chords). */
const TRIAD_STYLES: Partial<Record<GenreId, number>> = { drill: 0.3, phonk: 0.25, rage: 0.3, jerseyclub: 0.35 };

interface RefStyle {
  chordKinds?: Record<string, number>;
}

/** Share of chords beyond triads in real productions of a style, as the audio ear heard them. */
function referenceColor(genreId: string): number {
  const id = isGenreId(genreId) ? genreId : undefined;
  if (id !== undefined && TRIAD_STYLES[id] !== undefined) return TRIAD_STYLES[id];
  const ref = (trainedData().references as { styles: Record<string, RefStyle> }).styles[(id !== undefined ? REF_OF[id] : undefined) ?? 'hiphop'];
  const k = ref?.chordKinds;
  if (!k) return 0.45;
  // the audio ear hears sevenths a little more often than they are played (the
  // melody and the bass add the seventh): its shares are taken at 80 %
  return Math.round(((k['7'] ?? 0) + (k.maj7 ?? 0) + (k.m7 ?? 0)) * 0.8 * 100) / 100;
}

export function earTarget(genreId: string, mood: string): EarTarget {
  const id = isGenreId(genreId) ? genreId : undefined;
  const base = id !== undefined ? STYLE_VALENCE[id] : -0.2;
  const m = MOOD_VALENCE[mood];
  // the mood decides, the style keeps a say (joyful drill is still drill)
  const valence = m === undefined ? base : Math.max(-0.85, Math.min(0.8, m * 0.7 + base * 0.3));
  return {
    valence: Math.round(valence * 100) / 100,
    tension: id !== undefined ? STYLE_TENSION[id] : [0.15, 0.5],
    color: referenceColor(genreId),
    tolerance: 0.25,
  };
}

/**
 * Cible d'oreille d'une fusion dosée : valence, tension et couleur
 * interpolées au mix entre les deux styles (même humeur des deux
 * côtés). Juger une fusion trap×house à 75 % sur la seule valence trap
 * punissait le dosage demandé ; à mix 0/1 on retrouve la cible pure.
 */
export function earTargetBlend(genreA: string, genreB: string, mix: number, mood: string): EarTarget {
  const t = Number.isFinite(mix) ? Math.max(0, Math.min(1, mix)) : 0.5;
  if (t <= 0) return earTarget(genreA, mood);
  if (t >= 1) return earTarget(genreB, mood);
  const a = earTarget(genreA, mood);
  const b = earTarget(genreB, mood);
  const lerp = (x: number, y: number) => Math.round((x + (y - x) * t) * 100) / 100;
  return {
    valence: lerp(a.valence, b.valence),
    tension: [lerp(a.tension[0], b.tension[0]), lerp(a.tension[1], b.tension[1])],
    color: lerp(a.color, b.color),
    tolerance: a.tolerance,
  };
}

// ------------------------------------------------------------------ hearing chords

function chordAt(chords: ChordInfo[], step: number): ChordInfo | undefined {
  const bar = step / 16 + 1e-6;
  return chords.find((c) => bar >= c.bar && bar < c.bar + c.bars);
}

/** The kind of a chord as a listener names it. */
export function chordKind(c: ChordInfo): 'maj' | 'm' | '7' | 'maj7' | 'm7' | 'dim' | 'aug' | 'sus' {
  const r = c.tones[0];
  const iv = new Set(c.tones.map((t) => mod(t - r, 12)));
  if (iv.has(3) && iv.has(6) && !iv.has(7)) return 'dim';
  if (iv.has(4) && iv.has(8) && !iv.has(7)) return 'aug';
  if (iv.has(4)) return iv.has(10) ? '7' : iv.has(11) ? 'maj7' : 'maj';
  if (iv.has(3)) return iv.has(10) || iv.has(9) ? 'm7' : 'm';
  return 'sus';
}

/** How bright each kind of chord sounds (+1 bright, -1 dark). */
// sevenths soften: a minor seventh sounds mellow more than sad, a major seventh wistful more than happy
const KIND_VALENCE: Record<string, number> = { maj: 1, '7': 0.45, maj7: 0.35, sus: 0.1, m7: -0.3, m: -0.85, dim: -1, aug: -0.4 };

/** How much each kind of chord pulls (dominants and diminished want to move). */
const KIND_TENSION: Record<string, number> = { maj: 0, m: 0.05, sus: 0.3, m7: 0.15, maj7: 0.2, '7': 0.55, dim: 0.8, aug: 0.7 };

// ------------------------------------------------------------------ the ear

function entropy(counts: number[]): number {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  let h = 0;
  for (const c of counts) if (c > 0) h -= (c / total) * Math.log2(c / total);
  return h / Math.log2(Math.max(2, counts.length));
}

export function hear(input: EarInput, target: EarTarget): EarReport {
  const { key, chords, length } = input;
  const notes: string[] = [];
  const minorKey = scalePitchClasses(key).includes(mod(key.root + 3, 12)) && !scalePitchClasses(key).includes(mod(key.root + 4, 12));

  // ---- the harmony, by time
  const kinds: Record<string, number> = {};
  let chordTime = 0;
  let harmonyValence = 0;
  let harmonyTension = 0;
  let outside = 0;
  const scale = scalePitchClasses(key);
  for (const c of chords) {
    const k = chordKind(c);
    kinds[k] = (kinds[k] ?? 0) + c.bars;
    chordTime += c.bars;
    harmonyValence += KIND_VALENCE[k] * c.bars;
    harmonyTension += KIND_TENSION[k] * c.bars;
    // a chord with notes from outside the key (harmonic dominant, borrowed chord): colour and pull
    if (c.tones.some((t) => !scale.includes(mod(t, 12)))) outside += c.bars;
  }
  chordTime = Math.max(1e-9, chordTime);
  for (const k of Object.keys(kinds)) kinds[k] = Math.round((kinds[k] / chordTime) * 1000) / 1000;
  harmonyValence /= chordTime;
  harmonyTension /= chordTime;
  const color = (kinds['7'] ?? 0) + (kinds.maj7 ?? 0) + (kinds.m7 ?? 0) + (kinds.sus ?? 0) * 0.7;

  // ---- the melody (the counter-melody counts half)
  const mel = [...(input.melody ?? [])].sort((a, b) => a.step - b.step);
  const cnt = [...(input.counter ?? [])].sort((a, b) => a.step - b.step);
  let melTime = 0;
  let thirds = 0;
  let dark = 0;
  let strong = 0;
  let nonChordStrong = 0;
  let resolved = 0;
  let staccato = 0;
  let up = 0;
  let down = 0;
  let sighs = 0;
  let pitchSum = 0;
  const pcs = new Set<number>();
  const ivClasses = [0, 0, 0, 0, 0, 0];
  const iois: Record<string, number> = {};
  const heard = (list: Note[], w: number) => {
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const c = chordAt(chords, n.step);
      const t = n.len * w;
      melTime += t;
      pitchSum += n.pitch * t;
      if (w === 1) pcs.add(mod(n.pitch, 12));
      const deg = mod(n.pitch - key.root, 12);
      // the dark degrees of minor: the flat second (phrygian) and the flat sixth
      if (minorKey && (deg === 1 || deg === 8)) dark += t;
      if (c) {
        const iv = mod(n.pitch - c.tones[0], 12);
        if (iv === 4) thirds += t;
        else if (iv === 3) thirds -= t;
        if (metricWeight(n.step) >= 3 || n.len >= 3) {
          strong += w;
          if (!c.tones.includes(mod(n.pitch, 12))) {
            nonChordStrong += w;
            // an appoggiatura resolves by step onto a chord tone
            const next = list[i + 1];
            if (next && Math.abs(next.pitch - n.pitch) <= 2 && c.tones.includes(mod(next.pitch, 12))) resolved += w;
          }
        }
      }
      const next = list[i + 1];
      if (next && w === 1) {
        const gap = next.step - n.step;
        if (gap > 0 && n.len < gap * 0.55) staccato++;
        const d = next.pitch - n.pitch;
        if (d > 0) up += d;
        else down -= d;
        if (d === -1 || d === -2) sighs += d === -1 ? 1 : 0.4;
        const a = Math.abs(d);
        ivClasses[a === 0 ? 0 : a <= 2 ? 1 : a <= 4 ? 2 : a <= 7 ? 3 : a <= 9 ? 4 : 5]++;
        const g = Math.round(gap * 3) / 3;
        iois[g.toFixed(2)] = (iois[g.toFixed(2)] ?? 0) + 1;
      }
    }
  };
  heard(mel, 1);
  heard(cnt, 0.5);
  const moves = Math.max(1, mel.length - 1);
  const mt = Math.max(1e-9, melTime);
  const meanPitch = melTime > 0 ? pitchSum / mt : 66;
  const thirdCue = clamp((thirds / mt) * 2.5, -1, 1);
  const darkCue = clamp((dark / mt) * 4, 0, 1);
  const registerCue = clamp((meanPitch - 70) / 12, -1, 1);
  const staccatoCue = mel.length > 1 ? staccato / moves : 0.5;
  const contourCue = up + down > 0 ? (up - down) / (up + down) : 0;
  const sighCue = clamp((sighs / moves) * 3, 0, 1);

  // ---- valence: harmony first, then the melody's cues
  const raw =
    0.95 * harmonyValence +
    0.3 * (minorKey ? -1 : 1) +
    0.45 * thirdCue -
    0.6 * darkCue +
    0.22 * registerCue +
    0.25 * (staccatoCue - 0.4) +
    0.12 * contourCue -
    0.35 * sighCue;
  const valence = Math.round(Math.tanh(raw * 0.9) * 100) / 100;

  // ---- tension
  const ncs = strong ? nonChordStrong / strong : 0;
  const tension = Math.round(clamp(harmonyTension * 0.55 + (outside / chordTime) * 0.25 + ncs * 0.9 + darkCue * 0.15) * 100) / 100;

  // ---- interest and coherence of the melody
  let interest = 0.5;
  let coherence = 0.6;
  if (mel.length >= 4) {
    const variety = clamp((pcs.size - 2) / 4);
    const ivVariety = entropy(ivClasses);
    const rhythmVariety = entropy(Object.values(iois));
    const bars = Math.max(1, Math.floor(length / 16));
    const shapes: string[] = [];
    for (let b = 0; b < bars; b++) {
      const inBar = mel.filter((n) => n.step >= b * 16 && n.step < b * 16 + 16);
      shapes.push(inBar.map((n) => `${(n.step % 16).toFixed(2)}:${n.pitch}`).join(','));
    }
    const distinct = new Set(shapes).size / bars;
    // a hook comes back (not every bar new) and develops (not one bar looped)
    const development = 1 - Math.abs(distinct - 0.55) / 0.55;
    interest = clamp(0.3 * variety + 0.25 * ivVariety + 0.2 * rhythmVariety + 0.25 * clamp(development) + (ncs > 0.05 ? 0.08 : 0));
    // rubs that never resolve and big unanswered leaps lose the listener
    let bigLeaps = 0;
    for (let i = 1; i < mel.length; i++) if (Math.abs(mel[i].pitch - mel[i - 1].pitch) > 9) bigLeaps++;
    const unresolved = Math.max(0, nonChordStrong - resolved) / Math.max(1, strong);
    const last = mel[mel.length - 1];
    const home = [0, 3, 4, 7].includes(mod(last.pitch - key.root, 12)) ? 1 : [2, 5, 10].includes(mod(last.pitch - key.root, 12)) ? 0.6 : 0.3;
    coherence = clamp(0.4 * clamp(development + 0.3) + 0.25 * (1 - clamp(unresolved * 2.5)) + 0.15 * (1 - clamp(bigLeaps / moves * 6)) + 0.2 * home);
  }

  // ---- the verdict
  const vGap = Math.abs(valence - target.valence);
  const vFit = clamp(1 - Math.max(0, vGap - target.tolerance * 0.4) / 1.1);
  const [tLo, tHi] = target.tension;
  const tFit = tension < tLo ? clamp(1 - (tLo - tension) * 2.5) : tension > tHi ? clamp(1 - (tension - tHi) * 2.5) : 1;
  // the colour of the harmony is a range, not a number: within 0.15 of the styles' habit is right
  const cFit = clamp(1 - Math.max(0, Math.abs(color - target.color) - 0.15) * 1.8);
  // harmonic expectation: pleasure of surprise against uncertainty, and how usual the loop is in the style
  const exp = input.numerals && input.genreId ? expectation(input.genreId, minorKey ? 'minor' : 'major', input.numerals) : undefined;
  const expFit = exp ? 0.55 * exp.pleasure + 0.45 * exp.familiarity : 0.6;
  const score = Math.round((0.34 * vFit + 0.12 * tFit + 0.08 * cFit + 0.19 * interest + 0.16 * coherence + 0.11 * expFit) * 1000) / 1000;

  const moodWord = (v: number) => (v <= -0.55 ? 'sombre' : v <= -0.2 ? 'mélancolique' : v < 0.2 ? 'neutre' : v < 0.5 ? 'lumineux' : 'joyeux');
  notes.push(`ressenti ${moodWord(valence)} (${valence.toFixed(2)}, visé ${target.valence.toFixed(2)})`);
  if (valence - target.valence > target.tolerance) {
    const majorShare = Math.round(((kinds.maj ?? 0) + (kinds['7'] ?? 0)) * 100);
    notes.push(`trop joyeux pour l’intention : ${majorShare} % du temps sur des accords majeurs${thirdCue > 0.15 ? ', la mélodie chante des tierces majeures' : ''}`);
  } else if (target.valence - valence > target.tolerance) {
    notes.push('plus sombre que voulu');
  }
  if (tension < tLo) notes.push('trop sage : aucune note qui frotte puis se résout');
  else if (tension > tHi) notes.push('trop de tension pour le style');
  if (color + 0.2 < target.color) notes.push(`harmonie nue : ${Math.round(color * 100)} % d’accords enrichis (7e, 9e, sus), ${Math.round(target.color * 100)} % dans les vraies productions du style`);
  if (mel.length >= 4 && interest < 0.45) notes.push('mélodie prévisible');
  if (exp && exp.familiarity < 0.35) notes.push('grille très inhabituelle pour le style');
  return {
    valence,
    tension,
    color: Math.round(color * 100) / 100,
    interest: Math.round(interest * 100) / 100,
    coherence: Math.round(coherence * 100) / 100,
    chordKinds: kinds,
    melody: {
      pitchClasses: pcs.size,
      meanPitch: Math.round(meanPitch * 10) / 10,
      nonChordStrong: Math.round(ncs * 100) / 100,
      sighs: Math.round(sighCue * 100) / 100,
      darkDegrees: Math.round(darkCue * 100) / 100,
    },
    ...(exp ? { expectation: exp } : {}),
    score,
    target,
    notes,
  };
}

/** The ear on a whole project: its hook (or first part), against the beat's style and mood. */
export function musicalEar(project: Project, target?: EarTarget): EarReport {
  const pat = project.patterns.find((x) => x.part === 'hook' || x.part === 'drop') ?? project.patterns[0];
  const role = (r: string) => project.tracks.find((t) => t.role === r);
  const notesOf = (r: string) => {
    const t = role(r);
    return t ? pat.notes[t.id] ?? [] : [];
  };
  const report = hear(
    {
      key: project.key,
      chords: project.chords[pat.id] ?? [],
      length: pat.length,
      melody: notesOf('melody'),
      counter: notesOf('counter'),
      bass: notesOf('bass'),
      numerals: project.crew?.progression?.split(' '),
      genreId: project.genre,
    },
    target ?? earTarget(project.genre ?? '', project.mood ?? ''),
  );
  // Lot D : l'oreille entend aussi si c'est JOUABLE. Blend borné —
  // un jeu réaliste (~95) ne change presque rien, un faux instrument
  // (polyphonie impossible, mitraillette, sans respiration) coûte
  // jusqu'à ~13 % du score d'oreille, jamais un veto de goût.
  const realism = analyzeInstrumentRealism(project);
  if (realism.score === null) return report;
  const factor = 0.85 + 0.15 * (realism.score / 100);
  return {
    ...report,
    realism: realism.score,
    score: Math.round(report.score * factor * 1000) / 1000,
    notes: realism.score < 82
      ? [...report.notes, `faux instrument : ${realism.lines.join(' ; ')}`]
      : report.notes,
  };
}
