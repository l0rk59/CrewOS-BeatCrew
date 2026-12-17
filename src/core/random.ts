// Seeded random numbers: the same seed gives the same beat, which makes
// agents reproducible and testable.

/**
 * PRNG déterministe mulberry32 brut (graine telle quelle, sans le
 * mélange de Rng) : rendus audio et scènes reproductibles, A/B honnêtes.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rng {
  private s: number;

  constructor(seed: number = Date.now()) {
    this.s = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
    if (this.s === 0) this.s = 0x1234567;
  }

  /** mulberry32 */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  float(lo = 0, hi = 1): number {
    return lo + (hi - lo) * this.next();
  }

  /** integer in [lo, hi] */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    // Un tableau vide est une erreur de l'appelant : mieux vaut le dire
    // fort que de laisser un undefined se propager dans le beat.
    if (items.length === 0) throw new RangeError('Rng.pick : tableau vide');
    return items[Math.min(items.length - 1, Math.floor(this.next() * items.length))];
  }

  /** items with weights: [[value, weight], ...] */
  weighted<T>(items: ReadonlyArray<readonly [T, number]>): T {
    if (items.length === 0) throw new RangeError('Rng.weighted : tableau vide');
    // Poids négatifs, NaN ou infinis comptent pour zéro.
    const weight = (w: number) => (Number.isFinite(w) && w > 0 ? w : 0);
    let total = 0;
    for (const [, w] of items) total += weight(w);
    // Tous les poids à zéro : aucun choix n'est privilégié, on tire à
    // égalité plutôt que de toujours rendre le premier (ou de planter une
    // génération pour un réglage dégénéré).
    if (total <= 0) return this.pick(items)[0];
    let r = this.next() * total;
    for (const [v, w] of items) {
      r -= weight(w);
      if (r < 0) return v;
    }
    // r peut valoir total à l'arrondi près : le dernier poids positif gagne
    for (let i = items.length - 1; i >= 0; i--) if (weight(items[i][1]) > 0) return items[i][0];
    return items[items.length - 1][0];
  }

  shuffle<T>(items: T[]): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** gaussian-ish noise (sum of uniforms), mean 0, about unit variance */
  gauss(): number {
    return (this.next() + this.next() + this.next() + this.next() - 2) * 1.732;
  }

  /** a new independent generator derived from this one */
  fork(): Rng {
    return new Rng(Math.floor(this.next() * 2 ** 31));
  }
}

export function uid(prefix = 'id'): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const raw = c?.randomUUID ? c.randomUUID().replace(/-/g, '').slice(0, 10) : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${raw}`;
}
