// The critic: measures a candidate part and scores it against what the
// style expects. Agents generate several candidates and keep the best.

import type { ChordInfo, KeySignature, Note, Pattern, Project, Track, TrackRole } from '../../core/types';
import { mod, scalePitchClasses } from '../../core/theory';
import { chordAtStep, chordScale, fitOf, isAvoid } from './harmony';
import { analyzePocket, type PocketOptions, type PocketReport } from './groove';

/** Metrical weight of a sixteenth inside a bar (5 = downbeat, 1 = weak 16th). */
export function metricWeight(step: number): number {
  const s = mod(Math.round(step), 16);
  if (s === 0) return 5;
  if (s === 8) return 4;
  if (s % 4 === 0) return 3;
  if (s % 2 === 0) return 2;
  return 1;
}

/** 0 = everything on the beat, 1 = everything on weak sixteenths. */
export function syncopation(notes: Note[]): number {
  if (notes.length === 0) return 0;
  let s = 0;
  for (const n of notes) s += (5 - metricWeight(n.step)) / 4;
  return s / notes.length;
}

export function perBar(notes: Note[], length: number): number {
  return notes.length / Math.max(1, length / 16);
}

/** Share of sixteenths that differ between bar 1 and the other bars. */
export function barVariation(notes: Note[], length: number): number {
  const bars = Math.max(1, Math.floor(length / 16));
  if (bars < 2) return 0;
  const grid = (b: number) => {
    const g = new Array(16).fill(0);
    for (const n of notes) if (Math.floor(n.step / 16) === b) g[mod(Math.round(n.step), 16)] = 1;
    return g;
  };
  const first = grid(0);
  let diff = 0;
  for (let b = 1; b < bars; b++) {
    const g = grid(b);
    for (let i = 0; i < 16; i++) if (g[i] !== first[i]) diff++;
  }
  return diff / (16 * (bars - 1));
}

export interface DrumScore {
  score: number;
  notes: string[];
}

export interface DrumReference {
  kickDensity: number;
  kickSync: number;
  hatDensity: number;
  snareDensity: number;
}

export function scoreDrums(
  parts: { kick?: Note[]; snare?: Note[]; hat?: Note[] },
  length: number,
  ref: DrumReference,
): DrumScore {
  const notes: string[] = [];
  let penalty = 0;
  if (parts.kick) {
    const d = perBar(parts.kick, length);
    const s = syncopation(parts.kick);
    const dd = Math.abs(d - ref.kickDensity) / Math.max(1, ref.kickDensity);
    const ds = Math.abs(s - ref.kickSync);
    penalty += dd * 0.8 + ds * 0.8;
    const v = barVariation(parts.kick, length);
    // a groove should move a little between bars, not be random
    if (v < 0.02) penalty += 0.12;
    else if (v > 0.3) penalty += (v - 0.3) * 1.5;
    notes.push(`kick ${d.toFixed(1)}/mesure, syncope ${s.toFixed(2)}, variation ${v.toFixed(2)}`);
  }
  if (parts.snare && parts.kick) {
    const ks = new Set(parts.kick.map((n) => Math.round(n.step)));
    const clash = parts.snare.filter((n) => n.vel > 0.6 && ks.has(Math.round(n.step))).length;
    penalty += clash * 0.15;
  }
  if (parts.hat) {
    const d = perBar(parts.hat, length);
    penalty += (Math.abs(d - ref.hatDensity) / Math.max(4, ref.hatDensity)) * 0.5;
    notes.push(`hats ${d.toFixed(1)}/mesure`);
  }
  if (parts.snare) {
    const d = perBar(parts.snare, length);
    penalty += (Math.abs(d - ref.snareDensity) / Math.max(1, ref.snareDensity)) * 0.3;
  }
  return { score: Math.max(0, 1 - penalty), notes };
}

export interface MelodyScore {
  score: number;
  /** share of strong-beat notes that are chord tones */
  chordTones: number;
  /** notes that rub against the chord (avoid notes held on a beat, notes foreign to the chord's scale) */
  clashes: number;
  /** share of moves by step */
  stepwise: number;
  span: number;
  perBar: number;
  /** how much the bars reuse the rhythm of earlier bars (0..1) */
  repetition: number;
  /** share of big leaps followed by a step back */
  leapRecovery: number;
  /** ends on a stable note of the key */
  ending: boolean;
}

