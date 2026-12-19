// The production plan, part by part. Once Visio has written the direction,
// the crew composes every part of the song from the same material: one
// harmonic plan (the hook's progression, a contrasting one for the bridge,
// turnarounds that lead back to the hook), one melody (stated in the hook,
// thinned in the verses, developed in the bridge), drums and bass written for
// what each part has to do. Quality gates send a part back when it does not
// hold together.

import type { ChordInfo, KeySignature, Note, Pattern, Section, Track } from '../../core/types';
import { earTarget, hear, type EarReport } from './ear';
import { contrastHarmony, writeHarmony, type Harmony } from './harmony';
import { expressionFor } from './melody';
import { autoShape, setLane } from '../../core/automation';
import { Rng } from '../../core/random';
import { newPattern, newSection } from '../../core/project';
import type { GenreProfile } from '../genres';
import type { AgentId, AgentEventKind } from '../types';
import type { Direction, PartPlan } from './direction';
import { chordPart, chordRhythmFor, padPart, tileProgression, withTurnaround } from './harmony';
import { generateDrums, type DrumTrackRef } from './drums';
import { generateBass } from './bass';
import { counterRange, fitMelody, generateCounter, generateMelody, thinMelody, type MelodyResult } from './melody';
import { evolveRepeats } from './arrange';
import { reviewNotes } from './critic';
import { melodicCapFor } from './register';
import type { InstrumentTrack } from './sounds';

export interface ComposeTracks {
  drums: DrumTrackRef[];
  kick?: Track;
  bass?: Track;
  chords?: InstrumentTrack;
  melody?: InstrumentTrack;
  counter?: InstrumentTrack;
  /** the digger's flip: chops for `bars` bars */
  chops?: { track: Track; notes: Note[]; bars: number };
  /** the hook doubled an octave away by another instrument (a producer's layer for lift) */
  double?: InstrumentTrack;
  /** a quiet pad that holds the chords and breathes (the atmosphere of the beat) */
  ambience?: InstrumentTrack;
}

export interface ComposeInput {
  genre: GenreProfile;
  dir: Direction;
  key: KeySignature;
  energy: number;
  complexity: number;
  /** multiplier on hi-hat rolls */
  rolls: number;
  tracks: ComposeTracks;
  /** progression imposed by a melodic sample */
  sampleChords?: ChordInfo[] | null;
  /** the mood of the beat: it chooses the progression and shapes the melody */
  mood?: string;
  /** the scale was asked for: the harmony may not change it */
  keyLocked?: boolean;
  /** progressions heard in the last beats */
  avoid?: string[];
  log: (agent: AgentId, kind: AgentEventKind, text: string, detail?: string) => void;
  rng: Rng;
}

export interface ComposeResult {
  patterns: Pattern[];
  sections: Section[];
  chords: Record<string, ChordInfo[]>;
  /** the key with the scale the harmony sings in (phrygian for a flat second...) */
  key: KeySignature;
  /** what the ear heard in the version kept */
  ear?: EarReport;
  /** the hook's progression in numerals */
  numerals?: string;
  hook?: MelodyResult;
  /** what the quality gates checked */
  gates: string[];
}

/**
 * The moves an arranger draws on the faders: the chords' filter opening over
 * an intro (when the whole mix is not already swept), a counter-melody that
 * drifts from side to side in a bridge, the melody fading on the outro, the
 * chords' filter opening over a build-up. Returns what was drawn.
 */
