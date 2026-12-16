// Propagation du moteur musique du monde profond dans un Project BeatCrew :
// les notes générées (mélodie microtonale, basse, couches de cycle, accords
// bourdon/voicings) remplacent les parties correspondantes des patterns,
// chaque pattern porte son cycle, et crew.worldDeep garde la provenance.
// Rétrocompatible : sans intention monde explicite, rien ne change.

import type { DrumType, Note, PatternCycle, Project, Track } from '../../core/types';
import { makeDrumTrack } from '../../core/project';
import {
  blueprintById, blueprintForBrief, generateWorldCandidate,
  type WorldBlueprint, type WorldCandidate, type WorldExternalEvidence,
} from '../../crewos/core/worldMusic';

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

/** Tuile une liste de notes candidate (4 cycles) sur la longueur du pattern. */
function tile<T extends { step: number }>(notes: T[], totalSteps: number, length: number): Array<T & { step: number }> {
  const out: Array<T & { step: number }> = [];
  for (let base = 0; base < length; base += totalSteps) {
    for (const n of notes) {
      const step = base + n.step;
      if (step < length) out.push({ ...n, step });
    }
  }
  return out;
}

function trackForRole(project: Project, roles: string[], types: string[] = []): Track | undefined {
  return project.tracks.find((t) => roles.includes(t.role))
    ?? project.tracks.find((t) => t.drum && types.includes(t.drum.type));
}

/** Humanisation figée à la conversion (seedée par index), accents exacts. */
function humanStep(step: number, index: number, bp: WorldBlueprint, bpm: number): number {
  if (bp.rhythm.accents.includes(step % bp.rhythm.cycleSteps)) return step;
  const stepSec = 60 / Math.max(40, bpm) / 4;
  const maxOffset = Math.min(0.12, (bp.rhythm.humanizeMs / 1000 / stepSec) * 0.5);
  const frac = ((index * 2654435761) % 1000) / 1000 - 0.5;
  return Math.round((step + frac * 2 * maxOffset) * 1000) / 1000;
}

export interface WorldDeepResult {
  project: Project;
  candidate: WorldCandidate;
  blueprint: WorldBlueprint;
  microtonalNotes: number;
  replacedTracks: string[];
}

