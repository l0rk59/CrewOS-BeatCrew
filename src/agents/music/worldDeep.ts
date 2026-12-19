// Propagation du moteur musique du monde profond dans un Project BeatCrew.
//
// Vague 3 — arrangeur monde + WorldDeep complet :
// - la FORME vient du blueprint (bp.arrangement) : une section et un
//   pattern par section du blueprint, arc/lift mesurables (densité des
//   couches, mélodie, basse et contre-chant suivent la densité de la
//   section), transitions depuis transitionIn, graine fille par section
//   (plus de tuilage identique d'un même candidat sur tout le morceau) ;
// - identité du cycle : le groove de base se répète (cycles 0-2), le
//   dernier cycle varie (fill/relance) — variation mesurée ~0,5, pas 1 ;
// - densification 1:2:4 aux sommets quand la tradition s'y prête
//   (subdivisions de la couche shaker/hat/perc), raréfaction aux creux ;
// - presets/palette par blueprint : les instruments du blueprint sont
//   mappés sur les presets internes existants (koto, nylon, flûte,
//   cordes, cuivres, métallophones…), registre et pan du blueprint ;
// - contre-chant RÉEL : réponses dans les respirations de la mélodie,
//   mouvement contraire, degrés du système en cents, registre séparé
//   (avant : mélodie −12 en homorythmie = masquage) ;
// - sample/chops et pistes du genre de base incompatibles silencés
//   (et piste sample retirée : pas de kick trap ni de chop sous un tala) ;
// - palette mix du blueprint appliquée dans le pipeline mesuré
//   (rack + autoMaster blueprint-aware, voir effects-rack/mixing).
// Rétrocompatible : sans intention monde explicite, rien ne change.

import type { DrumType, Note, PartKind, Pattern, PatternCycle, Project, Section, SectionFx, Track } from '../../core/types';
import { bassPreset, synthPreset } from '../../core/presets';
import { makeBassTrack, makeDrumTrack, makeSynthTrack, newSection } from '../../core/project';
import {
  blueprintById, blueprintForBrief, generateWorldCandidate,
  type ArrangementSection, type InstrumentSpec, type WorldBlueprint, type WorldCandidate, type WorldExternalEvidence,
} from '../../crewos/core/worldMusic';
import { clamp, foldText as norm, hash01 } from '../../core/util';

const WORLD_KEYWORDS = /maqam|maghreb|levant|oud|darbuka|bayati|hijaz|raga|tala|tabla|sitar|bansuri|gamelan|pelog|slendro|kenong|koto|guzheng|shakuhachi|erhu|clave|salsa|montuno|dembow|flamenco|compas|palmas|celtique|reel|jig|bodhran|balkan|aksak|afrobeat|amapiano|log drum|cinematique|orchestral|jazz|swing|walking|classique|latin|caraib|dancehall|afrique|\binde\b|hindoustani|asie/i;

