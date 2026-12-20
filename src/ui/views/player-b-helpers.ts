// Helpers purs du lecteur B (lot uxcap, captures Xiaomi 2026-12-18) :
// étiquettes de sections jamais cassées en plein mot (« Intr o ») et
// pochette jamais noire vide. Testés dans tests/uxcap-lecteur.test.ts.

/**
 * Étiquette courte affichée dans un segment de section sur écran
 * étroit (le nom complet s'affiche dès que le lecteur est large, via
 * container query, et reste toujours dans l'aria-label et le title).
 * Abréviations façon DAW : « Refr. », « Cplt 1 » — jamais un mot cassé
 * en plein milieu comme « Intr o » sur la capture Xiaomi.
 */
const SHORT_WORD: Record<string, string> = {
  introduction: 'Intro',
  refrain: 'Refr.',
  couplet: 'Cplt',
  montée: 'Mont.',
  boucle: 'Boucle',
};

export function shortSectionLabel(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean) return 'Section';
  const words = clean.split(' ');
  let base = SHORT_WORD[words[0].toLowerCase()] ?? words[0];
  if (base.length > 8) base = `${base.slice(0, 7)}…`;
  const rest = words.slice(1);
  const num = rest.find((w) => /^\d+$/.test(w));
  const star = rest.some((w) => w.toLowerCase() === 'final') ? ' ★' : '';
  return `${base}${num ? ` ${num}` : ''}${star}`;
}

export interface CoverBar { id: string; h: number; color: string }

/** Palette de repli pochette : vive, jamais noire. */
export const COVER_PALETTE = ['#8b6cff', '#2dd4bf', '#ff5d73', '#ffb347', '#7bdff2', '#64ffda'];

const HEX = /^#[0-9a-fA-F]{6}$/;
/** Une couleur de piste quasi noire rendrait la pochette vide : repli palette. */
function usableColor(color: string | undefined, i: number): string {
  if (!color || !HEX.test(color)) return COVER_PALETTE[i % COVER_PALETTE.length];
  const [r, g, b] = [1, 3, 5].map((p) => parseInt(color.slice(p, p + 2), 16));
  return r + g + b < 90 ? COVER_PALETTE[i % COVER_PALETTE.length] : color;
}

interface CoverSection { id: string; muted: string[] }
interface CoverTrack { id: string; color?: string }

/**
 * Colonnes de la pochette générée. Avec des sections : une colonne par
 * section, hauteur = densité de pistes jouées, couleur = piste jouée.
 * Sans section (morceau pas encore créé) : repli élégant déterministe
 * dérivé du nom du projet et des couleurs de pistes — jamais un bloc
 * noir vide au-dessus du lecteur.
 */
export function coverBars(
  name: string,
  sections: CoverSection[],
  tracks: CoverTrack[],
): CoverBar[] {
  if (sections.length) {
    return sections.map((s, i) => {
      const played = tracks.filter((t) => !s.muted.includes(t.id));
      return {
        id: s.id,
        h: 25 + Math.round((played.length / Math.max(1, tracks.length)) * 75),
        color: usableColor(played[i % Math.max(1, played.length)]?.color, i),
      };
    });
  }
  let seed = 0;
  for (const ch of name || 'CrewOS') seed = (seed * 31 + ch.codePointAt(0)!) >>> 0;
  return Array.from({ length: 12 }, (_, i) => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return {
      id: `repli-${i}`,
      h: 30 + (seed % 66),
      color: usableColor(tracks[i % Math.max(1, tracks.length)]?.color, i),
    };
  });
}

/**
 * Texte du lecteur vide selon l'état de la crew (audit inf17) :
 * pendant la création, la bannière dit déjà le détail — le lecteur
 * dit la conséquence et ne propose pas de lancer une crew déjà au
 * travail. Au repos, le geste de création revient, sans affirmer
 * qu'elle crée à l'ouverture (faux crew en pause ou en erreur).
 */
export function emptyPlayerLine(crewBusy: boolean): string {
  return crewBusy
    ? 'Rien à écouter pour le moment : le morceau apparaîtra ici dès que la crew l’aura terminé — rien à lancer de ton côté.'
    : 'Rien à écouter pour le moment : lance la crew, elle compose un morceau complet toute seule — libre par défaut, aucun style à choisir.';
}
