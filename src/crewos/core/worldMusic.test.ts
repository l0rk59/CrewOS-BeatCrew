import { describe, expect, it } from 'vitest';
import {
  WORLD_BLUEPRINTS_DEEP, auditGoodMusic, blueprintForBrief, crossoverWorldCandidates,
  evaluateWorldEngine, generateWorldCandidate, learnWorldFeedback, levelMatchedAb,
  mutateWorldCandidate,
} from './worldMusic';

describe('moteur musique du monde profond', () => {
  it('16 blueprints paramétrés, pas des fiches', () => {
    expect(WORLD_BLUEPRINTS_DEEP).toHaveLength(16);
    for (const bp of WORLD_BLUEPRINTS_DEEP) {
      expect(bp.scale.cents.length).toBeGreaterThanOrEqual(6);
      expect(bp.rhythm.layers.length).toBeGreaterThanOrEqual(2);
      expect(bp.harmony.progression.length).toBeGreaterThanOrEqual(4);
      expect(bp.melody.motifContour.length).toBeGreaterThanOrEqual(4);
      expect(bp.arrangement.length).toBeGreaterThanOrEqual(4);
      expect(bp.mix.reverbDecaySec).toBeGreaterThan(0);
      expect(bp.instruments.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('microtons maqâm et cycle tala/clave réellement générés', () => {
    const maqam = generateWorldCandidate(blueprintForBrief('maqâm bayati oud darbuka'), { seed: 'a' });
    expect(maqam.blueprintId).toBe('maghreb-levant');
    expect(maqam.melody.some((n) => Math.abs(n.centsDetune) >= 40)).toBe(true);
    const raga = generateWorldCandidate(blueprintForBrief('raga tala tabla sitar'), { seed: 'a' });
    expect(raga.drums.perc!.length).toBeGreaterThan(10);
    const latin = generateWorldCandidate(blueprintForBrief('salsa clave montuno'), { seed: 'a' });
    expect(latin.drums.clave!.map((h) => h.step % 32)).toContain(6);
    expect(latin.bass.every((b) => b.step % 16 !== 0)).toBe(true);
  });

  it('déterministe, mutations/croisements, feedback borné', () => {
    const bp = blueprintForBrief('afrobeat amapiano log drum');
    const a = generateWorldCandidate(bp, { seed: 'x' });
    const b = generateWorldCandidate(bp, { seed: 'x' });
    expect(a.melody).toEqual(b.melody);
    expect(mutateWorldCandidate(a, 'rythme').blueprintId).toBe(a.blueprintId);
    expect(crossoverWorldCandidates(a, b).melody.length).toBeGreaterThan(0);
    let w: Record<string, number> = {};
    for (let i = 0; i < 20; i++) w = learnWorldFeedback(w, a, 'love');
    expect(Math.max(...Object.values(w))).toBeLessThanOrEqual(2);
  });

  it('évaluation A/B nombreux briefs monde + audit bonne musique', () => {
    const briefs = [
      'rap fr mélancolique piano nuit', 'drill sombre 142 bpm', 'afrobeat collectif cuivres',
      'maqâm hijaz oud', 'raga du soir tala', 'gamelan pelog cycle', 'salsa clave 3-2',
      'flamenco compás palmas', 'jazz swing walking bass', 'pop électro hook club',
      'guitare cloud planante', 'cinématique orchestral tension',
    ];
    const ev = evaluateWorldEngine(briefs, 4);
    expect(ev.rows).toHaveLength(12);
    expect(ev.means.coherence).toBeGreaterThan(0.55);
    expect(ev.means.total).toBeGreaterThan(0.5);
    const c = generateWorldCandidate(blueprintForBrief('jazz swing'), { seed: 'audit' });
    const audit = auditGoodMusic(c, { intention: 'nuit élégante', referenceLufsApprox: -14, candidateLufsApprox: -11 });
    expect(audit.dimensions).toHaveLength(16);
    expect(audit.workflow.join(' ')).toMatch(/SampleVault.*Release/);
    expect(levelMatchedAb(-11, -14).gainDb).toBe(-3);
  });
});

describe('scores monde : évidence externe et calibration', () => {
  it('sans évidence : originalité bornée, total plafonné, risque explicite', () => {
    const c = generateWorldCandidate(blueprintForBrief('maqâm bayati oud'), { seed: 'evidence' });
    expect(c.evidence).toEqual([]);
    expect(c.scores.originality).toBeLessThanOrEqual(0.65);
    expect(c.scores.total).toBeLessThanOrEqual(0.78);
    expect(c.scoreConfidence).toBeLessThanOrEqual(0.35);
    expect(c.risks.join(' ')).toMatch(/sans évidence externe/);
    expect(c.explanations.join(' ')).toMatch(/nouveauté mesurée/);
  });

  it('avec évidence mesurée : originalité réelle, confiance et total relevés', () => {
    const bp = blueprintForBrief('maqâm bayati oud');
    const bare = generateWorldCandidate(bp, { seed: 'evidence' });
    const proven = generateWorldCandidate(bp, {
      seed: 'evidence',
      externalEvidence: { referenceSimilarity: 0.05, feedbackScore: 0.9, measuredQc: 0.9 },
    });
    expect(proven.melody).toEqual(bare.melody); // même génération, seul le scoring change
    expect(proven.scores.originality).toBe(0.95);
    expect(proven.evidence).toHaveLength(3);
    expect(proven.scoreConfidence).toBeGreaterThan(0.8);
    expect(proven.scores.total).toBeGreaterThan(bare.scores.total);
  });

  it('évaluation : dispersion entre graines et confiance rapportées', () => {
    const ev = evaluateWorldEngine(['raga tala tabla', 'salsa clave montuno'], 4);
    for (const row of ev.rows) {
      expect(row.totalSpread).toBeGreaterThanOrEqual(0);
      expect(row.evidence).toEqual([]);
      expect(row.scoreConfidence).toBeLessThanOrEqual(0.35);
      expect(row.total).toBeLessThanOrEqual(0.78);
    }
    expect(ev.limits).toMatch(/plafonnés sans évidence externe/);
  });
});
