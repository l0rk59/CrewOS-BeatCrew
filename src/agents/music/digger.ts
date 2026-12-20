// The digger: "presses" a vintage record (composes it, renders it, ages it
// on vinyl), listens to it like a beatmaker would (tempo, key, transients),
// chops it and flips the chops into a new loop. No copyrighted audio: every
// record is made here.

import type { ChordInfo, KeySignature, Note, Project, ScaleName } from '../../core/types';
import { Rng } from '../../core/random';
import { chordName, keyLabel, mod, NOTE_NAMES } from '../../core/theory';
import type { ChordSpec } from '../../core/theory';
import { makeBassTrack, makeDrumTrack, makeSynthTrack, newPattern, stepSeconds } from '../../core/project';
import { DEFAULT_FX, DEFAULT_MASTER } from '../../core/presets';
import { vinylize } from '../../audio/dsp/vinyl';
import { normalizeAudio, sliceAudio } from '../../audio/dsp/edit';
import { classifyHit, detectKey, detectOnsets, estimateBpm, type HitClass } from '../../audio/dsp/analysis';
import { genreById, type BassStyle, type ChordRhythm, type DigStyle, type GenreProfile, type MelodyStyle } from '../genres';
import { yieldAndCheckAborted, type AgentContext } from '../types';
import { chordAtStep, chordPart, generateProgression, padPart } from './harmony';
import { generateMelody } from './melody';
import { generateBass } from './bass';
import { generateDrums } from './drums';

interface Recipe {
  label: string;
  scales: ScaleName[];
  progressions: ChordSpec[][];
  size: number;
  chords: { preset: string; rhythm: ChordRhythm };
  pad?: string;
  bass?: { preset: string; style: BassStyle };
  melody?: { preset: string; style: MelodyStyle; density: number };
  vinyl: number;
}

const H = (d: number): ChordSpec => ({ degree: d, scale: 'harmonicMinor' });
const d = (n: number): ChordSpec => ({ degree: n });

const RECIPES: Record<Exclude<DigStyle, 'break'>, Recipe> = {
  soul: {
    label: 'soul',
    scales: ['major', 'dorian'],
    progressions: [[d(0), d(5), d(1), d(4)], [d(3), d(2), d(1), d(0)], [d(0), d(3), d(0), d(3)]],
    size: 4,
    chords: { preset: 'epiano', rhythm: 'comp' },
    pad: 'strings',
    bass: { preset: 'upright', style: 'walking' },
    melody: { preset: 'flute', style: 'sparse', density: 0.4 },
    vinyl: 0.7,
  },
  jazz: {
    label: 'jazz',
    scales: ['major', 'dorian'],
    progressions: [[d(1), d(4), d(0), d(5)], [d(1), d(4), d(0), d(0)], [d(0), d(5), d(1), d(4)]],
    size: 4,
    chords: { preset: 'piano', rhythm: 'comp' },
    bass: { preset: 'upright', style: 'walking' },
    melody: { preset: 'marimba', style: 'hook', density: 0.45 },
    vinyl: 0.65,
  },
  gospel: {
    label: 'gospel',
    scales: ['major'],
    progressions: [[d(0), d(3), d(5), d(4)], [d(3), d(4), d(0), d(5)]],
    size: 4,
    chords: { preset: 'organ', rhythm: 'sustain' },
    pad: 'choir',
    bass: { preset: 'upright', style: 'walking' },
    melody: { preset: 'piano', style: 'hook', density: 0.4 },
    vinyl: 0.6,
  },
  orchestral: {
    label: 'orchestral',
    scales: ['harmonicMinor', 'minor'],
    progressions: [[d(0), d(5), d(3), H(4)], [d(0), d(6), d(5), H(4)], [d(0), d(5), H(4), H(4)]],
    size: 3,
    chords: { preset: 'strings', rhythm: 'sustain' },
    pad: 'choir',
    melody: { preset: 'brass', style: 'sparse', density: 0.35 },
    vinyl: 0.42,
  },
  dreamy: {
    label: 'rêveur',
    scales: ['lydian', 'major'],
    progressions: [[d(0), d(1), d(0), d(1)], [d(0), d(5), d(3), d(4)]],
    size: 4,
    chords: { preset: 'pad', rhythm: 'sustain' },
    melody: { preset: 'musicbox', style: 'arp', density: 0.6 },
    vinyl: 0.35,
  },
  choir: {
    label: 'chœurs',
    scales: ['minor', 'dorian'],
    progressions: [[d(0), d(5), d(2), d(6)], [d(0), d(3), d(0), d(3)]],
    size: 3,
    chords: { preset: 'choir', rhythm: 'sustain' },
    melody: { preset: 'choir', style: 'sparse', density: 0.35 },
    vinyl: 0.45,
  },
};

