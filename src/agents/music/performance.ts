// Interprétation humaine (« vécu réel », verdict Lorenzo 2026-12-16 :
// « toujours pas de vrai beat humain »).
//
// Constat mesuré sur les rendus avant correctif : batterie déjà
// humanisée (groove entraîné), mais basse / accords / mélodie /
// contre-chant / arpège strictement sur la grille (écart-type du
// micro-timing = 0,000 pas) et vélocités quasi constantes (basse
// amapiano : une seule valeur). Un humain ne joue pas comme ça :
// chaque instrument a son pocket, les phrases respirent, les accords
// sont plaqués avec un léger étalement, la basse colle au kick.
//
// Cette couche s'applique après le tournoi, avant le mix mesuré :
// le mix entend donc la prise interprétée. Déterministe (rng seedé),
// bornée (aucune note ne traverse un pas), réversible à la main
// (ce ne sont que des step/vel/len dans les patterns). Invariant :
// décaler une attaque ne prolonge jamais la note au-delà de sa fin
// écrite — sinon une nappe plaquée en retard déborde sur l'accord
// suivant et frotte en demi-ton contre lui (régression v6 : pocket
// pad porté à 0,10, harmonie mesurée 63 sur trap joyeux graine 1004).
//
// Lot D (2026-12-17, « trop faux instruments ») : cette couche connaît
// désormais la FAMILLE de l'instrument (instrument.ts), pas seulement
// le rôle. Avant, une flûte réattaquait chaque note comme un piano
// (aucun slide posé hors basse), un chœur tenait 8 mesures sans
// respirer, une guitare plaquait des voicings de piano injouables
// (clusters mesurés sur 69–100 % des accords guitare générés) et une
// mitraillette écrite restait une mitraillette jouée. Interprétation
// par famille, toujours bornée et réversible note à note : legato mono
// en slide audible, notes communes liées (cordes/chœur/cuivres),
// respirations de souffle posées, voicings guitare repliés en drop-2
// (classe de hauteur inchangée), polyphonie impossible ramenée au
// jouable, registre franchement injouable replié par octave, suites
// mitraillette accentuées comme une main. Seule exception bornée à
// l'invariant ci-dessus : le legato des voix soutenues déborde de
// ≤ 0,3 pas sur la note suivante (crossfade d'archet/souffle réel).

import type { Note, Project, Track, TrackRole } from '../../core/types';
import type { Rng } from '../../core/random';
import { clamp } from '../../core/util';
import {
  foldIntoRange, instrumentProfileOf, machineGunRuns, onsetGroups,
  selectPlayableGroup, type InstrumentProfile,
} from './instrument';

/** Pocket de base par rôle, en pas de double-croche (positif = laid-back). */
const POCKET: Partial<Record<TrackRole, number>> = {
  melody: 0.06,
  counter: 0.085,
  chords: 0.025,
  pad: 0.1,
  arp: -0.025,
  sample: 0.02,
  chops: 0.01,
};

const INTERPRETED: ReadonlySet<TrackRole> = new Set([
  'bass', 'chords', 'melody', 'counter', 'pad', 'arp', 'sample', 'chops',
]);


/**
 * Arc dynamique intra-phrase (v4) : une phrase jouée par un humain
 * n'est pas plate — elle se pose, monte vers son milieu, puis se
 * relâche avant la respiration. `t` = position 0..1 dans la phrase
 * réelle (entre deux silences), pas dans la mesure. Borné ±3,5 %.
 */
export function phraseArcFactor(t: number): number {
  return 0.94 + 0.12 * Math.sin(Math.PI * clamp(t, 0, 1));
}

/** Répétition de la même hauteur : léger relâchement, borné -5 %. */
export function repetitionFactor(repeats: number): number {
  return 1 - Math.min(0.05, Math.max(0, repeats) * 0.016);
}