function chordAt(chords: ChordInfo[], step: number): ChordInfo | undefined {
  return chords.length ? chordAtStep(chords, step) : undefined;
}

function onsetSet(notes: Note[], bar: number): Set<number> {
  const out = new Set<number>();
  for (const n of notes) if (Math.floor(n.step / 16) === bar) out.add(Math.round((n.step - bar * 16) * 3));
  return out;
}

function jaccard(a: Set<number>, b: Set<number>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** How much each bar reuses the rhythm of an earlier bar of the melody. */
export function rhythmRepetition(notes: Note[], length: number): number {
  const bars = Math.max(1, Math.floor(length / 16));
  if (bars < 2) return 0.5;
  const sets = Array.from({ length: bars }, (_, b) => onsetSet(notes, b));
  let sum = 0;
  let n = 0;
  for (let b = 1; b < bars; b++) {
    if (sets[b].size === 0) continue;
    let best = 0;
    for (let a = 0; a < b; a++) best = Math.max(best, jaccard(sets[a], sets[b]));
    sum += best;
    n++;
  }
  return n ? sum / n : 0.5;
}

export function scoreMelody(
  notes: Note[],
  chords: ChordInfo[],
  key: KeySignature,
  length: number,
  targetPerBar: number,
): MelodyScore {
  const empty = { score: 0, chordTones: 0, clashes: 0, stepwise: 0, span: 0, perBar: notes.length, repetition: 0, leapRecovery: 0, ending: false };
  if (notes.length < 2) return empty;
  const sorted = [...notes].sort((a, b) => a.step - b.step);
  let strong = 0;
  let strongHits = 0;
  let clashes = 0;
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const pc = mod(n.pitch, 12);
    const c = chordAt(chords, n.step);
    if (!c) continue;
    const isStrong = metricWeight(n.step) >= 3 || n.len >= 3;
    // a strong note fits when it is the chord's, a colour of it, or a rub that resolves
    const fit = fitOf(key, chords, sorted, i);
    if (isStrong) {
      strong++;
      if (fit !== 'clash') strongHits++;
    }
    if (!chordScale(key, c).includes(pc) && fit !== 'lean' && fit !== 'chord') clashes++;
    else if ((metricWeight(n.step) >= 2 || n.len >= 2 || Math.floor((n.step + n.len - 0.05) / 4) > Math.floor(n.step / 4)) && isAvoid(pc, c) && fit !== 'lean') clashes++;
  }
  const chordTones = strong ? strongHits / strong : 1;
  let steps = 0;
  let bigLeaps = 0;
  let leaps5 = 0;
  let recovered = 0;
  let run = 0;
  let longRuns = 0;
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i].pitch - sorted[i - 1].pitch;
    const a = Math.abs(d);
    if (a <= 2) steps++;
    if (a > 9) bigLeaps++;
    if (a >= 5 && i + 1 < sorted.length) {
      leaps5++;
      const next = sorted[i + 1].pitch - sorted[i].pitch;
      if (Math.sign(next) !== Math.sign(d) && Math.abs(next) <= 4) recovered++;
    }
    if (a === 0) {
      run++;
      if (run >= 3) longRuns++;
    } else run = 0;
  }
  const stepwise = steps / (sorted.length - 1);
  const leapRecovery = leaps5 ? recovered / leaps5 : 1;
  const pitches = sorted.map((n) => n.pitch);
  const span = Math.max(...pitches) - Math.min(...pitches);
  const pb = perBar(sorted, length);
  const repetition = rhythmRepetition(sorted, length);
  const last = sorted[sorted.length - 1];
  const lastChord = chordAt(chords, last.step);
  const lastPc = mod(last.pitch, 12);
  const third = mod(key.root + (scalePitchClasses(key).includes(mod(key.root + 3, 12)) ? 3 : 4), 12);
  const ending = !!lastChord && lastChord.tones.includes(lastPc) && [key.root, third, mod(key.root + 7, 12)].includes(lastPc);

  let score = 0;
  score += Math.min(1, chordTones / 0.85) * 0.28;
  score += (stepwise >= 0.4 && stepwise <= 0.85 ? 1 : 0.55) * 0.12;
  score += leapRecovery * 0.06;
  score += (span >= 5 && span <= 16 ? 1 : span < 5 ? 0.45 : 0.6) * 0.1;
  score += Math.max(0, 1 - Math.abs(pb - targetPerBar) / Math.max(2, targetPerBar)) * 0.14;
  score += Math.max(0, 1 - Math.abs(repetition - 0.65) / 0.65) * 0.14;
  score += (ending ? 1 : lastChord && lastChord.tones.includes(lastPc) ? 0.6 : 0) * 0.08;
  score += 0.08;
  score -= clashes * 0.05 + bigLeaps * 0.05 + longRuns * 0.04;
  return { score: Math.max(0, Math.min(1, score)), chordTones, clashes, stepwise, span, perBar: pb, repetition, leapRecovery, ending };
}

