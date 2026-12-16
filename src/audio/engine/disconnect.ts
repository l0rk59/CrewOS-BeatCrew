// Déconnexion des nœuds audio en fin de vie (audit R1). Module séparé pour
// que voices.ts et graph.ts (la source vinyle) partagent le helper sans
// cycle d'import : voices importe déjà graph.

/** Anything that can be unplugged from the graph (structural, so tests can fake it). */
export interface DisconnectableNode {
  disconnect(): void;
}

/** A scheduled source whose end can be observed. */
export interface EndableSource extends DisconnectableNode {
  onended: ((ev: Event) => void) | null;
}

/** Unplugs every node (duplicates and already-unplugged nodes are harmless). */
export function disconnectNodes(nodes: readonly DisconnectableNode[]): void {
  for (const n of new Set(nodes)) {
    try {
      n.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}

/**
 * Unplugs a voice's whole node chain once its last source has ended.
 * Without this, every note leaves its nodes connected to the strip for the
 * rest of the session and the graph grows without bound. The disconnect
 * happens after the source's scheduled stop, which every play* places past
 * the envelope release, so reverb/delay tails downstream are untouched.
 * Works the same on an OfflineAudioContext, where onended fires mid-render.
 */
export function disconnectWhenEnded(sources: readonly EndableSource[], nodes: readonly DisconnectableNode[]): void {
  const unique = [...new Set(sources)];
  if (unique.length === 0) {
    disconnectNodes(nodes);
    return;
  }
  let remaining = unique.length;
  for (const src of unique) {
    const previous = src.onended;
    let fired = false;
    src.onended = (ev: Event) => {
      if (fired) return;
      fired = true;
      previous?.call(src, ev);
      remaining -= 1;
      if (remaining <= 0) disconnectNodes(nodes);
    };
  }
}
