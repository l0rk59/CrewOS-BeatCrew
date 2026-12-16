// Code-splitting (audit P2) : les données entraînées vivent dans un chunk
// paresseux. Ce fichier tourne dans un registre de modules neuf, donc rien
// n'est chargé au départ : lire les modèles avant ensureTrainedData() doit
// lever une erreur claire (pas un beat silencieusement différent), et après
// chargement les trois jeux de données sont là, une seule fois.
import { describe, expect, it } from 'vitest';
import { ensureTrainedData, trainedData } from '../src/agents/trained-data';
import { grooveData, grooveFamily } from '../src/agents/music/groove';
import { learnedMinorShare } from '../src/agents/music/learned';
import { referencesHeard } from '../src/agents/music/references';

describe('données entraînées en chunk paresseux', () => {
  it('refuse une lecture avant chargement, avec un message explicite', () => {
    expect(() => trainedData()).toThrow(/ensureTrainedData/);
    expect(() => grooveFamily('hiphop')).toThrow(/ensureTrainedData/);
    expect(() => learnedMinorShare('trap')).toThrow(/ensureTrainedData/);
    expect(() => referencesHeard()).toThrow(/ensureTrainedData/);
  });

  it('charge les trois jeux de données, puis répond immédiatement', async () => {
    await ensureTrainedData();
    expect(grooveData().source).toContain('CC BY 4.0');
    expect(grooveFamily('hiphop').bars).toBeGreaterThan(200);
    expect(learnedMinorShare('trap')).toBeGreaterThan(0.5);
    expect(referencesHeard()).toBeGreaterThan(0);
    const first = trainedData();
    await ensureTrainedData();
    expect(trainedData()).toBe(first);
  });
});
