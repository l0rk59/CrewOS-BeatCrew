// Moteurs réels LivePad / JamRoom / PromoClipLab / VisualLab (vague
// infinité, lot modules). Avant : grille de pads partagée, réponse jam
// fixe [57,60,64,67], canvas promo statique, visuel en barres figées —
// étiquetés « aperçu ». Ici, des moteurs purs et déterministes branchés
// sur les données réelles (grille jouée, tonalité du projet, sections et
// densités du morceau ouvert), testables sans navigateur. Les panneaux
// ne font que jouer/rendre/exporter ce que ces moteurs décident.
// Aucune parole, aucun réseau, aucune mesure inventée.

import { SCALES, isMinorScale, mod } from '../../core/theory';
import type { KeySignature, Project } from '../../core/types';
import type { MidiNote } from './phase';

// ------------------------------------------------------------------ commun

/** RNG déterministe (mulberry32) : même graine = même scène/réponse. */
export function seededRng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export interface GrooveAnalysis {
  activeSteps: number;
  /** part des pas actifs sur les 16 */
  density: number;
  /** part des frappes hors temps (pas impairs ou croches décalées) */
  syncopation: number;
  downbeatHits: number;
  /** verdict FR honnête, dérivé des chiffres ci-dessus */
  verdict: string;
}

export function analyzeGroove(steps: boolean[]): GrooveAnalysis {
  const active = steps.map((on, i) => (on ? i : -1)).filter((i) => i >= 0);
  const density = active.length / Math.max(1, steps.length);
  const off = active.filter((i) => i % 2 === 1).length;
  const syncopation = active.length ? off / active.length : 0;
  const downbeatHits = active.filter((i) => i % 4 === 0).length;
  const verdict = active.length === 0
    ? 'Grille vide : joue ou active des pas, les agents construiront autour.'
    : density < 0.25
      ? 'Groove aéré : beaucoup d’espace pour la réponse des agents.'
      : syncopation > 0.45
        ? 'Groove très syncopé : les agents répondront sur les temps pour équilibrer.'
        : density > 0.7
          ? 'Groove dense : les agents allégeront leur réponse pour ne pas écraser.'
          : 'Groove équilibré entre temps et contretemps.';
  return { activeSteps: active.length, density, syncopation, downbeatHits, verdict };
}

// ------------------------------------------------------------------ LivePad

export interface LiveScene {
  id: 'A' | 'B' | 'C' | 'D';
  name: string;
  role: string;
  steps: boolean[];
  /** vélocités 0..1 par pas (0 si pas inactif) */
  velocities: number[];
  swing: number;
}

const baseVelocities = (steps: boolean[]): number[] =>
  steps.map((on, i) => (!on ? 0 : i % 4 === 0 ? 1 : i % 2 === 0 ? 0.8 : 0.55));

/**
 * Quatre scènes de performance dérivées de TA grille (pas d'un preset) :
 * A = ta grille, B = variation (rotation + ghost notes), C = breakdown
 * (temps forts seuls, respiration), D = build (densification + fill de
 * fin de mesure). Déterministe à graine égale ; A ne modifie jamais la
 * grille d'origine.
 */
export function buildScenes(baseSteps: boolean[], seed = 1): LiveScene[] {
  const base = Array.from({ length: 16 }, (_, i) => !!baseSteps[i]);
  const rng = seededRng(seed ^ 0x11fe);
  const groove = analyzeGroove(base);

  const b = base.map((on, i) => {
    const rotated = base[(i + 14) % 16]!;
    if (on && i % 4 !== 0 && rng() < 0.25) return false; // respiration
    return on || (rotated && rng() < 0.5);
  });
  // ghost notes sur les doubles-croches libres, vélocité faible
  const bVel = baseVelocities(b).map((v, i) => (b[i] && !base[i] ? Math.min(v, 0.4) : v));

  const c = base.map((on, i) => on && (i % 8 === 0 || i === 12));
  if (!c.some(Boolean)) { c[0] = true; c[8] = true; }

  const d = base.map((on, i) => on || i >= 12 || (i % 2 === 1 && rng() < 0.6));
  const dVel = baseVelocities(d).map((v, i) => (i >= 12 ? 0.55 + (i - 12) * 0.14 : v));

  const swing = Math.round(50 + groove.syncopation * 14);
  return [
    { id: 'A', name: 'Scène A — ta grille', role: 'référence', steps: base, velocities: baseVelocities(base), swing },
    { id: 'B', name: 'Scène B — variation', role: 'ghost notes + rotation', steps: b, velocities: bVel, swing },
    { id: 'C', name: 'Scène C — breakdown', role: 'respiration, temps forts', steps: c, velocities: baseVelocities(c), swing: 50 },
    { id: 'D', name: 'Scène D — build', role: 'densification + fill', steps: d, velocities: dVel, swing },
  ];
}

