// Radio / cours / signature approfondis côté données (vague infinité,
// lot C). Aucun son, aucun module LivePad : uniquement de la donnée
// calculée depuis l'historique réel (radio), les interactions réelles
// avec les leçons (cours) et les profils réels (signature).
// Règle d'honnêteté : pas d'historique = statistiques vides dites,
// jamais de chiffres fabriqués.

import type { SignatureProfile } from '../agents/signature';
import { NEUTRAL_SIGNATURE } from '../agents/signature';
import type { RadioHistoryEntry } from './radio';
import { radioMoodProfile } from './radio';

// ------------------------------------------------------------------ radio : bilan de session

export interface RadioSessionStats {
  played: number;
  kept: number;
  /** 0..1, null si rien joué */
  keepRate: number | null;
  /** diversité des genres (entropie de Shannon normalisée 0..1) */
  genreDiversity: number;
  topGenres: Array<{ genre: string; played: number; kept: number }>;
  moods: Array<{ mood: string; played: number }>;
  /** plus longue série de morceaux gardés d'affilée (ordre chronologique) */
  bestKeepStreak: number;
  message: string;
}

export function radioSessionStats(history: RadioHistoryEntry[]): RadioSessionStats {
  const played = history.length;
  const kept = history.filter((h) => h.kept).length;
  const byGenre = new Map<string, { played: number; kept: number }>();
  const byMood = new Map<string, number>();
  for (const h of history) {
    const g = h.genre ?? 'inconnu';
    const rec = byGenre.get(g) ?? { played: 0, kept: 0 };
    rec.played++;
    if (h.kept) rec.kept++;
    byGenre.set(g, rec);
    byMood.set(h.mood, (byMood.get(h.mood) ?? 0) + 1);
  }
  let entropy = 0;
  for (const { played: n } of byGenre.values()) {
    const p = n / Math.max(1, played);
    entropy -= p * Math.log2(p);
  }
  const maxEntropy = byGenre.size > 1 ? Math.log2(byGenre.size) : 1;
  const chronological = [...history].sort((a, b) => a.at - b.at);
  let streak = 0; let best = 0;
  for (const h of chronological) {
    streak = h.kept ? streak + 1 : 0;
    best = Math.max(best, streak);
  }
  const keepRate = played ? Math.round((kept / played) * 100) / 100 : null;
  return {
    played, kept, keepRate,
    genreDiversity: played ? Math.round((entropy / maxEntropy) * 100) / 100 : 0,
    topGenres: [...byGenre.entries()]
      .map(([genre, r]) => ({ genre, ...r }))
      .sort((a, b) => b.kept - a.kept || b.played - a.played || (a.genre < b.genre ? -1 : 1))
      .slice(0, 5),
    moods: [...byMood.entries()]
      .map(([mood, n]) => ({ mood, played: n }))
      .sort((a, b) => b.played - a.played),
    bestKeepStreak: best,
    message: !played
      ? 'Aucune session radio pour l’instant : lance la radio, le bilan se construira tout seul.'
      : `${played} morceau(x) enchaîné(s), ${kept} gardé(s) (${Math.round((keepRate ?? 0) * 100)} %), `
        + `diversité de genres ${Math.round((entropy / maxEntropy) * 100)} %.`,
  };
}

// ------------------------------------------------------------------ radio : arc d'énergie

export interface RadioArcStep {
  index: number;
  energy: number;
  complexity: number;
  phase: 'ouverture' | 'montée' | 'pic' | 'respiration' | 'final';
}

/**
 * Arc de session planifié : la radio respire au lieu d'enchaîner plat.
 * Déterministe (humeur + longueur), borné, appliqué comme cible douce
 * par-dessus le choix de genre existant (nextRadioBrief).
 */
