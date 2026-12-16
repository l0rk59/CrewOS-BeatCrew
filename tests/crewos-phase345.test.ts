import { describe, expect, it } from 'vitest';
import { newProject } from '../src/core/project';
import {
  applyArrangementToProject,
  applyModuleNotesToProject,
  applyPatchToProject,
  applyTransitionToProject,
  arrangementSections,
  createCrewLinkBundle,
  CREW_MODULE_COLLECTIONS,
  missionToBriefText,
  missionView,
  moduleDataSummary,
  moduleNotes,
  moduleProjectPatch,
  moduleToBriefText,
  parseCrewLink,
  parseCrewLinkText,
  progressionChords,
  rightsAlerts,
  serializeCrewLink,
  summarizeCrewLink,
  type CrewModuleCollection,
} from '../src/integration/crewos';

const NOW = '2026-12-16T00:00:00.000Z';
const NOW_MS = Date.parse(NOW);

/** Entité générique telle que CrewOS l'envoie (updatedAt en millisecondes). */
function entity(id: string, title: string, data: Record<string, unknown> = {}) {
  return {
    id, title, status: 'en cours', notes: '', tags: [], linkedIds: [],
    data, updatedAt: NOW_MS,
  };
}

const PHASE67_COLLECTIONS = [
  'lanSync', 'dawExports', 'midiMappings', 'nativeProfiles', 'audioModels', 'automations',
  'realtimeRooms', 'syncPitches', 'voiceCommands', 'liveSets', 'sdkModules', 'spotifyImports',
  'resourceHunts', 'signatures', 'originalityChecks', 'controlSurfaces', 'career', 'audience',
  'visuals', 'renderJobs', 'bandmates', 'listeningWorlds', 'legacyArchives', 'controllers', 'openCrew',
] as const;

