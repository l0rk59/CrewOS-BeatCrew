// Garde-fou UX nouveautés : chaque ancre de navigation doit exister
// comme id dans un panneau réel, sinon le 1 tap arrive en haut d'écran
// et Lorenzo doit chercher (le défaut corrigé par ce lot).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESTINATIONS } from '../src/unified/navigation';

function tsxSources(dir: string): string {
  let out = '';
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out += tsxSources(path);
    else if (name.endsWith('.tsx')) out += readFileSync(path, 'utf8');
  }
  return out;
}

describe('ancres nouveautés présentes dans les panneaux', () => {
  const sources = tsxSources(join(process.cwd(), 'src'));
  const anchors = DESTINATIONS.flatMap((d) => d.surfaces.map((s) =>
    s.surface.kind === 'unified' ? undefined : s.surface.anchor)).filter(Boolean) as string[];

  it('la navigation porte des ancres profondes', () => {
    expect(anchors.length).toBeGreaterThanOrEqual(12);
  });
  for (const anchor of anchors) {
    it(`#${anchor} existe dans un panneau`, () => {
      expect(sources).toContain(`id="${anchor}"`);
    });
  }
  it('les nouveautés accueil résolvent vers des ancres connues', () => {
    const chrome = readFileSync(join(process.cwd(), 'src/unified/MobileChrome.tsx'), 'utf8');
    const block = chrome.slice(chrome.indexOf('DAW_NOUVEAUTES'), chrome.indexOf('interface RecentProject'));
    const rows = [...block.matchAll(/\['(\w+)', '([^']+)',/g)];
    expect(rows.length).toBeGreaterThanOrEqual(12);
    for (const [, dest, label] of rows) {
      const found = DESTINATIONS.find((d) => d.id === dest)?.surfaces.find((x) => x.label === label);
      expect(found, `nouveauté accueil introuvable : ${dest}/${label}`).toBeTruthy();
      expect(found!.surface.kind).not.toBe('unified');
      if (found!.surface.kind !== 'unified') expect(anchors).toContain(found!.surface.anchor);
    }
    expect(sources).toContain('id="panneau-gouts"');
  });
});
