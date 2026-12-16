import { describe, expect, it } from 'vitest';
import { createInitialState } from './workspace';
import { generateMusicCandidates } from './integratedIntel';
import { WORLD_BLUEPRINTS_DEEP } from './worldMusic';

// 2 briefs par blueprint, tous les systèmes couverts (16 × 2 = 32) :
// rap FR présent mais minoritaire, musique du monde majoritaire.
const BRIEFS: Record<string, string[]> = {
  'piano-nuit': ['piano mélancolique de nuit introspectif', 'piano sombre rap français émotionnel'],
  'guitare-cloud': ['guitare cloud introspective rêveuse', 'guitare mélancolique cloud rap'],
  'drill-sombre': ['drill sombre cinématique 808 glissantes', 'drill UK menaçante'],
  afrobeat: ['afrobeat collectif percussions chaleureuses', 'afrobeat cuivres groove collectif'],
  'maghreb-levant': ['maqâm bayati oud darbuka contemplatif', 'hijaz levant ney'],
  inde: ['raga du soir tala tabla sitar', 'raga bansuri méditatif'],
  'asie-est': ['koto shakuhachi contemplatif', 'guzheng erhu asie contemplative'],
  'latin-caraibes': ['salsa clave 3-2 montuno', 'latin caraïbes congas cuivres'],
  'flamenco-celtique-balkan': ['flamenco compas palmas guitare', 'flamenco palmas compas tension'],
  'jazz-classique': ['jazz swing walking contrebasse', 'jazz cordes feutrées swing'],
  'electro-rock-pop': ['électronique pop mondiale lumineuse', 'rock r&b mondial groove'],
  amapiano: ['amapiano log drum piano', 'amapiano log drum doux'],
  gamelan: ['gamelan pelog métallophones cycle', 'gamelan slendro kenong gong ageng'],
  celtique: ['celtique reel fiddle irlandais', 'celtique jig bodhran'],
  'balkan-aksak': ['balkan aksak cuivres fête', 'balkan 7/8 aksak danse'],
  cinematique: ['cinématique orchestral tension cordes', 'ostinato cordes film épique'],
};

describe('THE Brain — évaluation briefs musique du monde', () => {
  it('32 briefs, 16 blueprints : candidat deep, scores bornés, critique adverse présente', () => {
    const state = createInitialState();
    let evaluated = 0;
    const covered = new Set<string>();
    for (const bp of WORLD_BLUEPRINTS_DEEP) {
      for (const brief of BRIEFS[bp.id] ?? []) {
        const candidates = generateMusicCandidates(state, brief, { count: 4 }).candidates;
        expect(candidates.length).toBeGreaterThan(0);
        const top = candidates[0]!;
        expect(top.deep, brief).toBeDefined();
        expect(top.deep!.blueprintId, brief).toBe(bp.id);
        covered.add(bp.id);
        for (const score of Object.values(top.deep!.scores)) {
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(1);
        }
        // Sans évidence externe mesurée, aucun total auto-décerné excellent.
        if (top.deep!.evidence.length === 0) {
          expect(top.deep!.scores.total, brief).toBeLessThanOrEqual(0.78);
          expect(top.deep!.scores.originality, brief).toBeLessThanOrEqual(0.65);
        }
        expect(top.deep!.scoreConfidence, brief).toBeLessThanOrEqual(0.95);
        expect(top.deep!.explanations.length).toBeGreaterThan(0);
        expect(top.deep!.risks.length).toBeGreaterThan(0); // critique adverse
        expect(top.deep!.melody.length).toBeGreaterThan(0);
        evaluated++;
      }
    }
    expect(evaluated).toBe(32);
    expect(covered.size).toBe(WORLD_BLUEPRINTS_DEEP.length);
  });

  it('déterminisme : même brief, même candidat deep', () => {
    const state = createInitialState();
    const a = generateMusicCandidates(state, 'maqâm bayati oud', { count: 4 }).candidates[0]!;
    const b = generateMusicCandidates(state, 'maqâm bayati oud', { count: 4 }).candidates[0]!;
    expect(a.deep!.melody).toEqual(b.deep!.melody);
    expect(a.deep!.scores).toEqual(b.deep!.scores);
  });
});