export function radioEnergyArc(mood: string, length: number): RadioArcStep[] {
  const profile = radioMoodProfile(mood);
  const n = Math.max(1, Math.min(48, Math.round(length)));
  const clamp01 = (v: number) => Math.round(Math.max(0.12, Math.min(0.97, v)) * 100) / 100;
  return Array.from({ length: n }, (_, i) => {
    const t = n === 1 ? 0.5 : i / (n - 1);
    // Courbe en cloche douce + respiration au 3e quart.
    const bell = Math.sin(Math.PI * Math.min(1, t * 1.08));
    const breath = t > 0.62 && t < 0.82 ? -0.14 : 0;
    const energy = clamp01(profile.energy - 0.16 + bell * 0.3 + breath);
    const complexity = clamp01(profile.complexity - 0.08 + bell * 0.16);
    const phase: RadioArcStep['phase'] = i === 0 ? 'ouverture'
      : i === n - 1 ? 'final'
        : breath ? 'respiration'
          : t < 0.45 ? 'montée' : 'pic';
    return { index: i, energy, complexity, phase };
  });
}

// ------------------------------------------------------------------ cours : maîtrise + répétition espacée

export type LessonInteractionKind = 'vue' | 'essayee' | 'reussie';

export interface LessonInteraction {
  lessonId: string;
  agent: string;
  kind: LessonInteractionKind;
  at: number;
}

export interface AgentMastery {
  agent: string;
  seen: number;
  tried: number;
  succeeded: number;
  /** 0 jamais vu, 1 vu, 2 essayé, 3 réussi plusieurs fois */
  level: 0 | 1 | 2 | 3;
  lastAt: number | null;
  /** prochaine révision conseillée (répétition espacée), null si jamais vu */
  reviewDueAt: number | null;
  reviewDue: boolean;
}

const REVIEW_DELAYS_DAYS = [1, 3, 7, 21];

/**
 * Maîtrise par agent depuis les interactions réelles avec les leçons.
 * Répétition espacée simple : le délai double à chaque réussite
 * (1 → 3 → 7 → 21 jours), jamais de niveau inventé sans interaction.
 */
export function lessonMastery(
  interactions: LessonInteraction[], agents: string[], now = Date.now(),
): { perAgent: AgentMastery[]; nextFocus: string | null; message: string } {
  const perAgent = agents.map((agent) => {
    const mine = interactions.filter((i) => i.agent === agent);
    const seen = mine.filter((i) => i.kind === 'vue').length;
    const tried = mine.filter((i) => i.kind === 'essayee').length;
    const succeeded = mine.filter((i) => i.kind === 'reussie').length;
    const level = (succeeded >= 2 ? 3 : tried + succeeded >= 1 ? 2 : seen >= 1 ? 1 : 0) as AgentMastery['level'];
    const lastAt = mine.length ? Math.max(...mine.map((i) => i.at)) : null;
    const delayDays = REVIEW_DELAYS_DAYS[Math.min(succeeded, REVIEW_DELAYS_DAYS.length - 1)]!;
    const reviewDueAt = lastAt === null ? null : lastAt + delayDays * 86_400_000;
    return {
      agent, seen, tried, succeeded, level, lastAt, reviewDueAt,
      reviewDue: reviewDueAt !== null && reviewDueAt <= now && level < 3,
    };
  });
  const focus = [...perAgent]
    .filter((a) => a.level < 3)
    .sort((a, b) => a.level - b.level || (a.lastAt ?? 0) - (b.lastAt ?? 0))[0];
  const mastered = perAgent.filter((a) => a.level === 3).length;
  return {
    perAgent,
    nextFocus: focus?.agent ?? null,
    message: !interactions.length
      ? 'Aucune leçon ouverte pour l’instant : la maîtrise se construira depuis tes essais réels.'
      : `${mastered}/${agents.length} métier(s) maîtrisé(s)`
        + (focus ? `, prochain focus conseillé : ${focus.agent}.` : ', parcours complet.'),
  };
}

// ------------------------------------------------------------------ signature : presets + dérive

export interface SignaturePreset {
  id: string;
  label: string;
  detail: string;
  profile: SignatureProfile;
}

const preset = (
  id: string, label: string, detail: string,
  dims: Partial<SignatureProfile>,
): SignaturePreset => ({
  id, label, detail,
  profile: { ...NEUTRAL_SIGNATURE, enabled: true, amount: 0.6, ...dims },
});

