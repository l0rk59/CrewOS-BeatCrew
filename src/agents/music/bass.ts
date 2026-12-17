// The bassist: 808s that follow the kick and slide, drill 808 lines, walking
// bass, house off-beats, dembow, afro tresillo, amapiano log drums, reese.

import type { ChordInfo, KeySignature, Note } from '../../core/types';
import { Rng } from '../../core/random';
import { mod, scaleRange } from '../../core/theory';
import type { BassStyle } from '../genres';
import { chordAtStep, chordScale } from './harmony';

export interface BassParams {
  bars: number;
  style: BassStyle;
  /** chance of sliding into a new pitch */
  glide: number;
  octaveJumps: number;
  low: number;
  high: number;
  complexity: number;
  density: number;
  /** verse: fewer notes, more room for the voice */
  light?: boolean;
  /** the second half of the part moves more (octaves, pick-ups) */
  variation?: boolean;
  /** the last bar leads into the next part (an 808 slide, an approach note) */
  turnaround?: boolean;
  /** a breathing part (bridge, break): one long root per chord */
  sustain?: boolean;
}

export interface BassResult {
  notes: Note[];
  report: string;
}

/** The pitch of a pitch class inside the register, closest to its lower middle. */
function rootIn(pc: number, low: number, high: number): number {
  const mid = Math.round((low + high) / 2) - 3;
  let best = -1;
  for (let p = low; p <= high; p++) {
    if (mod(p, 12) === pc && (best < 0 || Math.abs(p - mid) < Math.abs(best - mid))) best = p;
  }
  if (best >= 0) return best;
  for (let p = low; p <= high + 12; p++) if (mod(p, 12) === pc) return p;
  return low;
}

/** Makes each note last until the next one, then adds slides. */
function legato(notes: Note[], total: number, maxLen: number, glide: number, rng: Rng): number {
  notes.sort((a, b) => a.step - b.step);
  let slides = 0;
  for (let i = 0; i < notes.length; i++) {
    const next = i + 1 < notes.length ? notes[i + 1].step : total;
    notes[i].len = Math.max(0.5, Math.min(maxLen, next - notes[i].step - 0.05));
    if (i > 0 && notes[i].pitch !== notes[i - 1].pitch && rng.chance(glide)) {
      notes[i].slide = true;
      notes[i - 1].len = notes[i].step - notes[i - 1].step;
      slides++;
    }
  }
  return slides;
}

function pickPitch(root: number, chord: ChordInfo, key: KeySignature, p: BassParams, rng: Rng, first: boolean): number {
  if (first) return root;
  const fifth = root + 7 <= p.high + 5 ? root + 7 : root - 5;
  const scale = scaleRange(key, p.low, p.high + 12);
  const third = scale.find((x) => x > root && mod(x, 12) === chord.tones[1]) ?? root;
  const seventh = scale.find((x) => x > root && mod(x - root, 12) >= 10) ?? root;
  // Corps 60-120 Hz (v4, trap mesuré 9,8 % contre ~28 % en
  // référence) : la fondamentale 808 vit à 41-58 Hz et son
  // harmonique 2 à 82-117 Hz — remonter le registre sortirait les
  // deux du corps. La quinte, elle, pose sa fondamentale à
  // 62-87 Hz, plein dans le corps : un peu plus de quintes hors
  // temps forts (0,12→0,17), la fondamentale des temps forts et
  // le sub restent intacts.
  return rng.weighted([
    [root, 0.5],
    [root + 12, p.octaveJumps],
    [fifth, 0.17],
    [third, 0.07],
    [seventh, 0.05],
  ]);
}

const DRILL_RHYTHMS = ['x..x..x...x..x..', 'x.....x..x..x...', 'x..x....x..x..x.', 'x.......x.x..x..'];
const AFRO_RHYTHMS = ['x..x..x...x.x...', 'x..x...x..x..x..', 'x.....x.x..x....'];
const LOG_RHYTHMS = ['x..x..x.x..x..x.', 'x.x..x..x.x..x..', '...x..x.x....x..', 'x..x...xx..x..x.'];
const GARAGE_RHYTHMS = ['x..x..x...x..x..', 'x.....x..x...x..', 'x..x......x.x...'];

