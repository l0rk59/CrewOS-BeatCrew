// Index du corpus Groove MIDI + import indexé sous quarantaine
// (vague 2, lot D, point 8).
//
// Ce qui est embarqué : des statistiques générales entraînées hors
// ligne (src/agents/trained/grooves.json) depuis le Groove MIDI
// Dataset (Magenta, Google LLC, CC BY 4.0) — probabilités de
// placement, micro-timing, dynamiques, vocabulaire de grooves/fills.
// Aucun audio, aucune œuvre copiable, attribution conservée.
//
// Ce module rend l'index explicite et testable (familles, mesures,
// minutes, rôles, provenance, verdict de quarantaine de l'item
// embarqué) et fournit la seule voie d'import d'un .mid de groove
// supplémentaire : quarantaine d'abord (licence vérifiée utilisable,
// provenance, attribution, accès officiel), extraction de
// caractéristiques générales ensuite. YouTube : aucun téléchargement,
// aucun entraînement sur audio protégé ; une vidéo CC BY vérifiée au
// cas par cas par voie officielle peut passer la quarantaine, sinon
// refus dit — jamais de contournement des conditions de la plateforme.

import { grooveData, grooveFamily, type GrooveFamily } from '../agents/music/groove';
import { parseMidi } from '../audio/midi-import';
import {
  FREE_CORPUS_SOURCES, grooveFeatures, quarantineVerdict,
  type CorpusItem, type GrooveFeatures,
} from './free-corpus';

export interface GrooveFamilyIndex {
  family: GrooveFamily;
  bars: number;
  minutes: number;
  bpm: [number, number];
  swing: number;
  pocket: number;
  patterns: number;
  fills: number;
  roles: string[];
  /** positions les plus jouées par rôle (prior p décroissant, top 4) */
  topPositions: Record<string, Array<{ pos: number; p: number }>>;
}

export interface GrooveCorpusIndex {
  source: string;
  url: string;
  credit: string;
  licence: string;
  attribution: string;
  quarantine: { accepted: boolean; reason: string };
  totals: { families: number; bars: number; minutes: number; patterns: number; fills: number };
  families: GrooveFamilyIndex[];
  note: string;
}

/** L'item embarqué, tel qu'il passerait la quarantaine aujourd'hui. */
export function embeddedGrooveItem(): CorpusItem {
  const src = FREE_CORPUS_SOURCES.find((s) => s.id === 'groove-midi')!;
  return {
    sourceId: src.id,
    title: src.name,
    licence: 'CC-BY-4.0',
    attribution: src.attribution,
    provenanceUrl: 'https://magenta.tensorflow.org/datasets/groove',
    licenceVerified: true,
    officialAccess: true,
  };
}

/** Index explicite du corpus embarqué (aucun chiffre inventé). */
export function grooveCorpusIndex(): GrooveCorpusIndex {
  const data = grooveData();
  const families = (Object.keys(data.families) as GrooveFamily[]).map((family) => {
    const fam = grooveFamily(family);
    const topPositions: GrooveFamilyIndex['topPositions'] = {};
    for (const [role, m] of Object.entries(fam.roles)) {
      topPositions[role] = m.p
        .map((p, pos) => ({ pos, p: Math.round(p * 1000) / 1000 }))
        .sort((a, b) => b.p - a.p)
        .slice(0, 4);
    }
    return {
      family,
      bars: fam.bars,
      minutes: fam.minutes,
      bpm: fam.bpm,
      swing: fam.swing,
      pocket: fam.pocket,
      patterns: fam.patterns.length,
      fills: fam.fills.length,
      roles: Object.keys(fam.roles),
      topPositions,
    };
  });
  const verdict = quarantineVerdict(embeddedGrooveItem());
  return {
    source: data.source,
    url: data.url,
    credit: data.credit,
    licence: 'CC-BY-4.0',
    attribution: embeddedGrooveItem().attribution,
    quarantine: verdict,
    totals: {
      families: families.length,
      bars: families.reduce((n, f) => n + f.bars, 0),
      minutes: Math.round(families.reduce((n, f) => n + f.minutes, 0) * 10) / 10,
      patterns: families.reduce((n, f) => n + f.patterns, 0),
      fills: families.reduce((n, f) => n + f.fills, 0),
    },
    families,
    note: 'Statistiques générales seulement (placement, micro-timing, dynamiques) : aucun enregistrement, aucun groove copié tel quel dans un morceau. Attribution CC BY à conserver dans les crédits.',
  };
}

export interface IndexedGrooveMidi {
  accepted: boolean;
  reason: string;
  /** présent seulement si la quarantaine a accepté */
  entry?: {
    title: string;
    licence: string;
    attribution: string;
    provenanceUrl: string;
    bpm: number | null;
    bars: number;
    notes: number;
    features: GrooveFeatures;
  };
}

/**
 * Import indexé d'un fichier MIDI de groove : quarantaine AVANT toute
 * lecture musicale. Refus = rien n'est extrait. Acceptation =
 * caractéristiques générales (densité, micro-timing, syncopes,
 * dynamiques, parts par rôle GM), jamais le pattern copiable.
 */
export function indexGrooveMidi(bytes: Uint8Array, item: CorpusItem): IndexedGrooveMidi {
  const verdict = quarantineVerdict(item);
  if (!verdict.accepted) return { accepted: false, reason: verdict.reason };
  let parsed: ReturnType<typeof parseMidi>;
  try {
    parsed = parseMidi(bytes);
  } catch (e) {
    return { accepted: false, reason: `MIDI illisible, rien d'indexé : ${e instanceof Error ? e.message : String(e)}` };
  }
  const ticksPerStep = parsed.ppq / 4;
  const notes: Array<{ step: number; velocity: number; pitch: number }> = [];
  let maxTick = 0;
  for (const track of parsed.tracks) {
    for (const n of track.notes) {
      // Canal batterie GM (9) ou touches de kit connues : le reste
      // (mélodie protégée éventuelle) n'entre pas dans l'index groove.
      const isDrum = n.channel === 9 || (n.pitch >= 35 && n.pitch <= 59 && track.channels.has(9));
      if (!isDrum) continue;
      notes.push({ step: n.tick / ticksPerStep, velocity: n.vel, pitch: n.pitch });
      maxTick = Math.max(maxTick, n.endTick);
    }
  }
  if (!notes.length) {
    return { accepted: false, reason: 'Aucune note de batterie (canal GM 10) dans ce MIDI : rien à indexer comme groove.' };
  }
  const bars = Math.max(1, Math.ceil(maxTick / ticksPerStep / 16));
  return {
    accepted: true,
    reason: verdict.reason,
    entry: {
      title: item.title,
      licence: item.licence,
      attribution: item.attribution,
      provenanceUrl: item.provenanceUrl,
      bpm: parsed.tempo[0]?.bpm ?? null,
      bars,
      notes: notes.length,
      features: grooveFeatures(notes, bars),
    },
  };
}