/** Bibliothèque de départ : points de départ dosables, pas des vérités. */
export const SIGNATURE_PRESETS: SignaturePreset[] = [
  preset('chaud-vinyle', 'Chaud vinyle', 'Graves ronds, aigus doux, espace feutré.', {
    warmth: 0.7, brightness: -0.35, space: 0.25, punch: -0.1, width: 0.1,
  }),
  preset('clair-moderne', 'Clair moderne', 'Présence nette, largeur ouverte, peu de gras.', {
    warmth: -0.2, brightness: 0.65, space: 0.1, punch: 0.35, width: 0.45,
  }),
  preset('sombre-serre', 'Sombre et serré', 'Centré, sec, punchy : la nuit en mono-compatible.', {
    warmth: 0.35, brightness: -0.5, space: -0.55, punch: 0.6, width: -0.4,
  }),
  preset('grand-espace', 'Grand espace', 'Réverbération généreuse, image très large.', {
    warmth: 0.1, brightness: 0.2, space: 0.85, punch: -0.25, width: 0.8,
  }),
  preset('club-sec', 'Club sec', 'Transitoires franches, espace minimal, impact d’abord.', {
    warmth: 0.2, brightness: 0.3, space: -0.7, punch: 0.85, width: 0.15,
  }),
  preset('doux-acoustique', 'Doux acoustique', 'Naturel, proche, dynamique préservée.', {
    warmth: 0.45, brightness: 0.05, space: 0.35, punch: -0.55, width: 0.25,
  }),
];

const DIMS = ['warmth', 'brightness', 'space', 'punch', 'width'] as const;

/** Distance entre deux signatures (0 = identiques, ~1 = opposées). */
export function signatureDistance(a: SignatureProfile, b: SignatureProfile): number {
  const sum = DIMS.reduce((acc, d) => acc + (a[d] - b[d]) ** 2, 0);
  return Math.round(Math.sqrt(sum / DIMS.length) / 2 * 1000) / 1000;
}

/** Mélange dosé de deux signatures (t=0 → a, t=1 → b), verrou jamais hérité. */
export function blendSignatures(a: SignatureProfile, b: SignatureProfile, t: number): SignatureProfile {
  const k = Math.max(0, Math.min(1, t));
  const mix = (x: number, y: number) => Math.round((x + (y - x) * k) * 100) / 100;
  return {
    enabled: true, locked: false,
    amount: mix(a.amount, b.amount),
    warmth: mix(a.warmth, b.warmth), brightness: mix(a.brightness, b.brightness),
    space: mix(a.space, b.space), punch: mix(a.punch, b.punch), width: mix(a.width, b.width),
  };
}

/**
 * Dérive : les signatures dérivées des morceaux gardés s'éloignent-elles
 * du profil verrouillé de Lorenzo ? Signale, ne corrige jamais seul un
 * verrou (sa signature figée reste la référence).
 */
export function signatureDrift(
  reference: SignatureProfile, derivedSamples: SignatureProfile[],
): { samples: number; meanDistance: number; drifting: boolean; message: string } {
  if (!derivedSamples.length) {
    return {
      samples: 0, meanDistance: 0, drifting: false,
      message: 'Pas encore de morceau gardé pour mesurer une dérive de signature.',
    };
  }
  const mean = derivedSamples.reduce((acc, s) => acc + signatureDistance(reference, s), 0)
    / derivedSamples.length;
  const meanDistance = Math.round(mean * 1000) / 1000;
  const drifting = meanDistance > 0.28;
  return {
    samples: derivedSamples.length, meanDistance, drifting,
    message: drifting
      ? `Tes morceaux gardés s’éloignent de ta signature ${reference.locked ? 'verrouillée' : 'actuelle'} (distance moyenne ${meanDistance}) : ton goût bouge, ou le profil est à re-doser — à toi de trancher, rien n’est changé seul.`
      : `Signature cohérente avec tes morceaux gardés (distance moyenne ${meanDistance}).`,
  };
}