function arrangeAutomation(pattern: Pattern, part: PartPlan, tracks: ComposeTracks, masterSweep: boolean): string[] {
  const L = pattern.length;
  const out: string[] = [];
  const has = (id: string | undefined) => !!id && (pattern.notes[id]?.length ?? 0) > 0;
  const chords = tracks.chords?.track.id;
  if ((part.kind === 'intro' && !masterSweep) || part.kind === 'build') {
    if (has(chords)) {
      setLane(pattern, chords!, 'filter', [{ step: 0, value: part.kind === 'build' ? 0.5 : 0.4 }, { step: Math.max(4, L - 4), value: 1 }]);
      out.push('filtre des accords qui s’ouvre');
    }
  }
  const counter = tracks.counter?.track.id;
  if ((part.kind === 'bridge' || part.kind === 'break') && has(counter)) {
    const every = L >= 64 ? 16 : 8;
    const pts = [];
    for (let st = 0, i = 0; st <= L - 1; st += every, i++) pts.push({ step: st, value: i % 2 === 0 ? 0.38 : 0.62 });
    setLane(pattern, counter!, 'pan', pts);
    out.push('contre-chant qui se balance de gauche à droite');
  }
  const melody = tracks.melody?.track.id;
  if ((part.kind === 'hook' || part.kind === 'drop' || part.kind === 'loop') && has(melody) && L >= 64) {
    // delay throws: the end of every four bars echoes out (a classic of hip-hop and club mixes)
    setLane(pattern, melody!, 'delay', autoShape('delay', 'throw', L));
    out.push('delay de la mélodie lancé en fin de phrase');
  }
  if (part.kind === 'outro' && has(melody)) {
    setLane(pattern, melody!, 'volume', [{ step: Math.floor(L / 2), value: 0.8 }, { step: L - 1, value: 0.12 }]);
    out.push('mélodie en fondu');
  }
  return out;
}

/** Stretches a progression in time (harmonic rhythm of one chord every two bars). */
function stretch(chords: ChordInfo[], factor: number): ChordInfo[] {
  return chords.map((c) => ({ ...c, bar: c.bar * factor, bars: c.bars * factor }));
}

function tile(notes: Note[], fromBars: number, bars: number): Note[] {
  const out: Note[] = [];
  const span = fromBars * 16;
  for (let o = 0; o < bars * 16; o += span) for (const n of notes) if (o + n.step < bars * 16) out.push({ ...n, step: o + n.step });
  return out;
}

const pct = (x: number) => Math.round(x * 100);