/** Saut mélodique (>= quarte) : la note d'arrivée est portée, +4 % max. */
export function leapFactor(semitones: number): number {
  const a = Math.abs(semitones);
  return a < 5 ? 1 : 1 + Math.min(0.04, (a - 4) * 0.008);
}

export interface PerformanceStats {
  notes: number;
  /** écart-type du micro-timing ajouté, en pas */
  timingSd: number;
  /** écart-type relatif des vélocités après interprétation */
  velocitySd: number;
  bassLockedToKick: number;
  bassNotes: number;
  /** respirations posées avant une reprise (silence >= 4 pas) */
  breaths: number;
  /**
   * Corrélation placement/dynamique (-1..1) : négative attendue —
   * une note portée arrive un cheveu plus tôt, une note relâchée
   * traîne. C'est l'imperfection corrélée, pas du jitter indépendant.
   */
  timingVelocityCorrelation: number;
  /** liaisons legato posées (slide mono + chevauchements soutenus) */
  legatoLinks: number;
  /** notes communes liées entre accords au lieu d'être réattaquées */
  commonTonesMerged: number;
  /** respirations de souffle posées (vents/cuivres/chœur) */
  breathsTaken: number;
  /** notes retirées car physiquement impossibles simultanément */
  impossibleDropped: number;
  /** voicings repliés en jouable (drop-2 guitare, cluster grave) */
  voicingsRepaired: number;
  /** notes repliées par octave dans le registre confortable */
  rangeFolded: number;
  /** suites mitraillette accentuées comme une main */
  machineRunsShaped: number;
}

interface FamilyCounters {
  legatoLinks: number;
  commonTonesMerged: number;
  breathsTaken: number;
  impossibleDropped: number;
  voicingsRepaired: number;
  rangeFolded: number;
  machineRunsShaped: number;
}

const newCounters = (): FamilyCounters => ({
  legatoLinks: 0, commonTonesMerged: 0, breathsTaken: 0, impossibleDropped: 0,
  voicingsRepaired: 0, rangeFolded: 0, machineRunsShaped: 0,
});

/** Un voicing est-il injouable/boueux pour cette famille ? */
function voicingBad(pitches: number[], profile: InstrumentProfile): boolean {
  const ps = [...new Set(pitches)].sort((a, b) => a - b);
  if (ps.length < 2) return false;
  if (profile.maxSpan > 0 && ps[ps.length - 1] - ps[0] > profile.maxSpan) return true;
  for (let i = 1; i < ps.length; i++) {
    const gap = ps[i] - ps[i - 1];
    if (gap <= 2 && (ps[i - 1] < 50 || profile.clusterSensitive)) return true;
    if (gap === 1 && ps[i - 1] < 55) return true;
  }
  return false;
}

/**
 * Interprétation par famille d'instrument, en place sur les notes déjà
 * replacées au pocket. Retourne la liste filtrée (notes impossibles et
 * notes communes réattaquées retirées).
 */
