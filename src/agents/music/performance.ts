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
// (ce ne sont que des step/vel/len dans les patterns).

import type { Note, Project, TrackRole } from '../../core/types';
import type { Rng } from '../../core/random';

/** Pocket de base par rôle, en pas de double-croche (positif = laid-back). */
const POCKET: Partial<Record<TrackRole, number>> = {
  melody: 0.035,
  counter: 0.05,
  chords: 0.015,
  pad: 0.06,
  arp: -0.015,
  sample: 0.02,
  chops: 0.01,
};

const INTERPRETED: ReadonlySet<TrackRole> = new Set([
  'bass', 'chords', 'melody', 'counter', 'pad', 'arp', 'sample', 'chops',
]);

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export interface PerformanceStats {
  notes: number;
  /** écart-type du micro-timing ajouté, en pas */
  timingSd: number;
  /** écart-type relatif des vélocités après interprétation */
  velocitySd: number;
  bassLockedToKick: number;
  bassNotes: number;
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
  const offsets: number[] = [];
  const vels: number[] = [];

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

      const sorted = [...src].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
      // Dérive lente corrélée par piste : le placement glisse comme
      // chez un musicien, il ne saute pas au hasard note à note.
      const driftPhase = rng.float(0, Math.PI * 2);
      const driftAmp = rng.float(0.008, 0.016);
      const pocket = (POCKET[track.role] ?? 0) * laidBack;

      // Groupes d'accords (même pas) pour l'étalement et la voicing.
      const groups = new Map<number, Note[]>();
      for (const n of sorted) {
        const k = Math.round(n.step * 4);
        const g = groups.get(k) ?? [];
        g.push(n);
        groups.set(k, g);
      }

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
          // Plaqué d'accord : étalement grave → aigu, comme des doigts.
          if (track.role === 'chords' || track.role === 'pad') {
            const group = groups.get(Math.round(n.step * 4)) ?? [n];
            if (group.length > 1) {
              const rank = [...group].sort((a, b) => a.pitch - b.pitch).indexOf(n);
              offset += rank * (track.role === 'pad' ? 0.02 : 0.012);
            }
          }
          // Entrée de phrase : on se pose, légèrement derrière.
          if (phraseStart && (track.role === 'melody' || track.role === 'counter')) offset += 0.02;
        }
        // Calée sur le kick, la basse ne dérive pas : le dialogue
        // kick/basse tient au placement commun.
        if (!locked) {
          offset += Math.sin(driftPhase + (n.step / Math.max(16, pattern.length)) * Math.PI * 2) * driftAmp;
          offset += rng.gauss() * 0.008;
        }
        // Le premier temps reste l'ancre du morceau.
        if (Math.round(n.step) % 16 === 0 && track.role === 'bass') offset = clamp(offset, -0.02, 0.03);
        offset = clamp(offset, -0.09, 0.12);

        // Dynamique de phrase : arc de 2 mesures, accent d'entrée,
        // relâchement de fin, temps forts portés, contretemps légers.
        const phrasePos = ((n.step % 32) + 32) % 32;
        let vel = n.vel * (0.93 + 0.12 * Math.sin((phrasePos / 32) * Math.PI));
        if (phraseStart && track.role !== 'pad') vel *= 1.07;
        if (phraseEnd && track.role !== 'pad') vel *= 0.95;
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
        vel = clamp(vel * (1 + rng.gauss() * 0.02), 0.05, 1);

        // Respiration : la dernière note d'une phrase se relâche un
        // peu avant le silence, comme un souffle.
        const len = phraseEnd && n.len > 1 && track.role !== 'pad' ? n.len * 0.92 : n.len;

        notes++;
        offsets.push(offset);
        vels.push(vel);
        return { ...n, step: clamp(n.step + offset, 0, Math.max(0, pattern.length - 0.01)), vel, len };
      });
      outNotes[track.id] = played.sort((a, b) => a.step - b.step);
    }
    return { ...pattern, notes: outNotes };
  });

  const sd = (xs: number[]) => {
    if (xs.length < 2) return 0;
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  };
  const stats: PerformanceStats = {
    notes,
    timingSd: sd(offsets),
    velocitySd: sd(vels),
    bassLockedToKick: bassLocked,
    bassNotes,
  };
  const lines = [
    `Interprétation humaine : ${notes} notes mélodiques/basse replacées au pocket de chaque instrument (mélodie derrière le temps, arpège qui pousse, accords plaqués grave→aigu, phrases qui respirent), basse calée sur le placement réel du kick ${bassLocked}/${bassNotes} fois. Dispersion de placement ±${stats.timingSd.toFixed(3)} pas, dynamique de phrase ±${(stats.velocitySd * 100).toFixed(0)} %. Tout reste éditable note à note.`,
  ];
  return { project: { ...project, patterns }, stats, lines };
}
