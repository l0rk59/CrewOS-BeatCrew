// Lot D ux3 « fiabilité vécue » : verrous sur les défauts prouvés
// par audit code mobile + PC — clics muets (imports dynamiques sans
// catch), étiquettes genre en libre, bannière mise à jour qui
// re-harcèle, tactile < 40 px en densité PC, avis persisté invisible.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('clics jamais muets', () => {
  it('transport mini : échec de chunk dit en toast (lecture/mode/pattern)', () => {
    const chrome = read('src/unified/MobileChrome.tsx');
    expect(chrome).toContain('Lecture impossible');
    expect(chrome).toContain('transport((m) => m.togglePlay())');
    expect(chrome).not.toContain("import('../ui/Transport').then((m) => m.switchPlayMode");
    expect(chrome).toContain('disabled={!onAgents}');
  });
  it('bannière téléchargements : pause/reprise/annulation jamais silencieuses', () => {
    const banner = read('src/unified/AutoDownloadBanner.tsx');
    expect(banner).not.toContain('.catch(() => undefined)');
    expect(banner).toContain('action impossible');
  });
  it('recherche : curseur borné quand la liste rétrécit', () => {
    const shell = read('src/unified/UnifiedApp.tsx');
    expect(shell).toContain('const hitCursor = clamp(activeHit, 0,');
  });
  it('surfaces désactivées pendant la restauration : raison affichée', () => {
    expect(read('src/unified/UnifiedApp.tsx')).toContain('Restauration du dernier projet en cours…');
    expect(read('src/unified/MobileChrome.tsx')).toContain('Restauration du dernier projet en cours…');
  });
});

describe('libre sans étiquette genre, chiffres vrais', () => {
  it('lecteur Écouter : étiquette libre, pas le genre d’ancre', () => {
    const player = read('src/ui/views/PlayerB.tsx');
    expect(player).toContain('project.crew?.free?.label');
    expect(player).toContain("section${project.sections.length > 1 ? 's' : ''}");
  });
  it('récents : pas de genre affiché, BPM arrondi, date invalide dite', () => {
    const chrome = read('src/unified/MobileChrome.tsx');
    expect(chrome).not.toContain('r.genre ?');
    expect(chrome).toContain('Math.round(r.bpm)');
    expect(chrome).toContain("'date inconnue'");
  });
  it('Créer : état vide cohérent avec le libre par défaut', () => {
    const agents = read('src/ui/views/AgentsView.tsx');
    expect(agents).not.toContain('Choisis un style');
    expect(agents).toContain('aucun style à choisir, libre par défaut');
  });
  it('avis garder/jeter persisté réaffiché à la réouverture de Créer', () => {
    const agents = read('src/ui/views/AgentsView.tsx');
    expect(agents).toContain('verdictFor(loadTaste(), project)');
  });
});

describe('bannières et tactile', () => {
  it('mise à jour : « Plus tard » mémorisé par version, pas de double installation', () => {
    const banner = read('src/unified/UpdateBanner.tsx');
    expect(banner).toContain('update-dismissed-version');
    expect(banner).toContain('seen !== result.manifest?.version');
    expect(banner).toContain('{!done && (');
  });
  it('tactile ≥ 40 px aussi en densité PC (Créer + pas BPM transport)', () => {
    const crew = read('src/ui/views/agents-crew.css');
    expect(crew).not.toMatch(/min-height: 3[0-9]px/);
    expect(crew).not.toMatch(/height: 32px/);
    expect(read('src/unified/unified.css')).toContain(
      '.unified-transport-step{display:inline-flex;align-items:center;justify-content:center;\n    width:40px;height:40px');
  });
});