/** Blueprint monde seulement si demandé explicitement (id, flag ou mot-clé). */
export function explicitWorldBlueprint(
  prompt: string | undefined,
  opts: { worldBlueprintId?: string; worldDeep?: boolean } = {},
): WorldBlueprint | null {
  if (opts.worldBlueprintId) return blueprintById(opts.worldBlueprintId) ?? null;
  if (opts.worldDeep) return blueprintForBrief(prompt ?? '');
  if (prompt && WORLD_KEYWORDS.test(prompt.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) {
    return blueprintForBrief(prompt);
  }
  return null;
}

export function patternCycleOf(bp: WorldBlueprint): PatternCycle {
  return {
    blueprintId: bp.id,
    name: bp.rhythm.name,
    cycleSteps: bp.rhythm.cycleSteps,
    stepsPerBar: bp.rhythm.stepsPerBar,
    accents: [...bp.rhythm.accents],
    layers: bp.rhythm.layers.map((l) => ({ role: l.role, steps: [...l.steps], articulation: l.articulation })),
  };
}



const centsOf = (totalCents: number) => {
  const c = ((Math.round(totalCents) % 100) + 100) % 100;
  return c > 50 ? c - 100 : c;
};

/**
 * Mapping instrument du blueprint → preset interne existant.
 * Aucun sample externe : synthèse/modélisation interne uniquement.
 * Retourne null pour les percussions (couches du cycle, pas un preset pitché).
 */
export function presetForWorldInstrument(spec: InstrumentSpec): string | null {
  const r = norm(`${spec.role} ${spec.articulation}`);
  if (/shaker|percussion|tabla|darbuka|riq|palmas|cajon|bodhran|tapan|congas|shekere|batterie|drums|texture|pluie|vinyle/.test(r)) return null;
  // vague 4 : chaque instrument monde a son modèle physique propre
  if (/tanpura|bourdon jawari/.test(r)) return 'tanpura';
  if (/sitar|sarod/.test(r)) return 'sitar';
  if (/qanun|kanun/.test(r)) return 'qanun';
  if (/oud/.test(r)) return 'oud';
  if (/kora/.test(r)) return 'kora';
  if (/ngoni|kamale/.test(r)) return 'ngoni';
  if (/balafon/.test(r)) return 'balafon';
  if (/mbira|kalimba/.test(r)) return 'mbira';
  if (/handpan|hang/.test(r)) return 'handpan';
  if (/guzheng/.test(r)) return 'guzheng';
  if (/koto/.test(r)) return 'koto';
  if (/gender/.test(r)) return 'gender';
  if (/saron|metallophone/.test(r)) return 'saron';
  if (/kenong|kempul/.test(r)) return 'gender';
  if (/gong/.test(r)) return 'gong';
  if (/xylophone/.test(r)) return 'xylophone';
  if (/glockenspiel|celesta/.test(r)) return 'glockenspiel';
  if (/tubulaire|tubular/.test(r)) return 'tubular';
  if (/cloche/.test(r)) return 'bells';
  if (/harpe|harp/.test(r)) return 'harp';
  if (/harmonica/.test(r)) return 'harmonica';
  if (/ney|bansuri|shakuhachi|flute|whistle/.test(r)) return 'flute';
  if (/erhu|fiddle|violon/.test(r)) return 'strings';
  if (/cordes.*staccato|spiccato|pizz/.test(r)) return 'pizzicato';
  if (/cordes|strings|legato orchestral/.test(r)) return 'strings';
  if (/cuivres graves/.test(r)) return 'horns';
  if (/cuivres|brass|trompette/.test(r)) return 'brass';
  if (/accordeon/.test(r)) return 'accordion';
  if (/orgue|organ/.test(r)) return 'organ';
  if (/guitare/.test(r)) return /rythmique|muted/.test(r) ? 'eguitar' : 'nylon';
  if (/piano/.test(r)) return 'piano';
  if (/pad|brumeux|bourdon/.test(r)) return 'pad';
  if (/orgue plein|plein jeu|organfull/.test(r)) return 'organfull';
  if (/string machine|solina/.test(r)) return 'stringmachine';
  if (/choeur|chorale/.test(r)) return 'choirmorph';
  if (/synthe|supersaw/.test(r)) return 'supersaw';
  if (/log drum/.test(r)) return 'logdrum';
  if (/contrebasse/.test(r)) return 'upright';
  if (/bouzouki|mandoline/.test(r)) return 'pluck';
  return 'pluck';
}

/** Preset de basse par blueprint (banque interne existante). */
export function bassPresetForBlueprint(bp: WorldBlueprint): string {
  const byId: Record<string, string> = {
    'piano-nuit': 'sub', 'guitare-cloud': 'sub', 'drill-sombre': '808dist',
    afrobeat: 'pickbass', 'maghreb-levant': 'mutedbass', inde: 'upright',
    'asie-est': 'upright', 'latin-caraibes': 'pickbass',
    'flamenco-celtique-balkan': 'mutedbass', 'jazz-classique': 'upright',
    'electro-rock-pop': 'synthbass', amapiano: 'logfm', gamelan: 'upright',
    celtique: 'upright', 'balkan-aksak': 'pickbass', cinematique: 'upright',
  };
  return byId[bp.id] ?? 'synthbass';
}

export interface WorldInstrumentAssignment {
  role: 'melody' | 'counter' | 'chords' | 'bass';
  /** nom de l'instrument du blueprint (provenance) */
  instrument: string;
  preset: string;
  pan: number;
  register: [number, number];
}

/**
 * Humanisation SYSTÉMATIQUE bornée (vague 3) : l'offset dépend du rôle
 * et de la position dans le cycle, identique à chaque répétition —
 * un pocket de tradition (accents exacts, couches non accentuées
 * posées/poussées de façon cohérente), pas un jitter aléatoire par
 * occurrence. Bornée au pattern : quand le pas 0 n'est pas un accent
 * du cycle (compás flamenco), jamais de step négatif ni hors pattern.
 */
const ROLE_POCKET: Record<string, number> = {
  kick: 0, bassDrum: 0, snare: 0.65, clave: 0.35, perc: 0.3,
  hat: -0.3, shaker: -0.45, melody: 0.4, counter: 0.55,
};
function humanStep(step: number, role: string, bp: WorldBlueprint, bpm: number, length: number): number {
  const pos = ((Math.round(step) % bp.rhythm.cycleSteps) + bp.rhythm.cycleSteps) % bp.rhythm.cycleSteps;
  if (bp.rhythm.accents.includes(pos)) return step;
  const stepSec = 60 / Math.max(40, bpm) / 4;
  const maxOffset = Math.min(0.12, (bp.rhythm.humanizeMs / 1000 / stepSec) * 0.5);
  const roleBias = ROLE_POCKET[role] ?? 0.25;
  const posBias = (((pos * 7) % 5) - 2) / 2 * 0.3;
  const humanized = Math.round((step + (roleBias + posBias) * maxOffset) * 1000) / 1000;
  return Math.max(0, Math.min(Math.max(0, length - 0.001), humanized));
}

/** Ramène une hauteur dans le registre de l'instrument par octaves. */
function intoRegister(pitch: number, register: [number, number]): number {
  if (!register[0] && !register[1]) return pitch;
  let p = pitch;
  while (p < register[0]) p += 12;
  while (p > register[1]) p -= 12;
  return p;
}

/** Degrés du système en cents → tons (pitch, cents) autour de la tonique. */
function scaleTones(bp: WorldBlueprint, rootMidi: number, lo: number, hi: number): Array<{ pitch: number; cents: number }> {
  const tones: Array<{ pitch: number; cents: number }> = [];
  for (let octave = -2; octave <= 2; octave++) {
    for (const c of bp.scale.cents) {
      const total = octave * 1200 + c;
      const pitch = rootMidi + Math.round(total / 100);
      if (pitch >= lo && pitch <= hi) tones.push({ pitch, cents: Math.round(total - Math.round(total / 100) * 100) });
    }
  }
  return tones.sort((a, b) => a.pitch - b.pitch || a.cents - b.cents);
}

function nearestTone(
  tones: Array<{ pitch: number; cents: number }>, target: number,
): { pitch: number; cents: number } | undefined {
  let best: { pitch: number; cents: number } | undefined;
  let bestDist = Infinity;
  for (const t of tones) {
    const d = Math.abs(t.pitch + t.cents / 100 - target);
    if (d < bestDist) { bestDist = d; best = t; }
  }
  return best;
}

/**
 * Contre-chant réel : réponses dans les respirations de la mélodie
 * (et sous ses notes longues), mouvement contraire au dernier geste
 * mélodique, degrés du système en cents, registre séparé de la
 * mélodie (≥ 5 demi-tons dessous) et sans frottement avec les accords.
 */
function counterNotes(
  melody: Note[], chordNotes: Note[], bp: WorldBlueprint, rootMidi: number,
  length: number, densityF: number, seedKey: string,
): Note[] {
  if (densityF < 0.18 || !melody.length) return [];
  // v7 : plage élargie sous la tonique (avant rootMidi-5 : le
  // contre-chant ne pouvait pas descendre, hauteur unique mesurée).
  const tones = scaleTones(bp, rootMidi, rootMidi - 17, rootMidi + 18);
  const sorted = [...melody].sort((a, b) => a.step - b.step);
  const out: Note[] = [];
  let prevCounter = rootMidi;
  let prevMelodyPitch = sorted[0].pitch;
  const chordAt = (step: number) => chordNotes
    .filter((n) => n.step <= step && n.step + n.len > step).map((n) => n.pitch);
  const answer = (step: number, len: number, melodyPitch: number, melodyMove: number) => {
    if (hash01(`${seedKey}|counter|${Math.round(step)}`) > 0.45 + densityF * 0.55) return;
    // Mouvement contraire : la mélodie monte, le contre-chant descend.
    const dir = melodyMove > 0 ? -1 : melodyMove < 0 ? 1 : (hash01(`${seedKey}|dir|${Math.round(step)}`) > 0.5 ? 1 : -1);
    // v7 : cible relative à la mélodie (avant : bornée par rootMidi, le
    // contre-chant maqâm restait collé sur une seule hauteur, mesuré
    // 69-69 sur tout le morceau).
    const target = Math.max(melodyPitch - 14, Math.min(melodyPitch - 6, prevCounter + dir * (2 + Math.round(hash01(`${seedKey}|step|${Math.round(step)}`) * 3))));
    let tone = nearestTone(tones, target);
    if (!tone) return;
    // Pas de frottement (≤ 1 demi-ton) avec les accords qui sonnent.
    const sounding = chordAt(step);
    let guard = 0;
    while (sounding.some((p) => Math.abs(p - tone!.pitch) <= 1) && guard++ < 4) {
      const next = nearestTone(tones, tone.pitch + dir * 2);
      if (!next || next.pitch === tone.pitch) break;
      tone = next;
    }
    if (Math.abs(melodyPitch - tone.pitch) < 5) return;
    prevCounter = tone.pitch;
    out.push({
      step, len: Math.max(1, Math.min(len, length - step)), pitch: tone.pitch,
      vel: Math.round((0.3 + densityF * 0.16
        + (hash01(`${seedKey}|countervel|${Math.round(step)}`) - 0.5) * 0.14) * 100) / 100,
      ...(Math.abs(tone.cents) >= 1 ? { cents: tone.cents } : {}),
      ornament: 'réponse contre-chant',
    });
  };
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const move = n.pitch - prevMelodyPitch;
    prevMelodyPitch = n.pitch;
    const next = sorted[i + 1];
    const gapStart = n.step + n.len;
    const gapEnd = next ? next.step : length;
    if (gapEnd - gapStart >= 2) {
      answer(gapStart, Math.min(4, gapEnd - gapStart), n.pitch, move);
    } else if (n.len >= 5 && densityF > 0.45) {
      // Note mélodique longue : le contre-chant entre dessous, en retard.
      answer(n.step + 2, Math.min(3, n.len - 2), n.pitch, move);
    }
  }
  return out.sort((a, b) => a.step - b.step);
}

/** Geste de transition depuis le texte du blueprint + position dans la forme. */
// v8 mesuré WAV : l'impact cinématique (boom 35-80 Hz, 2,4 s, gain
// 0,9) tombait aux sections sommet de TOUS les blueprints — sub
// 20-40 Hz à 26 % de l'énergie sur l'extrait amapiano, 9 % sur le
// raga, alors que le garde-fou spectral (rendus pattern) ne le voit
// jamais. Il ne reste que là où il est du vocabulaire du genre
// (cinématique/électro/drill/piano-nuit…) ; club afro/latin :
// swell (crash inversé) à la place ; traditions acoustiques :
// aucun geste ajouté, la forme du blueprint suffit. Rap sans
// blueprint et extraits flamenco inchangés (impact hors extrait).
const IMPACT_BLUEPRINTS = new Set([
  'cinematique', 'electro-rock-pop', 'drill-sombre', 'piano-nuit',
  'guitare-cloud', 'jazz-classique',
]);
// amapiano exclu après mesure : deux swells dans l'extrait (entrée
// log drum + montée) = air 17 % de l'énergie, centroïde 2498 Hz,
// crête 0 dB — le crash inversé y est un geste cartoon, pas club.
const SWELL_BLUEPRINTS = new Set(['afrobeat', 'latin-caraibes']);

function transitionFx(section: ArrangementSection, isPeak: boolean, blueprintId: string): SectionFx {
  const t = norm(`${section.transitionIn} ${section.name}`);
  const fx: SectionFx = {};
  if (/riser|montee|acceleration|densification|ouverture/.test(t)) fx.riser = true;
  if (/impact|drop|sam|gong|appel|cierre|climax/.test(t) || isPeak) {
    if (IMPACT_BLUEPRINTS.has(blueprintId)) fx.impact = true;
    else if (SWELL_BLUEPRINTS.has(blueprintId)) fx.swell = true;
  }
  if (/silence|coupure|stop|raréfaction|rarefaction|retrait|respiration/.test(t)) fx.dropLastBeat = true;
  if (/fondu|fade|ritardando|coda|outro/.test(t)) fx.fadeOut = true;
  if (/filtre|filter/.test(t)) fx.filterSweep = true;
  if (/entree|pickup|rubato|lente|douce|fade-in|shaker seul|clave seule|palmas seules/.test(t)) fx.swell = true;
  return fx;
}

