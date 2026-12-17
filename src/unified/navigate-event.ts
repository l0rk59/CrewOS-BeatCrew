// Navigation inter-coquilles (« vécu réel ») : les panneaux CrewOS
// demandaient setView() BeatCrew sans changer la surface affichée —
// clics morts. Ils émettent maintenant une demande que la coquille
// unifiée honore en changeant réellement de destination/surface.
export const UNIFIED_NAVIGATE_EVENT = 'crewos-beatcrew:navigate';

export interface UnifiedNavigateDetail {
  /** vue BeatCrew demandée (sequencer, song, pads, agents, mixer…) */
  beatView?: string;
  /** onglet demandé (ecouter, creer, studio, bibliotheque, plus ; anciens ids remappés) */
  destId?: string;
  /** ancre de panneau dans la destination (panneau-sante, panneau-album…) */
  anchor?: string;
}

export function requestUnifiedNavigate(detail: UnifiedNavigateDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<UnifiedNavigateDetail>(UNIFIED_NAVIGATE_EVENT, { detail }));
}

/** Destination unifiée qui héberge une vue BeatCrew. */
export function destForBeatView(view: string): string {
  if (view === 'agents') return 'creer';
  if (view === 'project' || view === 'crewos') return 'ecouter';
  if (view === 'settings' || view === 'studio') return 'plus';
  return 'studio';
}
