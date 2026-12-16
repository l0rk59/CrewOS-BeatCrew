import { describe, expect, it } from 'vitest';
import { encodeWav } from '../src/audio/dsp/wav';
import { emptyTaste, mergeTaste, normalizeTaste } from '../src/agents/taste';
import { newProject } from '../src/core/project';
import {
  bytesToBase64,
  createCrewLinkBundle,
  decodeCrewSampleAudio,
  ideaToBriefText,
  ideaToProject,
  parseCrewKey,
  parseCrewLink,
  parseCrewLinkText,
  serializeCrewLink,
  summarizeCrewLink,
  type CrewLinkBundle,
} from '../src/integration/crewos';

function bundle(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: 'CrewOS',
    kind: 'crewlink',
    format: 1,
    exportedAt: '2026-12-16T00:00:00.000Z',
    source: { app: 'CrewOS', version: '0.1.0' },
    entities: {
      projects: [],
      samples: [],
      ideas: [{
        id: 'idea-1',
        title: 'Pluie sur le périph',
        description: 'Piano mélancolique et 808 glissante',
        lyrics: 'Je rentre quand la ville dort',
        chords: 'Fm Db Ab Eb',
        bpm: 142,
        key: 'Fa mineur',
        genre: 'trap',
        mood: 'mélancolique',
        sampleIds: ['smp-1'],
        updatedAt: '2026-12-16T00:00:00.000Z',
      }],
      notes: [{ id: 'note-1', title: 'Références pluie', body: 'Nappes et field recordings', tags: ['ambiance'], links: ['idea-1'], updatedAt: '2026-12-16T00:00:00.000Z' }],
      agentTasks: [{ id: 'task-1', agentId: 'melody', title: 'Topline', prompt: 'Propose un motif', status: 'todo', contextRefs: ['idea-1'], updatedAt: '2026-12-16T00:00:00.000Z' }],
      releases: [{ id: 'rel-1', title: 'Pluie', status: 'draft', platforms: ['Bandcamp'], updatedAt: '2026-12-16T00:00:00.000Z' }],
      feedback: [{ id: 'fb-1', targetType: 'genre', targetId: 'trap', liked: true, corrections: { lane: 'Trap mélodique', bpm: 142 }, createdAt: '2026-12-16T00:00:00.000Z' }],
    },
    ...over,
  };
}

