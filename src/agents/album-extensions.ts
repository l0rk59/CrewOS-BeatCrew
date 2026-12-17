// Album — extensions récursives (vague infinité, lot B).
//
// L'album automatique existait (album.ts : plan + arc ; album-export.ts :
// ZIP). Ce qui manquait une fois l'album fabriqué : le critiquer comme
// un tout (enchaînements), proposer un réordonnancement mesuré, planifier
// les transitions (crossfade/gapless), préparer une reprise de clôture
// et une édition prolongée (bonus) cohérente — récursivement : chaque
// extension produit un plan que les agents peuvent exécuter seuls.
// Aucune parole : titres instrumentaux, langue zxx côté sortie pro.

import type { AlbumPlan, AlbumTrackPlan } from './album';

export interface AlbumTrackFacts {
  index: number;
  title: string;
  role: string;
  interlude?: boolean;
  bpm: number;
  /** tonique 0..11 si connue */
  root?: number;
  /** énergie 0..1 (arc ou mesurée) */
  energy: number;
  durationSec?: number;
}

export function factsFromPlan(plan: AlbumPlan): AlbumTrackFacts[] {
  return plan.tracks.map((t) => ({
    index: t.index, title: t.title, role: t.role, interlude: t.interlude,
    bpm: t.brief.bpm ?? plan.baseBpm, root: t.brief.key?.root,
    energy: t.arcEnergy,
  }));
}

export interface TransitionVerdict {
  fromIndex: number;
  toIndex: number;
  /** coût d'enchaînement 0 (fluide) .. 1 (rupture) */
  cost: number;
  notes: string[];
  /** crossfade conseillé en secondes (0 = coupe franche/gapless) */
  crossfadeSec: number;
}

const rootDistance = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 12;
  return Math.min(d, 12 - d);
};

/** Critique d'enchaînement titre à titre : tempo, tonique, énergie. */
export function critiqueTransitions(tracks: AlbumTrackFacts[]): TransitionVerdict[] {
  const sorted = [...tracks].sort((a, b) => a.index - b.index);
  const out: TransitionVerdict[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i]!; const b = sorted[i + 1]!;
    const notes: string[] = [];
    let cost = 0;
    const bpmJump = Math.abs(b.bpm - a.bpm);
    if (bpmJump > 12) { cost += 0.35; notes.push(`saut de tempo ${a.bpm} → ${b.bpm} BPM`); }
    else if (bpmJump > 7) { cost += 0.15; notes.push(`tempo ${a.bpm} → ${b.bpm} BPM`); }
    if (a.root !== undefined && b.root !== undefined) {
      const d = rootDistance(a.root, b.root);
      if (d >= 5) { cost += 0.25; notes.push('toniques éloignées (triton/relatif lointain)'); }
      else if (d === 0) notes.push('même tonique, enchaînement naturel');
    }
    const energyJump = b.energy - a.energy;
    if (Math.abs(energyJump) > 0.45 && !a.interlude && !b.interlude) {
      cost += 0.3; notes.push(energyJump > 0 ? 'montée d’énergie brutale' : 'chute d’énergie brutale');
    }
    if (b.interlude) notes.push('interlude : respiration placée');
    if (a.interlude && b.energy > 0.8) notes.push('sortie d’interlude vers un sommet : effet de relance');
    const crossfadeSec = a.interlude || b.interlude ? 2.5
      : bpmJump <= 4 ? 1.2
        : bpmJump <= 8 ? 0.6 : 0;
    out.push({
      fromIndex: a.index, toIndex: b.index,
      cost: Math.min(1, Math.round(cost * 100) / 100), notes, crossfadeSec,
    });
  }
  return out;
}

export interface AlbumCritique {
  /** fluidité globale 0..100 */
  fluidity: number;
  transitions: TransitionVerdict[];
  lines: string[];
  /** échange conseillé (indices) s'il améliore nettement la fluidité */
  suggestedSwap: { a: number; b: number; gain: number } | null;
}

const totalCost = (tracks: AlbumTrackFacts[]): number =>
  critiqueTransitions(tracks).reduce((s, t) => s + t.cost, 0);

/**
 * Critique complète + meilleur échange unique (hors ouverture/clôture/
 * interludes, qui portent l'arc). Récursif : appliquer l'échange puis
 * re-critiquer peut en révéler un autre — l'appelant boucle s'il veut.
 */
