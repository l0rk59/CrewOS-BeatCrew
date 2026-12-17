// Lot B infinité 3 — entraînement : angles morts du scorer mesurés par
// sonde puis fermés (accords retirés, mélodie quantifiée, fusion jugée
// sur sa plage dosée), goût appris exploité dans les deux sens par
// l'auto-crew (favori du genre du jour, rejetés évités, verrou maître).
import { beforeAll, describe, expect, it } from 'vitest';
import { produceBeat } from '../src/agents/producer';
import { SampleStore } from '../src/audio/samples';
import { scoreProject } from '../src/agents/music/scoring';
import { emptyTaste, type Taste } from '../src/agents/taste';
import { chooseAutoBrief } from '../src/integration/auto-crew';
import type { Project } from '../src/core/types';
import { applyMutant } from '../scripts/eval/briefs';

const ctx = () => ({ log: () => {}, samples: new SampleStore() });
let trap: Project;
let fusion: Project;

beforeAll(async () => {
  trap = await produceBeat(
    { genre: 'trap', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 11 },
    ctx(),
  );
  fusion = await produceBeat(
    {
      genre: 'dnb', mood: '', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6,
      seed: 2027, fusion: { genreB: 'lofi', mix: 0.75 },
    },
    ctx(),
  );
});

describe('scorer : angles morts fermés (mesurés avant/après)', () => {
  it('accords retirés → harmony chute (avant : elle montait, grille seule lue)', () => {
    const avant = scoreProject(trap);
    const apres = scoreProject(applyMutant(trap, 'accords-retires'));
    expect(apres.roles.harmony.score!).toBeLessThan(avant.roles.harmony.score! - 8);
    const presence = apres.roles.harmony.metrics.find((m) => m.id === 'presence-accords');
    expect(presence?.value).toBe(0);
    expect(presence?.detail).toContain('absence mesurée');
  });

  it('mélodie quantifiée au temps → melody chute (avant : aucun coût)', () => {
    const avant = scoreProject(trap);
    const apres = scoreProject(applyMutant(trap, 'melodie-quantifiee'));
    expect(apres.roles.melody.score!).toBeLessThan(avant.roles.melody.score! - 2);
    const horsTemps = apres.roles.melody.metrics.find((m) => m.id === 'hors-temps');
    expect(horsTemps?.value).toBe(0);
  });

  it('nouveaux mutants : chaque rôle visé perd des points', () => {
    const avant = scoreProject(trap);
    const cases = [
      ['harmonie-transposee', 'harmony'],
      ['velocites-aplaties', 'drums'],
      ['sections-aplaties', 'arranger'],
      ['bpm-decoupe', 'director'],
    ] as const;
    for (const [mutant, role] of cases) {
      const apres = scoreProject(applyMutant(trap, mutant));
      expect(apres.roles[role].score!, mutant).toBeLessThan(avant.roles[role].score! - 2);
    }
  });

  it('fusion dosée jugée sur sa plage interpolée, pas sur le seul genre A', () => {
    expect(fusion.crew?.fusion).toMatchObject({ genreA: 'dnb', genreB: 'lofi', mix: 0.75 });
    const card = scoreProject(fusion);
    const bpm = card.roles.director.metrics.find((m) => m.id === 'bpm-genre');
    expect(bpm?.label).toContain('fusionnée');
    // Avant inf3 : director 48,6 sur ce brief exact (harnais v2).
    expect(card.roles.director.score!).toBeGreaterThan(70);
  });
});

describe('auto-crew : goût exploité dans les deux sens', () => {
  const tasteWith = (patch: Partial<Taste['genres'][string]>, genre = 'trap'): Taste => ({
    version: 1,
    genres: {
      [genre]: { likes: 0, dislikes: 0, lanes: {}, presets: {}, bpm: null, ...patch },
    },
  });

  it('sous-genre favori du genre du jour : il joue sans attendre le slot goût', () => {
    // rap-cloud : genre trap. Chercher un jour de rotation trap.
    const taste = tasteWith({ likes: 3, subgenres: { 'rap-cloud': 3 } });
    let seen = 0;
    for (let day = 0; day < 64; day++) {
      const { brief, label } = chooseAutoBrief(taste, day * 86_400_000);
      if (brief.genre === 'trap' && brief.subgenre === 'rap-cloud') {
        seen++;
        expect(label).toContain('sous-genre préféré');
      }
    }
    expect(seen).toBeGreaterThan(1); // plus d'une fois par période de 32 jours
  });

  it('sous-genre rejeté : jamais reproposé, remplacement dit dans le label', () => {
    // Rejeter tous les sous-genres trap sauf le neutre.
    const taste = tasteWith({
      dislikes: 6,
      subgenres: {
        'rap-melancolique': -3, 'rap-sombre': -3, 'rap-drill': -3,
        'rap-cloud': -3, 'rap-boombap': -3, 'rap-festif': -3, 'rap-epique': -3,
      },
    });
    for (let day = 0; day < 64; day++) {
      const { brief, label } = chooseAutoBrief(taste, day * 86_400_000);
      if (brief.genre === 'trap') {
        expect(['rap-neutre', undefined]).toContain(brief.subgenre);
        if (label.includes('évité')) expect(brief.subgenre).toBe('rap-neutre');
      }
    }
  });

  it('ambiance rejetée : la rotation avance au lieu de la reproposer', () => {
    const taste = tasteWith({ dislikes: 4, moods: { sombre: -3, mélancolique: -3 } });
    for (let day = 0; day < 64; day++) {
      const { brief } = chooseAutoBrief(taste, day * 86_400_000);
      if (brief.genre === 'trap' && !brief.worldBlueprintId) {
        expect(['sombre', 'mélancolique']).not.toContain(brief.mood);
      }
    }
  });

  it('verrou de Lorenzo : le goût ne passe jamais devant', () => {
    const taste = tasteWith({ likes: 5, subgenres: { 'rap-cloud': 5 } });
    const { brief } = chooseAutoBrief(taste, 0, { subgenre: 'rap-sombre', intensity: 0.8 });
    expect(brief.subgenre).toBe('rap-sombre');
    expect(brief.styleLocked).toBe(true);
    expect(chooseAutoBrief(emptyTaste(), 0).brief.genre).toBeTruthy();
  });
});
