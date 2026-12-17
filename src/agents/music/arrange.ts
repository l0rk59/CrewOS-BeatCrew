// The arranger: turns the hook (A) and verse (B) patterns into a song,
// and makes repeated sections evolve instead of looping identically.

import type { Note, Pattern, Section, Track } from '../../core/types';
import { newSection } from '../../core/project';
import type { GenreProfile } from '../genres';

export function buildSections(tracks: Track[], genre: GenreProfile, patternA: string, patternB: string, full: boolean): Section[] {
  if (!full) return [newSection('Boucle', patternA, 4)];
  return genre.structure.map((tpl) => {
    const s = newSection(tpl.name, tpl.pattern === 'A' ? patternA : patternB, tpl.bars, tracks.filter((t) => tpl.mute.includes(t.role)).map((t) => t.id));
    s.fx = { ...tpl.fx };
    return s;
  });
}

export function describeSections(sections: Section[], bpm: number): string {
  const bars = sections.reduce((a, s) => a + s.bars, 0);
  const seconds = Math.round((bars * 4 * 60) / bpm);
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return `${sections.map((x) => `${x.name} (${x.bars})`).join(' → ')} · ${bars} mesures, ${m}:${s}`;
}

/** Track ids of the melodic layers the arranger may withdraw or delay. */
export interface LayerIds {
  melody?: string;
  counter?: string;
  double?: string;
  ambience?: string;
  chords?: string;
}

const cloneNotes = (notes: Record<string, Note[]>): Record<string, Note[]> =>
  Object.fromEntries(Object.entries(notes).map(([id, ns]) => [id, ns.map((n) => ({ ...n }))]));

/**
 * A section heard again is not the same section: the second time a pattern
 * plays (or the second half of a 16-bar section over an 8-bar pattern) it
 * re-enters stripped — chords out for a bar, counter/double/ambience held
 * back two bars — then the full arrangement returns. A third hearing is
 * the final return: counter delayed to the second half, melody a touch
 * stronger. Drums and bass are never touched here (groove identity, and
 * other agents own them). Deterministic: occurrence count only, no rng.
 * Returns the patterns to add and a map cloneId -> source pattern id (so
 * the caller can copy the chord map).
 */
export function evolveRepeats(
  patterns: Pattern[],
  sections: Section[],
  layers: LayerIds,
): { patterns: Pattern[]; sections: Section[]; clones: Map<string, string> } {
  const byId = new Map(patterns.map((p) => [p.id, p]));
  const heard = new Map<string, number>();
  const added: Pattern[] = [];
  const clones = new Map<string, string>();
  const out: Section[] = [];
  const strip = (src: Pattern, occurrence: number): Pattern => {
    const notes = cloneNotes(src.notes);
    const dropBefore = (id: string | undefined, step: number) => {
      if (id && notes[id]) notes[id] = notes[id].filter((n) => n.step >= step);
    };
    // re-entry dépouillée : les accords attendent une mesure, les couches
    // mélodiques secondaires deux — l'oreille entend un retour, pas une boucle
    dropBefore(layers.chords, 16);
    dropBefore(layers.counter, 32);
    dropBefore(layers.double, 32);
    dropBefore(layers.ambience, 32);
    // Variation mélodique des retours (v6, mesuré : la mélodie du hook
    // revenait note pour note à l'identique intro/refrain/outro,
    // similarité spectrale des boucles 0,81-0,96). Un musicien qui
    // rejoue son motif respire dedans : notes faibles courtes parfois
    // sautées en seconde moitié, syncopes décalées d'un pas quand la
    // place est libre, fins de phrase tenues plus longtemps. Aucune
    // hauteur inventée (harmonie intacte), déterministe par occurrence.
    if (layers.melody && notes[layers.melody]?.length) {
      const mel = [...notes[layers.melody]].sort((a, b) => a.step - b.step);
      const occupied = new Set(mel.map((n) => Math.round(n.step * 2)));
      const half = src.length / 2;
      const varied: Note[] = [];
      mel.forEach((n, i) => {
        const weak = n.vel < 0.55 && n.len <= 1;
        if (occurrence === 2 && weak && n.step >= half && i % 2 === 0) return;
        let step = n.step;
        let len = n.len;
        const next = mel[i + 1];
        const gapAfter = next ? next.step - (n.step + n.len) : 99;
        if (gapAfter >= 4 && len > 1) len = Math.round(len * 1.25 * 100) / 100;
        const oddStep = Math.abs(Math.round(step) % 2) === 1 && Math.abs(step - Math.round(step)) < 0.2;
        if (occurrence >= 2 && oddStep && n.vel < 0.7 && step >= half
          && !occupied.has(Math.round((step + 1) * 2))) {
          occupied.delete(Math.round(step * 2));
          step += 1;
          occupied.add(Math.round(step * 2));
        }
        varied.push({ ...n, step, len });
        // Retour final : écho discret des notes fortes dans le silence
        // qui les suit (réponse, pas doublure permanente).
        if (occurrence >= 3 && n.vel >= 0.8 && gapAfter >= 3
          && !occupied.has(Math.round((step + 2) * 2))) {
          varied.push({ ...n, step: step + 2, len: Math.min(1, n.len), vel: Math.round(n.vel * 0.35 * 100) / 100 });
          occupied.add(Math.round((step + 2) * 2));
        }
      });
      notes[layers.melody] = varied.sort((a, b) => a.step - b.step);
    }
    if (occurrence >= 3 && layers.melody && notes[layers.melody]) {
      notes[layers.melody] = notes[layers.melody].map((n) => ({ ...n, vel: Math.round(Math.min(1, n.vel * 1.08) * 100) / 100 }));
    }
    const clone: Pattern = {
      ...src,
      id: `${src.id}~v${occurrence}`,
      name: `${src.name} ′`,
      notes,
      automation: src.automation ? JSON.parse(JSON.stringify(src.automation)) : undefined,
    };
    added.push(clone);
    clones.set(clone.id, src.id);
    return clone;
  };
  for (const sec of sections) {
    const src = byId.get(sec.patternId);
    const patBars = src ? Math.max(1, Math.round(src.length / 16)) : sec.bars;
    const chunks = src && sec.bars > patBars && sec.bars % patBars === 0 ? sec.bars / patBars : 1;
    for (let k = 0; k < chunks; k++) {
      const occurrence = (heard.get(sec.patternId) ?? 0) + 1;
      heard.set(sec.patternId, occurrence);
      const useClone = occurrence >= 2 && src && src.length >= 64;
      const patternId = useClone ? strip(src, occurrence).id : sec.patternId;
      const fx = { ...sec.fx };
      if (chunks > 1) {
        // impact/swell open the section, riser/silence/fade close it
        if (k > 0) { delete fx.impact; delete fx.swell; delete fx.filterSweep; }
        if (k < chunks - 1) { delete fx.riser; delete fx.dropLastBeat; delete fx.fadeOut; }
      }
      const s = newSection(sec.name, patternId, chunks > 1 ? patBars : sec.bars, [...sec.muted]);
      s.fx = fx;
      out.push(s);
    }
  }
  return { patterns: [...patterns, ...added], sections: out, clones };
}