function phase345Bundle(entities: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: 'CrewOS',
    kind: 'crewlink',
    format: 1,
    exportedAt: NOW,
    source: { app: 'CrewOS', version: '0.5.0' },
    entities: {
      projects: [], samples: [], ideas: [], notes: [], agentTasks: [], releases: [], feedback: [],
      kits: [entity('kit-1', 'Kit boom bap', {
        steps: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, false, false],
        bpm: 92, swing: 58, mapping: ['kick', 'hat', 'snare'],
      })],
      progressions: [entity('prog-1', 'Progression nocturne', {
        progression: [
          { name: 'Am', root: 9, notes: [69, 72, 76] },
          { name: 'F', root: 5, notes: [65, 69, 72] },
        ],
        melody: [69, 72, 76, 79],
      })],
      chops: [entity('chop-1', 'Chop piano', { slices: [{ index: 0, start: 0, end: 1 }, { index: 1, start: 1, end: 2 }] })],
      midiPatterns: [entity('midi-1', 'Pattern batterie', {
        bpm: 140,
        notes: [
          { note: 36, start: 0, duration: 0.25, velocity: 100, channel: 9 },
          { note: 38, start: 1, duration: 0.25, velocity: 90, channel: 9 },
        ],
      })],
      promoClips: [entity('promo-1', 'Clip vertical', { format: '9:16', durationSec: 30 })],
      battles: [entity('battle-1', 'Battle mix', { winner: 'B', blind: true })],
      patches: [entity('patch-1', 'Pad pluie', {
        patch: { wave: 'sawtooth', cutoff: 2400, resonance: 4, attack: 0.01, release: 0.4, detune: 7 },
      })],
      references: [entity('ref-1', 'Référence structure', {
        sections: [{ name: 'Intro', start: 0, end: 8, energy: 2 }, { name: 'Refrain', start: 8, end: 24, energy: 9 }],
        bpm: 120,
      })],
      hearingSessions: [entity('hear-1', 'Session longue', { minutes: 90, levelDbApprox: 88, dose: 1.4 })],
      plugins: [entity('plug-1', 'Plugin gratuit', { plugin: 'Surge XT', licence: 'GPL', version: '1.3' })],
      jamSessions: [entity('jam-1', 'Jam nocturne', { steps: [true, false, true, false], response: [57, 60, 64, 67] })],
      basses: [entity('bass-1', '808 glissante', {
        patch: { wave: 'sine', cutoff: 800 }, glide: 0.08, saturation: 0.3,
        notes: [{ note: 33, start: 0, duration: 1, velocity: 110 }, { note: 36, start: 2, duration: 0.5, velocity: 100 }],
      })],
      arrangements: [entity('arr-1', 'Structure pluie', {
        bpm: 120,
        sections: [
          { name: 'Intro', start: 0, end: 8, energy: 2 },
          { name: 'Couplet', start: 8, end: 24, energy: 5 },
          { name: 'Refrain', start: 24, end: 40, energy: 9 },
        ],
      })],
      transitions: [entity('trans-1', 'Riser avant refrain', { kind: 'riser', bpm: 140, durationBeats: 2 })],
      searches: [entity('search-1', 'Recherche pluie', { query: 'pluie', hits: ['Pluie sur zinc'] })],
      models: [entity('model-1', 'Benchmark local', { benchmark: 'mock', latencyMs: 42, routing: 'hybride' })],
      backups: [entity('backup-1', 'Backup chiffré', { counts: { samples: 3, ideas: 2 } })],
      melodies: [entity('mel-1', 'Motif cloches', { melody: [69, 72, 76, 79, 76] })],
      textures: [entity('tex-1', 'Nappe brume', { patch: { wave: 'triangle', cutoff: 1200, attack: 0.8, release: 1.2 } })],
      vinyl: [entity('vinyl-1', 'Vinyle doux', { preset: 'vinyle doux', wow: 0.4, noise: 0.2 })],
      repairs: [entity('repair-1', 'Réparation souffle', { role: 'audio', fileName: 'prise.wav' })],
      covers: [entity('cover-1', 'Pochette pluie', { format: '1:1', durationSec: 0 })],
      metadata: [entity('meta-1', 'Métadonnées pluie', { title: 'Pluie sur le périph', tags: ['beat', 'instrumental'], credits: 'Lorenzo' })],
      genres: [entity('genre-1', 'Fiche Boom bap', { genre: 'Boom bap', bpm: '85–95', rhythm: 'swing', harmony: 'mineur' })],
      agentMissions: [entity('mission-1', 'Mission : beat nocturne 92 BPM', {
        profile: { id: 'custom-1', name: 'Agent personnalisé', autonomy: 'semi-autonome', budgetTokens: 12000, routing: 'hybride' },
        mission: {
          brief: 'Créer un beat nocturne 92 BPM',
          maxIterations: 3,
          iterations: 1,
          status: 'terminée',
          budget: { tokens: 12000, minutes: 20 },
          steps: [
            { agentId: 'production', title: 'Planifier la mission', tool: 'search', status: 'faite', result: 'Plan prêt' },
            { agentId: 'batterie', title: 'Groove et kit', tool: 'kit', status: 'faite' },
            { agentId: 'critique', title: 'Critique et itération bornée', tool: 'create-note', status: 'à faire' },
          ],
          report: 'Mission : 2/3 étapes, 1 itération bornée.',
          audit: ['production · search · Planifier la mission', 'batterie · kit · Groove et kit'],
          debate: {
            topic: 'Créer un beat nocturne 92 BPM',
            proposals: [
              { agentId: 'production', proposal: 'Structure claire', confidence: 0.82, votes: 3 },
              { agentId: 'critique', proposal: 'Réduire les éléments concurrents', confidence: 0.76, votes: 2 },
            ],
            decision: 'Structure claire',
            objections: ['Risque de surcharge', 'Vérifier droits des samples'],
          },
        },
        audit: ['production · search · Planifier la mission'],
        debate: { topic: 'x', proposals: [], decision: 'Structure claire', objections: [] },
      })],
      ...Object.fromEntries(PHASE67_COLLECTIONS.map((collection) => [
        collection,
        [entity(`${collection}-1`, `Entité ${collection}`, { phase: collection })],
      ])),
      ...entities,
    },
  };
}