// ------------------------------------------------------------------ listening session

export interface PartReview {
  patternId: string;
  name: string;
  bars: number;
  /** strong-beat notes of melody, counter and bass that belong to the chord, 0..1 */
  harmony: number;
  /** harsh intervals between two parts on a beat (a semitone, outside the chord) */
  clashes: number;
  /** bass notes landing with a kick, 0..1 (null without kick or bass) */
  lock: number | null;
  /** share of bars that differ from the bar before */
  variation: number;
  /** notes per bar, every track */
  density: number;
  /** share of drum hits played off the grid (informatif, plus récompensé tel quel) */
  human: number;
  /** pocket systématique borné mesuré après retrait du swing (vague 3) */
  pocket: PocketReport;
  /** drum hits in the part */
  drumHits: number;
}

const PITCHED: TrackRole[] = ['melody', 'counter', 'bass', 'chords', 'pad', 'arp'];

function isGridFraction(x: number): boolean {
  const f = x - Math.floor(x);
  return [0, 0.25, 0.333, 0.5, 0.667, 0.75, 1].some((g) => Math.abs(f - g) < 0.006);
}

export function reviewPattern(project: Project, pattern: Pattern, opts: PocketOptions = {}): PartReview {
  const chords = project.chords[pattern.id] ?? project.chords[project.patterns[0]?.id ?? ''] ?? [];
  return reviewNotes(project.tracks, chords, pattern, project.key, {
    swing: project.swing, swingUnit: project.swingUnit,
    cycleSteps: pattern.cycle?.cycleSteps, ...opts,
  });
}

