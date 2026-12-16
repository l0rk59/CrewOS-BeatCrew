/**
 * Pont d'état partagé de l'application fusionnée CrewOS + BeatCrew.
 *
 * Ce n'est pas un lien entre deux apps : les deux surfaces vivent dans le
 * même bundle, partagent la navigation ci-dessous, la recherche globale et
 * les parcours testés (sample → studio → agents → effets → release, goût
 * Spotify → signature, ressource → droits → sample, cluster → rendu).
 */
import { createInitialState } from '../crewos/core/workspace';
import { brainThink } from '../crewos/core/theBrain';
import { buildTastePropagationState } from '../crewos/core/connectivity';
import { effectLockGuard } from '../crewos/core/completeness';
import { chooseRenderEngine } from '../crewos/core/realisticAudio';
import { newProject } from '../core/project';
import { applyEffectSuggestions, defaultEffectsRackState } from '../integration/effects-rack';

export { DESTINATIONS, unifiedSearch, type Destination, type SearchHit, type Surface } from './navigation';

/**
 * Parcours fusionné de bout en bout, exécutable en test :
 * sample du workspace → projet BeatCrew → THE Brain → effets auto avec
 * verrou manuel prioritaire → release prête dans le workspace.
 */
export function unifiedJourney(brief = 'rap FR mélancolique, piano, 808, sans sample') {
  const workspace = createInitialState();
  const sample = workspace.samples[0];
  const project = newProject();
  project.name = 'Projet fusionné CrewOS BeatCrew';
  if (sample) project.library = [...(project.library ?? []), sample.id];

  const thought = brainThink(workspace, brief);

  const rack = defaultEffectsRackState();
  const firstTrack = project.tracks[0]!;
  rack.lockedParams[firstTrack.id] = ['reverb'];
  const guard = effectLockGuard(['reverb'], ['reverb', 'delay']);
  const fx = applyEffectSuggestions(project, rack, [
    { trackId: firstTrack.id, trackName: firstTrack.name, effect: 'reverb', params: { reverb: 0.9 }, reason: 'agent auto', confidence: 0.8, blockedByLock: true, mode: 'auto' },
    { trackId: firstTrack.id, trackName: firstTrack.name, effect: 'delay', params: { delay: 0.25 }, reason: 'agent auto', confidence: 0.8, blockedByLock: false, mode: 'auto' },
  ]);

  const taste = buildTastePropagationState(workspace, {
    artists: { 'So La Lune': 1, Bouss: 0.8 },
    genres: { 'rap français': 1, cloud: 0.7 },
  });
  const render = chooseRenderEngine('piano', { hasLicensedMultisamples: true, clusterAvailable: true, quality: 'studio' });

  return { workspace, sample, project: fx.project, thought, guard, fx, taste, render };
}
