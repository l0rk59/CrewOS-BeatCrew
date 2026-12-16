import { describe, expect, it } from 'vitest';
import {
  buildExternalEvidence, chordRootFingerprint, chordRootsFromNames,
  feedbackScoreFromTasteWeights, feedbackScoreFromVerdicts,
  hasExternalEvidence, maxJaccardSimilarity, melodyFingerprint,
  qcScoreFromRecords, qcScoreFromScores,
} from './externalEvidence';

describe('évidence externe réelle (jamais fabriquée)', () => {
  it('feedback : absent sans verdict, lissé avec peu de verdicts', () => {
    expect(feedbackScoreFromVerdicts(0, 0)).toBeUndefined();
    expect(feedbackScoreFromVerdicts(1, 1)).toBeCloseTo(2 / 3);
    expect(feedbackScoreFromVerdicts(8, 10)).toBeCloseTo(9 / 12);
    expect(feedbackScoreFromVerdicts(0, 10)).toBeCloseTo(1 / 12);
  });

  it('feedback depuis poids de goût appris seulement', () => {
    expect(feedbackScoreFromTasteWeights([])).toBeUndefined();
    // exp(2 × 0,45) = score +2 -> 0,5 + 2/8
    expect(feedbackScoreFromTasteWeights([Math.exp(0.9)])).toBeCloseTo(0.75);
  });

  it('QC : scores mesurés seulement, RMS/LUFS seuls ignorés', () => {
    expect(qcScoreFromScores([])).toBeUndefined();
    expect(qcScoreFromScores([80, 100])).toBeCloseTo(0.9);
    expect(qcScoreFromRecords([{ data: { rms: -12, loudnessLufs: -14 } }])).toBeUndefined();
    expect(qcScoreFromRecords([
      { data: { score: 80 } }, { data: { qcScore: 0.6 } }, { data: {} },
    ])).toEqual({ score: 0.7, count: 2 });
  });

  it('similarité : Jaccard réel contre références, absent sans référence', () => {
    const candidate = chordRootFingerprint(chordRootsFromNames('Am F C G'));
    expect(maxJaccardSimilarity(candidate, [])).toBeUndefined();
    expect(maxJaccardSimilarity(new Set(), [candidate])).toBeUndefined();
    const same = maxJaccardSimilarity(candidate, [
      chordRootFingerprint(chordRootsFromNames('Dm Bb F C')),
      chordRootFingerprint(chordRootsFromNames('Am F C G')),
    ]);
    expect(same).toEqual({ similarity: 1, compared: 2 });
    const melody = melodyFingerprint([
      { midi: 60, step: 0 }, { midi: 64, step: 2 }, { midi: 67, step: 4 },
    ]);
    expect(maxJaccardSimilarity(melody, [melody])?.similarity).toBe(1);
  });

  it('assemblage : seules les parts mesurées, avec sources', () => {
    expect(hasExternalEvidence(buildExternalEvidence({}))).toBe(false);
    const evidence = buildExternalEvidence({
      feedback: { score: 0.75, source: '10 avis' },
      qc: { score: 0.9, source: 'review mesurée' },
    });
    expect(evidence).toEqual({
      feedbackScore: 0.75, measuredQc: 0.9, sources: ['10 avis', 'review mesurée'],
    });
    expect(evidence.referenceSimilarity).toBeUndefined();
  });
});