/**
 * Applique le candidat monde profond au projet : mélodie (cents/ornements),
 * accords/bourdon, basse (glides), couches drums du cycle, métadonnées
 * cycle sur chaque pattern, palette mix dans les retours FX.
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
  const candidate = generateWorldCandidate(bp, {
    seed: opts.seed ?? `produceBeat|${project.id}`,
    bpm: project.bpm,
    ...(opts.externalEvidence ? { externalEvidence: opts.externalEvidence } : {}),
    ...(opts.tasteWeights ? { tasteWeights: opts.tasteWeights } : {}),
    // 60 = Do : la tonique du système monde EST la tonique du projet
    // (57+root transposait tout de +9 demi-tons, basse/accords désaccordés).
    rootMidi: 60 + project.key.root,
    energy: opts.energy,
  });
  const totalSteps = bp.rhythm.cycleSteps * 4;
  const cycle = patternCycleOf(bp);
  const replaced = new Set<string>();
  let microtonalNotes = 0;

  const melodyTrack = trackForRole(project, ['melody']);
  const counterTrack = trackForRole(project, ['counter']);
  const chordsTrack = trackForRole(project, ['chords', 'pad', 'arp']);
  const bassTrack = trackForRole(project, ['bass']);
  // Pistes dédiées monde si le kit du genre n'en a pas (tabla, clave, gong…)
  const tracks = [...project.tracks];
  const ensureDrum = (type: DrumType, name: string): Track => {
    const found = tracks.find((t) => t.drum?.type === type);
    if (found) return found;
    const created = makeDrumTrack(type, { name });
    tracks.push(created);
    return created;
  };
  const layersPresent = new Set(bp.rhythm.layers.map((l) => l.role));
  const percTrack = layersPresent.has('perc') ? ensureDrum('perc', 'Percussions monde') : undefined;
  const claveTrack = layersPresent.has('clave') ? ensureDrum('clave', 'Clave') : undefined;
  const shakerTrack = layersPresent.has('shaker') ? ensureDrum('shaker', 'Shaker monde') : undefined;
  const drumTracks: Record<string, Track | undefined> = {
    kick: trackForRole(project, ['kick'], ['kick', 'kick808']),
    bassDrum: trackForRole(project, ['kick'], ['kick', 'kick808']),
    snare: trackForRole(project, ['snare'], ['snare', 'clap']),
    hat: trackForRole(project, ['hat'], ['hat', 'openhat']),
    perc: percTrack ?? trackForRole(project, ['perc'], ['perc', 'conga', 'bongo', 'tom']),
    clave: claveTrack ?? trackForRole(project, ['perc'], ['clave', 'perc', 'woodblock']),
    shaker: shakerTrack ?? trackForRole(project, ['perc'], ['shaker', 'tambourine', 'perc']),
  };

  const patterns = project.patterns.map((pattern) => {
    const notes: Record<string, Note[]> = { ...pattern.notes };
    // Cohérence tradition : les drums du genre de base absentes du blueprint
    // se taisent (pas de kick trap sous un tala), doublure arpège réécrite.
    for (const t of tracks) {
      if (t.kind === 'drum' || t.role === 'arp') notes[t.id] = [];
    }
    // longueur alignée sur un nombre entier de cycles (compás 24, tala 16…)
    const L = Math.max(bp.rhythm.cycleSteps, Math.round(pattern.length / bp.rhythm.cycleSteps) * bp.rhythm.cycleSteps);
    if (melodyTrack) {
      notes[melodyTrack.id] = tile(candidate.melody, totalSteps, L).map((n, i) => ({
        step: humanStep(n.step, i, bp, project.bpm), len: n.length, pitch: n.midi, vel: Math.min(1, n.velocity / 127),
        ...(Math.abs(n.centsDetune) >= 1 ? { cents: n.centsDetune } : {}),
        ...(n.ornament ? { ornament: n.ornament } : {}),
      }));
      replaced.add(melodyTrack.name);
    }
    if (counterTrack) {
      notes[counterTrack.id] = tile(candidate.melody.filter((_, i) => i % 3 === 0), totalSteps, L).map((n) => ({
        step: n.step, len: n.length * 2, pitch: n.midi - 12, vel: Math.min(1, (n.velocity / 127) * 0.55),
        ...(Math.abs(n.centsDetune) >= 1 ? { cents: n.centsDetune } : {}),
      }));
      replaced.add(counterTrack.name);
    }
    if (chordsTrack) {
      const chordNotes: Note[] = [];
      for (let base = 0; base < L; base += bp.rhythm.cycleSteps) {
        const chord = candidate.chords[Math.floor(base / bp.rhythm.cycleSteps) % candidate.chords.length]!;
        chord.notes.forEach((pitch, i) => {
          const cents = centsOf(chord.cents[i] ?? 0);
          chordNotes.push({
            step: base, len: bp.rhythm.cycleSteps, pitch, vel: 0.42,
            ...(Math.abs(cents) >= 1 ? { cents } : {}),
          });
        });
      }
      notes[chordsTrack.id] = chordNotes;
      replaced.add(chordsTrack.name);
    }
    if (bassTrack) {
      notes[bassTrack.id] = tile(candidate.bass, totalSteps, L).map((n) => ({
        step: n.step, len: n.length, pitch: n.midi, vel: 0.9,
        ...(n.glide ? { slide: true } : {}),
        ...('centsDetune' in n && Math.abs((n as { centsDetune?: number }).centsDetune ?? 0) >= 1 ? { cents: (n as { centsDetune?: number }).centsDetune } : {}),
      }));
      replaced.add(bassTrack.name);
    }
    for (const [role, hits] of Object.entries(candidate.drums)) {
      const track = drumTracks[role];
      if (!track) continue;
      const mapped = tile(hits, totalSteps, L).map((n, i) => ({
        step: humanStep(n.step, i + role.length, bp, project.bpm), len: 1, pitch: 60, vel: Math.min(1, n.velocity / 127),
        ornament: n.articulation,
      }));
      // clave/shaker partagent souvent la piste perc : fusionner sans doublon de pas
      const existing = role === 'perc' ? [] : (notes[track.id] ?? []);
      const seen = new Set(existing.map((n) => n.step));
      notes[track.id] = [...existing, ...mapped.filter((n) => !seen.has(n.step))]
        .sort((a, b) => a.step - b.step);
      replaced.add(track.name);
    }
    const arpTrack = tracks.find((t) => t.role === 'arp');
    if (arpTrack && melodyTrack) {
      notes[arpTrack.id] = (notes[melodyTrack.id] ?? []).filter((_, i) => i % 2 === 0)
        .map((n) => ({ ...n, pitch: Math.min(108, n.pitch + 12), vel: n.vel * 0.4 }));
    }
    microtonalNotes += Object.values(notes).flat().filter((n) => Math.abs(n.cents ?? 0) >= 40).length;
    return { ...pattern, length: L, notes, cycle };
  });

  const next: Project = {
    ...project,
    tracks,
    patterns,
    sections: project.sections.map((sec) => ({
      ...sec,
      cycles: Math.max(1, Math.round((sec.bars * 16) / bp.rhythm.cycleSteps)),
    })),
    swing: Math.round(bp.rhythm.swing * 100),
    fx: {
      ...project.fx,
      reverbSize: bp.mix.reverbDecaySec,
      reverbPredelayMs: bp.mix.preDelayMs,
      delaySteps: Math.max(1, Math.round(bp.mix.delayDivision * 4)),
      delayFeedback: bp.mix.delayFeedback,
    },
    crew: project.crew
      ? {
          ...project.crew,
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
            explanations: candidate.explanations,
            risks: candidate.risks,
            sources: [...bp.sources],
            avoid: [...bp.avoid],
            evidence: candidate.evidence,
            scoreConfidence: candidate.scoreConfidence,
            ...(opts.externalEvidence && Object.keys(opts.externalEvidence).length
              ? { externalEvidence: opts.externalEvidence } : {}),
          },
        }
      : project.crew,
  };
  return { project: next, candidate, blueprint: bp, microtonalNotes, replacedTracks: [...replaced] };
}
