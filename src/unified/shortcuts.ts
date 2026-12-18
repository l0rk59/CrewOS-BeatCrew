/**
 * Propriété des raccourcis dans l'app fusionnée (3 coquilles montées
 * tour à tour sous la coquille unifiée) :
 *
 * - Coquille unifiée : Ctrl+K (recherche), Alt+I (capture idée
 *   express), Alt+1…9/0 (10 destinations), Échap (ferme recherche/aide/
 *   capture quand ils sont ouverts et focalisés).
 * - BeatCrew embarqué : Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y (historique
 *   projet), Espace (lecture). PAS Alt+1…5 : en fusionné, Alt+chiffre
 *   appartient à la navigation unifiée (sinon les deux coquilles
 *   naviguent en même temps).
 * - CrewOS embarqué : Ctrl+Z (undo workspace). PAS Ctrl+K ni Alt+1…3
 *   (idem, propriété unifiée).
 *
 * Les chiffres sont lus via `event.code` (Digit1…) et non `event.key` :
 * sur AZERTY, Alt+1 produit « & » dans key, le raccourci était donc
 * mort pour un clavier français.
 */

/** Cible de saisie : les raccourcis globaux ne doivent pas voler la frappe. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true;
}

/**
 * Alt+chiffre → index de destination (0-based). Digit1…Digit9 → 0…8,
 * Digit0 → 9 (10e destination, Réglages). Null si pas un chiffre.
 */
export function altDestinationIndex(code: string): number | null {
  const m = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (!m) return null;
  const d = Number(m[1]);
  return d === 0 ? 9 : d - 1;
}

/** Pliage accents/casse pour la recherche FR : « idée » = « idee », « œuvre » = « oeuvre ». */
export function foldSearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export interface QuickIdea {
  title: string;
  bpm?: number;
  mood: string;
}

/**
 * Capture express en une ligne : « Boucle nocturne 92bpm #sombre » →
 * titre « Boucle nocturne », 92 BPM, mood « sombre ». Les jetons
 * reconnus sont retirés du titre ; tout le reste est conservé tel quel.
 * Retourne null si aucun titre ne subsiste (rien à enregistrer).
 */
export function parseQuickIdea(raw: string): QuickIdea | null {
  let bpm: number | undefined;
  const moods: string[] = [];
  const title = raw
    .replace(/\b(\d{2,3})\s*bpm\b/gi, (m, n: string) => {
      const v = Number(n);
      // Hors bornes ou second BPM : le jeton reste visible dans le
      // titre au lieu d'être avalé/écrasé en silence (lot fiab3).
      if (bpm !== undefined || v < 30 || v > 300) return m;
      bpm = v;
      return ' ';
    })
    .replace(/#([\p{L}\p{N}-]+)/gu, (_m, tag: string) => {
      moods.push(tag);
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) return null;
  return { title, bpm, mood: moods.join(', ') };
}
