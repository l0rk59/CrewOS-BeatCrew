// Routage mix pur : validation des sorties/envois, détection de cycles.
// Le graphe audio (engine/graph.ts) ne branche que ce qui est valide ici ;
// un cycle ou une cible absente retombe sur le master, jamais de silence.
import type { MixBus, Project, Track } from './types';

export interface RoutingIssue { id: string; message: string }

/** Chaîne de sortie d'une piste/bus jusqu'au master, ou null si cycle. */
export function outputChain(project: Project, fromId: string): string[] | null {
  const buses = new Map((project.buses ?? []).map((b) => [b.id, b]));
  const track = project.tracks.find((t) => t.id === fromId);
  let current: Track | MixBus | undefined = track ?? buses.get(fromId);
  if (!current) return null;
  const chain: string[] = [];
  const seen = new Set<string>([fromId]);
  while (current) {
    const out = current.routing?.outputId;
    if (!out || out === 'master') return [...chain, 'master'];
    if (seen.has(out)) return null;
    seen.add(out);
    chain.push(out);
    current = buses.get(out);
    if (!current) return [...chain, 'master']; // cible absente : master
  }
  return [...chain, 'master'];
}

export function wouldCycle(project: Project, fromId: string, outputId: string): boolean {
  if (outputId === 'master') return false;
  if (outputId === fromId) return true;
  const buses = new Map((project.buses ?? []).map((b) => [b.id, b]));
  let current = buses.get(outputId);
  const seen = new Set<string>();
  while (current) {
    if (current.id === fromId) return true;
    if (seen.has(current.id)) return true;
    seen.add(current.id);
    const out = current.routing?.outputId;
    if (!out || out === 'master') return false;
    current = buses.get(out);
  }
  return false;
}

export function validateRouting(project: Project): RoutingIssue[] {
  const issues: RoutingIssue[] = [];
  const busIds = new Set((project.buses ?? []).map((b) => b.id));
  const all: Array<Track | MixBus> = [...project.tracks, ...(project.buses ?? [])];
  for (const item of all) {
    const out = item.routing?.outputId;
    if (out && out !== 'master' && !busIds.has(out)) {
      issues.push({ id: item.id, message: `${item.name} : sortie « ${out} » absente, repli master.` });
    }
    if (out && wouldCycle(project, item.id, out)) {
      issues.push({ id: item.id, message: `${item.name} : cycle de routage, repli master.` });
    }
    for (const send of item.routing?.sends ?? []) {
      if (!busIds.has(send.busId)) {
        issues.push({ id: item.id, message: `${item.name} : envoi vers un bus absent, ignoré.` });
      }
      if (send.busId === item.id) {
        issues.push({ id: item.id, message: `${item.name} : envoi vers soi-même ignoré (larsen).` });
      }
    }
    const sc = item.routing?.sidechainSourceId;
    if (sc && sc === item.id) {
      issues.push({ id: item.id, message: `${item.name} : sidechain sur soi-même ignoré.` });
    }
  }
  return issues;
}

/** Bus par défaut proposés par les agents (zéro config, tout touchable). */
export function defaultBuses(): MixBus[] {
  const base = {
    volume: 0, pan: 0, mute: false, solo: false, reverb: 0, delay: 0,
    eqLow: 0, eqMid: 0, eqHigh: 0, lowCut: 20, highCut: 20000,
    drive: 0, comp: 0.2, sidechain: 0, chorus: 0,
  };
  return [
    { id: 'bus-drums', name: 'Batterie (groupe)', kind: 'group', color: '#ff5d73', mixer: { ...base } },
    { id: 'bus-music', name: 'Musique (groupe)', kind: 'group', color: '#8c9eff', mixer: { ...base } },
    { id: 'bus-voice', name: 'Voix (groupe)', kind: 'group', color: '#f9a8d4', mixer: { ...base, comp: 0.35 } },
    { id: 'aux-echo', name: 'Écho (aux)', kind: 'aux', color: '#64ffda', mixer: { ...base, reverb: 0.25 } },
  ];
}

/** Assignation auto d'une piste à son groupe selon le rôle. */
export function autoGroupForRole(role: Track['role']): string {
  if (['kick', 'snare', 'clap', 'hat', 'openhat', 'perc', 'cymbal'].includes(role)) return 'bus-drums';
  if (role === 'voice' || role === 'audio') return 'bus-voice';
  return 'bus-music';
}
