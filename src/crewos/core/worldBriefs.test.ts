import { describe, expect, it } from 'vitest';
import { createInitialState } from './workspace';
import { generateMusicCandidates } from './integratedIntel';
import { WORLD_BLUEPRINTS_DEEP } from './worldMusic';

const BRIEFS: Record<string, string[]> = {
  'piano-nuit': ['piano mélancolique de nuit introspectif', 'piano sombre rap français émotionnel'],
  'guitare-cloud': ['guitare cloud introspective rêveuse', 'guitare mélancolique cloud rap'],
  'drill-sombre': ['drill sombre cinématique 808 glissantes', 'drill UK menaçante'],
  afrobeat: ['afrobeat collectif percussions chaleureuses', 'amapiano log drum piano'],
  'maghreb-levant': ['maqâm bayati oud darbuka contemplatif', 'hijaz levant ney'],
  inde: ['raga du soir tala tabla sitar', 'raga bansuri méditatif'],
  'asie-est': ['gamelan pelog métallophones cycle', 'koto shakuhachi contemplatif'],
  'latin-caraibes': ['salsa clave 3-2 montuno', 'latin caraïbes congas cuivres'],
  'flamenco-celtique-balkan': ['flamenco compas palmas guitare', 'balkan aksak cuivres fête'],
  'jazz-classique': ['jazz cinématique cordes feutrées', 'classique moderne piano cordes'],
  'electro-rock-pop': ['électronique pop mondiale lumineuse', 'rock r&b mondial groove'],
};

describe('THE Brain — évaluation briefs musique du monde', () => {
  it('22 briefs : candidat deep, scores bornés, critique adverse présente', () => {
    const state = createInitialState();
    let evaluated = 0;
    for (const bp of WORLD_BLUEPRINTS_DEEP) {
      for (const brief of BRIEFS[bp.id] ?? []) {
        const candidates = generateMusicCandidates(state, brief, { count: 4 }).candidates;
        expect(candidates.length).toBeGreaterThan(0);
        const top = candidates[0]!;
        expect(top.deep, brief).toBeDefined();
        expect(top.deep!.blueprintId).toBe(bp.id);
        for (const score of Object.values(top.deep!.scores)) {
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(1);
        }
        expect(top.deep!.explanations.length).toBeGreaterThan(0);
        expect(top.deep!.risks.length).toBeGreaterThan(0); // critique adverse
        expect(top.deep!.melody.length).toBeGreaterThan(0);
        evaluated++;
      }
    }
    expect(evaluated).toBe(22);
  });

  it('déterminisme : même brief, même candidat deep', () => {
    const state = createInitialState();
    const a = generateMusicCandidates(state, 'maqâm bayati oud', { count: 4 }).candidates[0]!;
    const b = generateMusicCandidates(state, 'maqâm bayati oud', { count: 4 }).candidates[0]!;
    expect(a.deep!.melody).toEqual(b.deep!.melody);
    expect(a.deep!.scores).toEqual(b.deep!.scores);
  });
});