export interface PadHit {
  pad: number;
  /** ms depuis le début de l'enregistrement de la prise */
  atMs: number;
  /** 0..1 si mesurée (pression/position), sinon déduite de l'accent */
  velocity?: number;
}

export interface TakeNote {
  pad: number;
  /** pas (double-croche) dans la boucle, fractionnaire si quantification partielle */
  step: number;
  /** 1..127 */
  velocity: number;
}

export interface QuantizedTake {
  notes: TakeNote[];
  bars: number;
  bpm: number;
  strength: number;
  /** écart moyen avant quantification, en ms — mesuré, pas inventé */
  meanDeviationMs: number;
  hitsReceived: number;
  hitsKept: number;
}

/**
 * Quantification d'une prise jouée aux pads : chaque frappe est ramenée
 * vers la grille des doubles-croches avec la force demandée (1 = grille
 * stricte, 0 = jeu brut bouclé), bouclée sur `bars` mesures, doublons
 * même pad/pas fusionnés en gardant la plus forte. La vélocité absente
 * est déduite de l'accent métrique (temps fort > croche > double).
 */
export function quantizeTake(
  hits: PadHit[], bpm: number, bars = 1, strength = 1,
): QuantizedTake {
  const safeBpm = Math.max(40, Math.min(240, bpm || 120));
  const safeBars = Math.max(1, Math.min(8, Math.round(bars)));
  const s = clamp01(strength);
  const stepMs = 60000 / safeBpm / 4;
  const totalSteps = safeBars * 16;
  let deviation = 0;
  const byKey = new Map<string, TakeNote>();
  for (const hit of hits) {
    if (!Number.isFinite(hit.atMs) || hit.atMs < 0) continue;
    const rawStep = hit.atMs / stepMs;
    const nearest = Math.round(rawStep);
    deviation += Math.abs(rawStep - nearest) * stepMs;
    const blended = rawStep + (nearest - rawStep) * s;
    const step = ((blended % totalSteps) + totalSteps) % totalSteps;
    const gridStep = Math.round(step) % totalSteps;
    const accent = gridStep % 4 === 0 ? 112 : gridStep % 2 === 0 ? 92 : 70;
    const velocity = hit.velocity !== undefined
      ? Math.max(1, Math.min(127, Math.round(clamp01(hit.velocity) * 127)))
      : accent;
    const key = `${hit.pad}:${gridStep}`;
    const prev = byKey.get(key);
    if (!prev || velocity > prev.velocity) {
      byKey.set(key, { pad: hit.pad, step: Math.round(step * 1000) / 1000, velocity });
    }
  }
  const notes = [...byKey.values()].sort((a, b) => a.step - b.step || a.pad - b.pad);
  return {
    notes, bars: safeBars, bpm: safeBpm, strength: s,
    meanDeviationMs: hits.length ? Math.round((deviation / hits.length) * 10) / 10 : 0,
    hitsReceived: hits.length, hitsKept: notes.length,
  };
}

/** Pads 0..15 → notes MIDI batterie (GM) selon la rangée de recettes. */
export const PAD_MIDI_NOTES = [36, 38, 42, 39, 43, 45, 47, 49, 36, 38, 42, 39, 43, 45, 47, 49];

export function takeToMidiNotes(take: QuantizedTake): MidiNote[] {
  return take.notes.map((n) => ({
    note: PAD_MIDI_NOTES[mod(n.pad, 16)]!,
    start: n.step / 4,
    duration: 0.22,
    velocity: n.velocity,
    channel: 9,
  }));
}

export function sceneToMidiNotes(scene: LiveScene): MidiNote[] {
  return scene.steps.flatMap((on, i) => (on ? [{
    note: PAD_MIDI_NOTES[i]!,
    start: i / 4,
    duration: 0.22,
    velocity: Math.max(1, Math.round((scene.velocities[i] ?? 0.8) * 127)),
    channel: 9,
  }] : []));
}

/**
 * Plan de transition quantifiée entre scènes : on ne coupe jamais en
 * plein pas — attente jusqu'à la prochaine mesure, fondu sur le dernier
 * temps, fill optionnel si on monte vers le build.
 */
