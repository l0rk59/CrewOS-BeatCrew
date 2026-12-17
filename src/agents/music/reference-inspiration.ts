// Inspiration structure/énergie d'un morceau de référence donné par Lorenzo.
//
// L'oreille (audio/dsp/listen) mesure déjà sections + énergie par mesure,
// mais la génération ne prenait que tempo/tonalité/swing/couleur du mix :
// la forme du morceau généré restait celle du genre, quelle que soit la
// référence. Ici on traduit les mesures en courbes bornées et rééchantillonnées
// en positions relatives (0..1) : on s'inspire de la respiration (intro calme,
// montée, pic, creux), on ne copie ni les longueurs exactes, ni les accords,
// ni la batterie, ni aucune note. Fonctions pures, profil hostile borné.

import type { ProductionProfile } from '../../core/types';

export interface ReferenceSectionInspiration {
  /** position relative du début dans le morceau, 0..1 */
  at: number;
  /** part relative de la durée totale, 0..1 */
  share: number;
  /** énergie moyenne de la section, normalisée 0..1 (1 = mesure la plus forte) */
  energy01: number;
}

export interface ReferenceInspiration {
  /** assez de mesures fiables pour influencer la forme */
  usable: boolean;
  sections: ReferenceSectionInspiration[];
  /** courbe d'énergie rééchantillonnée en 16 points relatifs, 0..1 */
  energyCurve: number[];
  /** écart calme→fort mesuré (dB, percentiles 10/90 des mesures) */
  dynamicRangeDb: number;
  /** énergie moyenne normalisée */
  meanEnergy01: number;
  /** position relative du pic d'énergie, 0..1 */
  peakAt: number;
  /** rythme harmonique mesuré (accords/mesure), borné, ou null si grille faible */
  harmonicRhythm: number | null;
  /** densité batterie mesurée (coups/mesure), bornée */
  densityPerBar: number;
  /** résumé FR honnête pour l'UI et le journal des agents */
  summary: string;
}

const finite = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1)]!;
}

/** Énergie (dB relatifs) -> 0..1 : -18 dB sous le pic ≈ 0, pic ≈ 1. */
const energy01 = (db: number): number => clamp(1 + clamp(db, -60, 6) / 18, 0, 1);

export function referenceInspiration(profile: ProductionProfile): ReferenceInspiration {
  const rawEnergy = Array.isArray(profile?.energy) ? profile.energy.slice(0, 1024) : [];
  const energy = rawEnergy.map((v) => clamp(finite(v, -60), -60, 6));
  const bars = energy.length;
  const gridFit = clamp(finite(profile?.gridFit, 0), 0, 1);
  const usable = bars >= 16 && gridFit >= 0.35;

  const sorted = [...energy].sort((a, b) => a - b);
  const dynamicRangeDb = bars ? Math.round((percentile(sorted, 0.9) - percentile(sorted, 0.1)) * 10) / 10 : 0;
  const meanEnergy01 = bars ? energy.reduce((a, v) => a + energy01(v), 0) / bars : 0;
  let peakBar = 0;
  energy.forEach((v, i) => { if (v > (energy[peakBar] ?? -Infinity)) peakBar = i; });
  const peakAt = bars > 1 ? peakBar / (bars - 1) : 0;

  // Courbe 16 points : moyenne par seizième relatif (jamais les mesures brutes).
  const energyCurve = Array.from({ length: 16 }, (_, k) => {
    if (!bars) return 0;
    const a = Math.floor((k * bars) / 16);
    const b = Math.max(a + 1, Math.floor(((k + 1) * bars) / 16));
    const slice = energy.slice(a, Math.min(b, bars));
    return Math.round((slice.reduce((s, v) => s + energy01(v), 0) / slice.length) * 1000) / 1000;
  });

  // Sections mesurées -> parts relatives bornées. Sans sections fiables,
  // on retombe sur les quarts d'énergie (toujours une inspiration, pas une copie).
  const starts = (Array.isArray(profile?.sections) ? profile.sections : [])
    .map((v) => Math.round(finite(v, -1)))
    .filter((v) => v >= 0 && v < bars)
    .sort((a, b) => a - b)
    .filter((v, i, arr) => i === 0 || v > arr[i - 1]!);
  const bounds = starts.length >= 2 && starts[0] === 0 ? [...starts, bars] : null;
  const sections: ReferenceSectionInspiration[] = bounds
    ? bounds.slice(0, -1).map((start, i) => {
        const end = bounds[i + 1]!;
        const slice = energy.slice(start, end);
        return {
          at: bars ? start / bars : 0,
          share: bars ? (end - start) / bars : 0,
          energy01: slice.length ? slice.reduce((s, v) => s + energy01(v), 0) / slice.length : 0,
        };
      }).filter((s) => s.share >= 0.02)
    : [0, 1, 2, 3].map((k) => ({
        at: k / 4,
        share: 0.25,
        energy01: energyCurve.slice(k * 4, k * 4 + 4).reduce((a, v) => a + v, 0) / 4,
      }));

  const hr = finite(profile?.harmonicRhythm, 0);
  const harmonicRhythm = usable && hr > 0.05 ? clamp(Math.round(hr * 2) / 2, 0.5, 2) : null;
  const d = profile?.density;
  const densityPerBar = clamp(
    finite(d?.kick, 0) + finite(d?.snare, 0) + finite(d?.hat, 0), 0, 64);

  const summary = usable
    ? `structure ${sections.length} sections mesurées, énergie ${Math.round(meanEnergy01 * 100)} % en moyenne, `
      + `écart calme→fort ${dynamicRangeDb} dB, pic vers ${Math.round(peakAt * 100)} % du morceau`
    : 'structure/énergie peu fiables (grille faible ou morceau court) : forme du genre conservée';

  return {
    usable, sections, energyCurve, dynamicRangeDb,
    meanEnergy01: Math.round(meanEnergy01 * 1000) / 1000,
    peakAt: Math.round(peakAt * 1000) / 1000,
    harmonicRhythm,
    densityPerBar: Math.round(densityPerBar * 10) / 10,
    summary,
  };
}

/** Énergie inspirée à une position relative 0..1 (interpolation de la courbe). */
export function inspirationEnergyAt(insp: ReferenceInspiration, at: number): number {
  const curve = insp.energyCurve;
  if (!curve.length) return 0.5;
  const pos = clamp(finite(at, 0), 0, 1) * (curve.length - 1);
  const i = Math.floor(pos);
  const frac = pos - i;
  const a = curve[i]!;
  const b = curve[Math.min(curve.length - 1, i + 1)]!;
  return a + (b - a) * frac;
}
