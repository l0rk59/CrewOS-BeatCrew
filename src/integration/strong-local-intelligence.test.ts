import { describe, expect, it } from 'vitest';
import {
  generateBestCandidate, generateSymbolicCandidate, LORENZO_BENCHMARK_BRIEFS,
  parseRichBrief, runLorenzoBenchmarks, scoreCandidate,
} from './strong-local-intelligence';

describe('strong-local-intelligence : défauts neutres musique du monde', () => {
  it('brief vague : genre libre, ambiance neutre, aucun défaut trap/mélancolique', () => {
    const brief = parseRichBrief('un morceau qui respire, thème simple');
    expect(brief.genre).toBe('libre');
    expect(brief.mood).toBe('neutre');
    expect(brief.ambiguities.join(' ')).not.toMatch(/mineur mélancolique|808 privilégiés/);
    const candidate = generateSymbolicCandidate(brief, 1);
    expect(candidate.bpm).toBe(100); // tempo médian neutre, pas 142
    expect(candidate.arrangement.map((a) => a.section)).toContain('thème');
    expect(candidate.arrangement.map((a) => a.section)).not.toContain('couplet');
    expect(candidate.rationale.join(' ')).not.toMatch(/Signature Lorenzo par défaut/);
  });

  it('genres et instruments du monde reconnus quand le brief les nomme', () => {
    const maqam = parseRichBrief('maqâm bayati contemplatif oud darbuka');
    expect(maqam.genre).toBe('maqam');
    expect(maqam.mood).toBe('contemplatif');
    expect(maqam.instruments).toEqual(expect.arrayContaining(['oud', 'darbuka']));
    expect(parseRichBrief('raga du soir tala tabla sitar').genre).toBe('raga');
    expect(parseRichBrief('salsa clave montuno congas').genre).toBe('salsa');
    expect(parseRichBrief('gamelan pelog métallophone').genre).toBe('gamelan');
    expect(parseRichBrief('trap sombre 140 bpm').genre).toBe('trap');
    expect(generateSymbolicCandidate(maqam, 3).bpm).toBe(84);
  });

  it('mode non précisé : les deux couleurs explorées selon la graine', () => {
    const brief = parseRichBrief('thème libre sans tonalité');
    const modes = new Set([1, 2, 3, 4].map((seed) => generateSymbolicCandidate(brief, seed).mode));
    expect(modes).toEqual(new Set(['minor', 'major']));
  });

  it('scoring sans bonus rap : maqâm et trap également précis partent à égalité de goût', () => {
    const maqam = generateBestCandidate(parseRichBrief('maqâm bayati contemplatif oud 84 bpm'), { seeds: 8 });
    const trap = generateBestCandidate(parseRichBrief('trap mélancolique piano 142 bpm'), { seeds: 8 });
    expect(maqam.score.taste).toBe(trap.score.taste);
    expect(maqam.score.strengths.join(' ')).not.toMatch(/rap FR/);
  });

  it('originalité non mesurée : neutre, faiblesse explicite, total plafonné', () => {
    const brief = parseRichBrief('trap mélancolique piano 142 bpm mineur hook');
    const candidate = generateSymbolicCandidate(brief, 2);
    const unmeasured = scoreCandidate(candidate);
    expect(unmeasured.originality).toBe(55);
    expect(unmeasured.total).toBeLessThanOrEqual(74);
    expect(unmeasured.weaknesses.join(' ')).toMatch(/Originalité non mesurée/);
    const measured = scoreCandidate(candidate, { referenceSimilarity: 0.1 });
    expect(measured.originality).toBe(90);
    expect(measured.confidence).toBeGreaterThan(unmeasured.confidence);
  });

  it('benchmarks : monde et rap, scores bornés sans évidence externe', () => {
    expect(LORENZO_BENCHMARK_BRIEFS.length).toBe(12);
    const rows = runLorenzoBenchmarks();
    expect(rows).toHaveLength(12);
    for (const row of rows) {
      expect(row.score.total).toBeLessThanOrEqual(74);
      expect(row.limits.join(' ')).toMatch(/Originalité non mesurée|non précisé/);
    }
    expect(rows.some((r) => /Maqâm/.test(r.brief))).toBe(true);
  });
});
