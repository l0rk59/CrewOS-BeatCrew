// Cache borné à éviction « moins récemment utilisé » (LRU), pour les caches
// audio qui grossissaient sans limite pendant une session (audit P4) :
// courbes de saturation, buffers de samples, échantillons SoundFont décodés…
// La borne peut porter sur le nombre d'entrées, sur un poids total (des
// octets, en général), ou sur les deux. Une entrée unique plus lourde que la
// borne est conservée seule : mieux vaut un gros sample jouable qu'un cache
// qui le rejette et le redécode à chaque note.

export interface LruOptions<V> {
  /** nombre maximal d'entrées conservées (>= 1) */
  maxEntries: number;
  /** poids total maximal, dans l'unité de `weightOf` (défaut : pas de borne) */
  maxWeight?: number;
  /** poids d'une valeur (défaut : 1 par entrée) */
  weightOf?: (value: V) => number;
}

export class LruCache<K, V> {
  // l'ordre d'insertion de la Map est l'ordre d'utilisation : la première
  // clé est la moins récemment utilisée, la dernière la plus récente
  private entries = new Map<K, { value: V; weight: number }>();
  private totalWeight = 0;
  private readonly maxEntries: number;
  private readonly maxWeight: number;
  private readonly weightOf: (value: V) => number;

  constructor(options: LruOptions<V>) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries));
    this.maxWeight = options.maxWeight ?? Infinity;
    this.weightOf = options.weightOf ?? (() => 1);
  }

  get size(): number {
    return this.entries.size;
  }

  /** poids total actuel, dans l'unité de `weightOf` */
  get weight(): number {
    return this.totalWeight;
  }

  /** Lit une entrée et la marque comme récemment utilisée. */
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  /** Présence sans toucher à l'ordre d'utilisation. */
  has(key: K): boolean {
    return this.entries.has(key);
  }

  /**
   * Insère ou remplace une entrée (elle devient la plus récente), puis
   * évince les moins récemment utilisées jusqu'à repasser sous les bornes.
   * L'entrée qui vient d'être posée n'est jamais évincée par son propre
   * ajout, même si elle dépasse à elle seule la borne de poids.
   */
  set(key: K, value: V): void {
    const previous = this.entries.get(key);
    if (previous) {
      this.totalWeight -= previous.weight;
      this.entries.delete(key);
    }
    const rawWeight = this.weightOf(value);
    const weight = Number.isFinite(rawWeight) ? Math.max(0, rawWeight) : 0;
    this.entries.set(key, { value, weight });
    this.totalWeight += weight;
    while (this.entries.size > 1 && (this.entries.size > this.maxEntries || this.totalWeight > this.maxWeight)) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined || oldest === key) break;
      const evicted = this.entries.get(oldest)!;
      this.entries.delete(oldest);
      this.totalWeight -= evicted.weight;
    }
  }

  delete(key: K): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.totalWeight -= entry.weight;
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.totalWeight = 0;
  }

  /** Clés de la moins récemment utilisée à la plus récente. */
  keys(): K[] {
    return [...this.entries.keys()];
  }
}