describe('CrewLink phases 3 à 5 : format 1 générique, rétrocompatible', () => {
  it('lit les collections génériques phases 3 à 8 et les résume', () => {
    const parsed = parseCrewLink(phase345Bundle());
    const summary = summarizeCrewLink(parsed);
    expect(CREW_MODULE_COLLECTIONS).toHaveLength(56);
    expect(summary.moduleTotal).toBe(50);
    expect(summary.agentMissions).toBe(1);
    for (const collection of CREW_MODULE_COLLECTIONS.slice(0, 50)) {
      expect(summary.modules[collection], collection).toBe(1);
      expect(parsed.entities[collection][0].updatedAt).toBe(NOW);
    }
    for (const collection of CREW_MODULE_COLLECTIONS.slice(50)) {
      expect(summary.modules[collection], collection).toBe(0);
    }
  });

  it('un bundle phase 1 ou 2 sans collections génériques reste lisible', () => {
    const v1 = {
      app: 'CrewOS', kind: 'crewlink', format: 1, exportedAt: NOW, source: { app: 'CrewOS' },
      entities: { projects: [], samples: [], ideas: [], notes: [], agentTasks: [], releases: [], feedback: [] },
    };
    const parsed = parseCrewLink(v1);
    expect(summarizeCrewLink(parsed).moduleTotal).toBe(0);
    expect(parsed.entities.kits).toEqual([]);
    expect(parsed.entities.agentMissions).toEqual([]);
    expect(() => parseCrewLink({ ...v1, format: 2 })).toThrow(/version non prise en charge/);
  });

  it('ignore les collections exclues ou inconnues (pas d’AcousticRoom ni ChallengeRoom)', () => {
    const parsed = parseCrewLink(phase345Bundle({
      acousticRooms: [entity('ac-1', 'Salle acoustique')],
      challengeRooms: [entity('ch-1', 'Défi')],
      livePads: [entity('pad-1', 'Pads')],
    }));
    const text = serializeCrewLink(parsed);
    expect(text).not.toContain('acousticRooms');
    expect(text).not.toContain('challengeRooms');
    expect(text).not.toContain('livePads');
  });

  it('round-trip stable et forme fil compatible lecteur CrewOS', () => {
    const once = parseCrewLink(phase345Bundle({
      grooves: [{
        id: 'grv-1', name: 'Pocket', bpm: 92, swing: 58, tags: ['boom bap'], updatedAt: NOW,
      }],
      feedback: [{
        id: 'fb-1', targetType: 'genre', targetId: 'trap', liked: true,
        corrections: { bpm: 92 }, createdAt: NOW,
      }],
    }));
    const text = serializeCrewLink(once);
    expect(parseCrewLinkText(text)).toEqual(once);
    const wire = JSON.parse(text) as { entities: Record<string, Array<Record<string, unknown>>> };
    // CrewOS exige updatedAt numérique et la forme générique complète.
    for (const collection of [...CREW_MODULE_COLLECTIONS.slice(0, 50), 'grooves'] as string[]) {
      const item = wire.entities[collection][0];
      expect(typeof item.updatedAt, collection).toBe('number');
      expect(typeof item.title, collection).toBe('string');
      expect(typeof item.status, collection).toBe('string');
      expect(typeof item.notes, collection).toBe('string');
      expect(Array.isArray(item.tags), collection).toBe(true);
      expect(Array.isArray(item.linkedIds), collection).toBe(true);
      expect(typeof item.data, collection).toBe('object');
    }
    expect(typeof wire.entities.feedback[0].createdAt).toBe('number');
    expect(typeof wire.entities.feedback[0].corrections).toBe('string');
    expect(wire.entities.feedback[0].correctionsMap).toEqual({ bpm: 92 });
  });
});

