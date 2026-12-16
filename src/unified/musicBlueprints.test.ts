import { describe, expect, it } from 'vitest';
import { ALL_MUSIC_BLUEPRINTS, RAP_FR_MELANCHOLIC_BLUEPRINTS, WORLD_MUSIC_BLUEPRINTS, blueprintForBpm, visualizerBars } from './musicBlueprints';
import { WORLD_BLUEPRINTS_DEEP } from '../crewos/core/worldMusic';
import { PROJECT_TEMPLATES, templatePendingBrief } from './templates';

describe('blueprints musicaux + visualiseur', () => {
  it('couvre piano nuit, guitare cloud et drill sombre sans copie', () => {
    expect(RAP_FR_MELANCHOLIC_BLUEPRINTS).toHaveLength(3);
    for (const b of RAP_FR_MELANCHOLIC_BLUEPRINTS) {
      expect(b.arrangement.length).toBeGreaterThan(3);
      expect(b.avoid.join(' ')).not.toMatch(/lyric|paroles/i);
    }
    expect(blueprintForBpm(80).id).toBe('piano-nuit');
    expect(blueprintForBpm(142).id).toBe('drill-sombre');
  });
  it('musique du monde large et respectueuse', () => {
    expect(WORLD_MUSIC_BLUEPRINTS.length).toBeGreaterThanOrEqual(8);
    expect(ALL_MUSIC_BLUEPRINTS.length).toBe(RAP_FR_MELANCHOLIC_BLUEPRINTS.length + WORLD_MUSIC_BLUEPRINTS.length);
    const text = WORLD_MUSIC_BLUEPRINTS.map((b) => `${b.name} ${b.mode} ${b.avoid.join(' ')}`).join(' ');
    expect(text).toMatch(/maqâm|raga|clave|afrobeat/i);
    expect(text).toMatch(/sacré|cliché/i);
  });
  it('héros = moteur profond : mêmes id, noms et BPM, aucun blueprint fantôme', () => {
    expect(ALL_MUSIC_BLUEPRINTS.map((b) => b.id).sort())
      .toEqual(WORLD_BLUEPRINTS_DEEP.map((b) => b.id).sort());
    for (const b of ALL_MUSIC_BLUEPRINTS) {
      const deep = WORLD_BLUEPRINTS_DEEP.find((d) => d.id === b.id)!;
      expect(b.name, b.id).toBe(deep.name);
      expect(b.bpm, b.id).toEqual(deep.bpm);
    }
  });
  it('templates : pendingBrief porte worldBlueprintId profond + BPM', () => {
    for (const t of PROJECT_TEMPLATES) {
      const brief = templatePendingBrief(t);
      expect(WORLD_BLUEPRINTS_DEEP.some((d) => d.id === brief.worldBlueprintId), t.id).toBe(true);
      if (t.bpm > 0) expect(brief.bpm).toBe(t.bpm); else expect(brief.bpm).toBeUndefined();
      expect(brief.prompt).toContain(t.name);
    }
  });
  it('barres visualiseur bornées et déterministes', () => {
    const a = visualizerBars(1.5, 48, 0.7);
    expect(a).toEqual(visualizerBars(1.5, 48, 0.7));
    expect(a.every((v) => v >= 0.05 && v <= 1)).toBe(true);
  });
});