describe('CrewLink v1 : validation à la frontière', () => {
  it('accepte un bundle CrewOS complet et le résume', () => {
    const parsed = parseCrewLink(bundle());
    expect(parsed.entities.ideas[0].title).toBe('Pluie sur le périph');
    expect(summarizeCrewLink(parsed)).toMatchObject({ ideas: 1, notes: 1, agentTasks: 1, releases: 1, feedback: 1 });
  });

  it('refuse proprement les formats inconnus', () => {
    expect(() => parseCrewLink({ kind: 'autre', format: 1 })).toThrow(/CrewLink v1/);
    expect(() => parseCrewLink(bundle({ format: 2 }))).toThrow(/version non prise en charge/);
    expect(() => parseCrewLink(bundle({ app: 'Inconnue' }))).toThrow(/source inconnue/);
    expect(() => parseCrewLinkText('{pas du json')).toThrow(/JSON illisible/);
    expect(() => parseCrewLinkText('x'.repeat(33 * 1024 * 1024))).toThrow(/trop lourd/);
  });

  it('abandonne les secrets glissés dans le fichier, partout', () => {
    const hostile = bundle({
      apiKey: 'sk-secret-top',
      entities: {
        ...(bundle().entities as Record<string, unknown>),
        feedback: [{
          id: 'fb-x', targetType: 'genre', targetId: 'trap', liked: true,
          corrections: { lane: 'Trap mélodique', apiKey: 'sk-secret-top', token: 'abc', nested: { password: 'x' } },
          createdAt: '2026-12-16T00:00:00.000Z',
        }],
      },
      taste: { version: 1, apiKey: 'sk-secret-top', genres: { trap: { likes: 2, dislikes: 0, lanes: {}, presets: {}, bpm: 140, secret: 'x' } } },
      activity: [{ type: 'x', text: 'ok', token: 'abc' }],
    });
    const text = serializeCrewLink(parseCrewLink(hostile));
    expect(text).not.toContain('sk-secret-top');
    expect(text).not.toContain('apiKey');
    expect(text).not.toContain('password');
    expect(parseCrewLink(hostile).entities.feedback[0].corrections).toEqual({ lane: 'Trap mélodique' });
  });

  it('borne les nombres d’éléments et les doublons', () => {
    const many = bundle({
      entities: {
        projects: [], samples: [], notes: [], agentTasks: [], releases: [], feedback: [],
        ideas: Array.from({ length: 501 }, (_, i) => ({ id: `i-${i}`, title: 'x', sampleIds: [], updatedAt: '2026-12-16T00:00:00.000Z' })),
      },
    });
    expect(() => parseCrewLink(many)).toThrow(/trop d’éléments/);
    const dup = bundle({
      entities: {
        projects: [], samples: [], notes: [], agentTasks: [], releases: [], feedback: [],
        ideas: [
          { id: 'same', title: 'Premier', sampleIds: [], updatedAt: '2026-12-16T00:00:00.000Z' },
          { id: 'same', title: 'Second', sampleIds: [], updatedAt: '2026-12-16T00:00:00.000Z' },
        ],
      },
    });
    expect(parseCrewLink(dup).entities.ideas.map((i) => i.title)).toEqual(['Premier']);
  });

  it('refuse un audio base64 invalide ou trop lourd avant décodage', () => {
    const bad = bundle({
      entities: {
        projects: [], ideas: [], notes: [], agentTasks: [], releases: [], feedback: [],
        samples: [{ id: 's1', name: 'Bad', tags: [], updatedAt: '2026-12-16T00:00:00.000Z', audio: { mime: 'audio/wav', base64: '!!!' } }],
      },
    });
    expect(() => parseCrewLink(bad)).toThrow(/base64 invalide/);
    const huge = bundle({
      entities: {
        projects: [], ideas: [], notes: [], agentTasks: [], releases: [], feedback: [],
        samples: [{ id: 's1', name: 'Huge', tags: [], updatedAt: '2026-12-16T00:00:00.000Z', audio: { mime: 'audio/wav', base64: 'A'.repeat(24 * 1024 * 1024) } }],
      },
    });
    expect(() => parseCrewLink(huge)).toThrow(/dépasse/);
  });
});

describe('CrewLink : export BeatCrew sans secrets', () => {
  it('exporte projet, métadonnées samples et goût, rien d’autre', () => {
    const project = newProject('Beat test');
    project.genre = 'trap';
    project.mood = 'sombre';
    const taste = mergeTaste(emptyTaste(), {
      version: 1,
      genres: { trap: { likes: 3, dislikes: 1, lanes: { 'Trap mélodique': 2 }, presets: { bells: 1 }, bpm: 142 } },
    });
    const out = createCrewLinkBundle({
      project,
      samples: [{ id: 'smp_1', name: 'Break', sampleRate: 44100, duration: 2, channels: 2, source: 'import', bpm: 140, key: 'Fm', createdAt: 0 }],
      taste,
      version: '1.0.0',
      now: new Date('2026-12-16T00:00:00.000Z'),
    });
    expect(out.app).toBe('BeatCrew');
    expect(out.entities.projects[0]).toMatchObject({ title: 'Beat test', genre: 'trap', key: 'Fm' });
    expect(out.entities.samples[0]).toMatchObject({ name: 'Break', bpm: 140, sourceApp: 'BeatCrew' });
    expect(out.entities.samples[0].audio).toBeUndefined();
    expect(out.taste?.genres.trap.likes).toBe(3);
    expect(serializeCrewLink(out)).not.toMatch(/apiKey|secret|token/i);
  });
});

