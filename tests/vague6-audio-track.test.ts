// Vague 6 : piste audio/voix native — clips, comping, migration, timeline.
import { describe, expect, it } from 'vitest';
import { addTake, alignProposal, autoComp, defaultAudioSettings, makeClip, moveClip, punchWindow, resolveClipSegments, splitClip, trimClip } from '../src/core/audio-track';
import { makeAudioTrack, newProject, normalizeProject } from '../src/core/project';
import { collectAudioSegments, collectEvents } from '../src/core/timeline';
import { bpmAtStep, secondsToStep, stepToSeconds } from '../src/core/tempo-map';
import { referencedSampleIds } from '../src/state/sample-gc';

describe('clips timeline', () => {
  it('déplacer, couper avec crossfade, rogner', () => {
    const clip = makeClip('s1', 16, 32, { offsetSec: 1 });
    expect(moveClip(clip, 8).startStep).toBe(24);
    expect(moveClip(clip, -100).startStep).toBe(0);
    const [l, r] = splitClip(clip, 32, 2, 0.125)!;
    expect(l.lenSteps).toBe(16);
    expect(r.startStep).toBe(32);
    expect(r.offsetSec).toBeCloseTo(1 + 16 * 0.125);
    expect(r.fadeInSteps).toBeGreaterThanOrEqual(2);
    expect(splitClip(clip, 16)).toBeNull();
    const trimmed = trimClip(clip, 4, -4, 0.125);
    expect(trimmed.startStep).toBe(20);
    expect(trimmed.lenSteps).toBe(24);
    expect(trimmed.offsetSec).toBeCloseTo(1.5);
  });

  it('comping : la région joue la prise choisie, le clip reprend après', () => {
    const track = makeAudioTrack();
    let settings = defaultAudioSettings();
    settings = addTake(settings, { id: 't1', name: 'Prise 1', sampleId: 'a', startStep: 0, lenSteps: 64, offsetSec: 0, rating: 0.4, createdAt: 1 });
    settings = addTake(settings, { id: 't2', name: 'Prise 2', sampleId: 'b', startStep: 0, lenSteps: 64, offsetSec: 0, rating: 0.9, createdAt: 2 });
    // clip audible = dernière prise ; comping auto sur [16,32) choisit la mieux notée
    settings = autoComp(settings, 16, 32);
    expect(settings.comp[0]!.takeId).toBe('t2');
    track.audio = { ...settings, clips: [makeClip('a', 0, 64)] };
    const segs = resolveClipSegments(track);
    expect(segs.map((s) => [s.sampleId, s.startStep, s.lenSteps, s.source])).toEqual([
      ['a', 0, 16, 'clip'], ['b', 16, 16, 'comp'], ['a', 32, 32, 'clip'],
    ]);
    expect(segs[1]!.offsetSec).toBeCloseTo(16 * 0.125);
  });

  it('punch-in/count-in et proposition alignement bornée', () => {
    const settings = defaultAudioSettings();
    settings.punch = { enabled: true, startStep: 64, endStep: 128 };
    settings.countInBars = 1;
    expect(punchWindow(settings)).toEqual({ countInSteps: 16, recordFromStep: 64, recordToStep: 128, playFromStep: 48 });
    const p = alignProposal({ clipBpm: 200, projectBpm: 120, clipRoot: 0, projectRoot: 5, confidence: 0.8 });
    expect(p.tempoRate).toBe(0.8); // borné, pas d'artefact extrême
    expect(p.transposeSemis).toBe(5);
    expect(alignProposal({ projectBpm: 120, projectRoot: 5, confidence: 1 }).reason).toContain('Déjà aligné');
  });
});