describe('CrewLink phases 3 à 5 : validation hostile de data', () => {
  it('retire secrets, paroles, état complet, blobs, chemins, e-mails et URLs non https', () => {
    const hostileData = JSON.parse(JSON.stringify({
      apiKey: 'sk-secret',
      accessToken: 'tok-secret',
      password: 'hunter2',
      lyrics: 'paroles à ne pas transporter',
      state: { settings: { aiApiKey: 'sk-state' } },
      stateBefore: { notes: [] },
      blobKey: 'blob-123',
      base64: 'AAAA',
      fileName: '../../etc/passwd',
      contact: 'ecris à nadia@example.com vite',
      lienHttp: 'http://example.com/x',
      lienCreds: 'https://user:pass@example.com/x',
      lienOk: 'https://example.com/beat',
      blob: 'A'.repeat(600),
      budget: { tokens: 12000, minutes: 20 },
      nested: { token: 'abc', keep: 'oui' },
    })) as Record<string, unknown>;
    hostileData['__proto__'] = { polluted: true };
    const parsed = parseCrewLink(phase345Bundle({
      kits: [entity('kit-x', 'Kit hostile', hostileData)],
      backups: [entity('backup-x', 'Backup hostile', { state: { tout: true }, counts: { samples: 1 } })],
    }));
    const text = serializeCrewLink(parsed);
    expect(text).not.toContain('sk-secret');
    expect(text).not.toContain('tok-secret');
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('paroles à ne pas transporter');
    expect(text).not.toContain('lyrics');
    expect(text).not.toContain('sk-state');
    expect(text).not.toContain('blob-123');
    expect(text).not.toContain('nadia@example.com');
    expect(text).not.toContain('http://example.com');
    expect(text).not.toContain('user:pass');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const data = parsed.entities.kits[0].data;
    expect(data.fileName).toBe('passwd');
    expect(data.lienOk).toBe('https://example.com/beat');
    expect(data.contact).toContain('[e-mail retiré]');
    // Le budget de mission en « tokens » n'est pas un secret.
    expect(data.budget).toEqual({ tokens: 12000, minutes: 20 });
    expect(data.nested).toEqual({ keep: 'oui' });
    expect(parsed.entities.backups[0].data).toEqual({ counts: { samples: 1 } });
  });

  it('borne quotas, profondeur, tableaux et chaînes de data', () => {
    expect(() => parseCrewLink(phase345Bundle({
      kits: Array.from({ length: 201 }, (_, i) => entity(`kit-${i}`, 'x')),
    }))).toThrow(/trop d’éléments/);
    expect(() => parseCrewLink(phase345Bundle({
      agentMissions: Array.from({ length: 101 }, (_, i) => entity(`m-${i}`, 'x')),
    }))).toThrow(/trop d’éléments/);
    expect(() => parseCrewLink(phase345Bundle({
      backups: Array.from({ length: 51 }, (_, i) => entity(`b-${i}`, 'x')),
    }))).toThrow(/trop d’éléments/);

    let deep: Record<string, unknown> = { leaf: 'trop profond' };
    for (let i = 0; i < 12; i++) deep = { level: deep };
    const parsed = parseCrewLink(phase345Bundle({
      searches: [entity('s-x', 'Recherche', {
        deep,
        hits: Array.from({ length: 1000 }, (_, i) => `hit ${i}`),
        long: 'mot '.repeat(3000),
      })],
      kits: [entity('dup', 'Premier'), entity('dup', 'Second')],
    }));
    const data = parsed.entities.searches[0].data;
    expect(JSON.stringify(data)).not.toContain('trop profond');
    expect((data.hits as unknown[]).length).toBeLessThanOrEqual(256);
    expect((data.long as string).length).toBeLessThanOrEqual(2000);
    expect(parsed.entities.kits).toHaveLength(1);
    expect(parsed.entities.kits[0].title).toBe('Premier');
  });

  it('une entité générique sans titre est refusée, data illisible devient vide', () => {
    expect(() => parseCrewLink(phase345Bundle({
      kits: [{ id: 'k', status: 'x', notes: '', tags: [], linkedIds: [], data: {}, updatedAt: NOW_MS }],
    }))).toThrow(/titre kits/);
    const parsed = parseCrewLink(phase345Bundle({
      kits: [{ ...entity('k', 'Kit'), data: 'pas un objet' }],
    }));
    expect(parsed.entities.kits[0].data).toEqual({});
  });

  it('lit aussi les entités phase 2 sous forme générique CrewOS', () => {
    const parsed = parseCrewLink(phase345Bundle({
      grooves: [entity('grv-g', 'Groove CrewOS', { steps: [true, false, true, false], bpm: 92, swing: 58 })],
      rights: [
        entity('r-g1', 'Sample à vérifier', { splits: [], clearance: 'à vérifier' }),
        entity('r-g2', 'Sample cleared', { clearance: 'cleared' }),
      ],
      mixChecks: [entity('mix-g', 'Mix CrewOS', { role: 'morceau', fileName: 'mix.wav' })],
    }));
    expect(parsed.entities.grooves[0]).toMatchObject({ name: 'Groove CrewOS', bpm: 92, swing: 58, pattern: 'x.x.' });
    expect(parsed.entities.rights.map((r) => r.status)).toEqual(['unknown', 'cleared']);
    expect(rightsAlerts(parsed)).toHaveLength(1);
    expect(parsed.entities.mixChecks[0].title).toBe('Mix CrewOS');
  });
});