describe('CrewLink : conversions', () => {
  it('parse les tonalités FR/EN', () => {
    expect(parseCrewKey('Fa mineur')).toEqual({ root: 5, scale: 'minor' });
    expect(parseCrewKey('Am')).toEqual({ root: 9, scale: 'minor' });
    expect(parseCrewKey('C# dorien')).toEqual({ root: 1, scale: 'dorian' });
    expect(parseCrewKey('Bb major')).toEqual({ root: 10, scale: 'major' });
    expect(parseCrewKey('nimporte quoi')).toBeNull();
    expect(parseCrewKey(undefined)).toBeNull();
  });

  it('une idée devient un nouveau projet sans toucher au courant', () => {
    const current = newProject('Projet courant');
    const idea = parseCrewLink(bundle()).entities.ideas[0];
    const next = ideaToProject(idea);
    expect(next.id).not.toBe(current.id);
    expect(next.name).toBe('Pluie sur le périph');
    expect(next.bpm).toBe(142);
    expect(next.key).toEqual({ root: 5, scale: 'minor' });
    expect(next.genre).toBe('trap');
    expect(next.mood).toBe('mélancolique');
    expect(current.name).toBe('Projet courant');
    expect(ideaToBriefText(idea)).toContain('Accords : Fm Db Ab Eb');
    expect(ideaToBriefText(idea)).toContain('Samples associés');
  });

  it('décode un sample WAV embarqué, et laisse les références sans audio', () => {
    const wav = encodeWav({ sampleRate: 22050, channels: [new Float32Array(2205).fill(0.25)] }, 16);
    const parsed = parseCrewLink(bundle({
      entities: {
        projects: [], ideas: [], notes: [], agentTasks: [], releases: [], feedback: [],
        samples: [
          { id: 'smp-1', name: 'Kick doux', tags: ['kick'], bpm: 140, updatedAt: '2026-12-16T00:00:00.000Z', audio: { mime: 'audio/wav', base64: bytesToBase64(wav) } },
          { id: 'smp-2', name: 'Référence seule', tags: [], updatedAt: '2026-12-16T00:00:00.000Z' },
        ],
      },
    }));
    const data = decodeCrewSampleAudio(parsed.entities.samples[0]);
    expect(data?.sampleRate).toBe(22050);
    expect(data?.channels[0].length).toBe(2205);
    expect(decodeCrewSampleAudio(parsed.entities.samples[1])).toBeNull();
    expect(summarizeCrewLink(parsed)).toMatchObject({ samplesWithAudio: 1, sampleReferences: 1 });
  });

  it('refuse un WAV illisible ou trop long', () => {
    const notWav = parseCrewLink(bundle({
      entities: {
        projects: [], ideas: [], notes: [], agentTasks: [], releases: [], feedback: [],
        samples: [{ id: 's1', name: 'Faux', tags: [], updatedAt: '2026-12-16T00:00:00.000Z', audio: { mime: 'audio/wav', base64: bytesToBase64(new TextEncoder().encode('pas un wav du tout, vraiment pas')) } }],
      },
    }));
    expect(() => decodeCrewSampleAudio(notWav.entities.samples[0])).toThrow(/illisible/);
  });
});

describe('goût partagé CrewOS', () => {
  it('normalise un goût hostile et fusionne sans exploser les scores', () => {
    const hostile = normalizeTaste({
      version: 1,
      apiKey: 'secret',
      genres: {
        trap: { likes: 999999999, dislikes: -5, lanes: { A: 999, B: 'x' }, presets: {}, bpm: 9999 },
        '': { likes: 1, dislikes: 0, lanes: {}, presets: {}, bpm: null },
      },
    });
    expect(hostile.genres.trap).toEqual({ likes: 100000, dislikes: 0, lanes: { A: 6 }, presets: {}, bpm: 400 });
    expect(JSON.stringify(hostile)).not.toContain('secret');
    const merged = mergeTaste(hostile, hostile);
    expect(merged.genres.trap.lanes.A).toBe(6);
    expect(merged.genres.trap.likes).toBe(100000);
  });

  it('un bundle réexporté reste un bundle valide (round-trip)', () => {
    const once = parseCrewLink(bundle());
    const twice = parseCrewLinkText(serializeCrewLink(once as CrewLinkBundle));
    expect(twice).toEqual(once);
  });
});
