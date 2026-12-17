// Réalisme instrumental (vague « réalisme des instruments », lot D).
//
// Verdict Lorenzo 2026-12-17 22h06 : les instruments sonnent « trop faux
// instruments ». Diagnostic mesuré sur la base 5cd6219 : la couche
// d'interprétation (performance.ts) ne connaissait que le RÔLE de la
// piste (mélodie, accords…), jamais la FAMILLE de l'instrument qui la
// joue ; le scoring ne jugeait ni la polyphonie physiquement possible,
// ni le registre confortable du preset (SYNTH_PRESETS.range n'était lu
// que par l'écriture, jamais par la notation), ni la mitraillette
// (répétitions identiques), ni l'absence de respiration des vents.
// Résultat : une flûte pouvait jouer un accord de 4 notes sans respirer
// pendant 8 mesures, un violoncelle un cluster injouable, et le
// tournoi trouvait ça aussi bien qu'une ligne jouable.
//
// Ce module est la source unique des contraintes physiques par famille :
// polyphonie max, registre confortable, respiration, legato idiomatique,
// écart de voicing jouable. Il sert à trois endroits :
//   - performance.ts : interpréter/réparer dans les limites du réel
//     (legato mono en slide, notes communes liées, respirations posées,
//     polyphonie impossible ramenée au jouable, registre replié) ;
//   - scoring.ts : pénalité « faux instrument » discriminante ;
//   - ear.ts : l'oreille entend aussi si c'est jouable.
// Aucun code propriétaire copié : contraintes d'orchestration usuelles
// (registres pratiques, double-corde, 6 cordes de guitare, souffle des
// vents), sources citées au rapport de vague.

import type { Note, Project, Track } from '../../core/types';
import { SYNTH_PRESETS } from '../../core/presets';
import { clamp } from '../../core/util';

export type InstrumentFamily =
  | 'vents' // flûte, sax, clarinette, harmonica, sifflement : mono, souffle
  | 'cuivres' // trompette (mono) / cors (section) : souffle, fatigue
  | 'cordes-frottees' // cordes (section), violoncelle (solo, double-corde)
  | 'choeur' // voix : souffle, divisi borné
  | 'clavier' // piano, orgue, clavecin… : 10 doigts, pédale/résonance
  | 'guitare' // 6 cordes, écart de frettes, clusters impossibles
  | 'cordes-pincees' // harpe, koto, oud, sitar, kalimba…
  | 'percussion-melodique' // marimba, cloches, balafon… : mailloches
  | 'synth' // lead/pad/pluck synthétiques : pas de corps, bornes larges
  | 'basse'; // mono par construction

export interface InstrumentProfile {
  family: InstrumentFamily;
  /** libellé lisible (preset ou famille) */
  label: string;
  /** notes simultanées max physiquement (voir polyMode) */
  maxPoly: number;
  /**
   * sounding : les notes qui SONNENT ensemble comptent (vents, cordes
   * frottées, chœur — un chevauchement est une deuxième voix réelle).
   * onset : seules les attaques simultanées comptent (piano/guitare/
   * percussion : la résonance qui traîne n'est pas un doigt de plus).
   */
  polyMode: 'sounding' | 'onset';
  /** registre confortable MIDI du preset (null = pas de borne connue) */
  range: [number, number] | null;
  /** souffle max en secondes de son continu (null = pas de souffle) */
  breathSec: number | null;
  /**
   * legato idiomatique : slide = chaîne mono audible (timeline/voices),
   * overlap = chevauchement bref des voix soutenues, common = notes
   * communes liées entre accords, none = réarticulation naturelle.
   */
  legato: 'slide' | 'overlap' | 'common' | 'none';
  /** écart max d'un voicing simultané, demi-tons */
  maxSpan: number;
  /** clusters serrés physiquement impossibles / boueux (guitare, grave) */
  clusterSensitive: boolean;
  /** ligne monodique : les grands sauts très rapides sont suspects */
  monodic: boolean;
}

type ProfileSeed = Omit<InstrumentProfile, 'label' | 'range'>;

