/**
 * Garde anti-boucle des sorties texte libre du petit modèle local
 * (bug terrain 2026-12-17 : réponse Qwen dégénérée répétée affichée
 * telle quelle). Deux signaux : 4-gramme de mots répété ≥ 3 fois
 * (une phrase répétée ≥ 3 fois contient forcément un tel 4-gramme),
 * et vocabulaire effondré (ratio de mots uniques < 0,38 sur
 * ≥ 40 mots). En dessous de 16 mots, rien à juger.
 *
 * Copie feuille volontaire de la garde de integration/crew-chat.ts :
 * partager un seul module tire le graphe du chunk App dans les
 * listes de preload des tâches Qwen (budget bundle explosé,
 * mesuré). Les deux copies sont verrouillées par les tests.
 */
export function isDegenerateText(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length < 16) return false;
  const seen: Record<string, number> = {};
  const looped = words.slice(0, -3)
    .some((_, i) => {
      const gram = words.slice(i, i + 4).join();
      return (seen[gram] = (seen[gram] ?? 0) + 1) >= 3;
    });
  return looped || (words.length >= 40 && new Set(words).size / words.length < 0.38);
}
