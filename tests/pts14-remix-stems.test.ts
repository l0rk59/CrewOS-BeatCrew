import { describe, expect, it } from 'vitest';
import { remixBpm, remixProject } from '../src/agents/remix';
import { genreById } from '../src/agents/genres';
import { produceBeat } from '../src/agents/producer';
import { stemGroupOf, stemGroupsOf } from '../src/audio/stem-groups';
import { SampleStore } from '../src/audio/samples';
import type { Project } from '../src/core/types';

async function trapBeat(): Promise<Project> {
  return produceBeat(
    {
      genre: 'trap', mood: 'sombre', structure: 'song', sampling: 'off',
      complexity: 0.55, energy: 0.6, seed: 777,
    },
    { log: () => {}, samples: new SampleStore() },
  );
}

const notesOf = (p: Project, role: string) => {
  const track = p.tracks.find((t) => t.role === role);
  if (!track) return null;
  return p.patterns.map((pt) => (pt.notes[track.id] ?? []).map((n) => `${n.step}:${n.pitch}:${n.len}`));
};

describe('point 3 : stems et remix', () => {
  it('groupes de stems par famille, ordre musical', async () => {
    const p = await trapBeat();
    const groups = stemGroupsOf(p);
    expect(groups[0].id).toBe('batterie');
    expect(groups.some((g) => g.id === 'basse')).toBe(true);
    expect(groups.some((g) => g.id === 'musique')).toBe(true);
    const all = groups.flatMap((g) => g.trackIds);
    expect(new Set(all).size).toBe(p.tracks.length);
    for (const t of p.tracks) expect(stemGroupOf(t)).toBeTruthy();
  }, 60000);

  it('remix trap → house : identité mélodique gardée, batterie/basse/tempo/structure refaits', async () => {
    const p = await trapBeat();
    const melodyBefore = notesOf(p, 'melody');
    const chordsBefore = notesOf(p, 'chords');
    const kickBefore = notesOf(p, 'kick');
    const bassBefore = notesOf(p, 'bass');
    const { project: r, lines } = remixProject(p, 'house', 1234);
    expect(r.genre).toBe('house');
    expect(r.name).toContain('remix House');
    const house = genreById('house');
    expect(r.bpm).toBeGreaterThanOrEqual(house.bpm[0]);
    expect(r.bpm).toBeLessThanOrEqual(house.bpm[1]);
    expect(r.key).toEqual(p.key);
    expect(notesOf(r, 'melody')).toEqual(melodyBefore);
    if (chordsBefore) expect(notesOf(r, 'chords')).toEqual(chordsBefore);
    expect(notesOf(r, 'kick')).not.toEqual(kickBefore);
    expect(notesOf(r, 'bass')).not.toEqual(bassBefore);
    expect(r.sections.length).toBe(house.structure.length);
    expect(r.sections.map((s) => s.name)).toEqual(house.structure.map((s) => s.name));
    // toutes les sections pointent sur des patterns existants, mutes valides
    const patternIds = new Set(r.patterns.map((pt) => pt.id));
    const trackIds = new Set(r.tracks.map((t) => t.id));
    for (const s of r.sections) {
      expect(patternIds.has(s.patternId)).toBe(true);
      for (const m of s.muted) expect(trackIds.has(m)).toBe(true);
    }
    expect(lines[0]).toContain('identité gardée');
    // déterministe à graine égale (hors ids de sections)
    const again = remixProject(p, 'house', 1234).project;
    expect(notesOf(again, 'kick')).toEqual(notesOf(r, 'kick'));
    expect(again.bpm).toBe(r.bpm);
  }, 60000);

  it('tempo remix : moitié/double ramené dans la plage', () => {
    expect(remixBpm(150, genreById('house'))).toBeGreaterThanOrEqual(118);
    expect(remixBpm(150, genreById('house'))).toBeLessThanOrEqual(128);
    expect(remixBpm(90, genreById('dnb'))).toBe(180 > genreById('dnb').bpm[1] ? genreById('dnb').bpm[1] : 180);
    expect(remixBpm(140, genreById('trap'))).toBe(140);
  });
});