const VENTS: ProfileSeed = {
  family: 'vents', maxPoly: 1, polyMode: 'sounding', breathSec: 7,
  legato: 'slide', maxSpan: 0, clusterSensitive: true, monodic: true,
};
const CUIVRE_SOLO: ProfileSeed = {
  family: 'cuivres', maxPoly: 1, polyMode: 'sounding', breathSec: 6,
  legato: 'slide', maxSpan: 0, clusterSensitive: true, monodic: true,
};
const CUIVRES_SECTION: ProfileSeed = {
  family: 'cuivres', maxPoly: 4, polyMode: 'sounding', breathSec: 6.5,
  legato: 'common', maxSpan: 28, clusterSensitive: false, monodic: false,
};
const CORDES_SECTION: ProfileSeed = {
  family: 'cordes-frottees', maxPoly: 6, polyMode: 'sounding', breathSec: null,
  legato: 'common', maxSpan: 36, clusterSensitive: false, monodic: false,
};
const CORDES_SOLO: ProfileSeed = {
  // violoncelle solo : double-corde soutenue = 2, au-delà c'est un accord
  // plaqué bref, pas une tenue — la borne soutenue est 2.
  family: 'cordes-frottees', maxPoly: 2, polyMode: 'sounding', breathSec: null,
  legato: 'overlap', maxSpan: 24, clusterSensitive: true, monodic: true,
};
const CHOEUR: ProfileSeed = {
  family: 'choeur', maxPoly: 8, polyMode: 'sounding', breathSec: 7,
  legato: 'common', maxSpan: 30, clusterSensitive: false, monodic: false,
};
const CLAVIER: ProfileSeed = {
  family: 'clavier', maxPoly: 10, polyMode: 'onset', breathSec: null,
  legato: 'common', maxSpan: 38, clusterSensitive: false, monodic: false,
};
const ORGUE: ProfileSeed = { ...CLAVIER, legato: 'common', maxSpan: 38 };
const GUITARE: ProfileSeed = {
  // 6 cordes = 6 notes max, une par corde ; un cluster serré (3 notes
  // dans un ton) est injouable même s'il tient sur un piano.
  family: 'guitare', maxPoly: 6, polyMode: 'onset', breathSec: null,
  legato: 'none', maxSpan: 26, clusterSensitive: true, monodic: false,
};
const PINCEES: ProfileSeed = {
  family: 'cordes-pincees', maxPoly: 6, polyMode: 'onset', breathSec: null,
  legato: 'none', maxSpan: 32, clusterSensitive: false, monodic: false,
};
const PINCEES_PETITES: ProfileSeed = { ...PINCEES, maxPoly: 3, maxSpan: 24 };
const PERC_MELO: ProfileSeed = {
  family: 'percussion-melodique', maxPoly: 4, polyMode: 'onset', breathSec: null,
  legato: 'none', maxSpan: 30, clusterSensitive: false, monodic: false,
};
const PERC_MELO_2: ProfileSeed = { ...PERC_MELO, maxPoly: 2, maxSpan: 26 };
const SYNTH_MONO: ProfileSeed = {
  family: 'synth', maxPoly: 1, polyMode: 'sounding', breathSec: null,
  legato: 'slide', maxSpan: 0, clusterSensitive: true, monodic: true,
};
const SYNTH_POLY: ProfileSeed = {
  family: 'synth', maxPoly: 8, polyMode: 'sounding', breathSec: null,
  legato: 'common', maxSpan: 38, clusterSensitive: false, monodic: false,
};

/** Profil par preset synthé. Tout preset de SYNTH_PRESETS doit y être. */
const byProfile = (seed: ProfileSeed, ids: string): Record<string, ProfileSeed> =>
  Object.fromEntries(ids.split(' ').map((id) => [id, seed]));