describe('CrewLink phases 3 à 5 : conversions et actions sûres', () => {
  it('résumés, briefs et patch tempo/tonalité bornés', () => {
    const parsed = parseCrewLink(phase345Bundle());
    expect(progressionChords(parsed.entities.progressions[0])).toEqual(['Am', 'F']);
    expect(moduleDataSummary('progressions', parsed.entities.progressions[0])).toContain('Am – F');
    expect(moduleToBriefText('kits', parsed.entities.kits[0])).toContain('DrumLab');
    expect(moduleProjectPatch('kits', parsed.entities.kits[0])).toEqual({ bpm: 92, swing: 58 });
    // Fourchette GenreAtlas « 85–95 » -> 90.
    expect(moduleProjectPatch('genres', parsed.entities.genres[0]).bpm).toBe(90);
    expect(moduleProjectPatch('transitions', parsed.entities.transitions[0]).bpm).toBe(140);
  });

  it('notes MIDI/mélodie/progression/pas normalisées, rien d’inventé', () => {
    const parsed = parseCrewLink(phase345Bundle());
    expect(moduleNotes('midiPatterns', parsed.entities.midiPatterns[0])).toEqual([
      { step: 0, len: 1, pitch: 36, vel: 100 / 127 },
      { step: 4, len: 1, pitch: 38, vel: 90 / 127 },
    ]);
    expect(moduleNotes('melodies', parsed.entities.melodies[0]).map((n) => n.pitch))
      .toEqual([69, 72, 76, 79, 76]);
    expect(moduleNotes('progressions', parsed.entities.progressions[0])).toHaveLength(6);
    expect(moduleNotes('kits', parsed.entities.kits[0])).toHaveLength(4);
    expect(moduleNotes('promoClips', parsed.entities.promoClips[0])).toEqual([]);
  });

  it('applique notes, structure, patch et transition sans remplacer l’existant', () => {
    const parsed = parseCrewLink(phase345Bundle());
    const project = newProject('Beat test');
    const patternsBefore = project.patterns.length;
    const sectionsBefore = project.sections.length;

    const notes = applyModuleNotesToProject(project, 'melodies', parsed.entities.melodies[0]);
    expect(notes?.noteCount).toBe(5);
    expect(project.patterns).toHaveLength(patternsBefore + 1);
    expect(project.sections).toHaveLength(sectionsBefore + 1);

    const sections = arrangementSections(parsed.entities.arrangements[0]);
    expect(sections.map((s) => [s.name, s.bars])).toEqual([
      ['Intro', 4], ['Couplet', 8], ['Refrain', 8],
    ]);
    expect(applyArrangementToProject(project, parsed.entities.arrangements[0])?.sectionCount).toBe(3);
    expect(project.sections.map((s) => s.name)).toEqual(['Intro', 'Couplet', 'Refrain']);

    const patch = applyPatchToProject(project, 'patches', parsed.entities.patches[0]);
    expect(patch?.trackName).toBeTruthy();
    const synth = project.tracks.find((t) => t.name === patch?.trackName)?.synth;
    expect(synth).toMatchObject({ wave1: 'sawtooth', cutoff: 2400, preset: 'Pad pluie' });

    const bass = applyPatchToProject(project, 'basses', parsed.entities.basses[0]);
    const bassPatch = project.tracks.find((t) => t.name === bass?.trackName)?.bass;
    expect(bassPatch?.glide).toBeCloseTo(0.08);
    expect(bassPatch?.drive).toBeCloseTo(0.3);

    const transition = applyTransitionToProject(project, parsed.entities.transitions[0]);
    expect(transition?.fx).toBe('riser');
    expect(project.sections[project.sections.length - 1].fx.riser).toBe(true);
  });
});

