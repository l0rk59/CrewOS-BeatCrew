// Logique d'accessibilité extractible et testable (audit X1), découpée
// en feuilles mono-vue (lot G marge bundle) : chaque vue charge sa
// logique dans son propre chunk, aucun micro-chunk partagé. Aucune
// dépendance au DOM. Barrel : ./a11y (tests).


/** Luminance relative WCAG 2.x d'une couleur `#rrggbb` (0 = noir, 1 = blanc). */
export function relativeLuminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** Ratio de contraste WCAG entre deux couleurs `#rrggbb` (1 à 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

