// Carte tempo basique (paliers) : conversion pas <-> secondes intégrée
// par segments. Sans carte, identité avec le BPM du projet. Partagée
// lecture live, rendu/export et import MIDI : même grille partout.
import type { Project } from './types';

export interface TempoPoint { step: number; bpm: number }

export function tempoPoints(project: Pick<Project, 'bpm' | 'tempoMap'>): TempoPoint[] {
  const pts = (project.tempoMap ?? [])
    .filter((p) => Number.isFinite(p.step) && Number.isFinite(p.bpm) && p.bpm >= 20 && p.bpm <= 400)
    .map((p) => ({ step: Math.max(0, p.step), bpm: p.bpm }))
    .sort((a, b) => a.step - b.step);
  if (!pts.length || pts[0]!.step > 0) pts.unshift({ step: 0, bpm: project.bpm });
  // dédupe même pas : le dernier gagne
  return pts.filter((p, i) => i === pts.length - 1 || pts[i + 1]!.step !== p.step);
}

export function bpmAtStep(project: Pick<Project, 'bpm' | 'tempoMap'>, step: number): number {
  let bpm = project.bpm;
  for (const p of tempoPoints(project)) {
    if (p.step <= step) bpm = p.bpm;
    else break;
  }
  return bpm;
}

const stepSec = (bpm: number) => 60 / bpm / 4;

/** Secondes du pas `step` depuis le pas 0, carte tempo intégrée. */
export function stepToSeconds(project: Pick<Project, 'bpm' | 'tempoMap'>, step: number): number {
  if (step <= 0) return step * stepSec(bpmAtStep(project, 0));
  const pts = tempoPoints(project);
  let seconds = 0;
  for (let i = 0; i < pts.length; i++) {
    const from = pts[i]!.step;
    const to = i + 1 < pts.length ? pts[i + 1]!.step : Infinity;
    if (step <= from) break;
    seconds += (Math.min(step, to) - from) * stepSec(pts[i]!.bpm);
    if (step <= to) break;
  }
  return seconds;
}

/** Inverse de stepToSeconds (recherche par segments). */
export function secondsToStep(project: Pick<Project, 'bpm' | 'tempoMap'>, seconds: number): number {
  if (seconds <= 0) return seconds / stepSec(bpmAtStep(project, 0));
  const pts = tempoPoints(project);
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const from = pts[i]!.step;
    const to = i + 1 < pts.length ? pts[i + 1]!.step : Infinity;
    const segSec = (to - from) * stepSec(pts[i]!.bpm);
    if (seconds <= acc + segSec || to === Infinity) {
      return from + (seconds - acc) / stepSec(pts[i]!.bpm);
    }
    acc += segSec;
  }
  return 0;
}

/** Durée en secondes d'une plage de pas sous la carte tempo. */
export function stepsDurationSec(project: Pick<Project, 'bpm' | 'tempoMap'>, from: number, to: number): number {
  return stepToSeconds(project, to) - stepToSeconds(project, from);
}