describe('CrewLink phase 5 : missions AgentOS et export retour', () => {
  it('vue mission : plan, débat, audit, budget', () => {
    const mission = parseCrewLink(phase345Bundle()).entities.agentMissions[0];
    const view = missionView(mission);
    expect(view.brief).toBe('Créer un beat nocturne 92 BPM');
    expect(view.steps).toHaveLength(3);
    expect(view.budgetTokens).toBe(12000);
    expect(view.budgetMinutes).toBe(20);
    expect(view.debate?.decision).toBe('Structure claire');
    expect(view.debate?.proposals).toHaveLength(2);
    expect(view.audit.length).toBeGreaterThan(0);
    const brief = missionToBriefText(mission);
    expect(brief).toContain('Plan :');
    expect(brief).toContain('Débat :');
    expect(brief).toContain('Budget borné : 12000 tokens');
    expect(brief).toContain('Audit :');
  });

  it('export retour : collections renvoyées, entités générées, feedback mission', () => {
    const received = parseCrewLink(phase345Bundle());
    const project = newProject('Beat retour');
    project.genre = 'trap';
    const modules = Object.fromEntries(
      CREW_MODULE_COLLECTIONS.map((c) => [c, received.entities[c]]),
    ) as Record<CrewModuleCollection, typeof received.entities.kits>;
    const out = createCrewLinkBundle({
      project, samples: [], modules, now: new Date(NOW),
    });
    // Générées depuis le projet.
    expect(out.entities.kits.some((k) => k.id === `kit-${project.id}`)).toBe(true);
    expect(out.entities.arrangements.some((a) => a.id === `arrangement-${project.id}`)).toBe(true);
    expect(out.entities.metadata.some((m) => m.id === `metadata-${project.id}`)).toBe(true);
    // Reçues renvoyées.
    expect(out.entities.progressions).toHaveLength(1);
    expect(out.entities.melodies).toHaveLength(1);
    // Retour mission : rapport + métriques + feedback.
    const report = out.entities.agentMissions.find((m) => m.id === `beatcrew-return-${project.id}`);
    expect(report?.status).toBe('rapport');
    expect(report?.data).toMatchObject({
      projectId: project.id,
      bpm: Math.round(project.bpm),
      sectionCount: project.sections.length,
      missionIds: ['mission-1'],
    });
    expect(out.entities.agentMissions.some((m) => m.id === 'mission-1')).toBe(true);
    const feedback = out.entities.feedback.find((f) => f.targetType === 'agentMission');
    expect(feedback?.targetId).toBe('mission-1');
    expect(feedback?.corrections?.bpm).toBe(Math.round(project.bpm));
    expect(serializeCrewLink(out)).not.toMatch(/apiKey|password|lyrics/i);
  });

  it('export au quota : les entités générées ne font pas échouer le bundle', () => {
    const project = newProject('Beat quota');
    const kits = Array.from({ length: 200 }, (_, i) => ({
      id: `kit-${i}`, title: `Kit ${i}`, status: 'en cours', notes: '',
      tags: [], linkedIds: [], data: {}, updatedAt: NOW,
    }));
    const out = createCrewLinkBundle({
      project, samples: [], modules: { kits }, now: new Date(NOW),
    });
    expect(out.entities.kits).toHaveLength(200);
    expect(out.entities.kits[0].id).toBe(`kit-${project.id}`);
  });
});
