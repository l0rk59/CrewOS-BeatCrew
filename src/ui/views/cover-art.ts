// Pochette générée du lecteur (lot pcfix, captures PC 2026-12-18) :
// les barres colorées seules lisaient comme un placeholder, et le
// fond noir vide en Créer comme un bug. Artwork déterministe dérivé
// du titre : fond plein coloré (jamais noir, aucun dégradé — design
// system), initiales du morceau, barres de sections en bas.

import { hash32 } from '../../core/util';

/** Fonds pleins profonds, texte blanc lisible dessus (>= 4,5:1). */
const BACKGROUNDS = ['#2a1e63', '#123a3f', '#4a1030', '#173a1e', '#3d2405', '#102a4a', '#3a1450', '#4a1e10'];

export interface CoverArt { initials: string; background: string }

export function coverArt(name: string): CoverArt {
  const clean = name.trim().replace(/\s+/g, ' ');
  const STOP = new Set(['des', 'de', 'la', 'le', 'les', 'du', 'au', 'aux', 'et', 'the', 'of', 'a']);
  const all = clean.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w));
  const words = all.filter((w) => !STOP.has(w.toLowerCase()));
  const picked = words.length ? words : all;
  const initials = picked.length
    ? picked.slice(0, 2).map((w) => [...w].find((c) => /[\p{L}\p{N}]/u.test(c))!.toUpperCase()).join('')
    : '♪';
  return {
    initials: picked.length === 1 ? initials : initials.slice(0, 2),
    background: BACKGROUNDS[hash32(clean.toLowerCase() || 'beatcrew') % BACKGROUNDS.length],
  };
}
