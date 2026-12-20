// Design system unique (vague UX premium, retour terrain PC Lorenzo) :
// mêmes tokens BeatCrew / CrewOS / coquille unifiée, aucun dégradé sous
// du texte, contrastes calculés >= 4,5:1, libellés FR d'usage d'abord
// (nom technique en sous-titre), lecteur jamais coupé (min-width fluides).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/ui/a11y';
import { DESTINATIONS } from '../src/unified/navigation';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const beatcrew = read('../src/ui/styles.css');
const crewos = read('../src/crewos/styles.css');
const unified = read('../src/unified/unified.css');
const player = read('../src/ui/views/player-b.css');
const agents = read('../src/ui/views/agents-crew.css');

describe('tokens uniques entre les trois surfaces', () => {
  it('fond, panneau, bordure, texte, muted identiques', () => {
    for (const hex of ['#0a0c11', '#12151f', '#1a1f2d', '#2b3247', '#eef1f6', '#aeb8cc']) {
      expect(beatcrew.toLowerCase(), `BeatCrew ${hex}`).toContain(hex);
      expect(crewos.toLowerCase(), `CrewOS ${hex}`).toContain(hex);
      expect(unified.toLowerCase(), `unifié ${hex}`).toContain(hex);
    }
    // primaire plein et teal parcimonieux partagés
    for (const css of [beatcrew, crewos, unified]) {
      expect(css.toLowerCase()).toContain('#5b4bdb');
      expect(css.toLowerCase()).toContain('#2dd4bf');
    }
    // plus de palette orange divergente CrewOS bureau
    expect(crewos.toLowerCase()).not.toContain('#ffb454');
    expect(crewos.toLowerCase()).not.toContain('#ff8a5c');
  });

  it('aucun dégradé sous du texte (seul le VU-mètre, sans texte, en garde un)', () => {
    for (const [name, css] of [['beatcrew', beatcrew], ['crewos', crewos], ['unified', unified], ['player', player], ['agents', agents]] as const) {
      const gradients = css.match(/[a-z-]*gradient\([^)]*\)/gi) ?? [];
      const allowed = gradients.filter((g) => g.includes('#ffd166')); // .meter i
      expect(gradients.length - allowed.length, `${name}: ${gradients.join(' | ')}`).toBe(0);
    }
  });

  it('contrastes calculés des paires livrées >= 4,5:1', () => {
    const pairs: [string, string, string][] = [
      ['texte/panneau', '#eef1f6', '#12151f'],
      ['muted/panneau3 (plus serré)', '#aeb8cc', '#222839'],
      ['faint/panneau3', '#8a93a8', '#222839'],
      ['accent-texte/panneau', '#a48cff', '#12151f'],
      ['blanc/primaire', '#ffffff', '#5b4bdb'],
      ['blanc/primaire survol', '#ffffff', '#4a3bc4'],
      ['sombre/teal', '#04261d', '#2dd4bf'],
      ['muted/lecteur', '#aeb8cc', '#171233'],
      ['texte/sélection', '#eef1f6', '#241e44'],
      ['muted/sélection', '#aeb8cc', '#241e44'],
      ['ok/fond ok', '#8ee6b0', '#0f2a1a'],
      ['danger/fond erreur', '#ff9aab', '#2c151c'],
      ['warn/fond warn', '#ffb347', '#2a2110'],
      // Nœuds CI #8 : bulle du fil sous toast (agents+toast) et bouton
      // seg Réglages — fonds pleins, ratios calculés.
      ['texte/bulle fil', '#eef1f6', '#1a1f2d'],
      ['muted/bulle fil', '#aeb8cc', '#1a1f2d'],
      ['texte/toast erreur', '#eef1f6', '#2c151c'],
      ['muted/bouton seg', '#aeb8cc', '#0a0c11'],
      ['texte/bouton seg actif', '#eef1f6', '#222839'],
    ];
    for (const [label, fg, bg] of pairs) {
      expect(contrastRatio(fg, bg), label).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('libellés FR d’usage, technique en sous-titre', () => {
  it('destinations sans jargon en premier plan', () => {
    const labels = DESTINATIONS.map((d) => d.label).join(' ');
    expect(labels).not.toMatch(/Runtime|Cluster|Release|THE Brain|BeatCrew/);
    for (const d of DESTINATIONS) {
      expect(d.sub.length, d.id).toBeGreaterThan(3);
      for (const s of d.surfaces) expect(s.sub.length, s.label).toBeGreaterThan(3);
    }
  });
  it('noms techniques conservés en sous-titre (recherche, repères)', () => {
    const subs = DESTINATIONS.flatMap((d) => [d.sub, ...d.surfaces.map((s) => s.sub)]).join(' ');
    for (const tech of ['SampleVault', 'AgentHub', 'AgentOS', 'ModelLab', 'AI Gateway', 'RightsLedger', 'TasteBridge', 'SyncBridge', 'Voice Sample Lab']) {
      expect(subs, tech).toContain(tech);
    }
  });
  it('toutes les vues BeatCrew sont dans le rail (zéro fonction perdue)', () => {
    const views = DESTINATIONS.flatMap((d) => d.surfaces)
      .filter((s) => s.surface.kind === 'beatcrew')
      .map((s) => (s.surface as { view: string }).view);
    for (const v of ['agents', 'sequencer', 'pianoroll', 'pads', 'sampler', 'song', 'mixer', 'project', 'crewos', 'studio', 'settings']) {
      expect(views, v).toContain(v);
    }
  });
});

describe('anti-débordement lecteur et layout Agents', () => {
  it('lecteur fluide : aucun min-width rigide qui coupe Play/exports', () => {
    expect(player).toContain('min-width:0');
    // inf17 a11y : plancher cible 24px + flex-wrap de la rangée (pas le
    // min rigide 44px qui coupait le lecteur) — jamais au-delà de 24.
    expect(player).toMatch(/\.pb-seg\{[^}]*min-width:24px/);
    expect(player).not.toMatch(/\.pb-seg\{[^}]*min-width:(2[5-9]|[3-9]\d|\d{3,})/);
    expect(player).not.toMatch(/\.pb-cover\{[^}]*width:150px;min-height/);
    expect(player).toContain('flex-wrap:wrap');
  });
  it('layout Agents en minmax(0,1fr), 3 colonnes seulement >= 1680px', () => {
    expect(agents).toContain('minmax(0, 1fr)');
    expect(agents).toMatch(/@media \(min-width: 1680px\) \{\s*\.cv-layout \{\s*grid-template-columns: minmax\(360px, 400px\) minmax\(0, 1fr\) minmax\(400px, 440px\)/);
    expect(agents).not.toContain('grid-template-columns: 440px minmax(0, 1fr) 410px');
  });
});