export interface DigOptions {
  style: DigStyle;
  /** project tempo */
  bpm: number;
  /** project key */
  key: KeySignature;
  /** semitones the record will be sped up when played (chipmunk soul) */
  shift?: number;
}

export interface DigResult {
  sampleId: string;
  name: string;
  style: DigStyle;
  /** tempo the record was pressed at */
  bpm: number;
  /** key the record was pressed in */
  key: KeySignature;
  /** semitones to play it up so it fits the project */
  shift: number;
  /** chords of the record, by record bar */
  chords: ChordInfo[];
  bars: number;
  /** slice starts in seconds */
  slices: number[];
  /** for breaks: what each slice sounds like */
  classes?: HitClass[];
  detected: { bpm: number; key: string };
}

function fakeGenre(base: GenreProfile, recipe: Recipe): GenreProfile {
  return {
    ...base,
    progressions: recipe.progressions.map((chords) => ({ chords, weight: 1 })),
    chordSize: [recipe.size, recipe.size],
  };
}

function recordProject(name: string, bpm: number, bars: number): Project {
  return {
    version: 1,
    id: 'record',
    name,
    bpm,
    swing: 54,
    key: { root: 0, scale: 'major' },
    tracks: [],
    patterns: [newPattern('Disque', bars * 16)],
    sections: [],
    master: { ...DEFAULT_MASTER, glue: 0.35, saturation: 0.25 },
    fx: { ...DEFAULT_FX, reverbSize: 1.4, reverbTone: 0.45 },
    chords: {},
    createdAt: 0,
    updatedAt: 0,
  };
}

/** Composes the record. Exposed for tests. */
export function composeRecord(opts: DigOptions, rng: Rng): { project: Project; key: KeySignature; bpm: number; chords: ChordInfo[]; bars: number } {
  const shift = opts.shift ?? 0;
  const bpm = Math.round((opts.bpm / Math.pow(2, shift / 12)) * 100) / 100;
  if (opts.style === 'break') {
    const bars = 4;
    const p = recordProject('Break', bpm, bars);
    p.swing = rng.int(55, 60);
    const kick = makeDrumTrack('kick', { sound: { decay: 1.2, drive: 0.35, punch: 0.7, seed: rng.int(1, 999) } });
    const snare = makeDrumTrack('snare', { sound: { decay: 1.1, drive: 0.3, tone: 0.55, seed: rng.int(1, 999) } });
    const hat = makeDrumTrack('hat', { sound: { tone: 0.5, decay: 1.2, seed: rng.int(1, 999) } });
    const open = makeDrumTrack('openhat', { sound: { tone: 0.5, seed: rng.int(1, 999) } });
    p.tracks = [kick, snare, hat, open];
    for (const t of p.tracks) t.mixer = { ...t.mixer, reverb: 0.12 };
    const drums = generateDrums(genreById('boombap'), p.tracks.map((t) => ({ id: t.id, role: t.role, type: t.drum!.type })), {
      bars, density: 0.3, rolls: 0, complexity: 0.6, variant: 'A', fill: true, takes: 4,
    }, rng);
    p.patterns[0].notes = drums.notes;
    return { project: p, key: opts.key, bpm, chords: [], bars };
  }
  const recipe = RECIPES[opts.style];
  const scale = rng.pick(recipe.scales);
  const minorish = ['minor', 'dorian', 'harmonicMinor', 'phrygian'].includes(scale);
  // relative major / minor of the project key keeps the same notes
  const projMinor = ['minor', 'dorian', 'harmonicMinor', 'phrygian', 'melodicMinor', 'minorPentatonic', 'blues'].includes(opts.key.scale);
  let root = opts.key.root;
  if (projMinor && !minorish) root = mod(root + 3, 12);
  if (!projMinor && minorish) root = mod(root - 3, 12);
  const key: KeySignature = { root: mod(root - shift, 12), scale };
  const bars = 8;
  const p = recordProject(`Disque ${recipe.label}`, bpm, bars);
  p.key = key;
  const genre = fakeGenre(genreById('lofi'), recipe);
  const four = generateProgression(genre, key, { bars: 4, complexity: 0.3 }, rng);
  const chords: ChordInfo[] = [...four, ...four.map((c) => ({ ...c, bar: c.bar + 4 }))];
  const chordsTrack = makeSynthTrack('chords', recipe.chords.preset);
  chordsTrack.mixer = { ...chordsTrack.mixer, reverb: 0.22 };
  p.tracks.push(chordsTrack);
  p.patterns[0].notes[chordsTrack.id] = chordPart(chords, { rhythm: recipe.chords.rhythm, low: 52, high: 76, bars }, rng);
  if (recipe.pad) {
    const pad = makeSynthTrack('pad', recipe.pad);
    pad.mixer = { ...pad.mixer, volume: -6, reverb: 0.3 };
    p.tracks.push(pad);
    p.patterns[0].notes[pad.id] = padPart(chords, 60, 79);
  }
  if (recipe.bass) {
    const bass = makeBassTrack(recipe.bass.preset);
    bass.mixer = { ...bass.mixer, volume: -3 };
    p.tracks.push(bass);
    p.patterns[0].notes[bass.id] = generateBass(key, chords, [], {
      bars, style: recipe.bass.style, glide: 0.05, octaveJumps: 0.1, low: 33, high: 50, complexity: 0.4, density: 0,
    }, rng).notes;
  }
  if (recipe.melody) {
    const mel = makeSynthTrack('melody', recipe.melody.preset);
    mel.mixer = { ...mel.mixer, volume: -2, reverb: 0.25, delay: 0.08 };
    p.tracks.push(mel);
    p.patterns[0].notes[mel.id] = generateMelody(key, chords, {
      bars, style: recipe.melody.style, density: recipe.melody.density, low: 62, high: 86, triplets: 0.05, complexity: 0.5, drafts: 6,
    }, rng).notes;
  }
  return { project: p, key, bpm, chords, bars };
}

