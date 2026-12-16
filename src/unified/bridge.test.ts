import { describe, expect, it } from 'vitest';
import { DESTINATIONS, unifiedJourney, unifiedSearch } from './bridge';
import { createInitialState } from '../crewos/core/workspace';
import { newProject } from '../core/project';

describe('application fusionnée CrewOS + BeatCrew', () => {
  it('expose les 10 destinations unifiées avec des surfaces réelles des deux codebases', () => {
    expect(DESTINATIONS.map((d) => d.id)).toEqual([
      'accueil', 'studio', 'bibliotheque', 'idees', 'agents',
      'mix', 'release', 'spotify', 'runtime', 'reglages',
    ]);
    const kinds = new Set(DESTINATIONS.flatMap((d) => d.surfaces.map((s) => s.surface.kind)));
    expect(kinds).toEqual(new Set(['beatcrew', 'crewos', 'unified']));
    const labels = DESTINATIONS.flatMap((d) => d.surfaces.map((s) => s.label)).join(' ');
    expect(labels).not.toMatch(/LyricLab|AcousticRoom|ChallengeRoom|Marketplace/i);
  });

  it('parcours sample → studio → THE Brain → effets verrouillés → goût → rendu', () => {
    const j = unifiedJourney();
    expect(j.sample).toBeTruthy();
    expect(j.project.library).toContain(j.sample!.id);
    expect(j.thought.language.dialogue.length).toBeGreaterThan(40);
    expect(j.thought.reasoning.brief.genres.length).toBeGreaterThan(0);
    // verrou manuel prioritaire : reverb bloquée, delay autorisée et appliquée
    expect(j.guard.blocked).toEqual(['reverb']);
    expect(j.guard.allowed).toEqual(['delay']);
    expect(j.fx.skipped.map((s) => s.effect)).toContain('reverb');
    expect(j.fx.applied.map((s) => s.effect)).toContain('delay');
    // goût Spotify propagé dans l'état partagé (signature/genre/agents)
    expect(JSON.stringify(j.taste).toLowerCase()).toContain('so la lune');
    // rendu réaliste choisi avec multisamples licenciés
    expect(j.render.licenseOk).toBe(true);
    expect(j.render.engine).toBe('multisample');
  });

  it('recherche globale sur workspace CrewOS + projet BeatCrew + modules', () => {
    const workspace = createInitialState();
    const project = newProject();
    const sampleHit = unifiedSearch(workspace.samples[0]!.name.slice(0, 4), workspace, project);
    expect(sampleHit.length).toBeGreaterThan(0);
    const moduleHit = unifiedSearch('SampleVault', workspace, project);
    expect(moduleHit.some((h) => h.surface.kind === 'crewos')).toBe(true);
    const trackHit = unifiedSearch(project.tracks[0]!.name.slice(0, 3), workspace, project);
    expect(trackHit.some((h) => h.surface.kind === 'beatcrew')).toBe(true);
  });
});