/** The same review for a pattern that is not in a project yet (while composing). */
export function reviewNotes(tracks: Track[], chords: ChordInfo[], pattern: Pattern, key?: KeySignature, pocketOpts: PocketOptions = {}): PartReview {
  const project = { tracks };
  const bars = Math.max(1, Math.round(pattern.length / 16));
  const byRole = (roles: TrackRole[]) => project.tracks.filter((t) => roles.includes(t.role));
  let strong = 0;
  let fits = 0;
  // the expressive rubs of the melodies (appoggiaturas that resolve) are not mistakes
  const leans = new Set<string>();
  if (chords.length) {
    // the doubling layer (arp) sings the melody an octave away: its rubs resolve like the melody's
    for (const t of byRole(['melody', 'counter', 'bass', 'arp'])) {
      const sorted = [...(pattern.notes[t.id] ?? [])].sort((a, b) => a.step - b.step);
      sorted.forEach((n, i) => {
        const fit = key && t.role !== 'bass' ? fitOf(key, chords, sorted, i) : null;
        if (fit === 'lean') leans.add(`${t.id}|${n.step}`);
        if (metricWeight(n.step) < 3 && n.len < 3) return;
        const c = chordAtStep(chords, n.step);
        strong++;
        if (c.tones.includes(mod(n.pitch, 12)) || c.bass === mod(n.pitch, 12) || (fit !== null && fit !== 'clash')) fits++;
      });
    }
  }
  // two parts rubbing on a beat
  let clashes = 0;
  if (chords.length) {
    // Balayage par piste triée (avant : toutes les notes relues à
    // chaque temps). Même condition d'appartenance, même comptage :
    // une note sonne au temps si step <= beat+0,05 < step+len.
    const pitched = byRole(PITCHED).map((t) => ({
      t,
      notes: [...(pattern.notes[t.id] ?? [])].sort((a, b) => a.step - b.step),
      next: 0,
      active: [] as typeof pattern.notes[string],
    }));
    for (let beat = 0; beat < pattern.length; beat += 4) {
      const c = chordAtStep(chords, beat);
      const sounding: Array<{ track: string; pc: number; pitch: number }> = [];
      for (const lane of pitched) {
        while (lane.next < lane.notes.length && lane.notes[lane.next].step <= beat + 0.05) {
          lane.active.push(lane.notes[lane.next++]);
        }
        lane.active = lane.active.filter((n) => n.step + n.len > beat + 0.05);
        for (const n of lane.active) {
          if (!leans.has(`${lane.t.id}|${n.step}`)) sounding.push({ track: lane.t.id, pc: mod(n.pitch, 12), pitch: n.pitch });
        }
      }
      for (let i = 0; i < sounding.length; i++) {
        for (let j = i + 1; j < sounding.length; j++) {
          if (sounding[i].track === sounding[j].track) continue;
          const d = Math.abs(sounding[i].pitch - sounding[j].pitch);
          // a minor second or a minor ninth outside the chord grinds; wider intervals read as colour
          if ((d === 1 || d === 13) && !(c.tones.includes(sounding[i].pc) && c.tones.includes(sounding[j].pc))) clashes++;
        }
      }
    }
  }
  const kick = project.tracks.find((t) => t.role === 'kick');
  const bass = project.tracks.find((t) => t.role === 'bass');
  let lock: number | null = null;
  const kn = kick ? pattern.notes[kick.id] ?? [] : [];
  const bn = bass ? pattern.notes[bass.id] ?? [] : [];
  if (kn.length && bn.length) {
    const ks = new Set(kn.map((n) => Math.round(n.step * 2)));
    lock = bn.filter((n) => ks.has(Math.round(n.step * 2)) || ks.has(Math.round(n.step * 2) - 1) || ks.has(Math.round(n.step * 2) + 1)).length / bn.length;
  }
  // how the groove moves: each bar against the bar two bars back (a two-bar loop is one idea),
  // on the backbone (kick, snare, clap) and the sixteenth grid; hi-hat rolls and the feel are ear candy
  // Cycle monde (tala, compás, aksak…) : la variation se mesure par cycle
  // sur toutes les couches de percussion, pas par mesure 4/4 sur le seul
  // backbone kick/snare — sinon un tala fidèle paraît « figé » à tort.
  const cycleSteps = pattern.cycle && pattern.cycle.cycleSteps >= 4 ? pattern.cycle.cycleSteps : 16;
  const units = Math.max(1, Math.floor(pattern.length / cycleSteps));
  const groove = pattern.cycle
    ? project.tracks.filter((t) => t.kind === 'drum')
    : project.tracks.filter((t) => t.kind === 'drum' && (t.role === 'kick' || t.role === 'snare' || t.role === 'clap'));
  // Signatures par unité précalculées en une passe (avant : sig(b) et
  // sig(b-2) refiltraient toutes les notes du groove à chaque mesure).
  const sigParts: string[][] = Array.from({ length: units }, () => groove.map(() => ''));
  groove.forEach((t, gi) => {
    const perUnit: string[][] = Array.from({ length: units }, () => []);
    for (const n of pattern.notes[t.id] ?? []) {
      const b = Math.floor(Math.round(n.step) / cycleSteps);
      if (b >= 0 && b < units) perUnit[b].push(String(Math.round(n.step) - b * cycleSteps));
    }
    for (let b = 0; b < units; b++) sigParts[b][gi] = perUnit[b].join(',');
  });
  const sigs = sigParts.map((parts) => parts.join('|'));
  const silent = groove.map(() => '').join('|');
  let changes = 0;
  let playing = 0;
  for (let b = 2; b < units; b++) {
    if (sigs[b] === silent || sigs[b - 2] === silent) continue;
    playing++;
    if (sigs[b] !== sigs[b - 2]) changes++;
  }
  // how busy a part sounds: attacks per track (a chord is one event, however many notes it has)
  let total = 0;
  for (const t of project.tracks) total += new Set((pattern.notes[t.id] ?? []).map((n) => Math.round(n.step * 8))).size;
  let drumHits = 0;
  let off = 0;
  for (const t of project.tracks.filter((x) => x.kind === 'drum')) {
    for (const n of pattern.notes[t.id] ?? []) {
      drumHits++;
      if (!isGridFraction(n.step)) off++;
    }
  }
  return {
    patternId: pattern.id,
    name: pattern.name,
    bars,
    harmony: strong ? fits / strong : 1,
    clashes,
    lock,
    variation: playing > 0 ? changes / playing : 0,
    density: total / bars,
    human: drumHits ? off / drumHits : 0,
    pocket: analyzePocket(
      project.tracks.filter((x) => x.kind === 'drum')
        .map((t) => ({ role: t.role, notes: pattern.notes[t.id] ?? [] })),
      pocketOpts,
    ),
    drumHits,
  };
}