export async function digRecord(opts: DigOptions, rng: Rng, ctx: AgentContext): Promise<DigResult> {
  if (!ctx.render) throw new Error('Le digger a besoin du moteur audio pour presser un disque.');
  const style = opts.style;
  const comp = composeRecord(opts, rng);
  await yieldAndCheckAborted(ctx.signal);
  ctx.log('digger', 'info', `Je presse un disque ${style === 'break' ? 'de batterie (break)' : RECIPES[style].label} à ${comp.bpm} BPM${style === 'break' ? '' : `, en ${keyLabel(comp.key)}`}…`);
  // inf21 : warm essential — seules les prises réellement jouées du
  // disque sont pré-rendues (avant : pool round-robin complet des
  // instruments du disque, variantes jamais entendues payées à
  // chaque création avec sample). Audio identique (voir render.ts).
  const raw = await ctx.render(comp.project, { mode: 'pattern', loops: 1, tail: style === 'break' ? 0.6 : 1.6, warm: 'essential' });
  await yieldAndCheckAborted(ctx.signal);
  const aged = normalizeAudio(vinylize(raw, { amount: style === 'break' ? 0.6 : RECIPES[style].vinyl, seed: rng.int(1, 9999) }), 0.94);
  const tempo = estimateBpm(aged, 60, 180);
  const key = style === 'break' ? null : detectKey(aged);
  const stepSec = stepSeconds(comp.bpm);
  let slices: number[];
  let classes: HitClass[] | undefined;
  if (style === 'break') {
    slices = detectOnsets(aged, { sensitivity: 0.55, minGap: stepSec * 0.8 }).slice(0, 24);
    if (slices.length === 0 || slices[0] > 0.05) slices.unshift(0);
    const dur = aged.channels[0].length / aged.sampleRate;
    classes = slices.map((s, i) => classifyHit(sliceAudio(aged, s, Math.min(s + 0.12, i + 1 < slices.length ? slices[i + 1] : dur))));
  } else {
    slices = [];
    for (let s = 0; s < comp.bars * 16; s += 8) slices.push(s * stepSec);
  }
  const keyName = style === 'break' ? '' : ` ${NOTE_NAMES[comp.key.root]}${['minor', 'dorian', 'harmonicMinor', 'phrygian'].includes(comp.key.scale) ? 'm' : ''}`;
  const name = `Disque ${style === 'break' ? 'break' : RECIPES[style].label}${keyName} ${Math.round(comp.bpm)} BPM`;
  const meta = ctx.samples.add(aged, { name, source: 'digger', bpm: comp.bpm, key: style === 'break' ? undefined : keyLabel(comp.key) });
  const heard = key ? `, tonalité entendue ${key.name}` : '';
  ctx.log('digger', 'info', `Analyse du disque : tempo entendu ${tempo.bpm} BPM${heard}, ${slices.length} chops.`,
    classes ? `Frappes reconnues : ${(['kick', 'snare', 'hat', 'other'] as const).map((c) => `${classes!.filter((x) => x === c).length} ${c}`).join(', ')}` : undefined);
  return {
    sampleId: meta.id,
    name,
    style,
    bpm: comp.bpm,
    key: comp.key,
    shift: opts.shift ?? 0,
    chords: comp.chords,
    bars: comp.bars,
    slices,
    classes,
    detected: { bpm: tempo.bpm, key: key?.name ?? '' },
  };
}

export type FlipMode = 'loop' | 'chops' | 'stabs';

export interface FlipResult {
  notes: Note[];
  chords: ChordInfo[];
  mode: FlipMode;
  report: string;
}

