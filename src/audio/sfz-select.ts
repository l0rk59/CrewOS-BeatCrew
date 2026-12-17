// Sélection de zones SFZ : round-robin séquentiel, lorand/hirand seedé
// déterministe (rendu = export), couches de vélocité via zonesFor,
// articulation keyswitch par défaut. Jamais toutes les variantes RR
// ensemble (ce serait un chorus, pas un humain). Module séparé du
// parseur (sfz.ts, chunk paresseux) : le scheduler l'importe sans
// embarquer le parseur.

import type { SfPreset, SfZone } from './soundfont';
import { zonesFor } from './soundfont';

/** Hash déterministe 0..1 (FNV-1a) : même graine = même tirage, rendu = export. */
export function sfzRand01(seedKey: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedKey.length; i++) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // finaliseur murmur3 : sans lui, des graines qui ne diffèrent que par
  // le pas (« track|12 », « track|13 ») tombent toutes du même côté
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export class SfzSelector {
  private counters = new Map<string, number>();

  reset(): void {
    this.counters.clear();
  }

  /**
   * Zones qui sonnent pour cette note. `seedKey` doit identifier
   * l'événement de façon stable entre rendu et export (piste + pas) :
   * le tirage lorand/hirand est alors identique à chaque rendu.
   * Le round-robin avance à chaque appel, dans l'ordre des événements.
   */
  select(preset: SfPreset, pitch: number, vel127: number, seedKey: string): SfZone[] {
    let candidates = zonesFor(preset, pitch, vel127);
    if (!candidates.length) return candidates;
    // lorand/hirand : un seul tirage par événement, comme Aria/Sforzando
    if (candidates.some((z) => (z.loRand ?? 0) > 0 || (z.hiRand ?? 1) < 1)) {
      const r = sfzRand01(`${preset.path ?? preset.name}|${Math.round(pitch)}|${seedKey}`);
      const kept = candidates.filter((z) => r >= (z.loRand ?? 0) && r < (z.hiRand ?? 1) || ((z.hiRand ?? 1) >= 1 && r >= (z.loRand ?? 0)));
      // un tirage ne doit jamais produire un silence si des zones existent
      if (kept.length) candidates = kept;
    }
    // round-robin séquentiel par groupe (même touche/vélocité/longueur)
    const rrGroups = new Map<string, SfZone[]>();
    const plain: SfZone[] = [];
    for (const z of candidates) {
      if ((z.seqLength ?? 1) > 1) {
        const key = `${preset.path ?? preset.name}|${z.lo}-${z.hi}|${z.velLo}-${z.velHi}|${z.seqLength}`;
        const list = rrGroups.get(key) ?? [];
        list.push(z);
        rrGroups.set(key, list);
      } else plain.push(z);
    }
    const out = [...plain];
    for (const [key, list] of rrGroups) {
      const positions = [...new Set(list.map((z) => z.seqPosition ?? 1))].sort((a, b) => a - b);
      const counter = this.counters.get(key) ?? 0;
      this.counters.set(key, counter + 1);
      const wanted = positions[counter % positions.length];
      out.push(...list.filter((z) => (z.seqPosition ?? 1) === wanted));
    }
    return out;
  }
}

