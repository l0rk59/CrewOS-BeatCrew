// Audit vécu inf12, gênant/cosmétique : meta index.html « 15 styles /
// on choisit un style » contraire au libre par défaut, « BoucleBoucle »,
// navigation Écouter doublée, squelette de boot, « aucun projet
// sauvegardé » contre sauvegarde auto.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('cosmétique audit vécu', () => {
  it('index.html dit libre par défaut, plus « on choisit un style »', () => {
    const html = read('index.html');
    expect(html).toContain('musique libre par défaut');
    expect(html).not.toContain('15 styles');
    expect(html).not.toContain('On choisit un style');
  });

  it('un seul libellé par segment de section', () => {
    const player = read('src/ui/views/PlayerB.tsx');
    expect(player).not.toContain('pb-seg-full');
    expect(player).not.toContain('pb-seg-short');
    expect(player).toContain('{shortSectionLabel(s.name)}');
  });

  it('marque mobile sans Écouter doublé ; squelette de boot honnête (inf14)', () => {
    const app = read('src/unified/UnifiedApp.tsx');
    expect(app).toContain('screenLabel === tab.label ? tab.sub : tab.label');
    // inf14 (consigne explicite) : squelette de chargement réel —
    // forme annoncée aria-busy, aucun faux bouton, texte FR.
    expect(app).toContain('unified-skeleton');
    expect(app).toContain('aria-busy="true"');
    expect(read('src/unified/unified.css')).toContain('.unified-skeleton');
    const html = read('index.html');
    expect(html).toContain('chargement de ton studio');
    expect(html).toContain('<noscript>');
  });

  it('sauvegarde auto dite de façon cohérente, récents relus après autosave', () => {
    const home = read('src/unified/MobileChrome.tsx');
    expect(home).toContain('sauvegarde locale automatique l’enregistre ici');
    expect(home).not.toContain('Aucun projet sauvegardé');
    expect(home).toContain('setReload((n) => n + 1), 2000');
    expect(read('src/ui/views/ProjectView.tsx')).toContain('sauvegardé automatiquement');
  });

  it('initiales agents en majuscules partout', () => {
    expect(read('src/ui/views/CrewPresence.tsx')).toContain('a.name.slice(0, 2).toUpperCase()');
    expect(read('src/unified/MobileChrome.tsx')).toContain('a.name.slice(0, 2).toUpperCase()');
  });
});
