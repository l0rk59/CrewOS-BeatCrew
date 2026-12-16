import { describe, expect, it } from 'vitest';
import { projectToMusicXml } from './studio-os';
import { ORNAMENT_CHOICES, ornamentIsAudible } from '../audio/engine/ornaments';
import { makeSynthTrack, newPattern, newProject } from '../core/project';

describe('microtons éditables et exportés', () => {
  it('MusicXML : alter fractionnaire quart de ton, ornements notés', () => {
    const project = newProject('Microtons');
    const track = makeSynthTrack('melody', 'sine', 'Maqam');
    const pattern = newPattern('P1', 64, [track.id]);
    pattern.notes[track.id] = [
      { step: 0, len: 4, pitch: 64, vel: 0.9, cents: -50, ornament: 'meend' },
      { step: 4, len: 4, pitch: 65, vel: 0.9, cents: 50, ornament: 'mordent' },
      { step: 8, len: 4, pitch: 67, vel: 0.9 },
    ];
    project.tracks = [track];
    project.patterns = [pattern];
    const xml = projectToMusicXml(project);
    // Mi (64) −50 cents → alter −0.5 ; Fa (65) +50 cents → alter 0.5
    expect(xml).toContain('<step>E</step><alter>-0.5</alter>');
    expect(xml).toContain('<step>F</step><alter>0.5</alter>');
    expect(xml).toContain('<mordent/>');
    expect(xml).toContain('ornement: meend');
    expect(xml).toContain('<step>G</step><octave>');
  });

  it('tous les ornements proposés à l’édition sont réellement rendus', () => {
    for (const choice of ORNAMENT_CHOICES) {
      if (!choice.id) continue;
      expect(ornamentIsAudible(choice.id), choice.id).toBe(true);
    }
  });
});
