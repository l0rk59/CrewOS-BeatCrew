import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  exportCrewLink, mergeCrewLink, parseBeatcrewZip, validateCrewLink,
  type CrewLinkDoc,
} from './crewlink';
import { createInitialState } from './workspace';

function beatcrewDoc(overrides: Partial<CrewLinkDoc['entities']> = {}): CrewLinkDoc {
  return {
    app: 'BeatCrew', kind: 'crewlink', format: 1,
    exportedAt: new Date().toISOString(),
    source: { app: 'BeatCrew', version: 'test' },
    entities: {
      projects: [], samples: [], ideas: [], notes: [],
      agentTasks: [], releases: [], feedback: [],
      ...overrides,
    },
  };
}

describe('export CrewLink', () => {
  it('exporte le workspace sans secret ni audio par défaut', () => {
    const doc = exportCrewLink(createInitialState());
    expect(doc.app).toBe('CrewOS');
    expect(doc.entities.samples.length).toBeGreaterThan(0);
    expect(doc.entities.samples.every((s) => s.audio === undefined)).toBe(true);
    expect(JSON.stringify(doc)).not.toMatch(/apiKey|authorization/i);
  });

  it('export ciblé : un sample seul, une idée avec ses samples rattachés', () => {
    const s = createInitialState();
    const sample = s.samples[0]!;
    const doc = exportCrewLink(s, { only: [{ kind: 'sample', id: sample.id, label: sample.name }] });
    expect(doc.entities.samples).toHaveLength(1);
    expect(doc.entities.ideas).toHaveLength(0);

    const idea = s.ideas[0]!;
    const doc2 = exportCrewLink(s, { only: [{ kind: 'idea', id: idea.id, label: idea.title }] });
    expect(doc2.entities.ideas).toHaveLength(1);
    expect(doc2.entities.samples.map((x) => x.id).sort()).toEqual([...idea.sampleIds].sort());
  });
});

describe('validation CrewLink', () => {
  it('accepte un document valide, rejette format/kind/secrets/audio énorme', () => {
    const valid = JSON.stringify(beatcrewDoc());
    expect(validateCrewLink(valid).ok).toBe(true);
    expect(validateCrewLink(JSON.stringify({ ...beatcrewDoc(), format: 2 })).ok).toBe(false);
    expect(validateCrewLink(JSON.stringify({ ...beatcrewDoc(), kind: 'autre' })).ok).toBe(false);
    const poisoned = JSON.stringify({ ...beatcrewDoc(), apiKey: 'sk-x' });
    const result = validateCrewLink(poisoned);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('secret');

    const bigAudio = beatcrewDoc({
      samples: [{
        id: 's1', name: 'gros', tags: [], updatedAt: 1,
        audio: { mime: 'audio/wav', base64: 'A'.repeat(3_000_000) },
      }],
    });
    expect(validateCrewLink(JSON.stringify(bigAudio)).ok).toBe(false);
  });

  it('vague 2 : secret par valeur, tags non-chaînes, timestamp absurde, taste hors limites', () => {
    const secretValue = beatcrewDoc({
      notes: [{ id: 'n1', title: 'x', body: `clé ${'sk-ant-' + 'a'.repeat(24)}`, tags: [], links: [], updatedAt: 1 }],
    });
    expect(validateCrewLink(JSON.stringify(secretValue)).ok).toBe(false);
    const badTags = beatcrewDoc({
      samples: [{ id: 's1', name: 'x', tags: [{ evil: true } as never], updatedAt: 1 }],
    });
    expect(validateCrewLink(JSON.stringify(badTags)).ok).toBe(false);
    const badTime = beatcrewDoc({
      ideas: [{ id: 'i1', title: 'x', sampleIds: [], updatedAt: 9e15 }],
    });
    expect(validateCrewLink(JSON.stringify(badTime)).ok).toBe(false);
    const badTaste = { ...beatcrewDoc(), taste: { sombre: 1e9 } };
    expect(validateCrewLink(JSON.stringify(badTaste)).ok).toBe(false);
    const okTaste = { ...beatcrewDoc(), taste: { sombre: 2.5 } };
    expect(validateCrewLink(JSON.stringify(okTaste)).ok).toBe(true);
  });
});

