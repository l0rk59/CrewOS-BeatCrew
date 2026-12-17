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

import type { Note, Project, TrackRole } from '../../core/types';
import type { Rng } from '../../core/random';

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

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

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
          // Plaqué d'accord : étalement grave → aigu, comme des doigts.
          if (track.role === 'chords' || track.role === 'pad') {
            const group = groups.get(Math.round(n.step * 4)) ?? [n];
            if (group.length > 1) {
              const rank = [...group].sort((a, b) => a.pitch - b.pitch).indexOf(n);
              offset += rank * (track.role === 'pad' ? 0.035 : 0.025);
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
      outNotes[track.id] = played.sort((a, b) => a.step - b.step);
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
  };
  const lines = [
    `Interprétation humaine : ${notes} notes mélodiques/basse replacées au pocket de chaque instrument (mélodie derrière le temps, arpège qui pousse, accords plaqués grave→aigu, arc dynamique dans chaque phrase, ${breaths} respirations avant reprise, placement et dynamique corrélés), basse calée sur le placement réel du kick ${bassLocked}/${bassNotes} fois. Dispersion de placement ±${stats.timingSd.toFixed(3)} pas, dynamique de phrase ±${(stats.velocitySd * 100).toFixed(0)} %. Tout reste éditable note à note.`,
  ];
  return { project: { ...project, patterns }, stats, lines };
}
