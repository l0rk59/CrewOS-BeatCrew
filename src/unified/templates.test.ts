import { describe, expect, it } from 'vitest';
import { FIRST_TRACK_5_MIN, PROJECT_TEMPLATES, validateIsrc, validateUpc } from './templates';

describe('templates + premier morceau + distribution', () => {
  it('templates monde variés, pas seulement rap FR', () => {
    expect(PROJECT_TEMPLATES.length).toBeGreaterThanOrEqual(8);
    expect(PROJECT_TEMPLATES.map((t) => t.world).join(' ')).toMatch(/Inde|Caraïbes|Maghreb/);
  });
  it('parcours 5 minutes complet', () => {
    expect(FIRST_TRACK_5_MIN).toHaveLength(7);
    expect(FIRST_TRACK_5_MIN.at(-1)).toMatch(/Export/);
  });
  it('ISRC/UPC validés par format', () => {
    expect(validateIsrc('FR-XXX-26-00001')).toBe(true);
    expect(validateIsrc('pas-un-isrc')).toBe(false);
    expect(validateUpc('036000291452')).toBe(true);
    expect(validateUpc('036000291453')).toBe(false);
  });
});