export function composeSong(input: ComposeInput): ComposeResult {
  const { genre, dir, rng, log, tracks } = input;
  const gates: string[] = [];
  const parts = dir.form.parts;
  const mood = input.mood ?? '';

  // ---------------------------------------------------------------- harmony and hook, chosen by ear
  // The harmonist and the melodist write several versions (a progression of the
  // style for the mood, a hook sung over it); the ear listens to each one and
  // keeps the version that sounds the way the beat is meant to feel.
  const progBars = dir.harmonicRhythm < 1 ? 8 : 4;
  const target = earTarget(genre.id, mood);
  const expression = expressionFor(mood, genre.id);
  const richness = dir.lane.color.some((c) => ['rêveur', 'aérien', 'jazzy', 'feutré', 'soyeux', 'raffiné', 'sensuel'].includes(c)) ? 0.5 : 0.1;
  const hp = { bars: progBars, complexity: input.complexity, richness, mood, color: Math.min(0.9, target.color + richness * 0.2), avoid: input.avoid ?? [] };
  const melodyPart = parts.find((p) => p.kind === 'hook' || p.kind === 'drop' || p.kind === 'loop') ?? parts[0];
  const mel = tracks.melody;
  // the melody sings above the chords (an octave over their floor), as a pianist's right hand
  // over the left: two parts in the same register rub and blur
  const chordFloor = tracks.chords ? Math.max(tracks.chords.range[0], genre.chords?.low ?? 52) : null;
  const rawMelRange: [number, number] = mel
    ? [chordFloor !== null ? Math.max(mel.range[0], Math.min(mel.range[1] - 14, chordFloor + 12)) : mel.range[0], mel.range[1]]
    : [60, 84];
  // anti-cartoon : registre mélodique borné comme une voix adulte —
  // trap sombre/mélancolique MIDI 60-79, afro/amapiano 62-81. Avant, une
  // cloche (range 64-96) chantait jusqu'à 96 : comptine garantie.
  const melCap = melodicCapFor(genre.id, mood);
  const melRange: [number, number] = melCap
    ? [Math.min(Math.max(rawMelRange[0], melCap[0]), melCap[1] - 14), Math.min(rawMelRange[1], melCap[1])]
    : rawMelRange;
  if (melRange[1] - melRange[0] < 14) melRange[0] = Math.max(melCap?.[0] ?? 48, melRange[1] - 14);
  const melodyStyle = dir.melodyStyle;
  const density = Math.max(0.1, Math.min(1, (genre.melody?.density ?? 0.45) + (input.energy - 0.5) * 0.3));
  const hookChordsOf = (h: Harmony, k: KeySignature): ChordInfo[] => {
    let ch = tileProgression(h.chords, melodyPart.bars);
    if (melodyPart.turnaround && !input.sampleChords) ch = withTurnaround(ch, k, genre, melodyPart.bars);
    return tileProgression(ch, 8);
  };
  interface Version { harmony: Harmony; key: KeySignature; hook?: MelodyResult; ear: EarReport; rank: number }
  log('harmony', 'start', input.sampleChords
    ? 'Je lis les accords du sample et je construis la grille autour.'
    : `J’écris 6 grilles candidates pour ${genre.name} / ${mood || 'ambiance libre'} ; l’oreille de Critik tranchera.`);
  if (mel) log('melody', 'start', `Je chante un motif sur chaque grille candidate (${melodyStyle}) ; je garde celui qui se retient.`);
  const versions: Version[] = [];
  const tries = input.sampleChords ? 2 : 6;
  for (let v = 0; v < tries; v++) {
    // half of the versions take a phrase as the style's real songs play it, half one of the crew's progressions
    const harmony: Harmony = input.sampleChords
      ? { chords: input.sampleChords, numerals: input.sampleChords.map((c) => c.name).join(' '), scale: input.key.scale, feel: [] }
      : writeHarmony(genre, input.key, { ...hp, avoid: [...hp.avoid, ...versions.map((x) => x.harmony.numerals)] }, rng.fork(), v % 2 === 1 ? 'learned' : 'grille');
    const vkey: KeySignature = input.keyLocked ? input.key : { ...input.key, scale: harmony.scale };
    const chords = hookChordsOf(harmony, vkey);
    let hook: MelodyResult | undefined;
    if (mel) {
      const params = { bars: 8, style: melodyStyle, density, low: melRange[0], high: melRange[1], triplets: genre.melody?.triplets ?? 0.1, complexity: input.complexity, expression };
      for (let attempt = 1; attempt <= 2; attempt++) {
        const res = generateMelody(vkey, chords, params, rng.fork());
        if (!hook || res.score > hook.score) hook = res;
        if (res.metrics.chordTones >= 0.85 && res.metrics.clashes <= 1) break;
      }
    }
    const ear = hear({ key: vkey, chords, length: 128, melody: hook?.notes, numerals: input.sampleChords ? undefined : harmony.numerals.split(' '), genreId: genre.id }, target);
    versions.push({ harmony, key: vkey, hook, ear, rank: ear.score + (hook ? hook.score * 0.15 : 0) });
  }
  // Only versions that feel right are kept (the mood's darkness or brightness,
  // a tension the style lives with); among those the ear rates almost as high,
  // chance decides, otherwise every beat of a style would end on the same progression.
  versions.sort((a, b) => b.rank - a.rank);
  const feelsRight = (x: Version) =>
    Math.abs(x.ear.valence - target.valence) <= target.tolerance && x.ear.tension >= target.tension[0] - 0.08 && x.ear.tension <= target.tension[1] + 0.08;
  const right = versions.filter(feelsRight);
  const pool = right.length ? right : versions.slice(0, 1);
  const top = pool[0].rank;
  const chosen = rng.weighted(pool.filter((x) => x.rank >= top - 0.08).map((x) => [x, Math.exp((x.rank - top) / 0.03)] as const));
  versions.splice(versions.indexOf(chosen), 1);
  versions.unshift(chosen);
  const best = versions[0];
  const key = best.key;
  const main = best.harmony.chords;
  const hook = best.hook;
  const mainSpan = Math.max(...main.map((c) => c.bar + c.bars));
  const usesContrast = parts.some((p) => p.harmony === 'contrast') && !input.sampleChords;
  const contrast = usesContrast ? (progBars === 8 ? stretch(contrastHarmony(genre, key, best.harmony, hp, rng), 2) : contrastHarmony(genre, key, best.harmony, hp, rng)) : main;
  const chordsFor = (part: PartPlan): ChordInfo[] => {
    let ch = tileProgression(part.harmony === 'contrast' ? contrast : main, part.bars);
    if (part.turnaround && !input.sampleChords) ch = withTurnaround(ch, key, genre, part.bars);
    return ch;
  };
  if (input.sampleChords) {
    log('harmony', 'info', `Toute la chanson suit les accords du sample : ${main.map((c) => c.name).join(' → ')}.`);
  } else {
    log('harmony', 'done', `Grille du refrain : ${main.map((c) => c.name).join(' → ')} (${best.harmony.numerals})${mainSpan > 4 ? ', un accord toutes les deux mesures' : ''}.${usesContrast ? ` Pont : ${contrast.map((c) => c.name).join(' → ')}, pour revenir au refrain avec plus de force.` : ''}`);
  }
  const heard = versions.map((x, i) => `${i === 0 ? '→ ' : '  '}${x.harmony.numerals} : ${x.ear.notes.join(' ; ')} · tension ${x.ear.tension.toFixed(2)}, couleur ${Math.round(x.ear.color * 100)} %, intérêt ${x.ear.interest.toFixed(2)} (note ${Math.round(x.rank * 100)})`);
  log('critic', 'done', `L’oreille a écouté ${versions.length} versions du refrain (grille + mélodie) et garde « ${best.harmony.numerals} » : ${best.ear.notes[0]}.`, heard.join('\n'));
  if (hook) {
    gates.push(`mélodie : ${pct(hook.metrics.chordTones)} % de notes fortes justes (accord, couleur ou appui résolu), ${hook.metrics.clashes} frottement${hook.metrics.clashes > 1 ? 's' : ''}`);
    log('melody', 'done', `Mélodie du refrain : ${hook.notes.length} notes sur 8 mesures, motif repris et développé (question sur 4 mesures, réponse sur 4).`, hook.report);
  }

  // ---------------------------------------------------------------- every part
  const patterns: Pattern[] = [];
  const automated: string[] = [];
  const bassReports: string[] = [];
  let drumHits = 0;
  let bassNotes = 0;
  const chordsMap: Record<string, ChordInfo[]> = {};
  const patternOf = new Map<string, string>();
  const isClub = dir.form.id === 'club' || dir.form.id === 'clubShort';
  for (const part of parts) {
    const bars = part.bars;
    const chords = chordsFor(part);
    const pattern = newPattern(part.name, bars * 16);
    pattern.part = part.kind;
    pattern.energy = Math.round(part.energy * 100) / 100;
    const notes = pattern.notes;
    const prng = rng.fork();

    // drums
    const drums = generateDrums(genre, tracks.drums, {
      bars,
      density: (part.energy - 0.6) * 1.2 + (input.energy - 0.5) * 0.4,
      rolls: input.rolls * (0.6 + part.energy * 0.6),
      complexity: input.complexity,
      variant: part.kind === 'verse' ? 'B' : 'A',
      fill: part.kind !== 'outro',
      mode: part.drums,
      extras: part.extras,
      feel: dir.feel,
      club: isClub,
      switchUp: part.switchUp,
      takes: 6,
    }, prng);
    Object.assign(notes, drums.notes);
    drumHits += Object.values(drums.notes).reduce((n, ns) => n + ns.length, 0);
    const kickNotes = tracks.kick ? notes[tracks.kick.id] ?? [] : [];

    // bass, locked to this part's kick
    if (tracks.bass && part.bass) {
      const b = generateBass(key, chords, kickNotes, {
        bars,
        style: genre.bass.style,
        glide: genre.bass.glide,
        octaveJumps: genre.bass.octaveJumps,
        low: genre.bass.low,
        high: genre.bass.high,
        complexity: input.complexity,
        density: part.energy - 0.5,
        light: part.kind === 'verse' && genre.bass.style !== 'walking',
        variation: bars >= 8,
        turnaround: part.turnaround,
        sustain: part.drums === 'sparse' || part.drums === 'none' || part.drums === 'intro',
      }, prng);
      notes[tracks.bass.id] = b.notes;
      bassNotes += b.notes.length;
      bassReports.push(`${part.name} : ${b.report}`);
    }

    // melody: stated, thinned or developed
    let melodyNotes: Note[] = [];
    if (mel && hook && part.melody !== 'none') {
      if (part.melody === 'variation' || part.harmony === 'contrast') {
        const v = generateMelody(key, chords, { bars, style: melodyStyle, density: density * 0.7, low: melRange[0], high: melRange[1], triplets: 0, complexity: input.complexity, motif: hook.motif, variation: true, drafts: 12, expression }, prng);
        melodyNotes = v.notes;
      } else {
        const fitted = fitMelody(key, chords, hook.notes, 8, bars, melRange[0], melRange[1]);
        melodyNotes = part.melody === 'thin' ? thinMelody(fitted, bars, chords) : fitted;
      }
      notes[mel.track.id] = melodyNotes;
      // the hook stated in full gets its octave double: the same line, another colour
      const dbl = tracks.double;
      if (dbl && part.melody === 'full' && (part.kind === 'hook' || part.kind === 'drop' || part.kind === 'loop') && melodyNotes.length) {
        // doublure discrète (vélocité ×0,45) ; jamais +12 en cloches/
        // célesta/boîte à musique sur ambiance sombre (effet comptine) :
        // elle descend d'une octave ou se tait
        const top = Math.max(...melodyNotes.map((n) => n.pitch));
        const bottom = Math.min(...melodyNotes.map((n) => n.pitch));
        const toyDouble = ['bells', 'celesta', 'musicbox', 'glockenspiel'].includes(dbl.track.synth?.preset ?? '');
        const darkMood = ['sombre', 'mélancolique', 'agressif'].includes(mood);
        // le plafond mélodique vaut aussi pour la doublure : +12
        // seulement s'il reste sous le cap (arpège cloches amapiano
        // mesuré 86-93 en v3, cap 81), sinon octave basse ou silence
        const ceiling = melCap ? melCap[1] : dbl.range[1] + 2;
        const shift = toyDouble && darkMood
          ? (bottom - 12 >= melRange[0] - 5 ? -12 : 0)
          : top + 12 <= Math.min(dbl.range[1] + 2, ceiling) ? 12 : bottom - 12 >= melRange[0] ? -12 : 0;
        if (shift) {
          notes[dbl.track.id] = melodyNotes
            .map((n) => ({ ...n, pitch: n.pitch + shift, vel: Math.round(Math.max(0.25, n.vel * 0.45) * 100) / 100 }))
            .filter((n) => n.pitch >= dbl.range[0] - 2 && n.pitch <= dbl.range[1] + 2);
        }
      }
    }

    // counter-melody in the gaps of the melody (or a pad when there is no melody)
    if (tracks.counter && part.counter) {
      const c = tracks.counter;
      const [cl0, ch0] = counterRange(melodyNotes, c.range);
      // voicing sombre borné 50-72 aussi pour le contre-chant
      const dark = ['sombre', 'mélancolique', 'agressif'].includes(mood);
      const cl = dark ? Math.max(cl0, 50) : cl0;
      const ch = dark ? Math.max(cl + 7, Math.min(ch0, 72)) : ch0;
      notes[c.track.id] = melodyNotes.length
        ? generateCounter(key, chords, melodyNotes, {
            bars, low: cl, high: ch,
            // dialogue : le contre-chant entre entre la basse et le kick, pas dessus
            avoidOnsets: [...(tracks.bass ? notes[tracks.bass.id] ?? [] : []), ...kickNotes].map((n) => n.step),
          }, prng)
        : padPart(chords, Math.max(57, c.range[0]), Math.min(81, c.range[1]));
    }

    // chords, leaving the melody room and staying under it
    if (tracks.chords && part.chords !== 'none') {
      const ch = tracks.chords;
      // voicings sombres bornés 50-72 : des accords graves et serrés,
      // pas des arpèges aigus de piano jouet
      const darkVoicing = ['sombre', 'mélancolique', 'agressif'].includes(mood);
      const low = Math.max(ch.range[0], genre.chords?.low ?? 52, darkVoicing ? 50 : 0);
      const high = Math.min(ch.range[1] + 4, genre.chords?.high ?? 76, darkVoicing ? 72 : 96);
      notes[ch.track.id] = chordPart(chords, { rhythm: part.chords === 'sustain' ? 'sustain' : chordRhythmFor(ch.track.synth?.preset, dir.chordRhythm), low, high: Math.max(low + 9, high), bars, avoid: melodyNotes, energy: part.energy }, prng);
    }

    // the atmosphere: a quiet pad holding the chords high, breathing with a slow filter,
    // in every part but the verses (where it leaves room for a voice) and the break-downs
    const amb = tracks.ambience;
    // Soustraction : contre-chant + double octave + ambiance empilés
    // = bouillie. Quand contre et double jouent déjà, l'ambiance
    // s'efface et laisse respirer (recette mélancolique : peu de
    // sons, beaucoup d'espace).
    const counterPlaying = !!(tracks.counter && notes[tracks.counter.track.id]?.length);
    const doublePlaying = !!(tracks.double && notes[tracks.double.track.id]?.length);
    if (amb && part.kind !== 'verse' && part.drums !== 'none' && !(counterPlaying && doublePlaying)) {
      // under the melody (two lines in one register rub), over the bass
      const held = melodyNotes.filter((n) => n.len >= 1.5).map((n) => n.pitch).sort((a, b) => a - b);
      const top = Math.min(amb.range[1], 72, held.length ? held[Math.floor(held.length * 0.05)] - 1 : 72);
      // and it leaves out any of its notes a semitone from what the melodies hold over it
      const lines = [melodyNotes, tracks.double ? notes[tracks.double.track.id] ?? [] : [], tracks.counter ? notes[tracks.counter.track.id] ?? [] : [], tracks.chords ? notes[tracks.chords.track.id] ?? [] : []].flat();
      // v7 : le pad ne double plus les accords/mélodie à l'unisson
      // (masquage mesuré) — note décalée d'une octave dans le registre
      // du pad quand elle tombe sur une hauteur déjà tenue, frottement
      // au demi-ton toujours retiré.
      notes[amb.track.id] = padPart(chords, Math.max(amb.range[0], 48, top - 14), top)
        .filter((p) => !lines.some((m) => m.step < p.step + p.len && m.step + m.len > p.step && [1, 11, 13].includes(Math.abs(m.pitch - p.pitch))))
        .map((p) => {
          const unison = lines.some((m) => m.step < p.step + p.len && m.step + m.len > p.step && m.pitch === p.pitch);
          if (!unison) return p;
          const shifted = p.pitch + 12 <= top + 4 ? p.pitch + 12 : p.pitch - 12;
          return { ...p, pitch: shifted };
        });
      const L = bars * 16;
      setLane(pattern, amb.track.id, 'filter', L >= 32 ? [{ step: 0, value: 0.55 }, { step: L / 2, value: 0.82 }, { step: L - 1, value: 0.6 }] : [{ step: 0, value: 0.6 }, { step: L - 1, value: 0.8 }]);
    }

    // budget de couches au refrain : mélodie + doublure + contre-chant +
    // ambiance = 3 maximum, sinon bouillie cartoon. L'ambiance part
    // d'abord, puis la doublure.
    if (part.kind === 'hook' || part.kind === 'drop' || part.kind === 'loop') {
      const layerIds = [mel?.track.id, tracks.double?.track.id, tracks.counter?.track.id, amb?.track.id]
        .filter((id): id is string => !!id && (notes[id]?.length ?? 0) > 0);
      if (layerIds.length > 3 && amb) notes[amb.track.id] = [];
      const still = layerIds.filter((id) => (notes[id]?.length ?? 0) > 0);
      if (still.length > 3 && tracks.double) notes[tracks.double.track.id] = [];
    }

    // the sample keeps playing (except in build-ups)
    if (tracks.chops && part.kind !== 'build') {
      notes[tracks.chops.track.id] = tile(tracks.chops.notes, tracks.chops.bars, bars);
    }

    // A' (refrain/drop varié) : le contre-chant n'entre qu'à mi-partie,
    // la mélodie pousse légèrement en seconde moitié — montée narrative
    if (part.id === 'hook2' || part.id === 'drop2') {
      const half = bars * 8;
      if (tracks.counter && notes[tracks.counter.track.id]) {
        notes[tracks.counter.track.id] = notes[tracks.counter.track.id].filter((n) => n.step >= half);
      }
      if (mel && notes[mel.track.id]) {
        notes[mel.track.id] = notes[mel.track.id].map((n) => (n.step >= half ? { ...n, vel: Math.round(Math.min(1, n.vel * 1.06) * 100) / 100 } : n));
      }
    }

    // silence dramatique écrit (pas seulement l'effet de section) : la
    // dernière mesure d'une partie qui mène au refrain/drop se coupe sur
    // son dernier temps — couches mélodiques et accords se taisent, la
    // batterie/le fill et la basse portent seuls l'attente
    const cutLastBeat = () => {
      if (!part.turnaround || bars < 4) return;
      const cut = bars * 16 - 4;
      const ids = [mel?.track.id, tracks.double?.track.id, tracks.counter?.track.id, tracks.chords?.track.id, tracks.ambience?.track.id, tracks.chops?.track.id]
        .filter((id): id is string => !!id && !!notes[id]);
      for (const id of ids) {
        notes[id] = notes[id]
          .filter((n) => n.step < cut)
          .map((n) => (n.step + n.len > cut ? { ...n, len: Math.round((cut - n.step) * 100) / 100 } : n))
          .filter((n) => n.len >= 0.25);
      }
    };
    cutLastBeat();

    // quality gate: does this part hold together?
    const allTracks = [tracks.kick, tracks.bass, tracks.chords?.track, mel?.track, tracks.counter?.track].filter((t): t is Track => !!t);
    const review = reviewNotes(allTracks, chords, pattern, key);
    if (review.clashes > Math.max(1, bars / 4) && mel && melodyNotes.length) {
      // the melody is rewritten for this part with the chords it really has
      const again = generateMelody(key, chords, { bars, style: melodyStyle, density: part.melody === 'thin' ? density * 0.6 : density, low: melRange[0], high: melRange[1], triplets: 0, complexity: input.complexity, motif: hook?.motif, drafts: 20, expression }, prng);
      notes[mel.track.id] = part.melody === 'thin' ? thinMelody(again.notes, bars, chords) : again.notes;
      if (tracks.chords && part.chords !== 'none') {
        const ch = tracks.chords;
        notes[ch.track.id] = chordPart(chords, { rhythm: part.chords === 'sustain' ? 'sustain' : chordRhythmFor(ch.track.synth?.preset, dir.chordRhythm), low: Math.max(ch.range[0], genre.chords?.low ?? 52), high: Math.min(ch.range[1] + 4, genre.chords?.high ?? 76), bars, avoid: notes[mel.track.id] }, prng);
      }
      cutLastBeat();
      const after = reviewNotes(allTracks, chords, pattern, key);
      gates.push(`${part.name} : ${review.clashes} frottements → mélodie réécrite, ${after.clashes} restant${after.clashes > 1 ? 's' : ''}`);
    } else {
      gates.push(`${part.name} : ${pct(review.harmony)} % des notes fortes dans l’accord${review.lock !== null ? `, basse avec le kick ${pct(review.lock)} %` : ''}`);
    }
    if (part.drums !== 'none') log('drums', 'info', `${part.name} : ${drums.report}.`);

    // the arranger's hand on the faders: curves that make a part move
    const masterSweep = dir.form.sections.some((x) => x.part === part.id && x.fx?.filterSweep);
    const moves = arrangeAutomation(pattern, part, tracks, masterSweep);
    if (moves.length) automated.push(`${part.name} : ${moves.join(', ')}`);

    patterns.push(pattern);
    chordsMap[pattern.id] = chords;
    patternOf.set(part.id, pattern.id);
  }
  if (automated.length) log('arranger', 'info', `Archi dessine des courbes d’automation : ${automated.join(' ; ')}.`);
  // Chaque rôle rend compte avec des faits mesurés sur les notes écrites :
  // aucun agent décoratif, aucun silence qui ressemble à une absence.
  log('drums', 'done', `Batterie écrite : ${drumHits} coups sur ${parts.length} partie(s), groove ${dir.feel.family}.`);
  if (tracks.bass) {
    log('bass', 'done', bassNotes
      ? `Basse écrite : ${bassNotes} notes (${genre.bass.style}), verrouillée sur le kick partie par partie.`
      : 'Aucune note de basse dans ce plan : les parties demandent de l’air, je laisse le bas vide plutôt que de remplir.',
      bassReports.join('\n') || undefined);
  } else {
    log('bass', 'info', 'Pas de piste de basse dans ce brief (demandée sans basse) : je ne joue pas.');
  }
  if (!mel) log('melody', 'info', 'Pas de piste mélodique dans la palette de ce brief : harmonie et rythme portent le morceau.');

  // ---------------------------------------------------------------- the song
  const rawSections: Section[] = dir.form.sections
    .filter((s) => patternOf.has(s.part))
    .map((s) => {
      const sec = newSection(s.name, patternOf.get(s.part)!, s.bars);
      sec.fx = { ...s.fx };
      return sec;
    });
  // répétitions qui évoluent : un pattern rejoué (refrain final, seconde
  // moitié d'un drop de 16 mesures) ré-entre dépouillé puis se remplit —
  // moins de boucle perceptible, identité du groove intacte
  const evolved = evolveRepeats(patterns, rawSections, {
    melody: mel?.track.id,
    counter: tracks.counter?.track.id,
    double: tracks.double?.track.id,
    ambience: tracks.ambience?.track.id,
    chords: tracks.chords?.track.id,
  });
  for (const [cloneId, srcId] of evolved.clones) {
    const srcChords = chordsMap[srcId] ?? [];
    const clone = evolved.patterns.find((p) => p.id === cloneId);
    const span = srcChords.reduce((a, c) => Math.max(a, c.bar + c.bars), 0);
    const cloneBars = clone ? Math.max(1, Math.round(clone.length / 16)) : span;
    // Pattern pleine longueur d'une section longue (Intro 16 sur
    // pattern 8) : la grille se tuile, sinon la seconde moitié serait
    // jugée sur le dernier accord de la première.
    chordsMap[cloneId] = span > 0 && cloneBars > span && cloneBars % span === 0
      ? Array.from({ length: cloneBars / span }, (_, k) =>
          srcChords.map((c) => ({ ...c, bar: c.bar + k * span }))).flat()
      : srcChords;
  }
  if (evolved.clones.size) {
    log('arranger', 'info', `Répétitions variées : ${evolved.clones.size} reprise(s) ré-entrent dépouillées (accords/couches différés) au lieu de boucler à l’identique.`);
  }
  return { patterns: evolved.patterns, sections: evolved.sections, chords: chordsMap, key, ear: best.ear, numerals: best.harmony.numerals, hook, gates };
}