const PRESET_PROFILES: Record<string, ProfileSeed> = {
  ...byProfile(CLAVIER, 'piano epiano wurli harpsichord clav celesta fmkeys synthkeys'),
  ...byProfile(ORGUE, 'organ jazzorgan houseorgan organfull'),
  accordion: { ...CLAVIER, maxPoly: 8 },
  ...byProfile(PERC_MELO_2, 'bells musicbox tubular glockenspiel saron gender'),
  ...byProfile(PERC_MELO, 'xylophone marimba vibraphone steelpan balafon'),
  handpan: { ...PERC_MELO, maxPoly: 3 },
  gong: { ...PERC_MELO_2, maxPoly: 1 },
  ...byProfile(SYNTH_POLY, 'pluck pad glasspad darkpad supersaw supersawcurve'),
  ...byProfile(SYNTH_MONO, 'lead squarelead sawlead'),
  ...byProfile(GUITARE, 'guitar nylon eguitar'),
  harp: { ...PINCEES, maxPoly: 10, maxSpan: 40 },
  ...byProfile(PINCEES, 'koto guzheng qanun kora'),
  ...byProfile({ ...PINCEES, maxPoly: 3 }, 'oud sitar'),
  ...byProfile(PINCEES_PETITES, 'ngoni kalimba mbira'),
  tanpura: { ...PINCEES, maxPoly: 2 },
  ...byProfile(CORDES_SECTION, 'strings stringmachine'),
  cello: CORDES_SOLO,
  pizzicato: { ...CORDES_SECTION, legato: 'none', polyMode: 'onset' },
  ...byProfile(CHOEUR, 'choir choiroo choirmorph'),
  ...byProfile(VENTS, 'flute sax clarinet harmonica whistle'),
  brass: CUIVRE_SOLO, horns: CUIVRES_SECTION,
};

const BASS_PROFILE: ProfileSeed = {
  family: 'basse', maxPoly: 1, polyMode: 'sounding', breathSec: null,
  legato: 'slide', maxSpan: 0, clusterSensitive: true, monodic: true,
};

/**
 * Profil physique d'une piste, ou null si ce n'est pas un instrument
 * pitché jugeable (batterie, sampler/sample/chops, voix audio, fx).
 * Une banque importée (SF2/SFZ) garde le profil de son preset interne :
 * c'est l'instrument nommé qui borne le jeu, pas le format de fichier.
 */
export function instrumentProfileOf(track: Track): InstrumentProfile | null {
  if (track.kind === 'bass' || track.role === 'bass') {
    // Basse acoustique/doigts/médiator : même mono, registre plus étroit
    // que la 808 synthétique qui descend sous le réel.
    const acoustic = ['upright', 'finger', 'pick', 'muted'].includes(track.bass?.type ?? '');
    return {
      ...BASS_PROFILE, label: track.bass?.preset ?? 'basse',
      range: acoustic ? [28, 55] : [24, 60],
    };
  }
  if (track.kind !== 'synth' || !track.synth) return null;
  if (['sample', 'chops', 'voice', 'audio', 'fx'].includes(track.role)) return null;
  const preset = track.synth.preset;
  const info = SYNTH_PRESETS[preset];
  const seed = PRESET_PROFILES[preset]
    ?? (track.synth.mono ? SYNTH_MONO : SYNTH_POLY);
  // Tanpura : le bourdon s'écrit en voicing ouvert, sommet à l'octave
  // au-dessus du registre « confortable » du preset (v9, testé) — le
  // replier détruirait l'écriture du blueprint, pas un faux instrument.
  const range = preset === 'tanpura' ? [36, 76] as [number, number] : info?.range ?? null;
  return { ...seed, label: info?.label ?? preset, range };
}

/** Presets sans profil explicite (doit rester vide, testé). */
export function presetsWithoutProfile(): string[] {
  return Object.keys(SYNTH_PRESETS).filter((p) => !PRESET_PROFILES[p]);
}

// ------------------------------------------------------------------ analyse

export interface InstrumentTrackReport {
  trackId: string;
  role: string;
  label: string;
  family: InstrumentFamily;
  notes: number;
  /** part des notes en excès de polyphonie (0..1) */
  polyExcessShare: number;
  /** part des notes hors registre confortable, pondérée par la distance */
  rangeSeverityShare: number;
  /** part des groupes simultanés au voicing injouable/boueux */
  voicingBadShare: number;
  /** part des notes en mitraillette (répétitions identiques régulières) */
  machineShare: number;
  /** vélocités plates sur une piste fournie (absence de variation) */
  flatVelocity: boolean;
  /** part du temps sonore au-delà du souffle (vents/cuivres/chœur) */
  breathExcessShare: number;
  /** part des transitions en saut quasi impossible à ce tempo de doigts */
  leapShare: number;
}