export interface ProjectReview {
  parts: PartReview[];
  /** 0..100 by criterion */
  scores: Record<string, number>;
  lines: string[];
}

/**
 * Harmonie monde mesurée sur les notes réelles : part des notes pitchées
 * dans le système en cents du blueprint (microtons inclus, tolérance
 * 40 cents). Remplace le jugement « accord du genre de base », qui
 * condamnait systématiquement maqâm/raga/gamelan à ~0/100.
 */
function worldHarmony(project: Project, parts: PartReview[]): { score: number; inSystem: number; total: number } | null {
  const world = project.crew?.worldDeep;
  if (!world || !world.scaleCents.length) return null;
  const scale = world.scaleCents.map((c) => ((Math.round(c) % 1200) + 1200) % 1200);
  const usedIds = new Set(parts.map((r) => r.patternId));
  let total = 0;
  let inSystem = 0;
  for (const pattern of project.patterns) {
    if (!usedIds.has(pattern.id)) continue;
    for (const track of project.tracks) {
      if (!PITCHED.includes(track.role)) continue;
      for (const note of pattern.notes[track.id] ?? []) {
        const cents = (((note.pitch - project.key.root) * 100 + (note.cents ?? 0)) % 1200 + 1200) % 1200;
        const nearest = Math.min(...scale.map((c) => {
          const d = Math.abs(c - cents);
          return Math.min(d, 1200 - d);
        }));
        total++;
        if (nearest <= 40) inSystem++;
      }
    }
  }
  return total ? { score: Math.round((inSystem / total) * 100), inSystem, total } : null;
}

