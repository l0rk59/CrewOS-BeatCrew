import { describe, expect, it } from 'vitest';
import { FIRST_TRACK_5_MIN, PROJECT_TEMPLATES, templatePendingBrief, validateIsrc, validateUpc } from './templates';
import { GENRE_IDS, MOODS } from '../agents/genres';
import { WORLD_BLUEPRINTS_DEEP } from '../crewos/core/worldMusic';

describe('templates + premier morceau + distribution', () => {
  it('templates monde variés, pas seulement rap FR', () => {
    expect(PROJECT_TEMPLATES.length).toBeGreaterThanOrEqual(8);
    expect(PROJECT_TEMPLATES.map((t) => t.world).join(' ')).toMatch(/Inde|Caraïbes|Maghreb/);
  });
  it('parcours 5 minutes : valider, écouter, garder (zéro paramétrage)', () => {
    expect(FIRST_TRACK_5_MIN).toHaveLength(7);
    const text = FIRST_TRACK_5_MIN.join(' ');
    expect(text).toMatch(/Valider/);
    expect(text).toMatch(/Écouter/);
    expect(text).toMatch(/Garder/);
    expect(FIRST_TRACK_5_MIN.at(-1)).toMatch(/Export/);
    expect(text).not.toMatch(/Poser kick|Choisir 4 accords/);
  });
  it('chaque template est un brief complet et cohérent', () => {
    const ids = PROJECT_TEMPLATES.map((t) => t.id);
    expect(ids).not.toContain('podcast');
    expect(ids).not.toContain('dj-live');
    expect(ids).not.toContain('film-foley');
    for (const t of PROJECT_TEMPLATES) {
      const brief = templatePendingBrief(t);
      expect(GENRE_IDS, t.id).toContain(brief.genre);
      expect(MOODS.map((m) => m.id), t.id).toContain(brief.mood);
      expect(brief.energy, t.id).toBeGreaterThan(0);
      expect(brief.energy, t.id).toBeLessThanOrEqual(1);
      expect(brief.complexity, t.id).toBeGreaterThan(0);
      expect(brief.complexity, t.id).toBeLessThanOrEqual(1);
      expect(['song', 'loop'], t.id).toContain(brief.structure);
      expect(['auto', 'on', 'off'], t.id).toContain(brief.sampling);
      const deep = WORLD_BLUEPRINTS_DEEP.find((d) => d.id === brief.worldBlueprintId)!;
      expect(deep, t.id).toBeTruthy();
      // BPM du template dans la plage du blueprint : cohérent, pas décoratif.
      expect(brief.bpm, t.id).toBeGreaterThanOrEqual(deep.bpm[0]);
      expect(brief.bpm, t.id).toBeLessThanOrEqual(deep.bpm[1]);
      expect(brief.prompt, t.id).toContain('Sections :');
      expect(brief.prompt, t.id).toContain('Palette :');
    }
  });
  it('ISRC/UPC validés par format', () => {
    expect(validateIsrc('FR-XXX-26-00001')).toBe(true);
    expect(validateIsrc('pas-un-isrc')).toBe(false);
    expect(validateUpc('036000291452')).toBe(true);
    expect(validateUpc('036000291453')).toBe(false);
  });
});