export function sceneTransition(
  from: LiveScene, to: LiveScene, currentStep: number,
): { waitSteps: number; fadeSteps: number; fill: boolean; label: string } {
  const pos = mod(Math.floor(currentStep), 16);
  const waitSteps = pos === 0 ? 16 : 16 - pos;
  const fill = to.id === 'D' || (to.id === 'A' && from.id === 'C');
  return {
    waitSteps,
    fadeSteps: 4,
    fill,
    label: `${from.id} → ${to.id} à la prochaine mesure (dans ${waitSteps} pas)${fill ? ', fill de transition' : ''}, fondu sur le dernier temps.`,
  };
}

// ------------------------------------------------------------------ JamRoom

export interface JamNote {
  step: number;
  pitch: number;
  vel: number;
  len: number;
}

export interface JamResponse {
  round: number;
  bars: number;
  bpm: number;
  /** accords par mesure, noms FR courts (ex. « La m ») */
  chords: string[];
  bass: JamNote[];
  melody: JamNote[];
  /** frappes batterie complémentaires : pas + recette */
  drums: Array<{ step: number; recipe: 'kick' | 'snare' | 'hat'; vel: number }>;
  density: number;
  explanation: string;
}

const NOTE_FR = ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];

/**
 * Réponse des agents à TA grille, dans la tonalité du projet : basse sur
 * la progression (i–VI–III–VII en mineur, I–V–vi–IV en majeur), mélodie
 * en gamme placée dans les respirations de ta grille (complément, pas
 * superposition), batterie qui complète sans doubler tes temps forts.
 * Chaque round monte en densité ; déterministe à graine égale.
 */
export function jamResponse(opts: {
  userSteps: boolean[];
  bpm: number;
  key: KeySignature;
  round?: number;
  bars?: number;
  seed?: number;
}): JamResponse {
  const round = Math.max(1, Math.min(12, Math.round(opts.round ?? 1)));
  const bars = Math.max(1, Math.min(4, Math.round(opts.bars ?? 2)));
  const bpm = Math.max(40, Math.min(240, opts.bpm || 120));
  const rng = seededRng((opts.seed ?? 7) ^ (round * 0x9e37));
  const minor = isMinorScale(opts.key.scale);
  const degrees = minor ? [0, 8, 3, 10] : [0, 7, 9, 5];
  const qualities = minor ? ['m', '', '', ''] : ['', '', 'm', ''];
  const scalePcs = SCALES[opts.key.scale].map((i) => mod(opts.key.root + i, 12));
  const groove = analyzeGroove(opts.userSteps);
  // Plus tu joues dense, plus la réponse s'aère ; les rounds densifient.
  const density = clamp01(0.35 + round * 0.09 - groove.density * 0.35);

  const chords: string[] = [];
  const bass: JamNote[] = [];
  const melody: JamNote[] = [];
  const drums: JamResponse['drums'] = [];
  let degreeCursor = Math.floor(rng() * scalePcs.length);

  for (let bar = 0; bar < bars; bar++) {
    const deg = degrees[bar % degrees.length]!;
    const chordRoot = mod(opts.key.root + deg, 12);
    chords.push(`${NOTE_FR[chordRoot]}${qualities[bar % qualities.length] ? ' m' : ''}`);
    const bassBase = 36 + chordRoot;
    const barStart = bar * 16;
    // Basse : fondamentale sur les temps que tu ne frappes pas, octave
    // de relance en fin de mesure dès le round 2.
    for (const s of [0, 4, 8, 12]) {
      if (!opts.userSteps[s] || s === 0) {
        bass.push({ step: barStart + s, pitch: bassBase, vel: s === 0 ? 0.95 : 0.8, len: 3 });
      }
    }
    if (round >= 2 && rng() < 0.8) {
      bass.push({ step: barStart + 14, pitch: bassBase + 12, vel: 0.6, len: 2 });
    }
    // Mélodie : marche en gamme, placée dans tes respirations.
    for (let s = 0; s < 16; s += 2) {
      const userBusy = !!opts.userSteps[s] || !!opts.userSteps[s + 1];
      const p = userBusy ? density * 0.25 : density;
      if (rng() >= p) continue;
      degreeCursor = Math.max(0, Math.min(scalePcs.length * 2 - 1,
        degreeCursor + Math.floor(rng() * 5) - 2));
      const pc = scalePcs[degreeCursor % scalePcs.length]!;
      const octave = 60 + Math.floor(degreeCursor / scalePcs.length) * 12;
      melody.push({
        step: barStart + s,
        pitch: octave + pc - (pc < opts.key.root ? 0 : 0),
        vel: 0.55 + rng() * 0.35,
        len: rng() < 0.3 ? 4 : 2,
      });
    }
    // Batterie complémentaire : caisse claire sur 4/12 si tu n'y es pas,
    // charley en croches décalées selon la densité du round.
    for (const s of [4, 12]) {
      if (!opts.userSteps[s]) drums.push({ step: barStart + s, recipe: 'snare', vel: 0.85 });
    }
    if (!opts.userSteps[0]) drums.push({ step: barStart, recipe: 'kick', vel: 0.9 });
    for (let s = 2; s < 16; s += 4) {
      if (rng() < density + 0.25) drums.push({ step: barStart + s, recipe: 'hat', vel: 0.45 });
    }
    if (round >= 3) {
      for (let s = 1; s < 16; s += 4) {
        if (rng() < density * 0.7) drums.push({ step: barStart + s, recipe: 'hat', vel: 0.3 });
      }
    }
  }
  // Mélodie strictement en gamme (garde-fou : la marche ci-dessus y est
  // déjà, on le prouve plutôt que de le supposer).
  const inScale = melody.filter((n) => scalePcs.includes(mod(n.pitch, 12)));
  return {
    round, bars, bpm, chords, bass, melody: inScale, drums,
    density: Math.round(density * 100) / 100,
    explanation: `Round ${round} : progression ${chords.join(' → ')} en ${NOTE_FR[opts.key.root]} ${minor ? 'mineur' : 'majeur'}, `
      + `${inScale.length} notes de mélodie en gamme dans tes respirations, basse ${bass.length} notes, `
      + `batterie complémentaire ${drums.length} frappes. ${groove.verdict}`,
  };
}