export interface InstrumentRealism {
  /** 0..100, 100 = entièrement jouable et varié (null si rien à juger) */
  score: number | null;
  /** points de pénalité « faux instrument » (100 - score) */
  penalty: number;
  notes: number;
  tracks: InstrumentTrackReport[];
  /** résumé lisible, en français */
  lines: string[];
}

const sd = (xs: number[]): number => {
  if (xs.length < 2) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
};

/** Groupes d'attaques simultanées (tolérance d'interprétation incluse). */
export function onsetGroups(notes: Note[]): Note[][] {
  const sorted = [...notes].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  const groups: Note[][] = [];
  for (const n of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(n.step - last[0].step) <= 0.26) last.push(n);
    else groups.push([n]);
  }
  return groups;
}

/**
 * Mitraillette : suite d'au moins 4 attaques de la même hauteur, à
 * intervalle régulier court (≤ 2,5 pas) et vélocité quasi identique.
 * Un humain qui répète accentue, relâche, respire — la machine, non.
 * Retourne les indices (dans la liste triée par pas) des notes en suite.
 */
export function machineGunRuns(notes: Note[], opts: { velRange?: number } = {}): number[][] {
  const sorted = [...notes].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  // Une ligne = une attaque par pas (la plus aiguë si accord) : la
  // mitraillette se juge sur la ligne entendue, pas sur chaque voix.
  const line: Array<{ step: number; pitch: number; vel: number; idx: number }> = [];
  sorted.forEach((n, idx) => {
    const last = line[line.length - 1];
    if (last && Math.abs(n.step - last.step) <= 0.26) {
      if (n.pitch > last.pitch) line[line.length - 1] = { step: n.step, pitch: n.pitch, vel: n.vel, idx };
    } else line.push({ step: n.step, pitch: n.pitch, vel: n.vel, idx });
  });
  const runs: number[][] = [];
  let run: typeof line = [];
  const flush = () => {
    if (run.length >= 4) {
      const vels = run.map((n) => n.vel);
      const iois = run.slice(1).map((n, i) => n.step - run[i].step);
      const meanIoi = iois.reduce((a, b) => a + b, 0) / iois.length;
      const regular = meanIoi > 0 && sd(iois) / meanIoi <= 0.12;
      const flat = Math.max(...vels) - Math.min(...vels) <= (opts.velRange ?? 0.07);
      if (regular && flat) runs.push(run.map((n) => n.idx));
    }
    run = [];
  };
  for (const n of line) {
    const prev = run[run.length - 1];
    const ioi = prev ? n.step - prev.step : 0;
    if (prev && n.pitch === prev.pitch && ioi >= 0.4 && ioi <= 2.6) run.push(n);
    else { flush(); run = [n]; }
  }
  flush();
  return runs;
}

