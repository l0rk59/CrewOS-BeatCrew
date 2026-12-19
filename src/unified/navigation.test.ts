import { describe, expect, it } from 'vitest';
import { ALL_SURFACES, DESTINATIONS, TABS, locateSurface, resolveTabId, unifiedSearch } from './navigation';
import { APP_LABELS } from '../crewos/core/types';

describe('navigation unifiée (régression qualité)', () => {
  it('expose les sections principales sans les exclusions de Lorenzo', () => {
    const labels = DESTINATIONS.map((d) => d.label).join(' ');
    expect(labels).toBe('Écouter Créer Studio Bibliothèque Plus');
    expect(labels).not.toMatch(/LyricLab|AcousticRoom|ChallengeRoom|Marketplace/i);
    expect(DESTINATIONS.length).toBe(5);
    for (const d of DESTINATIONS) expect(d.surfaces.length).toBeGreaterThan(0);
  });
  it('recherche vide = aucun résultat, pas de crash', () => {
    // État minimal : la recherche doit rester sûre même sans données.
    const hits = unifiedSearch('   ', { ideas: [], samples: [] } as never, { tracks: [] } as never);
    expect(hits).toEqual([]);
  });
});

describe('recherche globale : accents, classement, focus', () => {
  const workspace = {
    samples: [{ id: 's1', name: 'Boucle été', type: 'boucle', tags: ['chaud'], musicalKey: 'Am', bpm: 92 }],
    ideas: [{ id: 'i1', title: 'Idée nocturne', description: 'arpège sombre', mood: 'sombre', chords: 'Am F', musicalKey: 'Am', status: 'brute' }],
    notes: [{ id: 'n1', title: 'Références', body: 'écouter le séquenceur', tags: [] }],
    releases: [],
  } as never;
  const project = { name: 'Projet X', tracks: [{ id: 't1', name: 'Basse ronde' }] } as never;

  it('« idee » sans accent trouve l’idée et porte son focusId', () => {
    const hits = unifiedSearch('idee', workspace, project);
    const idea = hits.find((h) => h.focusId === 'i1');
    expect(idea?.surface).toEqual({ kind: 'crewos', app: 'ideacatcher' });
  });
  it('« sequenceur » trouve l’écran Séquenceur (pas seulement les modules)', () => {
    const hits = unifiedSearch('sequenceur', workspace, project);
    expect(hits[0]?.label).toBe('Séquenceur');
    expect(hits[0]?.surface).toEqual({ kind: 'beatcrew', view: 'sequencer' });
  });
  it('multi-jetons ET logique, classement libellé avant détail', () => {
    const hits = unifiedSearch('boucle ete', workspace, project);
    expect(hits[0]?.focusId).toBe('s1');
    expect(unifiedSearch('boucle nocturne', workspace, project).find((h) => h.focusId === 's1')).toBeUndefined();
  });
  it('une piste porte son trackId, pas de doublon écran/module', () => {
    const hits = unifiedSearch('basse', workspace, project);
    expect(hits.find((h) => h.trackId === 't1')).toBeTruthy();
    const vault = unifiedSearch('samplevault', workspace, project);
    expect(vault.filter((h) => h.label === 'Samples')).toHaveLength(1);
  });
});

