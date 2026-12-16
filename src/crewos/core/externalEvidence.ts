/**
 * Construction de l'évidence externe RÉELLE qui alimente les scores monde
 * (WorldExternalEvidence) : feedback utilisateur effectivement enregistré,
 * QC effectivement mesuré, similarité effectivement calculée contre des
 * références locales. Règle d'honnêteté : sans donnée réelle, le champ
 * reste `undefined` — on ne fabrique jamais une évidence pour relever un
 * score. Chaque valeur porte sa source (`sources`) pour l'affichage.
 */
import type { WorldExternalEvidence } from './worldMusic';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Score de feedback 0..1 depuis des verdicts réels (likes/dislikes ou
 * useful/not). Lissage de Laplace : 1 seul avis positif ne vaut pas 1,0.
 */
export function feedbackScoreFromVerdicts(
  positive: number,
  total: number,
): number | undefined {
  if (!finite(positive) || !finite(total) || total <= 0) return undefined;
  const pos = Math.min(Math.max(0, positive), total);
  return clamp01((pos + 1) / (total + 2));
}

/**
 * Score de feedback depuis des poids de goût multiplicatifs appris
 * (TasteBias BeatCrew : exp(score × 0,45), score ∈ [-4, 6] par lane/preset).
 * Moyenne des scores ramenée en 0..1 ; undefined si aucun poids appris.
 */
export function feedbackScoreFromTasteWeights(
  weights: Iterable<number>,
): number | undefined {
  const scores: number[] = [];
  for (const w of weights) {
    if (finite(w) && w > 0) scores.push(Math.log(w) / 0.45);
  }
  if (!scores.length) return undefined;
  const mean = scores.reduce((a, v) => a + v, 0) / scores.length;
  return clamp01(0.5 + mean / 8);
}

/** QC 0..1 depuis des scores mesurés 0..100 (review Critik, MixCheck…). */
export function qcScoreFromScores(scores: Iterable<number>): number | undefined {
  const values = [...scores].filter((v) => finite(v));
  if (!values.length) return undefined;
  return clamp01(values.reduce((a, v) => a + Math.min(100, Math.max(0, v)), 0) / values.length / 100);
}

/**
 * QC depuis des enregistrements génériques (mixChecks CrewOS) : on ne lit
 * que des champs de score explicites (score/qcScore/qualityScore, 0..100
 * ou 0..1). Un RMS ou un LUFS seul n'est pas un score QC : ignoré.
 */
export function qcScoreFromRecords(
  records: Array<{ data?: Record<string, unknown> }>,
): { score: number; count: number } | undefined {
  const scores: number[] = [];
  for (const record of records) {
    const data = record.data ?? {};
    for (const key of ['qcScore', 'qualityScore', 'score']) {
      const value = data[key];
      if (finite(value)) {
        scores.push(value <= 1 ? value * 100 : value);
        break;
      }
    }
  }
  const score = qcScoreFromScores(scores);
  return score === undefined ? undefined : { score, count: scores.length };
}

/** Empreinte mélodique : trigrammes d'intervalles + écarts rythmiques. */
export function melodyFingerprint(
  notes: Array<{ midi: number; step: number }>,
): Set<string> {
  const sorted = [...notes].sort((a, b) => a.step - b.step);
  const out = new Set<string>();
  for (let i = 0; i + 2 < sorted.length; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    const c = sorted[i + 2]!;
    out.add(`${b.midi - a.midi}:${c.midi - b.midi}:${Math.round((b.step - a.step) * 2)}:${Math.round((c.step - b.step) * 2)}`);
  }
  return out;
}

/** Empreinte d'accords : bigrammes de racines (classes de hauteur 0..11). */
export function chordRootFingerprint(roots: number[]): Set<string> {
  const pcs = roots.filter(finite).map((r) => ((Math.round(r) % 12) + 12) % 12);
  const out = new Set<string>();
  for (let i = 0; i + 1 < pcs.length; i++) out.add(`${pcs[i]}>${pcs[i + 1]}`);
  if (pcs.length === 1) out.add(`${pcs[0]}`);
  return out;
}

const NOTE_PC: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
  Do: 0, 'Do#': 1, Ré: 2, 'Ré#': 3, Mi: 4, Fa: 5, 'Fa#': 6, Sol: 7,
  'Sol#': 8, La: 9, 'La#': 10, Si: 11,
};

/** Racines (classes de hauteur) lues dans des noms d'accords ("Am7 F#dim"). */
export function chordRootsFromNames(text: string): number[] {
  const roots: number[] = [];
  for (const token of text.split(/[\s,;|/–—-]+/).filter(Boolean)) {
    const match = /^(Do#?|Ré#?|Mi|Fa#?|Sol#?|La#?|Si|[A-G](?:#|b)?)/.exec(token);
    if (!match) continue;
    const pc = NOTE_PC[match[1]!];
    if (pc !== undefined) roots.push(pc);
  }
  return roots;
}

/**
 * Similarité de Jaccard maximale contre des empreintes de référence
 * réelles. undefined si le candidat ou toutes les références sont vides :
 * pas de référence comparée = pas de similarité inventée.
 */
export function maxJaccardSimilarity(
  fingerprint: Set<string>,
  references: Array<Set<string>>,
): { similarity: number; compared: number } | undefined {
  if (!fingerprint.size) return undefined;
  let compared = 0;
  let max = 0;
  for (const ref of references) {
    if (!ref.size) continue;
    compared++;
    let intersection = 0;
    for (const item of fingerprint) if (ref.has(item)) intersection++;
    const union = fingerprint.size + ref.size - intersection;
    if (union > 0) max = Math.max(max, intersection / union);
  }
  return compared ? { similarity: clamp01(max), compared } : undefined;
}

export interface EvidenceParts {
  feedback?: { score: number; source: string };
  qc?: { score: number; source: string };
  similarity?: { score: number; source: string };
}

/** Assemble l'évidence en ne gardant que les parts réellement mesurées. */
export function buildExternalEvidence(parts: EvidenceParts): WorldExternalEvidence {
  const evidence: WorldExternalEvidence = {};
  const sources: string[] = [];
  if (parts.feedback && finite(parts.feedback.score)) {
    evidence.feedbackScore = clamp01(parts.feedback.score);
    sources.push(parts.feedback.source);
  }
  if (parts.qc && finite(parts.qc.score)) {
    evidence.measuredQc = clamp01(parts.qc.score);
    sources.push(parts.qc.source);
  }
  if (parts.similarity && finite(parts.similarity.score)) {
    evidence.referenceSimilarity = clamp01(parts.similarity.score);
    sources.push(parts.similarity.source);
  }
  if (sources.length) evidence.sources = sources;
  return evidence;
}

export function hasExternalEvidence(evidence: WorldExternalEvidence): boolean {
  return evidence.feedbackScore !== undefined
    || evidence.measuredQc !== undefined
    || evidence.referenceSimilarity !== undefined;
}