function analyzeTrack(
  track: Track, profile: InstrumentProfile, patterns: Project['patterns'], bpm: number,
): InstrumentTrackReport {
  let notes = 0;
  let polyExcess = 0;
  let rangeSeverity = 0;
  let voicingGroups = 0;
  let voicingBad = 0;
  let machineNotes = 0;
  let breathExcessSteps = 0;
  let soundingSteps = 0;
  let leaps = 0;
  let transitions = 0;
  const allVels: number[] = [];
  const stepSec = 60 / Math.max(30, bpm) / 4;
  const breathSteps = profile.breathSec ? profile.breathSec / stepSec : null;

  for (const pattern of patterns) {
    const list = pattern.notes[track.id] ?? [];
    if (!list.length) continue;
    notes += list.length;
    allVels.push(...list.map((n) => n.vel));
    const groups = onsetGroups(list);

    // Polyphonie : excès au-delà du physiquement possible + doublons
    // d'unisson sur la même piste (deux fois la même note = faux doublage).
    for (const group of groups) {
      const seen = new Set<number>();
      for (const n of group) {
        if (seen.has(n.pitch)) polyExcess += 1;
        seen.add(n.pitch);
      }
      // Mono à slide (vents, cuivre solo, basse, lead) : le moteur choke
      // la voix précédente, un chevauchement de durées est un legato,
      // pas une deuxième voix. Seul l'accord simultané est impossible.
      const monoChoked = profile.maxPoly === 1 && profile.legato === 'slide';
      if (profile.polyMode === 'onset' || monoChoked) {
        polyExcess += Math.max(0, group.length - profile.maxPoly);
      } else {
        const at = group[0].step;
        const active = list.filter((n) => n.step <= at + 0.01 && n.step + n.len > at + 0.26).length;
        // L'excès est compté une fois par groupe d'attaque, pas par note
        // tenue : une tenue impossible coûte, elle ne coûte pas 10 fois.
        polyExcess += Math.max(0, active - profile.maxPoly);
      }
      if (group.length >= 2) {
        voicingGroups++;
        const pitches = [...new Set(group.map((n) => n.pitch))].sort((a, b) => a - b);
        const span = pitches[pitches.length - 1] - pitches[0];
        let bad = profile.maxSpan > 0 && span > profile.maxSpan;
        for (let i = 1; i < pitches.length; i++) {
          const gap = pitches[i] - pitches[i - 1];
          // Cluster serré dans le grave : boue pour tout le monde.
          // Sur guitare, cluster serré partout : doigts impossibles.
          if (gap <= 2 && (pitches[i - 1] < 50 || profile.clusterSensitive)) bad = true;
          if (gap === 1 && pitches[i - 1] < 55) bad = true;
        }
        if (bad) voicingBad++;
      }
    }

    if (profile.range) {
      const [lo, hi] = profile.range;
      for (const n of list) {
        const dist = n.pitch < lo ? lo - n.pitch : n.pitch > hi ? n.pitch - hi : 0;
        if (dist > 0) rangeSeverity += Math.min(1, dist / 8);
      }
    }

    machineNotes += machineGunRuns(list).reduce((a, r) => a + r.length, 0);

    if (breathSteps) {
      const intervals = list
        .map((n) => [n.step, n.step + n.len] as [number, number])
        .sort((a, b) => a[0] - b[0]);
      let start = intervals[0][0];
      let end = intervals[0][1];
      const flushSpan = () => {
        const span = end - start;
        soundingSteps += span;
        if (span > breathSteps) breathExcessSteps += span - breathSteps;
      };
      for (const [s, e] of intervals.slice(1)) {
        // Un silence d'au moins 1,5 pas est une respiration possible.
        if (s - end >= 1.5) { flushSpan(); start = s; end = e; }
        else end = Math.max(end, e);
      }
      flushSpan();
    }

    if (profile.monodic) {
      const line = groups.map((g) => g.reduce((a, n) => (n.pitch > a.pitch ? n : a), g[0]));
      for (let i = 1; i < line.length; i++) {
        const ioi = line[i].step - line[i - 1].step;
        if (ioi <= 0.26) continue;
        transitions++;
        const leap = Math.abs(line[i].pitch - line[i - 1].pitch);
        if ((leap > 14 && ioi <= 2) || (leap > 19 && ioi <= 4)) leaps++;
      }
    }
  }

  return {
    trackId: track.id, role: track.role, label: profile.label, family: profile.family,
    notes,
    polyExcessShare: notes ? clamp(polyExcess / notes) : 0,
    rangeSeverityShare: notes ? clamp(rangeSeverity / notes) : 0,
    voicingBadShare: voicingGroups ? voicingBad / voicingGroups : 0,
    machineShare: notes ? clamp(machineNotes / notes) : 0,
    flatVelocity: allVels.length >= 12 && sd(allVels) < 0.02,
    breathExcessShare: soundingSteps ? clamp(breathExcessSteps / soundingSteps) : 0,
    leapShare: transitions ? leaps / transitions : 0,
  };
}

/**
 * Réalisme instrumental d'un projet entier : ce qu'un musicien pourrait
 * réellement jouer, et avec quelle variation. Pondéré par le nombre de
 * notes de chaque piste pitchée ; batterie/samples exclus.
 */