export function jamToMidiNotes(resp: JamResponse): MidiNote[] {
  const drumNote = { kick: 36, snare: 38, hat: 42 } as const;
  return [
    ...resp.bass.map((n) => ({ note: n.pitch, start: n.step / 4, duration: n.len / 4, velocity: Math.round(n.vel * 127), channel: 1 })),
    ...resp.melody.map((n) => ({ note: n.pitch, start: n.step / 4, duration: n.len / 4, velocity: Math.round(n.vel * 127), channel: 0 })),
    ...resp.drums.map((d) => ({ note: drumNote[d.recipe], start: d.step / 4, duration: 0.2, velocity: Math.round(d.vel * 127), channel: 9 })),
  ].sort((a, b) => a.start - b.start);
}

// ------------------------------------------------------- structure du projet

export interface SectionDensity {
  name: string;
  patternId: string;
  bars: number;
  notes: number;
  /** notes par mesure */
  density: number;
  /** 0..1 relatif à la section la plus dense */
  energy01: number;
  mutedCount: number;
}

/** Densités réelles par section du projet ouvert (notes comptées). */
export function sectionDensities(project: Project): SectionDensity[] {
  const raw = project.sections.map((sec) => {
    const pattern = project.patterns.find((p) => p.id === sec.patternId);
    const notes = pattern
      ? Object.entries(pattern.notes)
        .filter(([trackId]) => !sec.muted.includes(trackId))
        .reduce((n, [, list]) => n + list.length, 0)
      : 0;
    const bars = Math.max(1, sec.bars);
    return {
      name: sec.name, patternId: sec.patternId, bars, notes,
      density: notes / bars, energy01: 0, mutedCount: sec.muted.length,
    };
  });
  const max = Math.max(1, ...raw.map((r) => r.density));
  return raw.map((r) => ({ ...r, energy01: Math.round((r.density / max) * 100) / 100 }));
}

// ---------------------------------------------------------------- PromoClip

export type PromoClipFormat = 'vertical' | 'square' | 'wide';

export interface PromoClipPlan {
  format: PromoClipFormat;
  width: number;
  height: number;
  durationSec: number;
  /** section choisie comme extrait (la plus dense = le hook probable) */
  excerpt: { sectionName: string; patternId: string; density: number; reason: string };
  title: string;
  subtitle: string;
  /** zones sûres (fractions 0..1) hors UI des plateformes */
  safeZone: { top: number; bottom: number; left: number; right: number };
  /** instants des temps (s) pour le pulse visuel */
  beatTimesSec: number[];
  /** coupes visuelles aux frontières de sections, ramenées à la durée */
  cutTimesSec: number[];
  caption: string;
  checklist: string[];
}

