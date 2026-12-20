// Audit vécu inf12, point 6 : catalogue styles/templates (~20 cartes)
// sur l'accueil Écouter, contraire au libre par défaut. Retiré de
// l'accueil, déplacé en option avancée dans Créer, zéro fonction
// perdue (mêmes listes, brief complet rempli en 1 tap, navigation).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_MUSIC_BLUEPRINTS } from '../src/unified/musicBlueprints';
import { PROJECT_TEMPLATES, templatePendingBrief } from '../src/unified/templates';
import { ALL_SURFACES } from '../src/unified/navigation';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('catalogue hors accueil Écouter', () => {
  it('DawHome ne rend ni styles ni templates', () => {
    const home = read('src/unified/MobileChrome.tsx');
    expect(home).not.toContain('ALL_MUSIC_BLUEPRINTS');
    expect(home).not.toContain('PROJECT_TEMPLATES');
    expect(home).not.toContain('Styles du monde');
    expect(home).not.toContain('daw-templates');
    const app = read('src/unified/UnifiedApp.tsx');
    expect(app).not.toContain('onPickBlueprint');
    expect(app).not.toContain('onTemplate');
  });

  it('le catalogue vit en option avancée dans Créer, listes entières', () => {
    const agents = read('src/ui/views/AgentsView.tsx');
    expect(agents).toContain('Option avancée : styles du monde et templates (facultatif)');
    expect(agents).toContain('id="panneau-catalogue"');
    expect(agents).toContain('ALL_MUSIC_BLUEPRINTS.map');
    expect(agents).toContain('PROJECT_TEMPLATES.map');
    expect(agents).toContain('FIRST_TRACK_5_MIN.map');
    // replié par défaut : pas d'attribut open sur ce details
    const details = agents.slice(agents.indexOf('id="panneau-catalogue"') - 60, agents.indexOf('id="panneau-catalogue"'));
    expect(details).not.toContain('open');
    expect(ALL_MUSIC_BLUEPRINTS.length).toBeGreaterThan(10);
    expect(PROJECT_TEMPLATES.length).toBeGreaterThan(15);
  });

  it('un tap template remplit le brief complet, blueprint aussi', () => {
    const agents = read('src/ui/views/AgentsView.tsx');
    expect(agents).toContain('templatePendingBrief(t)');
    for (const setter of ['setGenre(brief.genre)', 'setMood(brief.mood)', 'setStructure(brief.structure)',
      'setSampling(brief.sampling)', 'setEnergy(brief.energy)', 'setWorldBlueprintId(brief.worldBlueprintId)']) {
      expect(agents).toContain(setter);
    }
    expect(agents).toContain('applyBlueprint(b.id, b.name');
    // le brief template reste complet (fonction inchangée)
    const brief = templatePendingBrief(PROJECT_TEMPLATES[0]);
    expect(brief.genre).toBeTruthy();
    expect(brief.worldBlueprintId).toBeTruthy();
    expect(brief.prompt).toContain(PROJECT_TEMPLATES[0].name);
  });

  it('découvrable par la navigation Créer et la recherche', () => {
    // Libellé déjargonné en inf19 (« templates » -> « modèles »),
    // même surface et même ancre.
    const entry = ALL_SURFACES.find((e) => e.label === 'Styles et modèles (avancé)');
    expect(entry).toBeTruthy();
    expect(entry?.surface).toMatchObject({ kind: 'beatcrew', view: 'agents', anchor: 'panneau-catalogue' });
  });
});