export function analyzeInstrumentRealism(
  project: Project, opts: { roles?: string[]; patterns?: Project['patterns'] } = {},
): InstrumentRealism {
  const tracks: InstrumentTrackReport[] = [];
  for (const track of project.tracks) {
    if (opts.roles && !opts.roles.includes(track.role)) continue;
    const profile = instrumentProfileOf(track);
    if (!profile) continue;
    const report = analyzeTrack(track, profile, opts.patterns ?? project.patterns, project.bpm);
    if (report.notes > 0) tracks.push(report);
  }
  const notes = tracks.reduce((a, t) => a + t.notes, 0);
  if (!notes) return { score: null, penalty: 0, notes: 0, tracks, lines: [] };
  const w = (pick: (t: InstrumentTrackReport) => number) =>
    tracks.reduce((a, t) => a + pick(t) * t.notes, 0) / notes;
  const poly = w((t) => t.polyExcessShare);
  const range = w((t) => t.rangeSeverityShare);
  const voicing = w((t) => t.voicingBadShare);
  const machine = w((t) => t.machineShare);
  const flat = w((t) => (t.flatVelocity ? 1 : 0));
  const breath = w((t) => t.breathExcessShare);
  const leap = w((t) => t.leapShare);
  // Poids calibrés sur mesures avant/après (scripts/eval/instruments.ts) :
  // l'impossible (polyphonie, registre injouable, souffle dépassé) coûte
  // plus cher que le simplement mécanique (mitraillette, vélocité plate).
  const penalty = clamp(
    poly * 150 + range * 95 + breath * 90 + machine * 65
    + voicing * 38 + flat * 45 + leap * 65,
    0, 88,
  );
  const lines: string[] = [];
  const worst = [...tracks].sort((a, b) =>
    (b.polyExcessShare + b.rangeSeverityShare + b.machineShare + b.breathExcessShare)
    - (a.polyExcessShare + a.rangeSeverityShare + a.machineShare + a.breathExcessShare))[0];
  if (poly > 0.02) lines.push(`polyphonie impossible sur ${worst.label} (${Math.round(worst.polyExcessShare * 100)} % de notes en trop pour l’instrument)`);
  if (range > 0.02) lines.push(`registre hors confort de l’instrument (${Math.round(range * 100)} % pondéré)`);
  if (machine > 0.03) lines.push(`mitraillette : ${Math.round(machine * 100)} % de répétitions identiques régulières`);
  if (breath > 0.03) lines.push(`vents/chœur sans respiration (${Math.round(breath * 100)} % du temps sonore au-delà du souffle)`);
  if (voicing > 0.05) lines.push(`voicings injouables/boueux (${Math.round(voicing * 100)} % des accords simultanés)`);
  if (flat > 0.1) lines.push('vélocités plates : aucune variation de jeu');
  if (!lines.length) lines.push('jeu instrumental jouable et varié');
  return {
    score: Math.round((100 - penalty) * 10) / 10,
    penalty: Math.round(penalty * 10) / 10,
    notes, tracks, lines,
  };
}

/**
 * Replie une hauteur par octaves dans le registre confortable quand elle
 * en est franchement sortie (> marge) et que le repli y retombe. La
 * classe de hauteur, donc l'harmonie, ne change jamais.
 */
export function foldIntoRange(pitch: number, range: [number, number], margin = 6): number {
  const [lo, hi] = range;
  if (pitch >= lo - margin && pitch <= hi + margin) return pitch;
  let p = pitch;
  while (p > hi) p -= 12;
  while (p < lo) p += 12;
  return p >= lo - margin && p <= hi + margin ? p : pitch;
}

/**
 * Choisit les notes jouables d'un groupe simultané trop fourni : la
 * basse et le chant (extrêmes) d'abord, puis les voix intérieures les
 * plus fortes. Ce qu'un musicien garderait sous les doigts.
 */
export function selectPlayableGroup(group: Note[], maxPoly: number): Note[] {
  if (group.length <= maxPoly) return group;
  const byPitch = [...group].sort((a, b) => a.pitch - b.pitch);
  const keep = new Set<Note>([byPitch[0], byPitch[byPitch.length - 1]]);
  const inner = byPitch.slice(1, -1).sort((a, b) => b.vel - a.vel);
  for (const n of inner) {
    if (keep.size >= maxPoly) break;
    keep.add(n);
  }
  // maxPoly = 1 : le chant gagne sur la basse du groupe.
  if (maxPoly === 1) return [byPitch[byPitch.length - 1]];
  return group.filter((n) => keep.has(n));
}