describe('migration projet', () => {
  it('ancien projet sans piste audio : inchangé en substance', () => {
    const p = newProject('ancien');
    const back = normalizeProject(JSON.parse(JSON.stringify(p)));
    expect(back.tracks).toHaveLength(p.tracks.length);
    expect(back.buses).toBeUndefined();
    expect(back.tempoMap).toBeUndefined();
  });

  it('piste audio + routage + bus + cartes survivent au round-trip, valeurs bornées', () => {
    const p = newProject('voix');
    const voice = makeAudioTrack({ name: 'Voix lead' });
    voice.audio!.clips = [makeClip('smp1', 0, 64, { gainDb: 99 })];
    voice.audio!.takes = [{ id: 'tk1', name: 'Prise 1', sampleId: 'smp1', startStep: 0, lenSteps: 64, offsetSec: 0, rating: 2, createdAt: 1 }];
    voice.audio!.comp = [{ id: 'c1', startStep: 16, endStep: 32, takeId: 'tk1' }, { id: 'c2', startStep: 0, endStep: 8, takeId: 'absente' }];
    voice.routing = { outputId: 'bus1', sends: [{ busId: 'aux1', level: 9, preFader: true }], sidechainSourceId: p.tracks[0]!.id, sidechainAmount: 0.6 };
    p.tracks.push(voice);
    p.buses = [
      { id: 'bus1', name: 'Voix groupe', kind: 'group', color: '#f9a8d4', mixer: voice.mixer },
      { id: 'aux1', name: 'Écho aux', kind: 'aux', color: '#8c9eff', mixer: voice.mixer },
    ];
    p.tempoMap = [{ step: 64, bpm: 90 }, { step: 0, bpm: 120 }];
    p.timeSigMap = [{ step: 64, stepsPerBar: 12 }];
    p.masterAutomation = [{ param: 'volume', points: [{ step: 0, value: 0.8 }, { step: 64, value: 0.2 }] }];
    const back = normalizeProject(JSON.parse(JSON.stringify(p)));
    const v = back.tracks.find((t) => t.kind === 'audio')!;
    expect(v.role).toBe('voice');
    expect(v.audio!.clips[0]!.gainDb).toBe(18);
    expect(v.audio!.takes[0]!.rating).toBe(1);
    expect(v.audio!.comp).toHaveLength(1); // prise absente écartée
    expect(v.routing!.sends![0]!.level).toBe(1.5);
    expect(back.buses).toHaveLength(2);
    expect(back.tempoMap![0]).toEqual({ step: 0, bpm: 120 });
    expect(back.masterAutomation![0]!.points).toHaveLength(2);
    // GC : clips/takes référencés protégés
    expect(referencedSampleIds(back)!.has('smp1')).toBe(true);
  });

  it('kind inconnu avec audio -> piste audio, pas batterie', () => {
    const back = normalizeProject({ tracks: [{ id: 'x', name: 'V', audio: { clips: [] } }] });
    expect(back.tracks[0]!.kind).toBe('audio');
  });
});

describe('timeline audio + tempo map', () => {
  it('morceau : section mutée coupe le clip, pattern : répétition par boucle', () => {
    const p = newProject('t');
    p.bpm = 120;
    const voice = makeAudioTrack();
    voice.audio!.clips = [makeClip('s1', 0, 128)];
    p.tracks.push(voice);
    p.sections = [
      { id: 'a', name: 'A', patternId: p.patterns[0]!.id, bars: 4, muted: [], fx: {} },
      { id: 'b', name: 'B', patternId: p.patterns[0]!.id, bars: 4, muted: [voice.id], fx: {} },
    ];
    const song = collectAudioSegments(p, { mode: 'song', from: 0, to: 128 });
    expect(song).toHaveLength(1);
    expect(song[0]!.lenSteps).toBe(64);
    const pat = collectAudioSegments(p, { mode: 'pattern', patternId: p.patterns[0]!.id, from: 0, to: 192 });
    expect(pat.map((s) => s.startStep)).toEqual([0, 64, 128]);
    // les notes d'une piste audio ne sonnent jamais comme un instrument
    p.patterns[0]!.notes[voice.id] = [{ step: 0, len: 4, pitch: 60, vel: 1 }];
    expect(collectEvents(p, { mode: 'pattern', patternId: p.patterns[0]!.id, from: 0, to: 64 })
      .some((e) => e.track.id === voice.id)).toBe(false);
  });

  it('carte tempo : intégration et inverse cohérentes', () => {
    const p = { bpm: 120, tempoMap: [{ step: 64, bpm: 60 }] };
    expect(bpmAtStep(p, 0)).toBe(120);
    expect(bpmAtStep(p, 100)).toBe(60);
    expect(stepToSeconds(p, 64)).toBeCloseTo(8); // 64 pas à 120 = 8 s
    expect(stepToSeconds(p, 128)).toBeCloseTo(8 + 16); // puis 64 pas à 60 = 16 s
    expect(secondsToStep(p, 24)).toBeCloseTo(128);
    expect(secondsToStep(p, stepToSeconds(p, 37.5))).toBeCloseTo(37.5);
    expect(stepToSeconds({ bpm: 120 }, 16)).toBeCloseTo(2);
  });
});
