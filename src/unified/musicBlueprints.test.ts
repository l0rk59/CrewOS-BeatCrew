import { describe, expect, it } from 'vitest';
import { ALL_MUSIC_BLUEPRINTS, RAP_FR_MELANCHOLIC_BLUEPRINTS, WORLD_MUSIC_BLUEPRINTS, blueprintForBpm, visualizerBars } from './musicBlueprints';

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
  it('barres visualiseur bornées et déterministes', () => {
    const a = visualizerBars(1.5, 48, 0.7);
    expect(a).toEqual(visualizerBars(1.5, 48, 0.7));
    expect(a.every((v) => v >= 0.05 && v <= 1)).toBe(true);
  });
});
