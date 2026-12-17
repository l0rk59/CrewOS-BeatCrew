// Live/performance (point 4, validé Lorenzo 2026-12-17) : logique pure
// de quantification et de transitions, branchée au moteur temps réel
// (engine.queuePattern / setLoopRange / liveTransition) et aux pads
// existants. Tout est quantifié à la mesure : un geste en plein temps
// prend effet au prochain temps fort, comme en DJ/club.

export const STEPS_PER_BAR = 16;

/** Prochain début de mesure (pas absolu) strictement après `absStep`. */
export function nextBarStep(absStep: number, stepsPerBar = STEPS_PER_BAR): number {
  if (!Number.isFinite(absStep) || absStep < 0) return 0;
  return (Math.floor(absStep / stepsPerBar) + 1) * stepsPerBar;
}

/** Faut-il basculer dans cette fenêtre de planification ? */
export function switchDue(nextStep: number, untilStep: number, atStep: number): boolean {
  return nextStep <= atStep && untilStep >= atStep;
}

export type LiveTransitionKind = 'filtre' | 'montee' | 'drop';

export interface LiveTransitionPlan {
  kind: LiveTransitionKind;
  label: string;
  /** durée en mesures avant le temps fort */
  bars: number;
  /** sweep filtre master : [de Hz, à Hz] sur la durée, retour ouvert au temps fort */
  sweep?: [number, number];
  /** riser synthétisé qui culmine au temps fort */
  riser: boolean;
  /** impact sur le temps fort */
  impact: boolean;
  /** blanc : gate fermé sur le dernier temps avant le temps fort */
  dropLastBeat: boolean;
}

export const LIVE_TRANSITIONS: LiveTransitionPlan[] = [
  {
    kind: 'filtre', label: 'Filtre DJ (ferme puis rouvre)', bars: 1,
    sweep: [16000, 320], riser: false, impact: false, dropLastBeat: false,
  },
  {
    kind: 'montee', label: 'Montée + impact', bars: 2,
    sweep: [320, 16000], riser: true, impact: true, dropLastBeat: false,
  },
  {
    kind: 'drop', label: 'Drop (blanc puis impact)', bars: 1,
    riser: false, impact: true, dropLastBeat: true,
  },
];

export function transitionPlan(kind: LiveTransitionKind): LiveTransitionPlan {
  return LIVE_TRANSITIONS.find((t) => t.kind === kind) ?? LIVE_TRANSITIONS[0];
}

/**
 * Plage de boucle d'une section du morceau (pas absolus), ou null si la
 * section est introuvable. `sectionStepsOf` est injecté pour rester pur.
 */
export function loopRangeForSection(
  sections: Array<{ id: string; bars: number }>,
  sectionId: string,
  stepsOf: (section: { id: string; bars: number }) => number,
): { from: number; to: number } | null {
  let start = 0;
  for (const section of sections) {
    const len = Math.max(1, stepsOf(section));
    if (section.id === sectionId) return { from: start, to: start + len };
    start += len;
  }
  return null;
}