describe('fusion CrewLink', () => {
  it('ajoute les nouveautés, met à jour les plus récents, ignore les plus anciens', () => {
    const s = createInitialState();
    const existing = s.samples[0]!;
    const doc = beatcrewDoc({
      samples: [
        // Plus récent que la version locale → mise à jour
        { id: existing.id, name: 'Renommé dans BeatCrew', tags: ['bc'], updatedAt: existing.updatedAt + 10000, bpm: 128 },
        // Nouveau → ajout
        { id: 'sample_bc_1', name: 'Nouveau sample BC', tags: [], updatedAt: Date.now(), bpm: 95, key: 'La mineur' },
      ],
      ideas: [
        // Plus ancien qu'une idée locale du même id → ignoré
        { id: s.ideas[0]!.id, title: 'Version périmée', sampleIds: [], updatedAt: 1 },
      ],
      projects: [
        { id: 'proj_bc_1', title: 'Projet BeatCrew', bpm: 92, updatedAt: Date.now() },
      ],
    });
    doc.taste = { punchy: 2 };
    const { state, report } = mergeCrewLink(s, doc);
    expect(state.samples.find((x) => x.id === existing.id)!.name).toBe('Renommé dans BeatCrew');
    expect(state.samples.some((x) => x.id === 'sample_bc_1')).toBe(true);
    expect(state.ideas.find((i) => i.id === s.ideas[0]!.id)!.title).toBe(s.ideas[0]!.title);
    expect(state.releases.some((r) => r.id === 'proj_bc_1')).toBe(true);
    expect(state.learning.taste.punchy).toBe(2);
    expect(report.added).toBeGreaterThanOrEqual(2);
    expect(report.updated).toBe(1);
    expect(report.skippedOlder).toBe(1);
  });

  it('audio base64 explicite → blob à stocker, sample jouable', () => {
    const s = createInitialState();
    const doc = beatcrewDoc({
      samples: [{
        id: 'sample_audio', name: 'Avec audio', tags: [], updatedAt: Date.now(),
        audio: { mime: 'audio/wav', base64: btoa('RIFF....WAVE') },
      }],
    });
    const { state, blobs } = mergeCrewLink(s, doc);
    expect(blobs).toHaveLength(1);
    const sample = state.samples.find((x) => x.id === 'sample_audio')!;
    expect(sample.kind).toBe('file');
    expect(sample.blobKey).toBe(blobs[0]!.key);
  });
});

describe('exclusion paroles CrewLink', () => {
  const poisoned = () => JSON.stringify({
    ...beatcrewDoc(),
    taste: { sombre: 1, lyrics: 5 },
    entities: {
      ...beatcrewDoc().entities,
      ideas: [{
        id: 'idea_polluee', title: 'Idée', description: 'desc', lyrics: 'couplet secret',
        paroles: 'refrain secret', sampleIds: [], updatedAt: Date.now(),
      }],
      kits: [{
        id: 'kit_1', title: 'Kit', status: 'en cours', notes: '', tags: [], linkedIds: [],
        updatedAt: Date.now(),
        data: {
          bpm: 92, lyrics: 'texte', nested: { paroles: 'texte', keep: 'oui', deep: [{ lyrics: 'x', ok: 1 }] },
          blob: 'A'.repeat(600), contact: 'a@b.example', state: { tout: true },
        },
      }],
    },
  });

  it('validate strip lyrics/paroles partout et assainit data modules', () => {
    const result = validateCrewLink(poisoned());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const raw = JSON.stringify(result.doc);
    expect(raw).not.toMatch(/lyrics|paroles|couplet secret|refrain secret/i);
    const kit = (result.doc.entities.kits as Array<{ data: Record<string, unknown> }>)[0]!;
    expect(kit.data.bpm).toBe(92);
    expect((kit.data.nested as Record<string, unknown>).keep).toBe('oui');
    expect(kit.data.blob).toBeUndefined();
    expect(kit.data.state).toBeUndefined();
    expect(String(kit.data.contact)).toContain('[e-mail retiré]');
  });

  it('merge sans validate préalable : paroles jamais importées, data assainie', () => {
    const doc = JSON.parse(poisoned()) as CrewLinkDoc;
    const { state } = mergeCrewLink(createInitialState(), doc);
    const idea = state.ideas.find((i) => i.id === 'idea_polluee')!;
    expect(idea.lyrics ?? '').toBe('');
    expect(JSON.stringify(state.kits)).not.toMatch(/lyrics|paroles/i);
    expect(state.learning.taste.lyrics).toBeUndefined();
  });

  it('export : idée historique avec lyrics et module data pollué ressortent propres', () => {
    const s = createInitialState();
    s.ideas[0] = { ...s.ideas[0]!, lyrics: 'ancien couplet' };
    s.kits = [{
      id: 'kit_local', collection: 'kits', title: 'Kit local', status: 'en cours',
      notes: '', tags: [], linkedIds: [], data: { lyrics: 'x', bpm: 100 },
      sourceApp: 'drumlab', createdAt: 1, updatedAt: 2,
    } as never];
    const doc = exportCrewLink(s);
    expect(JSON.stringify(doc)).not.toMatch(/lyrics|paroles|ancien couplet/i);
  });
});