export function critiqueAlbum(tracks: AlbumTrackFacts[]): AlbumCritique {
  const sorted = [...tracks].sort((a, b) => a.index - b.index);
  const transitions = critiqueTransitions(sorted);
  const cost = transitions.reduce((s, t) => s + t.cost, 0);
  const fluidity = Math.max(0, Math.round(100 - (transitions.length ? (cost / transitions.length) * 100 : 0)));
  const rough = transitions.filter((t) => t.cost >= 0.4);
  const lines = [
    transitions.length
      ? `Fluidité d’enchaînement : ${fluidity}/100 sur ${transitions.length} transition(s).`
      : 'Un seul titre : aucun enchaînement à critiquer (fluidité non mesurable).',
    ...(rough.length
      ? rough.map((t) => `Rupture ${t.fromIndex} → ${t.toIndex} : ${t.notes.join(', ') || 'coût élevé'} (crossfade ${t.crossfadeSec} s conseillé).`)
      : ['Aucune rupture franche : l’arc respire.']),
  ];
  let suggestedSwap: AlbumCritique['suggestedSwap'] = null;
  const movable = sorted.filter((t) => !t.interlude && t.role !== 'ouverture' && t.role !== 'clôture');
  for (const a of movable) {
    for (const b of movable) {
      if (b.index <= a.index) continue;
      const swapped = sorted.map((t) =>
        t.index === a.index ? { ...b, index: a.index }
          : t.index === b.index ? { ...a, index: b.index } : t);
      const gain = Math.round((cost - totalCost(swapped)) * 100) / 100;
      if (gain > 0.15 && (!suggestedSwap || gain > suggestedSwap.gain)) {
        suggestedSwap = { a: a.index, b: b.index, gain };
      }
    }
  }
  if (suggestedSwap) {
    lines.push(`Échange conseillé : titres ${suggestedSwap.a} ↔ ${suggestedSwap.b} (fluidité +${Math.round(suggestedSwap.gain * 100)} points de coût évité). Ouverture, clôture et interludes intouchés.`);
  }
  return { fluidity, transitions, lines, suggestedSwap };
}

/** Plan de transitions prêt pour l'export (gapless/crossfade par frontière). */
export function transitionPlan(tracks: AlbumTrackFacts[]): Array<{
  afterIndex: number; crossfadeSec: number; note: string;
}> {
  return critiqueTransitions(tracks).map((t) => ({
    afterIndex: t.fromIndex,
    crossfadeSec: t.crossfadeSec,
    note: t.crossfadeSec === 0
      ? 'coupe franche (saut de tempo : un fondu sonnerait faux)'
      : `fondu enchaîné ${t.crossfadeSec} s`,
  }));
}

/**
 * Reprise de clôture : brief dérivé de l'ouverture (même tonique/genre,
 * énergie de descente) pour boucler l'album sur son motif — récursion
 * classique des albums, exécutable par produceBeat tel quel.
 */
export function repriseBrief(plan: AlbumPlan): AlbumTrackPlan {
  const opening = plan.tracks[0];
  if (!opening) throw new Error('Reprise impossible : plan d’album vide, fabrique d’abord l’album.');
  return {
    index: plan.tracks.length + 1,
    title: `${opening.title} (reprise)`,
    role: 'clôture',
    interlude: false,
    arcEnergy: 0.34,
    brief: {
      ...opening.brief,
      structure: 'loop',
      energy: 0.34,
      complexity: Math.max(0.15, (opening.brief.complexity ?? 0.5) * 0.7),
      bpm: Math.max(50, (opening.brief.bpm ?? plan.baseBpm) - 4),
      seed: (plan.seed ^ 0x9e3779b9) >>> 0,
      name: `${plan.title} — ${String(plan.tracks.length + 1).padStart(2, '0')} ${opening.title} (reprise)`,
    },
  };
}

/**
 * Édition prolongée : 2 titres bonus cohérents (même univers, arc
 * prolongé après la clôture : relance puis vraie fin), seeds dérivées.
 */
export function deluxeExtension(plan: AlbumPlan): AlbumTrackPlan[] {
  if (!plan.tracks.length) throw new Error('Édition prolongée impossible : plan d’album vide, fabrique d’abord l’album.');
  const base = plan.tracks.length;
  const peak = plan.tracks.reduce((m, t) => (t.arcEnergy > m.arcEnergy ? t : m), plan.tracks[0]!);
  const mk = (offset: number, role: AlbumTrackPlan['role'], energy: number, from: AlbumTrackPlan): AlbumTrackPlan => ({
    index: base + offset,
    title: offset === 1 ? `${peak.title} (version longue)` : `${plan.title.split(' ')[0]} — épilogue`,
    role, interlude: false, arcEnergy: energy,
    brief: {
      ...from.brief,
      structure: 'song', energy,
      seed: (plan.seed + (base + offset) * 104729) >>> 0,
      name: `${plan.title} — ${String(base + offset).padStart(2, '0')} ${offset === 1 ? `${peak.title} (version longue)` : 'Épilogue'} (bonus)`,
    },
  });
  return [mk(1, 'second sommet', 0.85, peak), mk(2, 'clôture', 0.3, plan.tracks[plan.tracks.length - 1]!)];
}