function fromRhythm(pattern: string, bars: number): number[] {
  const out: number[] = [];
  for (let b = 0; b < bars; b++) for (let i = 0; i < 16; i++) if (pattern[i] === 'x') out.push(b * 16 + i);
  return out;
}

export function generateBass(key: KeySignature, chords: ChordInfo[], kick: Note[], p: BassParams, rng: Rng): BassResult {
  const total = p.bars * 16;
  const notes: Note[] = [];
  // the bass of a slash chord (a line walking down under a held chord) is its note
  const root = (step: number) => {
    const c = chordAtStep(chords, step);
    return rootIn(c.bass ?? c.tones[0], p.low, p.high);
  };
  let slides = 0;

  if (p.sustain) {
    for (const c of chords) {
      const step = c.bar * 16;
      if (step >= total) continue;
      notes.push({ step, len: Math.max(1, Math.min(c.bars * 16, total - step) - 0.1), pitch: root(step), vel: 0.85 });
    }
    return { notes, report: `${notes.length} notes tenues (partie qui respire)` };
  }
  switch (p.style) {
    case '808': {
      const kicks = [...new Set(kick.map((k) => Math.round(k.step)))].filter((s) => s < total).sort((a, b) => a - b);
      const steps = new Set<number>();
      for (let b = 0; b < p.bars; b++) steps.add(b * 16);
      for (const k of kicks) if (rng.chance(0.82 + p.density * 0.1)) steps.add(k);
      // pick-ups before a chord change
      for (const c of chords) {
        const change = c.bar * 16;
        if (change > 0 && rng.chance(0.25 + p.complexity * 0.3)) steps.add(change - rng.pick([1, 2]));
      }
      for (const s of [...steps].sort((a, b) => a - b)) {
        const chord = chordAtStep(chords, s);
        const r = root(s);
        const first = s % 16 === 0 || !notes.length || chordAtStep(chords, notes[notes.length - 1].step) !== chord;
        notes.push({ step: s, len: 1, pitch: pickPitch(r, chord, key, p, rng, first), vel: s % 16 === 0 ? 1 : 0.9 });
      }
      slides = legato(notes, total, 16, p.glide, rng);
      break;
    }
    case 'drill808': {
      const steps = fromRhythm(rng.pick(DRILL_RHYTHMS), p.bars);
      const scale = scaleRange(key, p.low, p.high + 12);
      let last = root(0);
      for (const s of steps) {
        const r = root(s);
        let pitch: number;
        if (s % 16 === 0) pitch = r;
        else if (s % 4 === 0) {
          // on a beat: a note of the chord (root, fifth or octave), so the strings do not rub
          const chord = chordAtStep(chords, s);
          const tones = scale.filter((x) => chord.tones.includes(mod(x, 12)));
          pitch = tones.length ? tones.reduce((bb, x) => (Math.abs(x - last) < Math.abs(bb - last) ? x : bb), tones[0]) : r;
        } else {
          const idx = scale.indexOf(last);
          const move = rng.weighted([[0, 0.25], [1, 0.3], [-1, 0.25], [2, 0.1], [4, 0.1]] as const);
          pitch = scale[Math.max(0, Math.min(scale.length - 1, (idx < 0 ? scale.indexOf(r) : idx) + move))] ?? r;
          if (rng.chance(p.octaveJumps)) pitch = r + 12;
        }
        notes.push({ step: s, len: 1, pitch, vel: 0.95 });
        last = pitch;
      }
      slides = legato(notes, total, 12, p.glide, rng);
      break;
    }
    case 'walking': {
      for (let b = 0; b < p.bars; b++) {
        const o = b * 16;
        const chord = chordAtStep(chords, o);
        const r = root(o);
        const next = root(o + 16 < total ? o + 16 : 0);
        const fifth = r + 7 > p.high + 4 ? r - 5 : r + 7;
        notes.push({ step: o, len: 5.5, pitch: r, vel: 0.95 });
        if (rng.chance(0.7)) notes.push({ step: o + rng.pick([6, 7]), len: 2.5, pitch: rng.chance(0.5) ? fifth : r + 12 > p.high + 6 ? r : r + 12, vel: 0.75 });
        notes.push({ step: o + 10, len: 3.5, pitch: rng.chance(0.6) ? r : rootIn(chord.tones[1] ?? chord.tones[0], p.low, p.high + 6), vel: 0.85 });
        // approach the next chord by a half step
        notes.push({ step: o + 14, len: 1.8, pitch: next + (rng.chance(0.5) ? -1 : 1), vel: 0.7 });
      }
      break;
    }
    case 'offbeat': {
      for (let b = 0; b < p.bars; b++) {
        for (const s of [2, 6, 10, 14]) {
          const step = b * 16 + s;
          const r = root(step);
          const up = rng.chance(p.octaveJumps) && s !== 2;
          notes.push({ step, len: 1.6, pitch: up ? r + 12 : r, vel: s === 2 ? 0.95 : 0.85 });
        }
        if (rng.chance(p.complexity * 0.5)) notes.push({ step: b * 16 + 13, len: 0.8, pitch: root(b * 16 + 13) + 12, vel: 0.7 });
      }
      break;
    }
    case 'dembow': {
      for (let b = 0; b < p.bars; b++) {
        for (const s of [0, 4, 8, 12]) {
          const step = b * 16 + s;
          const r = root(step);
          notes.push({ step, len: 3.2, pitch: s === 8 && rng.chance(0.3) ? r + 7 : r, vel: 0.95 });
        }
        if (rng.chance(0.4)) notes.push({ step: b * 16 + 14, len: 1.5, pitch: root(b * 16 + 14) + 12, vel: 0.8 });
      }
      notes.sort((a, b) => a.step - b.step);
      break;
    }
    case 'afro':
    case 'garage': {
      const steps = fromRhythm(rng.pick(p.style === 'afro' ? AFRO_RHYTHMS : GARAGE_RHYTHMS), p.bars);
      for (const s of steps) {
        const r = root(s);
        const pitch = s % 16 === 0 ? r : rng.weighted([[r, 0.5], [r + 7, 0.2], [r + 12, p.octaveJumps], [r - 2, 0.05]] as const);
        notes.push({ step: s, len: 1.8, pitch, vel: s % 4 === 0 ? 0.95 : 0.82 });
      }
      slides = legato(notes, total, 3, p.glide * 0.5, rng);
      break;
    }
    case 'log': {
      const steps = fromRhythm(rng.pick(LOG_RHYTHMS), p.bars);
      for (const s of steps) {
        const r = root(s);
        const chord = chordAtStep(chords, s);
        const third = chord.tones[1] !== undefined ? r + mod(chord.tones[1] - chord.tones[0], 12) : r + 7;
        const pitch = rng.weighted([[r, 0.45], [r + 12, p.octaveJumps], [r + 7, 0.15], [third, 0.08]] as const);
        notes.push({ step: s, len: 1.5, pitch, vel: 0.9 });
      }
      slides = legato(notes, total, 2.5, p.glide, rng);
      break;
    }
    case 'reese': {
      // v7 : ré-articulation par mesure avec mouvement (quinte/octave
      // en glissé) — avant, une note tenue par accord (0,75 attaque/
      // mesure mesurée en liquid, lock 1,0 : basse immobile sur le kick).
      for (const c of chords) {
        const step = c.bar * 16;
        const r = root(step);
        for (let b = 0; b < c.bars; b++) {
          const at = step + b * 16;
          const move = b === 0 ? r
            : rng.chance(0.45) ? r + 7 : rng.chance(0.5) ? r + 12 : r;
          notes.push({
            step: at, len: 15.9, pitch: move,
            vel: b === 0 ? 0.9 : 0.84, ...(b > 0 && move !== r ? { slide: true } : {}),
          });
          if (rng.chance(p.complexity * 0.5)) {
            notes.push({ step: at + 10, len: 5.9, pitch: rng.chance(0.5) ? r + 12 : r + 7, vel: 0.8, slide: true });
          }
        }
      }
      notes.sort((a, b) => a.step - b.step);
      slides = legato(notes, total, 32, p.glide, rng);
      break;
    }
  }
  let kept = notes.filter((n) => n.step < total).map((n) => ({ ...n, len: Math.min(n.len, total - n.step) }));
  // on a beat (or held long) the bass plays a note of the chord; in between, a note of the chord's scale
  for (const n of kept) {
    const chord = chordAtStep(chords, n.step);
    const pc = mod(n.pitch, 12);
    const onBeat = Math.abs(n.step - Math.round(n.step)) < 0.01 && Math.round(n.step) % 4 === 0;
    const overBeat = n.len >= 1 && Math.floor((n.step + n.len - 0.05) / 4) > Math.floor(n.step / 4);
    const pool = onBeat || overBeat || n.len >= 4 ? chord.tones : chordScale(key, chord);
    if (pool.includes(pc)) continue;
    let best = n.pitch;
    let dist = Infinity;
    for (let q = n.pitch - 6; q <= n.pitch + 6; q++) {
      if (!pool.includes(mod(q, 12))) continue;
      const d = Math.abs(q - n.pitch) + (mod(q, 12) === chord.tones[0] ? -0.5 : 0);
      if (d < dist) {
        dist = d;
        best = q;
      }
    }
    n.pitch = best;
  }
  if (p.light) {
    // keep the downbeats and the notes with the kick, drop some of the rest
    kept = kept.filter((n) => n.step % 16 === 0 || n.slide || rng.chance(0.7));
  }
  if (p.variation && p.bars >= 4) {
    // second half: a few notes jump an octave, as players do when the loop comes round again
    const half = (p.bars / 2) * 16;
    for (const n of kept) {
      if (n.step >= half && n.step % 16 !== 0 && n.pitch + 12 <= p.high + 12 && rng.chance(0.18 + p.octaveJumps * 0.3)) n.pitch += 12;
    }
  }
  if (p.turnaround && p.bars >= 2) {
    const lastBar = (p.bars - 1) * 16;
    const firstChord = chordAtStep(chords, 0);
  const firstRoot = rootIn(firstChord.bass ?? firstChord.tones[0], p.low, p.high);
    const glide = p.style === '808' || p.style === 'drill808' || p.style === 'log';
    const at = lastBar + (glide ? 12 : 14);
    kept = kept.filter((n) => n.step < at);
    const prev = kept[kept.length - 1];
    if (prev && prev.step + prev.len > at) prev.len = Math.max(0.5, at - prev.step);
    if (glide) {
      // the 808 climbs an octave and slides back down into the next part
      kept.push({ step: at, len: 2, pitch: (prev?.pitch ?? firstRoot) + 12 > p.high + 12 ? prev?.pitch ?? firstRoot : (prev?.pitch ?? firstRoot) + 12, vel: 0.92, slide: true });
      kept.push({ step: at + 2, len: 1.9, pitch: firstRoot, vel: 0.88, slide: true });
    } else {
      // a chromatic approach note into the root
      kept.push({ step: at, len: 1.8, pitch: firstRoot + (rng.chance(0.5) ? -1 : 1), vel: 0.8 });
    }
    slides += glide ? 2 : 0;
  }
  kept.sort((a, b) => a.step - b.step);
  // trou avant le kick (808/log) : la note se relâche ~1/3 de pas avant
  // le prochain coup de kick au lieu de le recouvrir — le kick respire,
  // le sub ne tient pas toute la mesure (anti-cartoon, sub 70 % → cible)
  if (p.style === '808' || p.style === 'drill808' || p.style === 'log') {
    const kickSteps = [...new Set(kick.map((k) => Math.round(k.step)))].sort((a, b) => a - b);
    for (let i = 0; i < kept.length; i++) {
      const n = kept[i];
      const nextKick = kickSteps.find((k) => k > n.step + 0.5 && k < n.step + n.len + 0.35);
      const slidesInto = kept[i + 1]?.slide && Math.abs((kept[i + 1]?.step ?? -99) - (nextKick ?? -98)) < 0.01;
      if (nextKick !== undefined && !slidesInto) {
        n.len = Math.max(0.5, Math.round((nextKick - n.step - 0.35) * 100) / 100);
      }
    }
  }
  return { notes: kept, report: `${kept.length} notes de basse (${p.style})${slides ? `, ${slides} glissé${slides > 1 ? 's' : ''}` : ''}` };
}