describe('import .beatcrew (zip)', () => {
  it('lit project.json et les samples wav', () => {
    const zip = zipSync({
      'project.json': strToU8(JSON.stringify({
        title: 'Nuit électrique', bpm: 128, key: 'Fa# mineur', genre: 'techno',
        tracks: [{}, {}, {}],
      })),
      'samples/kick.wav': new Uint8Array([82, 73, 70, 70]),
      'samples/pad.wav': new Uint8Array([82, 73, 70, 70]),
      'notes.txt': strToU8('ignore-moi'),
    });
    const result = parseBeatcrewZip(zip);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.projectTitle).toBe('Nuit électrique');
      expect(result.data.bpm).toBe(128);
      expect(result.data.sampleFiles.map((f) => f.name).sort()).toEqual(['kick.wav', 'pad.wav']);
      expect(result.data.summary).toContain('Pistes : 3');
    }
  });

  it('rejette un zip sans project.json et un fichier non-zip', () => {
    const zip = zipSync({ 'samples/kick.wav': new Uint8Array([1, 2, 3]) });
    expect(parseBeatcrewZip(zip).ok).toBe(false);
    expect(parseBeatcrewZip(new Uint8Array([9, 9, 9])).ok).toBe(false);
  });
});

describe('import .beatcrew durci (round 3)', () => {
  it('lit doc.project et refuse les archives décompressées abusives', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const { parseBeatcrewZip } = await import('./crewlink');
    const ok = parseBeatcrewZip(zipSync({
      'project.json': strToU8(JSON.stringify({
        app: 'beatcrew', format: 1,
        project: { name: 'Nuit maqâm', bpm: 92, genre: 'monde', key: { root: 9, scale: 'minor' }, tracks: [{}, {}] },
      })),
    }));
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.projectTitle).toBe('Nuit maqâm');
      expect(ok.data.bpm).toBe(92);
      expect(ok.data.musicalKey).toContain('La');
    }
    const many: Record<string, Uint8Array> = { 'project.json': strToU8('{"project":{}}') };
    for (let i = 0; i < 600; i++) many[`samples/s${i}.wav`] = new Uint8Array(8);
    const bomb = parseBeatcrewZip(zipSync(many));
    expect(bomb.ok).toBe(false);
  });

  it('vague 2 : extraction sélective, json géant refusé, métadonnées nettoyées/bornées', () => {
    // Entrée non-audio/non-json ignorée sans être décompressée dans le résultat.
    const withJunk = parseBeatcrewZip(zipSync({
      'project.json': strToU8(JSON.stringify({ project: { name: 'Titre\u202e piégé', bpm: 99999, genre: 'x'.repeat(500) } })),
      'evil.exe': new Uint8Array(1024),
      'samples/kick.wav': new Uint8Array([82, 73, 70, 70]),
    }));
    expect(withJunk.ok).toBe(true);
    if (withJunk.ok) {
      expect(withJunk.data.projectTitle).not.toContain('\u202e');
      expect(withJunk.data.bpm).toBe(400);
      expect(withJunk.data.genre!.length).toBeLessThanOrEqual(200);
      expect(withJunk.data.sampleFiles).toHaveLength(1);
    }
    const bigJson = parseBeatcrewZip(zipSync({
      'project.json': strToU8(`{"project":{"name":"${'x'.repeat(17 * 1024 * 1024)}"}}`),
    }, { level: 9 }));
    expect(bigJson.ok).toBe(false);
  });
});