/** The listening session at the end: is it coherent, does it move, does it groove. */
export function reviewProject(project: Project, opts: { lockExpected?: boolean; expectedPocket?: number } = {}): ProjectReview {
  const used = new Set(project.sections.map((s) => s.patternId));
  const parts = project.patterns.filter((p) => used.has(p.id) || project.patterns.length === 1).map((p) => reviewPattern(project, p, { expectedPocket: opts.expectedPocket }));
  const avg = (f: (r: PartReview) => number, list = parts) => (list.length ? list.reduce((a, r) => a + f(r), 0) / list.length : 0);
  const world = project.crew?.worldDeep;
  const measured = worldHarmony(project, parts);
  const harmonyRaw = avg((r) => r.harmony);
  const clashes = parts.reduce((a, r) => a + r.clashes, 0);
  const bars = parts.reduce((a, r) => a + r.bars, 0) || 1;
  // Monde : harmonie = fidélité mesurée au système en cents, sans pénalité
  // de frottements 12-TET (les quarts de ton sont le système, pas des fautes).
  const harmony = measured
    ? measured.score
    : Math.max(0, Math.min(100, Math.round(harmonyRaw * 100 - (clashes / bars) * 60)));
  const locks = parts.filter((r) => r.lock !== null);
  const lock = locks.length ? Math.round(avg((r) => r.lock ?? 0, locks) * 100) : null;
  const moving = parts.filter((r) => r.bars >= 4 && r.variation > 0);
  const variation = moving.length ? avg((r) => r.variation, moving) : 0;
  // the hook should be the densest part
  const hook = project.patterns.find((p) => p.part === 'hook' || p.part === 'drop' || p.part === 'loop');
  const verse = project.patterns.find((p) => p.part === 'verse');
  const hookD = hook ? parts.find((r) => r.patternId === hook.id)?.density ?? 0 : 0;
  const verseD = verse ? parts.find((r) => r.patternId === verse.id)?.density ?? 0 : 0;
  const lift = verseD > 0 ? hookD / verseD - 1 : null;
  const human = avg((r) => r.human, parts.filter((r) => r.drumHits > 0));
  // a groove that changes every bar has no identity; one that never moves is a machine
  const movement = variation >= 0.2 && variation <= 0.6 ? 1 : variation < 0.2 ? variation / 0.2 : Math.max(0, 1 - (variation - 0.6) / 0.4);
  // Monde : la fidélité au cycle est l'identité de l'arrangement (tala,
  // compás, clave), pas un figement — base de cycle + mouvement récompensé.
  const arrangement = world
    ? Math.round(Math.max(0, Math.min(100, 45 + movement * 35 + (lift === null ? 10 : lift > 0.1 ? 20 : lift > 0 ? 15 : 5))))
    : Math.round(Math.max(0, Math.min(100, movement * 55 + (lift === null ? 30 : lift > 0.1 ? 45 : lift > 0 ? 35 : 15))));
  const scores: Record<string, number> = { harmonie: harmony, arrangement };
  // Monde : la basse suit le cycle (clave, tala…), pas le kick — aucun lock exigé.
  if (lock !== null && opts.lockExpected && !world) scores.basse = lock;
  // Groove = pocket systématique borné (vague 3), plus le % hors grille :
  // un jitter aléatoire ne marque plus comme un batteur.
  const pocketParts = parts.filter((r) => r.pocket.hits > 0);
  const pocketScore = pocketParts.length
    ? Math.round(pocketParts.reduce((a, r) => a + r.pocket.score * r.pocket.hits, 0)
      / pocketParts.reduce((a, r) => a + r.pocket.hits, 0))
    : null;
  if (opts.expectedPocket !== undefined && pocketScore !== null) scores.groove = pocketScore;
  const lines = [
    measured && world
      ? `Harmonie ${harmony}/100 : ${measured.inSystem}/${measured.total} notes pitchées dans le système ${world.scaleName} (${world.scaleCents.join('/')} cents, microtons inclus), mesuré sur les notes réelles.`
      : `Harmonie ${harmony}/100 : ${Math.round(harmonyRaw * 100)} % des notes sur les temps forts appartiennent à l’accord, ${clashes} frottement${clashes > 1 ? 's' : ''} entre deux parties sur ${bars} mesures.`,
    world
      ? `Basse et cycle : la basse suit le cycle ${world.rhythmName} (${world.cycleSteps} pas), pas le kick — aucun lock kick exigé dans ce système.`
      : lock !== null ? `Basse et kick : ${lock} % des notes de basse tombent avec un kick${opts.lockExpected ? '' : ' (le style laisse la basse plus libre)'}.` : '',
    `Mouvement : le groove change sur ${Math.round(variation * 100)} % des ${world ? 'cycles' : 'mesures'} (variations, fills, relances)${lift !== null ? ` ; le refrain est ${lift >= 0 ? `${Math.round(lift * 100)} % plus dense` : `${Math.round(-lift * 100)} % moins dense`} que le couplet` : ''}.`,
    pocketParts.length
      ? `Groove : pocket systématique ${pocketScore}/100 — offset moyen ${Math.round(avg((r) => r.pocket.meanOffset, pocketParts) * (60000 / Math.max(40, project.bpm) / 4))} ms après swing ${project.swing} %, dispersion ±${Math.round(avg((r) => r.pocket.spread, pocketParts) * (60000 / Math.max(40, project.bpm) / 4))} ms, ${Math.round(human * 100)} % de coups hors grille (informatif, pas récompensé tel quel).`
      : 'Groove : aucune frappe de batterie à mesurer.',
  ].filter(Boolean);
  return { parts, scores, lines };
}

export interface CritiqueVeto {
  active: boolean;
  reasons: string[];
  /** Relances automatiques maximum : borné, jamais de boucle de critique. */
  maxIterations: 1;
  overridableBy: 'user';
}

/**
 * Veto adverse borné sur scores mesurés : motifs durs seulement (harmonie
 * effondrée, arrangement figé, basse décrochée quand le style exige le
 * lock, groove absent). Jamais un veto de goût ; Lorenzo peut toujours
 * garder la prise.
 */
export function critiqueVeto(
  scores: Record<string, number>,
  opts: { lockExpected?: boolean } = {},
): CritiqueVeto {
  const reasons: string[] = [];
  if ((scores.harmonie ?? 100) < 50) reasons.push(`harmonie mesurée ${scores.harmonie}/100 sous le plancher 50`);
  if ((scores.arrangement ?? 100) < 35) reasons.push(`arrangement ${scores.arrangement}/100 : mouvement insuffisant`);
  if (opts.lockExpected && scores.basse !== undefined && scores.basse < 35) {
    reasons.push(`basse/kick ${scores.basse}/100 alors que le style exige le lock`);
  }
  if (scores.groove !== undefined && scores.groove < 35) reasons.push(`groove ${scores.groove}/100 sous le plancher 35`);
  return { active: reasons.length > 0, reasons, maxIterations: 1, overridableBy: 'user' };
}
