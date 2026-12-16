// The arranger: turns the hook (A) and verse (B) patterns into a song.

import type { Section, Track } from '../../core/types';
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