describe('nouveautés découvrables en 1 tap (lot UX)', () => {
  const workspace = { samples: [], ideas: [], notes: [], releases: [] } as never;
  const project = { name: 'Projet X', tracks: [] } as never;
  const cases: Array<[string, string, string]> = [
    // [requête tapée, libellé attendu, ancre du panneau]
    ['album', 'Album automatique', 'panneau-album'],
    ['fusion', 'Fusion de genres (avancé)', 'panneau-fusion'],
    ['sous-genre', 'Genre et sous-genre (avancé)', 'panneau-sousgenres'],
    ['radio', 'Radio personnelle', 'panneau-radio'],
    ['discussion', 'Discussion avec la crew', 'panneau-discussion'],
    ['cours', 'Cours de la crew', 'panneau-cours'],
    ['relais', 'Relais collab chiffré', 'panneau-relais'],
    ['scellee', 'Sauvegarde scellée', 'panneau-scellee'],
    ['sortie pro', 'Sortie pro', 'panneau-sortie-pro'],
    ['sante auditive', 'Santé auditive', 'panneau-sante'],
    ['oreilles', 'Santé auditive', 'panneau-sante'],
    ['telechargements', 'Téléchargements automatiques', 'panneau-telechargements'],
    ['packs', 'Téléchargements automatiques', 'panneau-telechargements'],
    ['duel aveugle', 'A/B aveugle + série', 'ab-aveugle'],
    ['serie rounds', 'A/B aveugle + série', 'ab-aveugle'],
  ];
  for (const [query, label, anchor] of cases) {
    it(`« ${query} » trouve ${label} avec son ancre`, () => {
      const hit = unifiedSearch(query, workspace, project).find((h) => h.label === label);
      expect(hit, `aucun résultat « ${label} » pour « ${query} »`).toBeTruthy();
      expect(hit!.surface).toMatchObject({ anchor });
    });
  }
  it('chaque nouveauté a une entrée de navigation directe (pas seulement la recherche)', () => {
    const labels = DESTINATIONS.flatMap((d) => d.surfaces.map((s) => s.label));
    for (const label of [
      'Album automatique', 'Fusion de genres (avancé)', 'Genre et sous-genre (avancé)', 'Radio personnelle',
      'Discussion avec la crew', 'Cours de la crew', 'Relais collab chiffré',
      'Sauvegarde scellée', 'Sortie pro', 'Santé auditive',
      'Téléchargements automatiques', 'A/B aveugle + série',
    ]) expect(labels).toContain(label);
  });
  it('aucune ancre en double dans la navigation', () => {
    const anchors = DESTINATIONS.flatMap((d) => d.surfaces.map((s) =>
      s.surface.kind === 'unified' ? undefined : s.surface.anchor)).filter(Boolean);
    expect(new Set(anchors).size).toBe(anchors.length);
  });
});

describe('refonte A : zéro fonction perdue, profondeur 2', () => {
  it('96 surfaces, chacune dans un seul groupe d’un seul onglet, libellés uniques', () => {
    expect(ALL_SURFACES).toHaveLength(96);
    expect(new Set(ALL_SURFACES.map((e) => e.label)).size).toBe(96);
    for (const t of TABS) {
      expect(t.groups.length, t.id).toBeGreaterThan(0);
      for (const g of t.groups) expect(g.surfaces.length, `${t.id}/${g.label}`).toBeGreaterThan(0);
    }
  });
  it('couverture 68/68 AppId CrewOS + 12/12 vues BeatCrew', () => {
    const apps = new Set(ALL_SURFACES.filter((e) => e.surface.kind === 'crewos')
      .map((e) => (e.surface as { app: string }).app));
    for (const id of Object.keys(APP_LABELS)) expect(apps.has(id), id).toBe(true);
    expect(apps.size).toBe(68);
    const views = new Set(ALL_SURFACES.filter((e) => e.surface.kind === 'beatcrew')
      .map((e) => (e.surface as { view: string }).view));
    expect(views).toEqual(new Set(['agents', 'sequencer', 'pianoroll', 'pads', 'sampler', 'song',
      'versions', 'mixer', 'project', 'crewos', 'studio', 'settings']));
  });
  it('chaque surface se localise dans son onglet ; anciens ids remappés', () => {
    for (const e of ALL_SURFACES) expect(locateSurface(e.surface).entry?.label).toBe(e.label);
    expect(resolveTabId('accueil')).toBe('ecouter');
    expect(resolveTabId('agents')).toBe('creer');
    expect(resolveTabId('mix')).toBe('studio');
    expect(resolveTabId('reglages')).toBe('plus');
    expect(resolveTabId('inconnu')).toBe('ecouter');
  });
  it('recherche FR des modules autrefois cachés (34 surfaces inf4)', () => {
    const ws = { samples: [], ideas: [], notes: [], releases: [] } as never;
    const pr = { name: 'X', tracks: [] } as never;
    for (const q of ['groove', 'jam', 'clip promo', 'pochette', 'synchro lan', 'controle xiaomi', 'archive']) {
      expect(unifiedSearch(q, ws, pr).length, q).toBeGreaterThan(0);
    }
  });
});