const CHOP_RHYTHMS: Array<Array<[number, number, 0 | 1]>> = [
  [[0, 6, 0], [6, 2, 0], [8, 8, 1]],
  [[0, 3, 0], [3, 3, 0], [6, 4, 1], [10, 6, 0]],
  [[0, 8, 0], [8, 4, 1], [12, 4, 1]],
  [[0, 4, 0], [4, 2, 0], [6, 6, 1], [12, 4, 0]],
  [[0, 10, 0], [10, 6, 1]],
];

function transposeChord(c: ChordInfo, shift: number, bar: number, bars: number): ChordInfo {
  const tones = c.tones.map((t) => mod(t + shift, 12));
  return { tones, name: chordName(tones), bar, bars };
}

/** Re-sequences the chops of a melodic record into a new pattern (pitch 60 + slice). */
export function flipRecord(dig: DigResult, bars: number, rng: Rng, mode?: FlipMode): FlipResult {
  const m: FlipMode = mode ?? rng.weighted([['loop', 0.35], ['chops', 0.5], ['stabs', 0.15]] as const);
  const notes: Note[] = [];
  const chords: ChordInfo[] = [];
  const recordBars = dig.bars;
  let order: number[];
  if (m === 'loop') {
    const start = rng.chance(0.5) ? 0 : Math.max(0, recordBars - bars);
    order = Array.from({ length: bars }, (_, i) => (start + i) % recordBars);
  } else {
    const pool = rng.shuffle(Array.from({ length: recordBars }, (_, i) => i));
    order = Array.from({ length: bars }, (_, i) => pool[i % pool.length]);
  }
  const rhythm = rng.pick(CHOP_RHYTHMS);
  order.forEach((r, b) => {
    const o = b * 16;
    const a = r * 2;
    if (m === 'loop') {
      notes.push({ step: o, len: 8, pitch: 60 + a, vel: 0.9 }, { step: o + 8, len: 8, pitch: 60 + a + 1, vel: 0.85 });
    } else if (m === 'chops') {
      for (const [at, len, half] of rhythm) notes.push({ step: o + at, len, pitch: 60 + a + half, vel: at === 0 ? 0.92 : 0.8 });
    } else {
      for (const at of [0, 3, 6, 10, 13]) notes.push({ step: o + at, len: 1.6, pitch: 60 + a, vel: at === 0 ? 0.95 : 0.78 });
    }
    const chord = chordAtStep(dig.chords, r * 16);
    if (chord) chords.push(transposeChord(chord, dig.shift, b, 1));
  });
  const labels: Record<FlipMode, string> = { loop: 'boucle', chops: 'chops réarrangés', stabs: 'stabs rythmiques' };
  return {
    notes,
    chords,
    mode: m,
    report: `Flip en ${labels[m]} : mesures du disque ${order.map((x) => x + 1).join('-')} → ${chords.map((c) => c.name).join(' · ')}`,
  };
}

/** Re-sequences a chopped break: kicks on kicks, snares on snares... */
export function flipBreak(dig: DigResult, bars: number, genre: GenreProfile, rng: Rng): { notes: Note[]; report: string } {
  const classes = dig.classes ?? [];
  const byClass = (c: HitClass) => classes.map((x, i) => (x === c ? i : -1)).filter((i) => i >= 0);
  const kicks = byClass('kick');
  const snares = byClass('snare');
  const hats = byClass('hat');
  const others = byClass('other');
  const refs = [
    { id: 'k', role: 'kick' as const, type: 'kick' as const },
    { id: 's', role: 'snare' as const, type: 'snare' as const },
    { id: 'h', role: 'hat' as const, type: 'hat' as const },
  ];
  const drums = generateDrums(genre.drums.some((x) => x.role === 'kick') ? genre : genreById('boombap'), refs, {
    bars, density: 0, rolls: 0.3, complexity: 0.5, variant: 'A', fill: true, takes: 4,
  }, rng);
  const notes: Note[] = [];
  const pick = (list: number[], fallback: number[]) => (list.length ? rng.pick(list) : fallback.length ? rng.pick(fallback) : 0);
  const kickSlice = pick(kicks, others);
  const snareSlice = pick(snares, others);
  for (const n of drums.notes.k ?? []) notes.push({ ...n, pitch: 60 + (rng.chance(0.8) ? kickSlice : pick(kicks, others)) });
  for (const n of drums.notes.s ?? []) notes.push({ ...n, pitch: 60 + (n.vel > 0.5 ? snareSlice : pick(snares, others)) });
  for (const n of drums.notes.h ?? []) notes.push({ ...n, pitch: 60 + pick(hats, others) });
  notes.sort((a, b) => a.step - b.step);
  return {
    notes: notes.filter((n) => n.pitch - 60 < Math.max(1, dig.slices.length)),
    report: `Break re-séquencé : ${kicks.length} kicks, ${snares.length} snares, ${hats.length} hats repérés dans le disque`,
  };
}
