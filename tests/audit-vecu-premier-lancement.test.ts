// Audit vécu inf12, point 4 : premier lancement.
// Avant : onboarding + bannière téléchargement en échec + « la crew
// n'a pas pu créer » en plein encadré + lecteur « Nouveau beat 0:07 »
// présenté comme un morceau, 104 boutons à l'accueil, bannières
// persistantes sur tous les onglets.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isEmptyProject, newProject } from '../src/core/project';
import { autoCrewBannerMode } from '../src/integration/auto-crew-state';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('pas de faux morceau 0:07', () => {
  it('le projet de départ est vide, un projet avec notes ne l’est pas', () => {
    const p = newProject();
    expect(p.name).toBe('Nouveau beat');
    expect(isEmptyProject(p)).toBe(true);
    const trackId = p.tracks[0].id;
    p.patterns[0].notes[trackId] = [{ step: 0, len: 1, pitch: 36, vel: 0.9 }];
    expect(isEmptyProject(p)).toBe(false);
  });

  it('lecteur et accueil montrent un état vide honnête', () => {
    const player = read('src/ui/views/PlayerB.tsx');
    expect(player).toContain('isEmptyProject(project)');
    expect(player).toContain('Aucun morceau pour l’instant');
    const home = read('src/unified/MobileChrome.tsx');
    // inf13 : le h1 ne répète plus le titre du lecteur juste dessous.
    expect(home).toContain("empty ? 'Ton studio libre' : project.name");
  });
});

describe('ouvrir → écouter d’abord, empilement réduit', () => {
  it('onboarding et bannières d’accueil après le lecteur, Écouter seulement', () => {
    const app = read('src/unified/UnifiedApp.tsx');
    const ecoute = app.indexOf("surface.id === 'ecoute'");
    expect(ecoute).toBeGreaterThan(-1);
    // Ni onboarding ni ShellBanners avant la branche Écouter :
    // ils ne s'affichent plus sur les autres onglets.
    expect(app.indexOf('<OnboardingPanel')).toBeGreaterThan(ecoute);
    expect(app.indexOf('<ShellBanners')).toBeGreaterThan(ecoute);
    // Et dans la branche, après DawHome (le lecteur d'abord).
    expect(app.indexOf('<ShellBanners')).toBeGreaterThan(app.indexOf('<DawHome'));
    expect(app.indexOf('<OnboardingPanel')).toBeGreaterThan(app.indexOf('<DawHome'));
    // Seule l'alerte auditive reste globale (sécurité, fermable).
    expect(app).toContain('<HearingBanner />');
    const chrome = read('src/unified/MobileChrome.tsx');
    const shell = chrome.slice(chrome.indexOf('export function ShellBanners'));
    expect(shell).toContain('<AutoDownloadBanner />');
    expect(shell).not.toContain('<HearingBanner />');
  });

  it('erreur crew compacte, verdict plein', () => {
    expect(autoCrewBannerMode('error')).toBe('compact');
    expect(autoCrewBannerMode('ready')).toBe('full');
    const banner = read('src/ui/views/AutoCrewBanner.tsx');
    expect(banner).toContain('La crew n’a pas pu créer cette fois');
    expect(banner).toContain('Réessayer');
  });

  it('accueil allégé : crew en présence, pas 12 boutons identiques', () => {
    const home = read('src/unified/MobileChrome.tsx');
    const agents = home.slice(home.indexOf('daw-agents daw-agents-compact'));
    expect(agents.slice(0, agents.indexOf('</ul>'))).not.toContain('<button');
    // Morceau/Mix non doublés à l'accueil (ils vivent dans Studio)
    expect(home).not.toContain("['Morceau',");
    expect(home).not.toContain("['Mix',");
    expect(home).toContain('Retoucher avec la crew');
  });
});
