// Garde-fou livraison (parité app, audit vécu 2026-12-18) : le
// chemin app livrait des pistes mortes ou doublons sans blocage —
// arp « Doublure » 0 événement au fader le plus fort (reggaeton
// variante 1), deux basses aux notes identiques empilées blueprint
// + genre (dnb variante 4, 106 événements chacune), doublure
// balafon 3 événements au fader le plus fort. Avant le mix mesuré
// (qui nivelle au pic et donnait -1,6 dB à une piste muette), on
// retire : piste sans aucun événement dans les patterns joués,
// doublon exact de notes à rôle égal (ou famille basse), doublure
// mélodique quasi muette (arp/counter ≤ 3 événements sur tout le
// morceau). Pistes audio/gelées jamais touchées ; notes des
// patterns non joués ignorées (c'est ce qu'on entend qui compte).
// Appliqué par le producteur sur les productions fraîches, jamais
// sur un remix manuel de Lorenzo.

import type { Project, Track } from '../../core/types';

export interface PrunedTrack {
  role: string;
  name: string;
  reason: 'morte' | 'doublon' | 'quasi-muette';
  events: number;
}

const BASS_FAMILY = new Set(['bass', 'sub', '808']);
const NEAR_DEAD_ROLES = new Set(['arp', 'counter']);
export const NEAR_DEAD_MAX_EVENTS = 3;

function noteSignature(p: Project, trackId: string, used: Set<string>): string {
  const parts: string[] = [];
  for (const pt of p.patterns) {
    if (!used.has(pt.id) && p.patterns.length > 1) continue;
    for (const n of pt.notes[trackId] ?? []) {
      parts.push(`${pt.id}:${n.step}:${n.pitch}:${Math.round(n.len * 4)}`);
    }
  }
  return parts.sort().join('|');
}

export function pruneDeadAndDuplicateTracks(
  p: Project,
): { project: Project; removed: PrunedTrack[] } {
  const used = new Set(p.sections.map((s) => s.patternId));
  const patterns = p.patterns.filter((pt) => used.has(pt.id) || p.patterns.length === 1);
  const eventsOf = (t: Track) =>
    patterns.reduce((a, pt) => a + (pt.notes[t.id]?.length ?? 0), 0);
  const removed: PrunedTrack[] = [];
  const seen = new Map<string, Track>();
  const kept: Track[] = [];
  for (const t of p.tracks) {
    if (t.kind === 'audio' || t.frozen) { kept.push(t); continue; }
    const events = eventsOf(t);
    if (events === 0) {
      removed.push({ role: t.role, name: t.name, reason: 'morte', events });
      continue;
    }
    if (NEAR_DEAD_ROLES.has(t.role) && events <= NEAR_DEAD_MAX_EVENTS) {
      removed.push({ role: t.role, name: t.name, reason: 'quasi-muette', events });
      continue;
    }
    const family = BASS_FAMILY.has(t.role) ? 'bass-family' : t.role;
    const key = `${family}|${noteSignature(p, t.id, used)}`;
    if (seen.has(key)) {
      removed.push({ role: t.role, name: t.name, reason: 'doublon', events });
      continue;
    }
    seen.set(key, t);
    kept.push(t);
  }
  if (!removed.length) return { project: p, removed };
  const keptIds = new Set(kept.map((t) => t.id));
  return {
    project: {
      ...p,
      tracks: kept,
      patterns: p.patterns.map((pt) => ({
        ...pt,
        notes: Object.fromEntries(
          Object.entries(pt.notes).filter(([id]) => keptIds.has(id)),
        ),
      })),
    },
    removed,
  };
}