function interpretFamily(
  played: Note[], track: Track, profile: InstrumentProfile,
  bpm: number, rng: Rng, counters: FamilyCounters,
): Note[] {
  let notes = [...played].sort((a, b) => a.step - b.step || a.pitch - b.pitch);

  // Registre franchement injouable : repli par octave (harmonie intacte).
  if (profile.range) {
    for (const n of notes) {
      const folded = foldIntoRange(n.pitch, profile.range);
      if (folded !== n.pitch) { n.pitch = folded; counters.rangeFolded++; }
    }
  }

  // Voicings jouables : guitare (clusters de piano), clusters graves
  // (boue piano/orgue), écarts démesurés. On essaie les gestes réels —
  // drop-2 (voix sous le chant à l'octave basse), voix intérieure
  // relevée d'une octave — classe de hauteur toujours intacte, sinon
  // retrait de la note de cluster.
  {
    const drop = new Set<Note>();
    for (const group of onsetGroups(notes)) {
      if (group.length < 3 || !voicingBad(group.map((n) => n.pitch), profile)) continue;
      const byPitch = [...group].sort((a, b) => a.pitch - b.pitch);
      const inner = byPitch.slice(1, -1);
      const moves: Array<[Note, number]> = [
        [byPitch[byPitch.length - 2], -12],
        ...inner.map((n) => [n, 12] as [Note, number]),
        ...inner.map((n) => [n, -12] as [Note, number]),
      ];
      let repaired = false;
      for (const [cand, delta] of moves) {
        if (!cand) continue;
        const trial = group.map((n) => (n === cand ? n.pitch + delta : n.pitch));
        const inRange = !profile.range
          || (cand.pitch + delta >= profile.range[0] - 4 && cand.pitch + delta <= profile.range[1] + 4);
        if (inRange && !voicingBad(trial, profile)) {
          cand.pitch += delta;
          counters.voicingsRepaired++;
          repaired = true;
          break;
        }
      }
      if (!repaired) {
        // Retirer la note haute du cluster le plus serré (jamais la
        // basse ni le chant) : l'accord reste, la main aussi.
        for (let i = 1; i < byPitch.length - 1; i++) {
          if (byPitch[i].pitch - byPitch[i - 1].pitch <= 2) {
            drop.add(byPitch[i]);
            counters.voicingsRepaired++;
            break;
          }
        }
      }
    }
    if (drop.size) notes = notes.filter((n) => !drop.has(n));
  }

  // Polyphonie impossible à l'attaque : garder basse + chant + voix
  // intérieures fortes, comme des doigts.
  {
    const keep = new Set<Note>();
    for (const group of onsetGroups(notes)) {
      const playable = selectPlayableGroup(group, profile.maxPoly);
      counters.impossibleDropped += group.length - playable.length;
      for (const n of playable) keep.add(n);
    }
    notes = notes.filter((n) => keep.has(n));
  }
  // Tenues qui s'empilent au-delà du possible (violoncelle à 3 voix
  // soutenues, section qui gonfle) : la voix la plus faible se tait à
  // l'entrée de la nouvelle. Mono choké exclu : le moteur coupe déjà.
  if (profile.polyMode === 'sounding' && profile.maxPoly > 1) {
    for (const group of onsetGroups(notes)) {
      const at = group[0].step;
      const active = notes.filter((n) => n.step < at - 0.26 && n.step + n.len > at + 0.26);
      const excess = active.length + group.length - profile.maxPoly;
      if (excess <= 0) continue;
      const weakest = [...active].sort((a, b) => a.vel - b.vel).slice(0, excess);
      for (const n of weakest) {
        n.len = Math.max(0.05, at - n.step);
        counters.impossibleDropped++;
      }
    }
  }

  // Notes communes liées : cordes/chœur/cuivres ne réattaquent pas une
  // hauteur tenue d'un accord à l'autre, ils la lient. Pas la nappe
  // synthé : sa réattaque est un swell voulu, et prolonger la note
  // au-delà de sa fin écrite casse l'invariant harmonie v6 (débordement
  // sur la mesure suivante).
  if (
    profile.legato === 'common'
    && ['cordes-frottees', 'choeur', 'cuivres'].includes(profile.family)
  ) {
    const groups = onsetGroups(notes);
    const drop = new Set<Note>();
    for (let gi = 1; gi < groups.length; gi++) {
      for (const n of groups[gi]) {
        const prev = groups[gi - 1].find(
          (p) => p.pitch === n.pitch && p.len >= 2 && p.step + p.len >= n.step - 1.01,
        );
        if (prev && !drop.has(prev)) {
          prev.len = Math.max(prev.len, n.step + n.len - prev.step);
          drop.add(n);
          counters.commonTonesMerged++;
        }
      }
    }
    if (drop.size) notes = notes.filter((n) => !drop.has(n));
  }

  // Respiration : vents/cuivres/chœur ne tiennent pas un souffle
  // infini. On pose une vraie respiration (silence ≥ 1,2 pas, relâche
  // avant, reprise douce) près d'une frontière de phrase.
  if (profile.breathSec) {
    const stepSec = 60 / Math.max(30, bpm) / 4;
    const breathSteps = profile.breathSec / stepSec;
    for (let iter = 0; iter < 6; iter++) {
      const intervals = notes
        .map((n) => [n.step, n.step + n.len] as [number, number])
        .sort((a, b) => a[0] - b[0]);
      if (!intervals.length) break;
      let spanStart = intervals[0][0];
      let spanEnd = intervals[0][1];
      let longSpan: [number, number] | null = null;
      for (const [s, e] of intervals.slice(1)) {
        if (s - spanEnd >= 1.5) {
          if (spanEnd - spanStart > breathSteps) { longSpan = [spanStart, spanEnd]; break; }
          spanStart = s; spanEnd = e;
        } else spanEnd = Math.max(spanEnd, e);
      }
      if (!longSpan && spanEnd - spanStart > breathSteps) longSpan = [spanStart, spanEnd];
      if (!longSpan) break;
      const target = longSpan[0] + breathSteps * 0.82;
      const groups = onsetGroups(notes).filter(
        (g) => g[0].step > longSpan![0] + breathSteps * 0.5 && g[0].step < longSpan![1] - 2,
      );
      if (!groups.length) break;
      const score = (x: Note[]) =>
        Math.abs(x[0].step - target) - (Math.round(x[0].step) % 16 === 0 ? 6 : Math.round(x[0].step) % 8 === 0 ? 3 : 0);
      const candidates = [...groups].sort((a, b) => score(a) - score(b));
      let cut = false;
      for (const chosen of candidates) {
        const at = chosen[0].step;
        // Silence de 2 pas : une vraie respiration, pas un trou d'attaque
        // (l'analyse compte un souffle à partir de 1,5 pas de silence).
        for (const n of notes) {
          if (n.step < at - 0.26 && n.step + n.len > at - 2) {
            n.len = Math.max(0.4, at - 2 - n.step);
            n.vel = clamp(n.vel * 0.93, 0.05, 1);
            cut = true;
          }
        }
        if (cut) {
          for (const n of chosen) n.vel = clamp(n.vel * 0.95, 0.05, 1);
          counters.breathsTaken++;
          break;
        }
      }
      if (!cut) break;
    }
  }

  // Legato mono audible : vents/cuivre solo/lead lient les notes qui se
  // touchent (slide = chaîne de hauteur du moteur), sauf réarticulation
  // idiomatique — même hauteur répétée, grand saut, temps fort accentué.
  // La basse garde ses slides d'agent (808), on n'y touche pas.
  if (profile.legato === 'slide' && profile.family !== 'basse') {
    const line = onsetGroups(notes).map((g) => g[0]);
    for (let i = 1; i < line.length; i++) {
      const prev = line[i - 1];
      const n = line[i];
      if (n.slide) continue;
      const gap = n.step - (prev.step + prev.len);
      const interval = Math.abs(n.pitch - prev.pitch);
      if (gap > 0.55 || gap < -1 || interval === 0 || interval > 12) continue;
      const strongBeat = Math.round(n.step) % 16 === 0 && n.vel >= prev.vel;
      const p = strongBeat ? 0.25 : interval <= 2 ? 0.78 : interval <= 7 ? 0.55 : 0.35;
      if (!rng.chance(p)) continue;
      if (gap > 0) prev.len += gap;
      n.slide = true;
      n.vel = clamp(n.vel * 0.96, 0.05, 1);
      counters.legatoLinks++;
      if (!n.ornament && interval <= 2 && rng.chance(0.25)) n.ornament = 'legato';
    }
  }
  // Legato des voix soutenues polyphoniques en ligne mélodique :
  // chevauchement bref, comme un archet qui change de corde.
  if (
    profile.legato === 'overlap'
    || (profile.legato === 'common' && ['melody', 'counter'].includes(track.role)
      && ['cordes-frottees', 'choeur', 'cuivres'].includes(profile.family))
  ) {
    const line = onsetGroups(notes).filter((g) => g.length === 1).map((g) => g[0]);
    for (let i = 1; i < line.length; i++) {
      const prev = line[i - 1];
      const n = line[i];
      const gap = n.step - (prev.step + prev.len);
      if (gap > 0.6 || gap < -0.3 || n.pitch === prev.pitch) continue;
      if (!rng.chance(0.7)) continue;
      prev.len += Math.min(0.3, gap + 0.18);
      counters.legatoLinks++;
      if (!n.ornament && Math.abs(n.pitch - prev.pitch) <= 2 && rng.chance(0.25)) {
        n.ornament = 'legato';
      }
    }
  }

  // Mitraillette accentuée comme une main : accent, relâche, rebond —
  // la répétition reste, la machine s'en va.
  // Seuil vélocité relâché : l'arc de phrase a déjà bougé les
  // vélocités, la suite écrite reste une mitraillette à accentuer.
  for (const run of machineGunRuns(notes, { velRange: 0.35 })) {
    const sorted = [...notes].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
    const velShape = [1.07, 0.93, 0.98, 0.9];
    const lenShape = [1, 0.82, 0.95, 0.78];
    run.forEach((idx, k) => {
      const n = sorted[idx];
      if (!n) return;
      n.vel = clamp(n.vel * velShape[k % 4], 0.05, 1);
      if (k > 0) {
        n.len = Math.max(0.2, n.len * lenShape[k % 4]);
        n.step += [0, 0.012, -0.008, 0.016][k % 4];
      }
    });
    counters.machineRunsShaped++;
  }

  // Ornements idiomatiques sobres, seulement là où aucun n'est écrit :
  // vibrato tardif des longues tenues soutenues, rasgueado occasionnel
  // des accords de guitare (étalement rendu par le scheduler).
  for (const n of notes) {
    if (!n.ornament && n.len >= 10
      && ['vents', 'cuivres', 'cordes-frottees', 'choeur'].includes(profile.family)) {
      n.ornament = 'vibrato';
    }
  }
  if (profile.family === 'guitare') {
    for (const group of onsetGroups(notes)) {
      if (group.length >= 3 && group.every((n) => !n.ornament) && rng.chance(0.2)) {
        for (const n of group) n.ornament = 'rasgueado';
      }
    }
  }

  return notes.sort((a, b) => a.step - b.step || a.pitch - b.pitch);
}