const FORMAT_DIMS: Record<PromoClipFormat, { width: number; height: number; safe: PromoClipPlan['safeZone'] }> = {
  vertical: { width: 1080, height: 1920, safe: { top: 0.12, bottom: 0.2, left: 0.06, right: 0.14 } },
  square: { width: 1080, height: 1080, safe: { top: 0.06, bottom: 0.08, left: 0.06, right: 0.06 } },
  wide: { width: 1920, height: 1080, safe: { top: 0.08, bottom: 0.1, left: 0.05, right: 0.05 } },
};

/**
 * Plan de clip promo décidé par les agents depuis le morceau réel :
 * extrait = section la plus dense (le hook), durée bornée 7–30 s,
 * pulse au BPM du projet, coupes aux frontières de sections, légende
 * instrumentale (aucune parole). Le rendu (GIF/WebM avec audio) se fait
 * dans le panneau à partir de ce plan.
 */
export function promoClipPlan(
  project: Project,
  format: PromoClipFormat = 'vertical',
  durationSec = 15,
): PromoClipPlan {
  const dims = FORMAT_DIMS[format];
  const duration = Math.max(7, Math.min(30, Math.round(durationSec)));
  const sections = sectionDensities(project);
  const hook = sections.length
    ? sections.reduce((best, s) => (s.density > best.density ? s : best), sections[0]!)
    : { name: 'Boucle', patternId: project.patterns[0]?.id ?? '', density: 0, bars: 4, notes: 0, energy01: 0, mutedCount: 0 };
  const beatSec = 60 / Math.max(40, Math.min(240, project.bpm || 120));
  const beatTimesSec: number[] = [];
  for (let t = 0; t < duration; t += beatSec) beatTimesSec.push(Math.round(t * 1000) / 1000);
  const totalBars = Math.max(1, sections.reduce((n, s) => n + s.bars, 0));
  let acc = 0;
  const cutTimesSec = sections.slice(0, -1).map((s) => {
    acc += s.bars;
    return Math.round((acc / totalBars) * duration * 1000) / 1000;
  });
  const genre = project.genre ?? 'instrumental';
  return {
    format, width: dims.width, height: dims.height, durationSec: duration,
    excerpt: {
      sectionName: hook.name, patternId: hook.patternId, density: Math.round(hook.density * 10) / 10,
      reason: sections.length
        ? `Section la plus dense du morceau (${hook.notes} notes sur ${hook.bars} mesure(s)) : c’est l’extrait qui accroche.`
        : 'Pas de section : boucle principale du projet.',
    },
    title: project.name,
    subtitle: `${Math.round(project.bpm)} BPM · ${genre}${project.mood ? ` · ${project.mood}` : ''} · instrumental`,
    safeZone: dims.safe,
    beatTimesSec, cutTimesSec,
    caption: `« ${project.name} » — ${genre} instrumental, ${Math.round(project.bpm)} BPM. `
      + `Extrait : ${hook.name}. Fait avec CrewOS + BeatCrew (agents IA, édité par Lorenzo). `
      + `#beatmaking #${genre.replace(/[^a-z0-9]/gi, '')} #instrumental #producer`,
    checklist: [
      `Format ${dims.width}×${dims.height}, zones sûres respectées (texte hors UI plateforme)`,
      `Extrait ${hook.name} rendu depuis le vrai projet, niveau égalisé`,
      'Aucune parole, aucune image externe : visuel dérivé du morceau',
      'WebM avec audio si l’appareil le supporte, sinon GIF animé (sans audio, dit franchement)',
    ],
  };
}

// ---------------------------------------------------------------- VisualLab

export interface VisualScore {
  title: string;
  bpm: number;
  genre: string;
  sections: Array<SectionDensity & { hue: number }>;
  /** densité agrégée par pas de double-croche (0..1), tous patterns */
  stepDensity: number[];
  /** histogramme des classes de hauteur (12), notes mélodiques */
  pitchHistogram: number[];
  totalNotes: number;
  dominantPitchClass: string;
  /** teinte de base dérivée de la tonique (même morceau = même palette) */
  baseHue: number;
}