/** Traditions où la densification 1:2:4 (irama, interlocking…) a un sens. */
const DENSIFY_BLUEPRINTS = new Set([
  'gamelan', 'asie-est', 'inde', 'afrobeat', 'latin-caraibes', 'celtique',
  'balkan-aksak', 'amapiano',
  // flamenco exclu : densifier les palmas en double-croches casse le
  // compás (palmas mitrailleuses, verdict d'écoute 2026-12-17).
]);

export interface WorldDeepResult {
  project: Project;
  candidate: WorldCandidate;
  blueprint: WorldBlueprint;
  microtonalNotes: number;
  replacedTracks: string[];
  /** pistes incompatibles retirées/silencées (sample, chops…) */
  silencedTracks: string[];
  instruments: WorldInstrumentAssignment[];
}

interface SectionPlan {
  section: ArrangementSection;
  index: number;
  part: PartKind;
  densityF: number;
  candidate: WorldCandidate;
}

/**
 * Applique le système monde au projet : forme du blueprint, notes par
 * section (graine fille), presets/palette, contre-chant réel, cycles
 * sur chaque pattern, provenance dans crew.worldDeep.
 */
export function applyWorldDeep(
  project: Project,
  bp: WorldBlueprint,
  opts: {
    seed?: string; energy?: number;
    /** Évidence réelle (feedback/QC/similarité) : jamais fabriquée ici. */
    externalEvidence?: WorldExternalEvidence;
    tasteWeights?: Record<string, number>;
  } = {},
): WorldDeepResult {
  const seed = opts.seed ?? `produceBeat|${project.id}`;
  const rootMidi = 60 + project.key.root;
  const baseEnergy = clamp(opts.energy ?? (bp.energy[0] + bp.energy[1]) / 2);
  const cycleSteps = bp.rhythm.cycleSteps;
  const patternCycles = 4;
  const L = cycleSteps * patternCycles;
  const isSong = project.crew?.structure === 'song' || project.sections.length > 1;

  // ---- forme : sections du blueprint (song) ou section sommet (loop)
  const maxDensity = Math.max(...bp.arrangement.map((s) => s.density));
  const minDensity = Math.min(...bp.arrangement.map((s) => s.density));
  const plans: SectionPlan[] = [];
  if (isSong) {
    const peakIndex = bp.arrangement.findIndex((s) => s.density === maxDensity);
    const calmIndex = bp.arrangement
      .map((s, i) => ({ s, i }))
      .filter(({ i }) => i !== 0 && i !== bp.arrangement.length - 1)
      .sort((a, b) => a.s.density - b.s.density)[0]?.i ?? 1;
    bp.arrangement.forEach((section, index) => {
      // Courbe de densité compressée : l'arc reste net sans creux quasi
      // vides ni sommets deux fois plus denses que le couplet (lift musical).
      const densityF = clamp(0.22 + 0.68 * clamp((section.density - 0.12) / 0.88));
      let part: PartKind;
      const isLast = index === bp.arrangement.length - 1;
      if (index === 0 && section.density < maxDensity * 0.75) part = 'intro';
      else if (isLast && section.density < maxDensity * 0.85) part = 'outro';
      else if (index === peakIndex || section.density >= maxDensity * 0.92) part = index === peakIndex && !isLast ? 'hook' : 'drop';
      else if (index === calmIndex || section.density <= minDensity + (maxDensity - minDensity) * 0.35) {
        part = /break|pont|coupure|respiration/.test(norm(section.name)) ? 'break' : 'verse';
      } else if (section.density >= maxDensity * 0.72) part = 'build';
      else part = 'verse';
      plans.push({
        section, index, part, densityF,
        candidate: generateWorldCandidate(bp, {
          seed: `${seed}|s${index}:${section.name}`,
          bpm: project.bpm, rootMidi,
          energy: clamp(baseEnergy * (0.5 + 0.75 * densityF)),
          ...(opts.externalEvidence ? { externalEvidence: opts.externalEvidence } : {}),
          ...(opts.tasteWeights ? { tasteWeights: opts.tasteWeights } : {}),
        }),
      });
    });
  } else {
    const section = bp.arrangement.reduce((a, s) => (s.density > a.density ? s : a), bp.arrangement[0]);
    plans.push({
      section, index: 0, part: 'loop', densityF: clamp(0.22 + 0.68 * clamp((section.density - 0.12) / 0.88)),
      candidate: generateWorldCandidate(bp, {
        seed, bpm: project.bpm, rootMidi, energy: baseEnergy,
        ...(opts.externalEvidence ? { externalEvidence: opts.externalEvidence } : {}),
        ...(opts.tasteWeights ? { tasteWeights: opts.tasteWeights } : {}),
      }),
    });
  }
  const candidate = plans.reduce((a, p) => (p.section.density > a.section.density ? p : a), plans[0]).candidate;

  // ---- pistes : presets du blueprint, création si absentes, sample retiré
  const silencedTracks: string[] = [];
  const tracks: Track[] = [];
  for (const t of project.tracks) {
    if (t.role === 'chops' || t.role === 'sample') {
      silencedTracks.push(t.name);
      continue;
    }
    tracks.push(t);
  }
  const pitchedSpecs = bp.instruments
    .map((spec) => ({ spec, preset: presetForWorldInstrument(spec) }))
    .filter((x): x is { spec: InstrumentSpec; preset: string } => !!x.preset && x.preset !== 'logdrum' && x.preset !== 'upright');
  const specForChordsPreset = (pool: typeof pitchedSpecs): string =>
    (pool.find((x) => /piano|pad|cordes|orgue|guitare|tanpura|bourdon|qanun|kora|accordeon|montuno/.test(norm(x.spec.role)))
      ?? pool[pool.length - 1]).preset;
  const specFor = (role: WorldInstrumentAssignment['role'], fallbackPreset: string): WorldInstrumentAssignment => {
    if (role === 'bass') {
      return { role, instrument: 'basse du blueprint', preset: bassPresetForBlueprint(bp), pan: 0, register: [bp.bass.octave * 12, bp.bass.octave * 12 + 24] };
    }
    const pool = pitchedSpecs.length ? pitchedSpecs : [{ spec: bp.instruments[0], preset: fallbackPreset }];
    let chosen = pool[0];
    if (role === 'chords') {
      // v7 : le qanun (tremolo) porte l'harmonie maqâm, pas le ney en
      // nappe ; kora/accordéon/montuno sont des instruments d'accords.
      chosen = pool.find((x) => /piano|pad|cordes|orgue|guitare|tanpura|bourdon|qanun|kora|accordeon|montuno/.test(norm(x.spec.role)))
        ?? pool[pool.length - 1];
    }
    if (role === 'counter') {
      // v7 : distinct de la mélodie ET des accords quand le blueprint
      // offre un troisième timbre (maqâm : oud / qanun / ney).
      const chordsPreset = specForChordsPreset(pool);
      chosen = pool.find((x) => x.preset !== pool[0].preset && x.preset !== chordsPreset)
        ?? pool.find((x) => x.preset !== pool[0].preset)
        ?? pool[Math.min(1, pool.length - 1)];
    }
    return {
      role, instrument: chosen.spec.role, preset: chosen.preset,
      pan: chosen.spec.pan, register: chosen.spec.register,
    };
  };
  const assignments: WorldInstrumentAssignment[] = [
    specFor('melody', 'pluck'), specFor('counter', 'flute'),
    specFor('chords', 'pad'), specFor('bass', 'synthbass'),
  ];
  // v7 espace/timbres (diagnostic mesuré) : amapiano jouait 4 rôles au
  // piano dont 3 au même pan, afrobeat guitare mélodie+accords au même
  // pan, flamenco nylon mélodie+accords au même pan — masquage et image
  // mono (side/mid monde 0,017-0,041 en v6). Règles : un rôle qui double
  // le preset de la mélodie prend le pan miroir (deux guitares
  // interlocking L/R, deux guitares flamenco), le contre-chant sans
  // timbre propre dans le blueprint prend un cousin distinct (piano →
  // epiano, cordes → pizzicato), et chaque pan garde ≥ 0,18 d'écart
  // avec les deux autres rôles pitchés quand c'est possible.
  {
    const [mel, ctr, chd] = assignments as [WorldInstrumentAssignment, WorldInstrumentAssignment, WorldInstrumentAssignment];
    const COUSIN: Record<string, string> = { piano: 'epiano', strings: 'pizzicato', flute: 'harp', eguitar: 'eguitar', nylon: 'nylon' };
    if (ctr.preset === mel.preset || ctr.preset === chd.preset) {
      ctr.preset = COUSIN[ctr.preset] ?? ctr.preset;
    }
    const mirror = (pan: number) => (Math.abs(pan) < 0.14 ? 0.32 : -pan);
    if (chd.preset === mel.preset) chd.pan = mirror(mel.pan);
    const separate = (a: WorldInstrumentAssignment, others: WorldInstrumentAssignment[]) => {
      const candidates = [a.pan, mirror(a.pan), 0.36, -0.36, 0.2, -0.2, 0.42, -0.42]
        .sort((x, y) => Math.abs(x - a.pan) - Math.abs(y - a.pan));
      let best = a.pan;
      let bestGap = -1;
      for (const c of candidates) {
        const gap = Math.min(...others.map((o) => Math.abs(c - o.pan)));
        if (gap > bestGap) { bestGap = gap; best = c; }
        if (gap >= 0.2) { best = c; break; }
      }
      a.pan = Math.round(best * 100) / 100;
    };
    separate(chd, [mel]);
    separate(ctr, [mel, chd]);
  }
  const ROLE_LABEL: Record<string, string> = {
    melody: 'Mélodie', counter: 'Contre-chant', chords: 'Accords/bourdon', bass: 'Basse',
  };
  const assigned = new Map<string, Track>();
  for (const a of assignments) {
    let track = tracks.find((t) => t.role === a.role && !assigned.has(t.id));
    if (!track && a.role === 'chords') track = tracks.find((t) => (t.role === 'pad' || t.role === 'arp') && !assigned.has(t.id));
    if (!track) {
      track = a.role === 'bass'
        ? makeBassTrack(a.preset)
        : makeSynthTrack(a.role, a.preset);
      tracks.push(track);
    }
    const idx = tracks.indexOf(track);
    const renamed: Track = a.role === 'bass'
      ? { ...track, name: `${ROLE_LABEL[a.role]} — ${a.instrument}`, bass: bassPreset(a.preset), mixer: { ...track.mixer, pan: 0 } }
      : {
          ...track, role: a.role, kind: 'synth',
          name: `${ROLE_LABEL[a.role]} — ${a.instrument}`,
          synth: synthPreset(a.preset),
          mixer: { ...track.mixer, pan: a.pan },
        };
    tracks[idx] = renamed;
    assigned.set(renamed.id, renamed);
  }
  const trackOf = (role: string) => [...assigned.values()].find((t) => t.role === role);
  const melodyTrack = trackOf('melody')!;
  const counterTrack = trackOf('counter')!;
  const chordsTrack = trackOf('chords')!;
  const bassTrack = trackOf('bass')!;
  // v7 : la doublure prend le timbre du blueprint même si une piste arp
  // du genre de base existe (avant : piano en bulerías, pluck en soleá,
  // piano amapiano — incongrus et souvent morts, voir retrait plus bas).
  const ARP_PRESET: Record<string, string> = {
    gamelan: 'gender', 'maghreb-levant': 'qanun', inde: 'sitar',
    'asie-est': 'guzheng', afrobeat: 'balafon', amapiano: 'vibraphone',
    'latin-caraibes': 'marimba', 'jazz-classique': 'vibraphone',
    celtique: 'pluck', 'balkan-aksak': 'accordion', cinematique: 'celesta',
    'piano-nuit': 'glockenspiel', 'guitare-cloud': 'harp',
    'drill-sombre': 'bells', 'electro-rock-pop': 'pluck',
    'flamenco-celtique-balkan': 'nylon',
  };
  const arpPreset = ARP_PRESET[bp.id] ?? 'glockenspiel';
  let arpTrack = tracks.find((t) => t.role === 'arp' && !assigned.has(t.id));
  if (!arpTrack) {
    arpTrack = makeSynthTrack('arp', arpPreset, `Doublure sommet (${arpPreset})`);
    tracks.push(arpTrack);
  } else {
    const idx = tracks.indexOf(arpTrack);
    arpTrack = {
      ...arpTrack, name: `Doublure sommet (${arpPreset})`,
      synth: synthPreset(arpPreset),
      mixer: { ...arpTrack.mixer, pan: assignments[0].pan >= 0 ? -0.42 : 0.42 },
    };
    tracks[idx] = arpTrack;
  }

  const ensureDrum = (type: DrumType, name: string): Track => {
    const found = tracks.find((t) => t.drum?.type === type);
    if (found) return found;
    const created = makeDrumTrack(type, { name });
    tracks.push(created);
    return created;
  };
  const layersPresent = new Set(bp.rhythm.layers.map((l) => l.role));
  // articulations monde vague 4 : la couche perc/shaker du cycle est
  // répartie sur les frappes réelles de la tradition (accent = frappe
  // grave, hors accent = frappe aiguë/sèche), pas un perc générique.
  const ARTICULATIONS: Record<string, { perc?: [DrumType, DrumType]; shaker?: DrumType; kick?: DrumType; snare?: DrumType }> = {
    'maghreb-levant': { perc: ['darbuka-dum', 'darbuka-tek'], shaker: 'riq' },
    inde: { perc: ['tabla-bayan', 'tabla-dayan'] },
    afrobeat: { perc: ['djembe-bass', 'djembe-tone'], shaker: 'shekere' },
    'latin-caraibes': { perc: ['conga-slap', 'conga-muted'], shaker: 'guiro' },
    // Flamenco : la couche perc EST les palmas (accents du compás) et
    // la couche shaker les palmas sordas ; le cajón porte kick/snare.
    // L'ancien mapping inversait tout : accents en cajón, subdivision
    // en palmas mitrailleuses.
    'flamenco-celtique-balkan': { perc: ['palmas', 'palmas'], shaker: 'palmas', kick: 'cajon-bass', snare: 'cajon-slap' },
    'balkan-aksak': { perc: ['darbuka-dum', 'darbuka-ka'], shaker: 'riq' },
    amapiano: { shaker: 'shekere' },
    celtique: { perc: ['cajon-bass', 'cajon-slap'] },
  };
  const articulation = ARTICULATIONS[bp.id];
  const percAccentTrack = articulation?.perc
    ? ensureDrum(articulation.perc[0], `Percussion accent (${articulation.perc[0]})`) : undefined;
  const percOffTrack = articulation?.perc
    ? ensureDrum(articulation.perc[1], `Percussion hors accent (${articulation.perc[1]})`) : undefined;
  const shakerArtTrack = articulation?.shaker
    ? ensureDrum(articulation.shaker, `Texture (${articulation.shaker})`) : undefined;
  // pas de piste générique vide quand les articulations portent la couche
  const percTrack = layersPresent.has('perc') && !articulation?.perc
    ? ensureDrum('perc', 'Percussions monde') : percAccentTrack;
  const claveTrack = layersPresent.has('clave') ? ensureDrum('clave', 'Clave') : undefined;
  const shakerTrack = layersPresent.has('shaker') && !articulation?.shaker
    ? ensureDrum('shaker', 'Shaker monde') : shakerArtTrack;
  const byRole = (roles: string[], types: string[] = []) =>
    tracks.find((t) => roles.includes(t.role)) ?? tracks.find((t) => t.drum && types.includes(t.drum.type));
  const drumTracks: Record<string, Track | undefined> = {
    kick: articulation?.kick ? ensureDrum(articulation.kick, `Grave du cycle (${articulation.kick})`) : byRole(['kick'], ['kick', 'kick808']),
    bassDrum: articulation?.kick ? ensureDrum(articulation.kick, `Grave du cycle (${articulation.kick})`) : byRole(['kick'], ['kick', 'kick808']),
    snare: articulation?.snare ? ensureDrum(articulation.snare, `Claqué du cycle (${articulation.snare})`) : byRole(['snare'], ['snare', 'clap']),
    hat: byRole(['hat'], ['hat', 'openhat']),
    perc: percTrack ?? byRole(['perc'], ['perc', 'conga', 'bongo', 'tom']),
    clave: claveTrack ?? byRole(['perc'], ['clave', 'perc', 'woodblock']),
    shaker: shakerTrack ?? byRole(['perc'], ['shaker', 'tambourine', 'perc']),
  };
  const replaced = new Set<string>([...assigned.values()].map((t) => t.name));
  const cycle = patternCycleOf(bp);
  const accents = new Set(bp.rhythm.accents);
  const isFlamenco = bp.id === 'flamenco-celtique-balkan';
  const anchorTones = scaleTones(bp, rootMidi, rootMidi - 12, rootMidi + 36)
    .filter((t) => bp.scale.droneDegrees.some((d) =>
      Math.abs(((bp.scale.cents[d] ?? 0) % 1200) - (((t.pitch - rootMidi) * 100 + t.cents) % 1200 + 1200) % 1200) <= 60)
      || (((t.pitch - rootMidi) * 100 + t.cents) % 1200 + 1200) % 1200 <= 60);

  // Réalisation de la forme : les proportions du blueprint sont gardées,
  // les sections sont jouées assez longtemps pour un morceau complet
  // (~2 min visées, échelle bornée ×2, jamais de raccourcissement).
  const rawMinutes = isSong
    ? (bp.arrangement.reduce((a, s) => a + s.bars, 0) * 4) / Math.max(40, project.bpm)
    : 2;
  const durationScale = isSong ? Math.max(1, Math.min(2, 2 / Math.max(0.4, rawMinutes))) : 1;

  let microtonalNotes = 0;
  const patterns: Pattern[] = [];
  const sections: Section[] = [];
  const chordsMap: Record<string, Project['chords'][string]> = { ...project.chords };

  for (const plan of plans) {
    const { section, densityF } = plan;
    const cand = plan.candidate;
    const seedKey = `${seed}|s${plan.index}`;
    const notes: Record<string, Note[]> = {};
    for (const t of tracks) notes[t.id] = [];

    // -- mélodie : phrase A A' B B' (motif qui revient, fins ancrées),
    //    ancrage tonique/bourdon sur les accents, densité de section.
    const melodyRegister = assignments[0].register;
    const rawMelody: Note[] = cand.melody.map((n) => ({
      // Flamenco : la falseta vit dans le registre de la guitare, une
      // octave sous la génération générique (sinon picado perché et
      // notes hors registre silencieusement perdues).
      step: n.step, len: n.length,
      pitch: intoRegister(isFlamenco ? n.midi - 12 : n.midi, melodyRegister),
      vel: Math.min(1, n.velocity / 127),
      ...(Math.abs(n.centsDetune) >= 1 ? { cents: n.centsDetune } : {}),
      ...(n.ornament ? { ornament: n.ornament } : {}),
    }));
    const byCycle = (notesIn: Note[], c: number) => notesIn
      .filter((n) => Math.floor(n.step / cycleSteps) === c)
      .map((n) => ({ ...n, step: n.step - c * cycleSteps }));
    const phraseA = byCycle(rawMelody, 0);
    const phraseB = byCycle(rawMelody, 1).length ? byCycle(rawMelody, 1) : phraseA;
    const anchorEnding = (phrase: Note[], salt: string): Note[] => phrase.map((n, i) => {
      if (i !== phrase.length - 1) return n;
      const tone = nearestTone(anchorTones, n.pitch);
      return tone && Math.abs(tone.pitch - n.pitch) <= 5
        ? { ...n, pitch: tone.pitch, ...(Math.abs(tone.cents) >= 1 ? { cents: tone.cents } : { cents: undefined }), ornament: n.ornament ?? `retour ${salt}` }
        : n;
    });
    const melodyAll: Note[] = [
      ...phraseA.map((n) => ({ ...n })),
      ...anchorEnding(phraseA, 'tonique').map((n) => ({ ...n, step: n.step + cycleSteps })),
      ...phraseB.map((n) => ({ ...n, step: n.step + cycleSteps * 2 })),
      ...anchorEnding(phraseB, 'bourdon').map((n) => ({ ...n, step: n.step + cycleSteps * 3, vel: Math.min(1, n.vel * 1.05) })),
    ].filter((n) => {
      const pos = ((Math.round(n.step) % cycleSteps) + cycleSteps) % cycleSteps;
      // Flamenco : la phrase se scelle sur le temps 10 (pas 18) puis
      // respire — pas de nouvelle attaque mélodique sur 11 (pas 20-21),
      // le cierre 12 appartient aux palmas/guitare.
      if (isFlamenco && (pos === 20 || pos === 21)) return false;
      if (accents.has(pos)) return true;
      return hash01(`${seedKey}|mel|${Math.round(n.step)}|${n.pitch}`) < 0.22 + densityF * 0.78;
    }).map((n) => {
      // Flamenco, mode 1 b2 (b3/3) : la tierce majeure n'existe que
      // sur l'accord de tonique (4e cycle de la cadence) ; sur
      // iv/III/bII elle retombe en tierce mineure, sinon elle frotte
      // contre l'accord III (sol# contre sol majeur por arriba).
      if (isFlamenco && Math.floor(n.step / cycleSteps) % 4 !== 3
        && ((n.pitch - rootMidi) % 12 + 12) % 12 === 4) {
        return { ...n, pitch: n.pitch - 1 };
      }
      // Ancrage : sur un accent du cycle, la mélodie se pose sur la
      // tonique/le bourdon du système (2 fois sur 3, déterministe).
      // Pas en flamenco : forcer la tonique sur chaque accent casse
      // la falseta, qui doit traverser la cadence.
      const pos = ((Math.round(n.step) % cycleSteps) + cycleSteps) % cycleSteps;
      if (!isFlamenco && accents.has(pos) && hash01(`${seedKey}|anchor|${Math.round(n.step)}`) < 0.68) {
        const tone = nearestTone(anchorTones, n.pitch);
        if (tone && Math.abs(tone.pitch - n.pitch) <= 4) {
          return { ...n, pitch: tone.pitch, ...(Math.abs(tone.cents) >= 1 ? { cents: tone.cents } : { cents: undefined }) };
        }
      }
      return n;
    }).map((n) => {
      // v7 interprétation : arc de phrase sur le pattern (respiration
      // aux bords, sommet au centre) + accent du cycle — l'écart-type
      // de vélocité mélodique monde mesuré en v6 (0,07) était la moitié
      // de celui du rap (0,13), d'où l'impression de lecture mécanique.
      const pos = ((Math.round(n.step) % cycleSteps) + cycleSteps) % cycleSteps;
      const arc = 0.9 + 0.2 * Math.sin(Math.PI * Math.min(1, Math.max(0, n.step / Math.max(1, L))));
      const accent = accents.has(pos) ? 1.07 : 0.97;
      return {
        ...n,
        vel: Math.round(Math.min(1, n.vel * arc * accent) * 1000) / 1000,
        step: humanStep(n.step, 'melody', bp, project.bpm, L),
      };
    })
      .sort((a, b) => a.step - b.step);
    notes[melodyTrack.id] = melodyAll;

    // -- accords/bourdon : voicings du candidat, raréfiés aux creux,
    //    sans note à ≤1 demi-ton de la mélodie qui sonne (masquage).
    const chordNotes: Note[] = [];
    if (isFlamenco) {
      // Guitare d'accompagnement, pas une nappe : rasgueado sur les
      // accents du compás (3-6-8-10-12), voicing de guitare avec
      // fondamentale grave, remate bII→I sur le temps 10 du 3e cycle
      // de la cadence, cierre renforcé sur le 12. Densité de section :
      // aux creux, seuls 3/8/12 sont frappés (palmas devant).
      const guitarVoicing = (chord: typeof cand.chords[number]): number[] => {
        const rootPc = ((Math.round(chord.rootCents / 100)) % 12 + 12) % 12;
        const pcs = [...new Set(chord.notes.map((p) => ((p - rootMidi) % 12 + 12) % 12))];
        const low = rootMidi - 24 + rootPc;
        // La fondamentale grave est portée par la piste basse : la
        // guitare ne la triple pas (corps 60-120 mesuré à 64 % sinon).
        const notes = [low + 12,
          ...pcs.filter((pc) => pc !== rootPc).map((pc) => rootMidi - 12 + pc),
          rootMidi + rootPc];
        return [...new Set(notes)].sort((a, b) => a - b).filter((p) => p >= 40 && p <= 72);
      };
      const hits = densityF < 0.45 ? [4, 14, 22] : [4, 10, 14, 18, 22];
      for (let c = 0; c < patternCycles; c++) {
        for (const pos of hits) {
          // Remate : dans le cycle bII (c=2), les temps 10 et 12
          // appartiennent déjà à la tonique (cierre de la cadence).
          const chordIdx = c === 2 && pos >= 18 ? 3 : c % cand.chords.length;
          const chord = cand.chords[chordIdx]!;
          const cierre = pos === 22;
          for (const pitch of guitarVoicing(chord)) {
            chordNotes.push({
              step: c * cycleSteps + pos,
              len: cierre ? 2 : 3,
              pitch,
              vel: cierre ? 0.62 : pos === 18 ? 0.58 : 0.5,
              ornament: 'rasgueado',
            });
          }
        }
      }
    }
    // v7 écriture : avant, chaque accord tenait un cycle entier en bloc
    // (longueur moyenne mesurée 26-28 pas en afrobeat/amapiano, 13 en
    // maqâm/raga, vélocité constante 0,40) — nappe qui remplit le
    // bas-médium (120-500 Hz = 53-62 % de l'énergie en maqâm/raga v6)
    // et écrase le groove. Maintenant : les presets d'accompagnement
    // compent sur les accents du cycle (+ syncopes aux sommets),
    // étalés comme un rasgueado/comping, vélocités différenciées ;
    // les bourdons (tanpura, pad, cordes, orgue) restent tenus mais
    // respirent (ré-attaque douce à mi-cycle). Registre plafonné sous
    // la mélodie (rootMidi + 7) au lieu de rootMidi + 12.
    const DRONE_PRESETS = new Set(['tanpura', 'pad', 'strings', 'organ', 'organfull', 'stringmachine', 'choirmorph', 'glasspad']);
    const chordsPreset = assignments[2].preset;
    const isDrone = DRONE_PRESETS.has(chordsPreset);
    // v9 boue mesurée v8 (maqâm 42 %, raga 54 % en 120-500, eqLowMid
    // master déjà au plancher -4) : l'étage est tenu par l'écriture —
    // qanun 59-66 len 6,4 vol -4,4 et tanpura 56-63 len 8,3 en bloc.
    // Traditions à bourdon : voicing ouvert (sommet +12), tenue
    // raccourcie, tanpura en cycle pincé Sa-Pa-Sa' (le geste réel),
    // basse brève. Flamenco/afro/amapiano hors périmètre.
    const droneTradition = bp.id === 'maghreb-levant' || bp.id === 'inde';
    const compLen = chordsPreset === 'eguitar' ? 1.8
      : chordsPreset === 'nylon' ? 2.6
      : chordsPreset === 'qanun' ? 5
      : chordsPreset === 'piano' || chordsPreset === 'epiano' ? 6
      : 4;
    for (let c = 0; !isFlamenco && c < patternCycles; c++) {
      const chord = cand.chords[c % cand.chords.length]!;
      const pitches = (densityF < 0.3 ? chord.notes.slice(0, 2) : chord.notes)
        .map((pitch) => {
          let p = intoRegister(pitch, assignments[2].register[0] ? assignments[2].register : [45, 79]);
          while (p > rootMidi + 7) p -= 12;
          while (p < rootMidi - 17) p += 12;
          return p;
        });
      const centsList = chord.cents;
      const pushChord = (atStep: number, len: number, vel: number, stagger: number) => {
        // Voicing resserré en comping (3 notes : fondamentale + haut du
        // voicing) : 4-5 notes à chaque accent = frottements mesurés.
        const baseVoicing = isDrone || pitches.length <= 3
          ? pitches : [pitches[0]!, pitches[pitches.length - 2]!, pitches[pitches.length - 1]!];
        // v9 : voicing ouvert maqâm/raga — le sommet monte d'une
        // octave (classe et cents intacts), l'énergie tenue quitte
        // le 120-500 pour le 500-2k sans dénaturer le bourdon grave.
        // v10 (mesuré avant : maqâm morceau 46,4 % en 120-500, raga
        // 64,4 %, eqLowMid master déjà -4/-4,5) : la racine descend
        // aussi d'une octave quand elle reste ≥43 — voicing large
        // type bourdon réel (grave tenu + sommet ouvert, milieu
        // dégagé), l'énergie quitte l'étage par les deux bouts au
        // lieu de s'y empiler. Classe/cents intacts, repli clash
        // ci-dessous inchangé.
        const voicing = droneTradition && !isDrone && baseVoicing.length >= 2
          && baseVoicing[baseVoicing.length - 1]! + 12 <= rootMidi + 19
          ? [
            ...(baseVoicing[0]! - 12 >= 43
              ? [baseVoicing[0]! - 12] : [baseVoicing[0]!]),
            ...baseVoicing.slice(1, -1),
            baseVoicing[baseVoicing.length - 1]! + 12,
          ]
          : baseVoicing;
        voicing.forEach((p0, vi) => {
          const i = pitches.indexOf(baseVoicing[vi]!);
          const cents = centsOf(centsList[i] ?? 0);
          // Évitement sur toute la durée tenue, pas seulement l'attaque.
          // Sommet ouvert qui frotte la mélodie : repli à l'octave
          // d'origine plutôt que note perdue (v9, mesuré au test).
          const clashes = (pitch: number) => melodyAll.some((m) => m.step < atStep + len
            && m.step + m.len > atStep && Math.abs(m.pitch - pitch) <= 1);
          const p = clashes(p0) && p0 - 12 === baseVoicing[vi] && !clashes(p0 - 12)
            ? p0 - 12 : p0;
          if (clashes(p) && voicing.length > 2) return;
          chordNotes.push({
            step: Math.round((atStep + i * stagger) * 1000) / 1000,
            len: Math.max(0.5, len - i * stagger), pitch: p,
            vel: Math.round(Math.min(1, vel * (0.94 + hash01(`${seedKey}|chord|${c}|${Math.round(atStep)}|${p}`) * 0.12)) * 100) / 100,
            ...(Math.abs(cents) >= 1 ? { cents } : {}),
            ornament: isDrone ? 'bourdon' : 'comping cycle',
          });
        });
      };
      const cycleStart = c * cycleSteps;
      if (chordsPreset === 'tanpura') {
        // v9 : le tanpura réel pince un cycle Sa-Pa-Sa'-Sa', il ne
        // tient pas un bloc d'accord (v8 : 56-63 len 8,3 = cœur de
        // la boue raga 54 %). Notes uniques pincées au quart de
        // cycle, sommet +12 : le bourdon respire et brille (jawari).
        const seq = [...new Set(pitches)].sort((a, b) => a - b);
        const lo = seq[0]!;
        const hi = seq[seq.length - 1]!;
        const mid = seq[Math.floor(seq.length / 2)]!;
        // v10 : le Sa d'ouverture descend d'une octave (le tanpura
        // réel ancre le cycle dans le grave, ~100 Hz, pas dans le
        // 120-500 où le morceau mesurait 64,4 % de boue) ; sommet
        // ouvert v9 conservé, vélocité du grave légèrement en retrait.
        const cycleNotes: Array<[number, number, number]> = [
          [0, lo - 12 >= 41 ? lo - 12 : lo, 0.38],
          [0.25, hi + 12 <= rootMidi + 19 ? hi + 12 : hi, 0.36],
          [0.5, hi, 0.38], [0.75, mid, 0.33],
        ];
        for (const [frac, pitch, vel] of cycleNotes) {
          if (frac > 0 && densityF < 0.3 && frac !== 0.5) continue;
          const i = pitches.indexOf(pitch > hi ? pitch - 12 : pitch < lo ? pitch + 12 : pitch);
          const cents = centsOf(centsList[i] ?? 0);
          chordNotes.push({
            step: cycleStart + frac * cycleSteps,
            len: Math.max(1, cycleSteps * 0.3), pitch,
            vel, ...(Math.abs(cents) >= 1 ? { cents } : {}),
            ornament: 'bourdon pincé',
          });
        }
      } else if (isDrone) {
        pushChord(cycleStart, cycleSteps * 0.55, 0.4, 0.02);
        if (densityF > 0.45) pushChord(cycleStart + cycleSteps / 2, cycleSteps * 0.5, 0.33, 0.02);
      } else {
        const allAccents = [...bp.rhythm.accents].sort((a, b) => a - b);
        // Piano/qanun : accords longs ré-attaqués aux accents majeurs
        // seulement (amapiano/maqâm), guitare : interlocking plus fin.
        const sparseComp = chordsPreset === 'piano' || chordsPreset === 'epiano' || chordsPreset === 'qanun';
        const hits = sparseComp
          ? allAccents.filter((_, i) => i % 2 === 0)
          : allAccents;
        const syncopes = densityF > 0.6 && !sparseComp
          ? hits.slice(0, chordsPreset === 'eguitar' ? 1 : 2).map((a) => (a + 3) % cycleSteps).filter((a) => !hits.includes(a))
          : densityF > 0.75 && sparseComp && hits.length
            ? [(hits[hits.length - 1]! + 6) % cycleSteps].filter((a) => !hits.includes(a))
            : [];
        for (const pos of [...hits, ...syncopes].sort((a, b) => a - b)) {
          const onAccent = hits.includes(pos);
          if (!onAccent && densityF < 0.6) continue;
          pushChord(cycleStart + pos, Math.min(compLen, cycleSteps - pos),
            onAccent ? 0.47 : 0.37, onAccent ? 0.035 : -0.03);
        }
        if (!hits.length) pushChord(cycleStart, compLen, 0.45, 0.035);
      }
    }
    notes[chordsTrack.id] = chordNotes;

    // -- contre-chant réel (réponses, mouvement contraire)
    notes[counterTrack.id] = counterNotes(melodyAll, chordNotes, bp, rootMidi, L, densityF, seedKey)
      .map((n) => ({
        ...n,
        pitch: intoRegister(n.pitch, assignments[1].register[0] ? assignments[1].register : [50, 84]),
        step: humanStep(n.step, 'counter', bp, project.bpm, L),
      }));

    // -- basse : pattern du candidat, accents toujours, densité de section.
    // v7 registre : la génération pose la basse autour de rootMidi-12
    // + degré, sans repli — mesuré en v6 : maqâm 59-71 (médiane 59,
    // une basse ténor), amapiano log drum 51-68 (méd. 60), raga 56-63,
    // afrobeat 48-62. D'où le bas-médium gonflé et le sub porté par le
    // seul kick. Si la médiane dépasse rootMidi-12, toute la ligne
    // descend d'une octave (classes de hauteur intactes), puis les
    // extrêmes sont repliés dans [rootMidi-29, rootMidi-5].
    const bassMedian = (() => {
      const xs = cand.bass.map((n) => n.midi).sort((a, b) => a - b);
      return xs.length ? xs[xs.length >> 1] : rootMidi - 24;
    })();
    const bassShift = !isFlamenco && bassMedian > rootMidi - 12 ? -12 : 0;
    // v11 (stems mesurés dc26c1f) : la boue maqâm/raga n'est plus
    // portée par le bourdon (qanun 1,0 %, tanpura 2,4 % de la boue
    // solo du hook) mais par la BASSE — maqâm 47-59, 82 % de son
    // énergie en 120-500, 69 % de la boue solo ; raga 44-51, 68 %,
    // 77 %. Le plafond relatif rootMidi-5 (66/63) laissait les
    // fondamentales (123-247 Hz) dans l'étage boue. Traditions à
    // bourdon et amapiano (log drum 39-56, fondamentale documentée
    // 40-120 Hz, le log possède le sub) : plafond absolu 47
    // (123 Hz), plancher 35 — la fondamentale vit en corps/sub,
    // seules les harmoniques touchent le 120-500. Afrobeat et
    // autres blueprints inchangés (non-régression v10).
    // Suite v11 (stems base 078c164) : à 47 le compte n'y est
    // toujours pas — basse mutée maqâm 40-47 = 48 % de son énergie
    // en 120-500 (harmoniques 2/3 de 164-370 Hz) et 58 % de la
    // boue solo ; log FM amapiano 36-44 = 96 % en corps 60-120,
    // 0,1 % en sub (le sub morceau 8,3 % ne vient que du kick).
    // Plafond 43 (98 Hz), plancher 31 (49 Hz) : les notes 44-47
    // replient en sub 49-62 Hz, leurs harmoniques 2 retombent en
    // corps au lieu de la boue, la fondamentale reste dans la
    // fourchette documentée du log drum (40-120 Hz).
    const bassCeil = droneTradition || bp.id === 'amapiano' ? 43 : rootMidi - 5;
    const bassFloor = droneTradition || bp.id === 'amapiano' ? 31 : rootMidi - 29;
    const foldBass = (pitch: number): number => {
      let p = pitch + bassShift;
      while (p > bassCeil) p -= 12;
      while (p < bassFloor) p += 12;
      return p;
    };
    notes[bassTrack.id] = cand.bass
      .filter((n) => {
        const pos = ((n.step % cycleSteps) + cycleSteps) % cycleSteps;
        return accents.has(pos) || hash01(`${seedKey}|bass|${n.step}`) < 0.15 + densityF * 0.85;
      })
      .map((n) => {
        const pos = ((n.step % cycleSteps) + cycleSteps) % cycleSteps;
        return {
          // Flamenco : basse de guitare brève (2 pas), pas un bourdon
          // de 4 pas qui remplit tout le compás en 60-120 Hz.
          // v9 maqâm/raga : basse ténor tenue (méd. 54/56, len 3,5)
          // = harmoniques dans la boue ; tenue bornée à 2,5 pas.
          step: n.step, len: isFlamenco ? 2 : droneTradition ? Math.min(n.length, 2.5) : n.length,
          pitch: isFlamenco ? n.midi : foldBass(n.midi),
          // v7 : accent du cycle devant, appuis derrière (avant : 0,88 partout)
          vel: Math.round((accents.has(pos) ? 0.92 : 0.79 + hash01(`${seedKey}|bassvel|${n.step}`) * 0.07) * 100) / 100,
          ...(n.glide ? { slide: true } : {}),
          ...(Math.abs(n.centsDetune) >= 1 ? { cents: n.centsDetune } : {}),
        };
      });

    // Ancrage basse : le premier accent de chaque cycle est posé
    // (sam, temps 1 du compás/clave…) si le pattern du blueprint l'évite
    // seulement quand ce n'est pas déjà le cas — sauf clave, où la basse
    // évite volontairement le temps 1 (tumbao) : on respecte le pattern.
    // Sauf flamenco aussi : une pédale de tonique sur le temps 3
    // contredit la cadence (la basse suit la fondamentale de l'accord).
    if (isFlamenco) {
      // Remate basse : tonique grave sur le temps 10 du cycle bII.
      const bassNotes = notes[bassTrack.id]
        .filter((n) => !(Math.floor(n.step / cycleSteps) === 2 && n.step % cycleSteps >= 18));
      bassNotes.push({
        step: 2 * cycleSteps + 18, len: 4, pitch: rootMidi - 24, vel: 0.9,
        ornament: 'remate bII–I',
      });
      notes[bassTrack.id] = bassNotes.sort((a, b) => a.step - b.step);
    }
    if (bp.id !== 'latin-caraibes' && !isFlamenco) {
      const bassNotes = notes[bassTrack.id];
      const firstAccent = Math.min(...bp.rhythm.accents);
      const refPitch = bassNotes.length
        ? [...bassNotes].sort((a, b) => a.pitch - b.pitch)[Math.floor(bassNotes.length / 2)].pitch
        : rootMidi - 24;
      // suite v11 : l'ancrage aussi est replié dans le registre
      // (avant, une médiane basse pouvait poser la tonique sous le
      // plancher, hors de la fourchette mesurée)
      const anchorRaw = refPitch - (((refPitch - rootMidi) % 12) + 12) % 12;
      let anchorPitch = anchorRaw;
      if (droneTradition || bp.id === 'amapiano') {
        while (anchorPitch > bassCeil) anchorPitch -= 12;
        while (anchorPitch < bassFloor) anchorPitch += 12;
      }
      for (let c = 0; c < patternCycles; c++) {
        const step = c * cycleSteps + firstAccent;
        if (!bassNotes.some((n) => Math.abs(n.step - step) < 0.5)) {
          bassNotes.push({ step, len: 2, pitch: anchorPitch, vel: 0.82, ornament: 'ancrage cycle' });
        }
      }
      notes[bassTrack.id] = bassNotes.sort((a, b) => a.step - b.step);
    }

    // -- drums : groove template répété (identité), dernier cycle varié,
    //    couches gatées par la densité de section, densification 1:2:4
    //    aux sommets des traditions qui s'y prêtent.
    const coreRoles = new Set(['kick', 'bassDrum', 'snare', 'clave']);
    for (const [role, hits] of Object.entries(cand.drums)) {
      const baseTrack = drumTracks[role];
      if (!baseTrack) continue;
      const template = hits.filter((h) => h.step < cycleSteps);
      const variation = hits.filter((h) => h.step >= cycleSteps * 3);
      const keepProb = coreRoles.has(role) ? 0.32 + densityF * 0.68 : 0.08 + densityF * 0.92;
      const kept = (stepInCycle: number, vel: number) =>
        accents.has(stepInCycle) || vel >= 100
        || hash01(`${seedKey}|drum|${role}|${stepInCycle}`) < keepProb;
      const out: Note[] = [];
      const outByTrack = new Map<string, Note[]>();
      const pushHit = (track: Track, note: Note) => {
        const list = outByTrack.get(track.id) ?? [];
        list.push(note);
        outByTrack.set(track.id, list);
      };
      for (let c = 0; c < patternCycles; c++) {
        const source = c === patternCycles - 1 && variation.length ? variation : template;
        for (const h of source) {
          const pos = ((h.step % cycleSteps) + cycleSteps) % cycleSteps;
          if (!kept(pos, h.velocity)) continue;
          // v7 groove : hiérarchie d'accent dans la couche (accent du
          // cycle devant, contretemps en retrait, pas impairs feutrés)
          // — les couches monde étaient quasi plates (shekere velSd
          // 0,08 sur 319-342 frappes en afrobeat/amapiano v6).
          const shape = accents.has(pos) ? 1.06 : pos % 4 === 2 ? 0.92 : pos % 2 === 1 ? 0.8 : 0.95;
          const note: Note = {
            step: humanStep(c * cycleSteps + pos, role, bp, project.bpm, L),
            len: 1, pitch: 60, vel: Math.min(1, (h.velocity / 127) * shape),
            ornament: h.articulation,
          };
          out.push(note);
          const hitTrack = role === 'perc' && percAccentTrack && percOffTrack
            ? (accents.has(pos) || h.velocity >= 100 ? percAccentTrack : percOffTrack)
            : role === 'shaker' && shakerArtTrack ? shakerArtTrack : baseTrack;
          pushHit(hitTrack, note);
        }
        // Densification 1:2:4 : subdivisions de la couche légère au sommet.
        if (densityF > 0.72 && DENSIFY_BLUEPRINTS.has(bp.id)
          && (role === 'shaker' || role === 'hat' || role === 'perc')) {
          for (const h of template) {
            const pos = ((h.step % cycleSteps) + cycleSteps) % cycleSteps;
            if (!kept(pos, h.velocity)) continue;
            // v7 : subdivision dosée (avant : chaque frappe doublée au
            // sommet = shekere mitrailleuse mesurée 342 notes amapiano)
            if (hash01(`${seedKey}|densify|${role}|${c}|${pos}`) > 0.55) continue;
            const sub = c * cycleSteps + pos + 0.5;
            if (sub < L) {
              const subNote: Note = {
                step: sub, len: 0.5, pitch: 60,
                vel: Math.min(1, (h.velocity / 127) * 0.45),
                ornament: 'subdivision densification',
              };
              out.push(subNote);
              pushHit(role === 'shaker' && shakerArtTrack ? shakerArtTrack
                : role === 'perc' && percOffTrack ? percOffTrack : baseTrack, subNote);
            }
          }
        }
      }
      for (const [trackId, hitsOut] of outByTrack) {
        const existing = notes[trackId] ?? [];
        const seen = new Set(existing.map((n) => Math.round(n.step * 2)));
        notes[trackId] = [...existing, ...hitsOut.filter((n) => !seen.has(Math.round(n.step * 2)))]
          .sort((a, b) => a.step - b.step);
        const t = tracks.find((x) => x.id === trackId);
        if (t) replaced.add(t.name);
      }
      void out;
    }

    // -- doublure arpège seulement au sommet (lift), sinon silence.
    // Plafond 84 (audit v3 : +12 plafonné à 108, arpège qanun mesuré
    // 81-91) : les notes qui dépasseraient se taisent au lieu de
    // changer de classe de hauteur.
    // Pas de doublure glockenspiel en flamenco : la falseta reste seule.
    if (arpTrack && densityF > 0.72 && !isFlamenco) {
      notes[arpTrack.id] = melodyAll.filter((n, i) => i % 2 === 0 && n.pitch + 12 <= 84)
        .map((n) => ({ ...n, pitch: n.pitch + 12, vel: n.vel * 0.38 }));
    }

    microtonalNotes += Object.values(notes).flat().filter((n) => Math.abs(n.cents ?? 0) >= 40).length;
    const patternId = `pat_world_${bp.id}_${plan.index}_${hash01(seedKey).toString(36).slice(2, 8)}`;
    // Nom affiché capitalisé (audit vécu inf15) : les arrangements
    // blueprint sont en minuscules (« intro », « couplet ») quand
    // les sections genre et l'Outro portent une majuscule — même
    // liste d'écran, casse incohérente. Affichage seulement, la
    // forme/partie ne changent pas.
    const sectionLabel = section.name.charAt(0).toUpperCase() + section.name.slice(1);
    const pattern: Pattern = {
      id: patternId,
      name: isSong ? sectionLabel : `${bp.name} (boucle)`,
      length: L,
      notes,
      part: plan.part,
      energy: section.tension,
      cycle,
    };
    patterns.push(pattern);
    chordsMap[patternId] = cand.chords.map((chord, i) => ({
      tones: [...new Set(chord.notes.map((p) => ((p % 12) + 12) % 12))],
      name: `${bp.scale.name} · degré ${chord.degree + 1} ${chord.quality}`,
      bar: i, bars: 1,
    }));
    const cycles = isSong
      ? Math.max(1, Math.min(32, Math.round(((section.bars * 16) / cycleSteps) * durationScale)))
      : patternCycles;
    const sec = newSection(
      isSong ? sectionLabel : 'Boucle monde',
      patternId,
      Math.max(1, Math.round((cycles * cycleSteps) / 16)),
    );
    sec.cycles = cycles;
    sec.fx = transitionFx(section, plan.part === 'hook' || plan.part === 'drop', bp.id);
    sections.push(sec);
  }
  // Résolution : si la forme du blueprint finit au sommet (jhala, final
  // collectif…), une courte outro reprend le pattern d'ouverture en
  // fondu — l'arc se referme au lieu de couper au climax.
  if (isSong && plans.length >= 3 && (plans[plans.length - 1].part === 'drop' || plans[plans.length - 1].part === 'hook')) {
    const outro = newSection('Outro (résolution)', patterns[0].id, Math.max(1, Math.round((2 * cycleSteps) / 16)));
    outro.cycles = 2;
    outro.fx = { fadeOut: true, swell: true };
    sections.push(outro);
  }

  // v7 : pistes sans aucune note retirées du projet livré (mesuré en
  // v6 : 3 mortes en afrobeat/maqâm, 6 en raga, 7 en flamenco — kit
  // trap silencieux, pad chœur en soleá, arpège incongru). Elles
  // polluaient le mixeur, le rack et le mix mesuré en solo. La fusion
  // monde×genre réinjecte le kit du genre sur ses propres pistes.
  const playedIds = new Set<string>();
  for (const pat of patterns) {
    for (const [id, ns] of Object.entries(pat.notes)) if (ns.length) playedIds.add(id);
  }
  const liveTracks = tracks.filter((t) => playedIds.has(t.id));
  for (const t of tracks) {
    if (!playedIds.has(t.id)) silencedTracks.push(`${t.name} (sans note dans le système monde)`);
  }
  const livePatterns = patterns.map((pat) => ({
    ...pat,
    notes: Object.fromEntries(
      Object.entries(pat.notes).filter(([id]) => playedIds.has(id))),
  }));
  const liveSections = sections.map((sec) => ({
    ...sec, muted: sec.muted.filter((id) => playedIds.has(id)),
  }));

  const next: Project = {
    ...project,
    tracks: liveTracks,
    patterns: livePatterns,
    sections: liveSections,
    chords: chordsMap,
    swing: Math.round(bp.rhythm.swing * 100),
    fx: {
      ...project.fx,
      reverbSize: bp.mix.reverbDecaySec,
      reverbPredelayMs: bp.mix.preDelayMs,
      reverbTone: clamp(0.45 + bp.mix.airDb * 0.12),
      delaySteps: Math.max(1, Math.round(bp.mix.delayDivision * 4)),
      delayFeedback: bp.mix.delayFeedback,
      delayTone: clamp(0.42 + bp.mix.presenceDb * 0.12),
      delayPingPong: bp.mix.delayDivision === 0.75,
      delayDucking: clamp(Math.abs(bp.mix.sidechainDb) / 12),
    },
    crew: project.crew
      ? {
          ...project.crew,
          // Le sample du genre de base est incompatible avec le système :
          // retiré honnêtement, pas de digger fantôme dans la ScoreCard.
          dig: undefined,
          worldDeep: {
            blueprintId: bp.id,
            name: bp.name,
            culture: bp.culture,
            scaleName: bp.scale.name,
            scaleCents: [...bp.scale.cents],
            rhythmName: bp.rhythm.name,
            cycleSteps: bp.rhythm.cycleSteps,
            stepsPerBar: bp.rhythm.stepsPerBar,
            accents: [...bp.rhythm.accents],
            microtonalNotes,
            scores: { ...candidate.scores },
            explanations: [
              ...candidate.explanations,
              `forme du blueprint : ${plans.map((p) => `${p.section.name} (densité ${p.section.density})`).join(' → ')}`,
              `instruments internes : ${assignments.map((a) => `${a.role} = ${a.instrument} → preset ${a.preset}`).join(' ; ')}`,
              ...(silencedTracks.length
                ? [`pistes incompatibles retirées : ${silencedTracks.join(', ')} (sample/chops du genre de base sous un système monde)`]
                : []),
            ],
            risks: candidate.risks,
            sources: [...bp.sources],
            avoid: [...bp.avoid],
            evidence: candidate.evidence,
            scoreConfidence: candidate.scoreConfidence,
            instruments: assignments,
            sections: plans.map((p) => ({
              name: p.section.name, part: p.part, density: p.section.density,
              tension: p.section.tension, transitionIn: p.section.transitionIn,
            })),
            ...(opts.externalEvidence && Object.keys(opts.externalEvidence).length
              ? { externalEvidence: opts.externalEvidence } : {}),
          },
        }
      : project.crew,
  };
  return { project: next, candidate, blueprint: bp, microtonalNotes, replacedTracks: [...replaced], silencedTracks, instruments: assignments };
}