export function applyPerformance(
  project: Project,
  rng: Rng,
  opts: { energy?: number } = {},
): { project: Project; stats: PerformanceStats; lines: string[] } {
  const energy = clamp(opts.energy ?? 0.6, 0, 1);
  // Plus l'énergie est basse (mélancolique, monde lent), plus le jeu
  // traîne derrière le temps ; plus elle monte, plus ça pousse.
  const laidBack = 1.25 - energy * 0.6;

  const kickTrack = project.tracks.find((t) => t.role === 'kick');
  let notes = 0;
  let bassLocked = 0;
  let bassNotes = 0;
  let breaths = 0;
  const family = newCounters();
  const offsets: number[] = [];
  const vels: number[] = [];
  const velFactors: number[] = [];

  const patterns = project.patterns.map((pattern) => {
    // Fraction de pas du kick par pas entier : la basse copie le
    // placement réel du kick quand ils tombent ensemble (dialogue
    // kick/basse), au lieu d'être sur la grille pendant que le kick
    // respire à côté.
    const kickFrac = new Map<number, number>();
    if (kickTrack) {
      for (const n of pattern.notes[kickTrack.id] ?? []) {
        kickFrac.set(Math.round(n.step), n.step - Math.round(n.step));
      }
    }

    const outNotes: Record<string, Note[]> = { ...pattern.notes };
    for (const track of project.tracks) {
      if (!INTERPRETED.has(track.role)) continue;
      const src = pattern.notes[track.id];
      if (!src || src.length === 0) continue;

      const profile = instrumentProfileOf(track);
      const sorted = [...src].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
      // Dérive lente corrélée par piste : le placement glisse comme
      // chez un musicien, il ne saute pas au hasard note à note.
      const driftPhase = rng.float(0, Math.PI * 2);
      const driftAmp = rng.float(0.018, 0.034);
      const pocket = (POCKET[track.role] ?? 0) * laidBack;

      // Groupes d'accords (même pas) pour l'étalement et la voicing.
      const groups = new Map<number, Note[]>();
      for (const n of sorted) {
        const k = Math.round(n.step * 4);
        const g = groups.get(k) ?? [];
        g.push(n);
        groups.set(k, g);
      }

      // Phrases réelles (v4) : segments séparés par un silence >= 4 pas,
      // en suivant la fin la plus tardive (accords tenus compris). La
      // position dans la phrase pilote l'arc dynamique, pas la mesure.
      const phraseT = new Map<Note, number>();
      {
        let start = sorted[0].step;
        let maxEnd = sorted[0].step + sorted[0].len;
        let members: Note[] = [];
        const flush = () => {
          const span = Math.max(1, maxEnd - start);
          for (const m of members) {
            phraseT.set(m, members.length === 1 ? 0.35 : clamp((m.step - start) / span, 0, 1));
          }
          members = [];
        };
        for (const n of sorted) {
          if (members.length && n.step - maxEnd >= 4) {
            flush();
            start = n.step;
            maxEnd = n.step + n.len;
          }
          members.push(n);
          maxEnd = Math.max(maxEnd, n.step + n.len);
        }
        flush();
      }
      const melodic = ['melody', 'counter', 'arp', 'sample', 'chops'].includes(track.role);

      const played = sorted.map((n, i) => {
        const prev = sorted[i - 1];
        const next = sorted[i + 1];
        const restBefore = prev ? n.step - (prev.step + prev.len) : 99;
        const restAfter = next ? next.step - (n.step + n.len) : 99;
        const phraseStart = restBefore >= 4;
        const phraseEnd = restAfter >= 4;

        let offset: number;
        let locked = false;
        if (track.role === 'bass') {
          bassNotes++;
          const frac = kickFrac.get(Math.round(n.step));
          if (frac !== undefined && Math.abs(n.step - Math.round(n.step)) < 0.01) {
            offset = frac;
            locked = true;
            bassLocked++;
          } else {
            offset = 0.01 * laidBack;
          }
        } else {
          offset = pocket;
          // Plaqué d'accord : étalement selon la famille — cordes de
          // guitare balayées, section de cordes/chœur qui entre en
          // éventail, clavier quasi ensemble avec le chant un cheveu
          // devant (melody lead du pianiste).
          if (track.role === 'chords' || track.role === 'pad' || profile?.family === 'guitare') {
            const group = groups.get(Math.round(n.step * 4)) ?? [n];
            if (group.length > 1) {
              const rank = [...group].sort((a, b) => a.pitch - b.pitch).indexOf(n);
              if (profile?.family === 'guitare') offset += rank * 0.04;
              else if (profile?.family === 'clavier') {
                offset += rank === group.length - 1 ? -0.01 : rank * 0.012;
              } else if (profile && ['cordes-frottees', 'choeur', 'cuivres'].includes(profile.family)) {
                offset += rank * 0.032;
              } else offset += rank * (track.role === 'pad' ? 0.035 : 0.025);
            }
          }
          // Entrée de phrase : on se pose, légèrement derrière. Après
          // une vraie respiration (>= 8 pas), la reprise se pose encore
          // un cheveu plus tard : on ne rentre pas en trombe.
          if (phraseStart && (track.role === 'melody' || track.role === 'counter')) {
            offset += restBefore >= 8 ? 0.055 : 0.035;
          }
        }
        // Calée sur le kick, la basse ne dérive pas : le dialogue
        // kick/basse tient au placement commun.
        if (!locked) {
          offset += Math.sin(driftPhase + (n.step / Math.max(16, pattern.length)) * Math.PI * 2) * driftAmp;
          offset += rng.gauss() * 0.016;
        }
        // Le premier temps reste l'ancre du morceau.
        if (Math.round(n.step) % 16 === 0 && track.role === 'bass') offset = clamp(offset, -0.03, 0.045);
        offset = clamp(offset, -0.14, 0.18);

        // Dynamique de phrase : arc de 2 mesures (poids réduit) × arc
        // de la phrase réelle, accent d'entrée courte, reprise douce
        // après respiration, relâchement de fin, temps forts portés,
        // contretemps légers. La brillance suit ensuite cette vélocité
        // en continu dans les voix (velocityBrightness, voices.ts) :
        // timbre et dynamique bougent ensemble, jamais au hasard.
        const phrasePos = ((n.step % 32) + 32) % 32;
        const arcWeight = melodic ? 1 : 0.45;
        const arc = 1 + (phraseArcFactor(phraseT.get(n) ?? 0.35) - 1) * arcWeight;
        let vel = n.vel * (0.965 + 0.06 * Math.sin((phrasePos / 32) * Math.PI)) * arc;
        if (phraseStart && track.role !== 'pad') vel *= restBefore >= 8 ? 0.97 : 1.05;
        if (phraseEnd && track.role !== 'pad') vel *= restAfter >= 8 ? 0.93 : 0.95;
        // Contour mélodique : saut porté, répétition relâchée.
        if (melodic) {
          let repeats = 0;
          let prevOnset: Note | undefined;
          for (let j = i - 1; j >= 0; j--) {
            const p = sorted[j];
            if (p.step >= n.step - 0.01) continue;
            if (!prevOnset) prevOnset = p;
            if (p.pitch === n.pitch && n.step - p.step <= 8) repeats++;
            else break;
          }
          if (prevOnset) vel *= leapFactor(n.pitch - prevOnset.pitch);
          vel *= repetitionFactor(repeats);
        }
        const stepInt = Math.round(n.step);
        if (stepInt % 16 === 0) vel *= 1.03;
        else if (stepInt % 2 === 1) vel *= 0.97;
        // Voicing : la note du haut chante, les voix intérieures
        // accompagnent.
        if (track.role === 'chords' || track.role === 'pad') {
          const group = groups.get(Math.round(n.step * 4)) ?? [n];
          if (group.length > 1) {
            const byPitch = [...group].sort((a, b) => a.pitch - b.pitch);
            const rank = byPitch.indexOf(n);
            vel *= rank === byPitch.length - 1 ? 1.06 : rank === 0 ? 1.0 : 0.92;
          }
        }
        vel = clamp(vel * (1 + rng.gauss() * 0.035), 0.05, 1);

        // Imperfection corrélée : la dynamique et le placement bougent
        // ensemble (note portée = un cheveu devant, note relâchée =
        // un cheveu derrière), borné à ±0,008 pas. La basse calée sur
        // le kick ne bouge pas : le dialogue tient au placement commun.
        const velFactor = n.vel > 0.01 ? vel / n.vel : 1;
        if (!locked) {
          offset = clamp(offset - clamp(velFactor - 1, -0.12, 0.12) * 0.1, -0.14, 0.18);
          if (Math.round(n.step) % 16 === 0 && track.role === 'bass') {
            offset = clamp(offset, -0.02, 0.03);
          }
        }

        // Respiration : la dernière note d'une phrase se relâche avant
        // le silence, plus franchement avant une longue reprise.
        const breath = phraseEnd && n.len > 1 && track.role !== 'pad';
        if (breath) breaths++;
        const step = clamp(n.step + offset, 0, Math.max(0, pattern.length - 0.01));
        // Attaque en retard = durée raccourcie d'autant : la fin écrite
        // (changement d'accord, respiration, fin de phrase) ne bouge
        // pas. Sans cela, une note tenue jusqu'à la barre de mesure
        // (nappe len 15,9) déborde sur l'accord suivant dès que le
        // pocket dépasse la marge laissée par l'écriture.
        const late = Math.max(0, step - n.step);
        const len = Math.max(0.05, (breath ? n.len * (restAfter >= 8 ? 0.86 : 0.92) : n.len) - late);

        notes++;
        offsets.push(offset);
        vels.push(vel);
        velFactors.push(velFactor);
        return { ...n, step, vel, len };
      });
      outNotes[track.id] = profile
        ? interpretFamily(played, track, profile, project.bpm, rng, family)
        : played.sort((a, b) => a.step - b.step);
    }
    return { ...pattern, notes: outNotes };
  });

  const sd = (xs: number[]) => {
    if (xs.length < 2) return 0;
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  };
  const correlation = (() => {
    if (offsets.length < 3) return 0;
    const mo = offsets.reduce((a, b) => a + b, 0) / offsets.length;
    const mv = velFactors.reduce((a, b) => a + b, 0) / velFactors.length;
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let i = 0; i < offsets.length; i++) {
      xy += (offsets[i] - mo) * (velFactors[i] - mv);
      xx += (offsets[i] - mo) ** 2;
      yy += (velFactors[i] - mv) ** 2;
    }
    return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
  })();
  const stats: PerformanceStats = {
    notes,
    timingSd: sd(offsets),
    velocitySd: sd(vels),
    bassLockedToKick: bassLocked,
    bassNotes,
    breaths,
    timingVelocityCorrelation: correlation,
    legatoLinks: family.legatoLinks,
    commonTonesMerged: family.commonTonesMerged,
    breathsTaken: family.breathsTaken,
    impossibleDropped: family.impossibleDropped,
    voicingsRepaired: family.voicingsRepaired,
    rangeFolded: family.rangeFolded,
    machineRunsShaped: family.machineRunsShaped,
  };
  const familyBits = [
    family.legatoLinks ? `${family.legatoLinks} liaisons legato (vents/cordes)` : '',
    family.commonTonesMerged ? `${family.commonTonesMerged} notes communes liées` : '',
    family.breathsTaken ? `${family.breathsTaken} respirations de souffle` : '',
    family.voicingsRepaired ? `${family.voicingsRepaired} voicings rendus jouables` : '',
    family.impossibleDropped ? `${family.impossibleDropped} notes impossibles retirées` : '',
    family.rangeFolded ? `${family.rangeFolded} notes repliées dans le registre` : '',
    family.machineRunsShaped ? `${family.machineRunsShaped} suites mitraillette accentuées` : '',
  ].filter(Boolean).join(', ');
  const lines = [
    `Interprétation humaine : ${notes} notes mélodiques/basse replacées au pocket de chaque instrument (mélodie derrière le temps, arpège qui pousse, accords plaqués grave→aigu, arc dynamique dans chaque phrase, ${breaths} respirations avant reprise, placement et dynamique corrélés), basse calée sur le placement réel du kick ${bassLocked}/${bassNotes} fois.${familyBits ? ` Jeu par famille : ${familyBits}.` : ''} Dispersion de placement ±${stats.timingSd.toFixed(3)} pas, dynamique de phrase ±${(stats.velocitySd * 100).toFixed(0)} %. Tout reste éditable note à note.`,
  ];
  return { project: { ...project, patterns }, stats, lines };
}