/** Partition visuelle du morceau : tout est compté sur les notes réelles. */
export function visualScore(project: Project): VisualScore {
  const baseHue = mod(project.key.root * 30 + 258, 360);
  const sections = sectionDensities(project).map((s, i) => ({
    ...s, hue: mod(baseHue + i * 47, 360),
  }));
  const stepCounts = new Array(16).fill(0) as number[];
  const pitchHistogram = new Array(12).fill(0) as number[];
  let totalNotes = 0;
  const drumTracks = new Set(project.tracks.filter((t) => t.kind === 'drum').map((t) => t.id));
  for (const pattern of project.patterns) {
    for (const [trackId, notes] of Object.entries(pattern.notes)) {
      for (const note of notes) {
        totalNotes++;
        stepCounts[mod(Math.round(note.step), 16)]!++;
        if (!drumTracks.has(trackId)) pitchHistogram[mod(note.pitch, 12)]!++;
      }
    }
  }
  const maxStep = Math.max(1, ...stepCounts);
  const pitched = pitchHistogram.reduce((a, b) => a + b, 0);
  const dominant = pitchHistogram.indexOf(Math.max(...pitchHistogram));
  return {
    title: project.name,
    bpm: Math.round(project.bpm),
    genre: project.genre ?? 'studio',
    sections,
    stepDensity: stepCounts.map((c) => Math.round((c / maxStep) * 100) / 100),
    pitchHistogram,
    totalNotes,
    dominantPitchClass: pitched > 0 ? (NOTE_FR[dominant] ?? '—') : '—',
    baseHue,
  };
}

/**
 * Dessin animé de la partition visuelle (t01 = progression 0..1) :
 * barres de sections proportionnelles aux mesures, hauteur = densité
 * réelle, curseur de lecture, pulse sur les temps. Partagé VisualLab
 * (export PNG/WebM) et aperçu PromoClipLab — même visuel partout.
 */
export function drawVisualScore(
  ctx: CanvasRenderingContext2D, width: number, height: number,
  score: VisualScore, t01: number,
): void {
  const t = clamp01(t01);
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, `hsl(${score.baseHue} 45% 16%)`);
  grad.addColorStop(1, '#0c0a12');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  const pad = width * 0.07;
  const innerW = width - pad * 2;
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(width * 0.062)}px sans-serif`;
  ctx.fillText(score.title.slice(0, 26), pad, height * 0.13);
  ctx.font = `${Math.round(width * 0.034)}px sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText(`${score.bpm} BPM · ${score.genre} · ${score.totalNotes} notes`, pad, height * 0.185);

  const sections = score.sections.length
    ? score.sections
    : [{ name: 'Boucle', patternId: '', bars: 4, notes: score.totalNotes, density: 1, energy01: 1, mutedCount: 0, hue: score.baseHue }];
  const totalBars = Math.max(1, sections.reduce((n, s) => n + s.bars, 0));
  const baseY = height * 0.72;
  const maxH = height * 0.42;
  let cursor = pad;
  let accBars = 0;
  for (const sec of sections) {
    const w = Math.max(6, (sec.bars / totalBars) * innerW);
    const h = Math.max(8, sec.energy01 * maxH);
    const played = t >= (accBars + sec.bars) / totalBars;
    const active = !played && t >= accBars / totalBars;
    ctx.fillStyle = `hsl(${sec.hue} 70% ${played ? 38 : active ? 62 : 50}%)`;
    ctx.fillRect(cursor, baseY - h, Math.max(3, w - 4), h);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `${Math.round(width * 0.026)}px sans-serif`;
    if (w > width * 0.09) ctx.fillText(sec.name.slice(0, 12), cursor, baseY + height * 0.045);
    cursor += w;
    accBars += sec.bars;
  }
  // densité par pas (16 doubles-croches) en bas : le groove du morceau
  const grooveY = height * 0.88;
  const stepW = innerW / 16;
  score.stepDensity.forEach((d, i) => {
    const h = Math.max(2, d * height * 0.07);
    ctx.fillStyle = i % 4 === 0 ? '#ffb454' : 'rgba(255,255,255,0.55)';
    ctx.fillRect(pad + i * stepW, grooveY - h, stepW * 0.55, h);
  });
  // curseur de lecture + pulse au temps
  const x = pad + t * innerW;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(x, height * 0.24, Math.max(2, width * 0.004), baseY - height * 0.24);
  const beatPhase = (t * score.bpm / 60 * 4) % 1;
  ctx.beginPath();
  ctx.arc(width - pad, height * 0.12, width * (0.018 + 0.012 * (1 - beatPhase)), 0, Math.PI * 2);
  ctx.fillStyle = '#ffb454';
  ctx.fill();
}
