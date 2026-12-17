// Groupes de stems (point 3) : séparation par famille musicale, en
// plus des stems piste par piste existants. Pur et testable ; le rendu
// réel passe par renderProject (tracks = groupe, master neutre).

import type { Project, Track } from '../core/types';

export interface StemGroup {
  id: 'batterie' | 'basse' | 'musique' | 'voix-samples' | 'fx';
  label: string;
  trackIds: string[];
  trackNames: string[];
}

export function stemGroupOf(track: Track): StemGroup['id'] {
  if (track.kind === 'drum') return 'batterie';
  if (track.role === 'bass' || track.kind === 'bass') return 'basse';
  if (track.role === 'voice' || track.role === 'audio' || track.kind === 'audio'
    || track.role === 'sample' || track.role === 'chops' || track.kind === 'sampler') return 'voix-samples';
  if (track.role === 'fx') return 'fx';
  return 'musique';
}

const GROUP_LABELS: Record<StemGroup['id'], string> = {
  batterie: 'Batterie',
  basse: 'Basse',
  musique: 'Musique (accords, mélodie, nappes)',
  'voix-samples': 'Voix et samples',
  fx: 'FX',
};

/** Groupes réellement présents dans le projet, dans l'ordre musical. */
export function stemGroupsOf(project: Project): StemGroup[] {
  const order: StemGroup['id'][] = ['batterie', 'basse', 'musique', 'voix-samples', 'fx'];
  return order
    .map((id) => {
      const tracks = project.tracks.filter((t) => stemGroupOf(t) === id);
      return {
        id, label: GROUP_LABELS[id],
        trackIds: tracks.map((t) => t.id),
        trackNames: tracks.map((t) => t.name),
      };
    })
    .filter((g) => g.trackIds.length > 0);
}
