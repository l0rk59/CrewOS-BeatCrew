import { describe, expect, it } from 'vitest';
import { newProject } from '../src/core/project';
import {
  createCrewLinkBundle,
  grooveProjectPatch,
  grooveToBriefText,
  grooveToProject,
  mixCheckFromProject,
  mixCheckToBriefText,
  parseCrewLink,
  parseCrewLinkText,
  rightsAlerts,
  rightsAlertText,
  serializeCrewLink,
  snapshotFromProject,
  snapshotToText,
  summarizeCrewLink,
} from '../src/integration/crewos';

const NOW = '2026-12-16T00:00:00.000Z';

function phase2Bundle(entities: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: 'CrewOS',
    kind: 'crewlink',
    format: 1,
    exportedAt: NOW,
    source: { app: 'CrewOS', version: '0.2.0' },
    entities: {
      projects: [], samples: [], ideas: [], notes: [], agentTasks: [], releases: [], feedback: [],
      mixChecks: [{
        id: 'mix-1', title: 'Mix pluie', projectId: 'proj-1', status: 'à retravailler', score: 72,
        loudnessLufs: -11.2, truePeakDb: -0.8, dynamicRangeLu: 6.5, stereoWidth: 0.8,
        issues: ['Basse trop présente à 60 Hz', 'Hats agressifs'], updatedAt: NOW,
      }],
      grooves: [{
        id: 'grv-1', name: 'Pocket pluie', bpm: 142, swing: 62, swingUnit: 1, family: 'boom bap',
        pocket: 0.7, humanize: 0.3, kickDensity: 0.25, hatDensity: 0.8,
        pattern: 'x..x....x..x....', tags: ['trap'], updatedAt: NOW,
      }],
      fieldRecordings: [{
        id: 'fld-1', name: 'Pluie sur zinc', location: 'Toit', duration: 42, sampleRate: 48000,
        sampleId: 'smp-1', tags: ['pluie'], updatedAt: NOW,
      }],
      rights: [
        { id: 'r-1', title: 'Sample piano', projectId: 'proj-1', kind: 'sample', status: 'cleared', updatedAt: NOW },
        { id: 'r-2', title: 'Boucle vinyle', projectId: 'proj-1', kind: 'sample', status: 'pending', updatedAt: NOW },
        { id: 'r-3', title: 'Autre projet', projectId: 'proj-2', status: 'uncleared', updatedAt: NOW },
      ],
      stems: [{
        id: 'stm-1', name: 'Drums', projectId: 'proj-1', role: 'drums', format: 'wav',
        sampleRate: 48000, bitDepth: 24, channels: 2, duration: 96, fileRef: 'drums.wav', updatedAt: NOW,
      }],
      collab: [{
        id: 'col-1', title: 'Session avec N.', projectId: 'proj-1', participants: ['Nadia'],
        status: 'active', padMapping: [{ pad: 'A1', label: 'Kick' }, { pad: 'A2', label: 'Snare' }],
        updatedAt: NOW,
      }],
      listings: [{
        id: 'lst-1', title: 'Beat pluie', projectId: 'proj-1', platform: 'BeatStars', status: 'live',
        priceAmount: 29.99, currency: 'eur', url: 'https://example.com/beat/pluie', updatedAt: NOW,
      }],
      snapshots: [{
        id: 'snp-1', title: 'Pluie', projectId: 'proj-1', label: 'Avant mix', bpm: 142, key: 'Fm',
        genre: 'trap', swing: 62, trackCount: 12, patternCount: 4, sectionCount: 3, sampleCount: 5,
        createdAt: NOW, updatedAt: NOW,
      }],
      ...entities,
    },
  };
}

describe('CrewLink phase 2 : format 1 étendu, rétrocompatible', () => {
  it('lit les huit entités phase 2 et les résume', () => {
    const parsed = parseCrewLink(phase2Bundle());
    expect(summarizeCrewLink(parsed)).toMatchObject({
      mixChecks: 1, grooves: 1, fieldRecordings: 1, rights: 3, rightsAlerts: 2,
      stems: 1, collab: 1, listings: 1, snapshots: 1,
    });
    expect(parsed.entities.listings[0].currency).toBe('EUR');
    expect(parsed.entities.collab[0].padMapping).toEqual([
      { pad: 'A1', label: 'Kick' }, { pad: 'A2', label: 'Snare' },
    ]);
  });

  it('un bundle phase 1 sans entités phase 2 reste lisible (listes vides)', () => {
    const v1 = {
      app: 'CrewOS', kind: 'crewlink', format: 1, exportedAt: NOW, source: { app: 'CrewOS' },
      entities: { projects: [], samples: [], ideas: [], notes: [], agentTasks: [], releases: [], feedback: [] },
    };
    const parsed = parseCrewLink(v1);
    expect(parsed.entities.mixChecks).toEqual([]);
    expect(parsed.entities.grooves).toEqual([]);
    expect(parsed.entities.rights).toEqual([]);
    expect(parsed.entities.snapshots).toEqual([]);
    expect(summarizeCrewLink(parsed).rightsAlerts).toBe(0);
  });

  it('le format 2 reste refusé proprement, pas deviné', () => {
    expect(() => parseCrewLink({ ...phase2Bundle(), format: 2 })).toThrow(/version non prise en charge/);
  });

  it('round-trip phase 2 stable', () => {
    const once = parseCrewLink(phase2Bundle());
    expect(parseCrewLinkText(serializeCrewLink(once))).toEqual(once);
  });

  it('les paroles historiques des idées sont abandonnées à la frontière', () => {
    const parsed = parseCrewLink(phase2Bundle({
      ideas: [{ id: 'i-1', title: 'Idée', lyrics: 'texte à ne pas transporter', sampleIds: [], updatedAt: NOW }],
    }));
    expect(serializeCrewLink(parsed)).not.toContain('texte à ne pas transporter');
    expect(serializeCrewLink(parsed)).not.toContain('lyrics');
  });
});

describe('CrewLink phase 2 : validation hostile', () => {
  it('abandonne secrets, e-mails, chemins et URLs non https ou avec identifiants', () => {
    const parsed = parseCrewLink(phase2Bundle({
      rights: [{ id: 'r-x', title: 'Droit', status: 'cleared', apiKey: 'sk-secret', notes: 'ok', updatedAt: NOW }],
      collab: [{
        id: 'c-x', title: 'Session', participants: ['Nadia', 'nadia@example.com'],
        padMapping: [{ pad: 'A1', label: 'Kick', token: 'abc' }, { pad: 'A1', label: 'Doublon' }],
        updatedAt: NOW,
      }],
      stems: [{ id: 's-x', name: 'Bass', fileRef: '../../etc/passwd', updatedAt: NOW }],
      listings: [
        { id: 'l-1', title: 'HTTP', url: 'http://example.com/x', updatedAt: NOW },
        { id: 'l-2', title: 'Creds', url: 'https://user:pass@example.com/x', updatedAt: NOW },
        { id: 'l-3', title: 'JS', url: 'javascript:alert(1)', updatedAt: NOW },
      ],
    }));
    const text = serializeCrewLink(parsed);
    expect(text).not.toContain('sk-secret');
    expect(text).not.toContain('nadia@example.com');
    expect(parsed.entities.collab[0].participants).toEqual(['Nadia']);
    expect(parsed.entities.collab[0].padMapping).toEqual([{ pad: 'A1', label: 'Kick' }]);
    expect(parsed.entities.stems[0].fileRef).toBe('passwd');
    expect(parsed.entities.listings.map((l) => l.url)).toEqual([undefined, undefined, undefined]);
  });

  it('un statut de droits illisible devient unknown et alerte, jamais cleared', () => {
    const parsed = parseCrewLink(phase2Bundle({
      rights: [
        { id: 'r-1', title: 'Flou', status: 'probablement ok', updatedAt: NOW },
        { id: 'r-2', title: 'Sans statut', updatedAt: NOW },
        { id: 'r-3', title: 'Expiré FR', status: 'expiré', updatedAt: NOW },
      ],
    }));
    expect(parsed.entities.rights.map((r) => r.status)).toEqual(['unknown', 'unknown', 'expired']);
    expect(rightsAlerts(parsed)).toHaveLength(3);
  });

  it('borne quotas, listes et nombres', () => {
    expect(() => parseCrewLink(phase2Bundle({
      grooves: Array.from({ length: 201 }, (_, i) => ({ id: `g-${i}`, name: 'x', tags: [], updatedAt: NOW })),
    }))).toThrow(/trop d’éléments/);
    const parsed = parseCrewLink(phase2Bundle({
      mixChecks: [{
        id: 'm', title: 'M', score: 999, loudnessLufs: 42, truePeakDb: 99,
        issues: Array.from({ length: 80 }, (_, i) => `point ${i}`), updatedAt: NOW,
      }],
      grooves: [{ id: 'g', name: 'G', bpm: 9999, swing: 99, pocket: 7, tags: [], updatedAt: NOW }],
    }));
    expect(parsed.entities.mixChecks[0]).toMatchObject({ score: 100, loudnessLufs: 0, truePeakDb: 3 });
    expect(parsed.entities.mixChecks[0].issues).toHaveLength(32);
    expect(parsed.entities.grooves[0]).toMatchObject({ bpm: 400, swing: 75, pocket: 1 });
  });
});

describe('CrewLink phase 2 : conversions et alertes', () => {
  it('alerte droits filtrée par projet, texte explicite', () => {
    const parsed = parseCrewLink(phase2Bundle());
    expect(rightsAlerts(parsed, 'proj-1').map((r) => r.id)).toEqual(['r-2']);
    expect(rightsAlerts(parsed)).toHaveLength(2);
    expect(rightsAlertText(rightsAlerts(parsed, 'proj-1'))).toContain('Boucle vinyle');
    expect(rightsAlertText([])).toBe('');
  });

  it('MixCheck devient un brief agents avec checklist', () => {
    const check = parseCrewLink(phase2Bundle()).entities.mixChecks[0];
    const brief = mixCheckToBriefText(check);
    expect(brief).toContain('Checklist à corriger');
    expect(brief).toContain('- [ ] Basse trop présente à 60 Hz');
    expect(brief).toContain('-11.2 LUFS');
  });

  it('groove : patch projet borné, nouveau projet et brief', () => {
    const groove = parseCrewLink(phase2Bundle()).entities.grooves[0];
    expect(grooveProjectPatch(groove)).toEqual({ bpm: 142, swing: 62, swingUnit: 1 });
    const project = grooveToProject(groove);
    expect(project.bpm).toBe(142);
    expect(project.swing).toBe(62);
    expect(grooveToBriefText(groove)).toContain('GrooveDNA CrewOS : Pocket pluie');
    expect(grooveProjectPatch({ ...groove, bpm: 999, swing: 10 })).toEqual({ bpm: 240, swing: 50, swingUnit: 1 });
  });

  it('snapshot affichable en texte', () => {
    const snapshot = parseCrewLink(phase2Bundle()).entities.snapshots[0];
    expect(snapshotToText(snapshot)).toContain('TimeCapsule : Pluie');
    expect(snapshotToText(snapshot)).toContain('12 piste(s)');
  });
});

describe('CrewLink phase 2 : export BeatCrew enrichi', () => {
  it('exporte snapshot, groove du projet et renvoie les droits reçus revalidés', () => {
    const project = newProject('Beat test');
    project.genre = 'trap';
    project.swing = 58;
    const received = parseCrewLink(phase2Bundle());
    const out = createCrewLinkBundle({
      project,
      samples: [],
      now: new Date(NOW),
      phase2: { rights: received.entities.rights, stems: received.entities.stems },
    });
    expect(out.entities.snapshots[0]).toMatchObject({ projectId: project.id, title: 'Beat test', swing: 58 });
    expect(out.entities.grooves[0]).toMatchObject({ bpm: Math.round(project.bpm), swing: 58, tags: ['trap'] });
    expect(out.entities.rights).toHaveLength(3);
    expect(out.entities.stems).toHaveLength(1);
    expect(out.entities.mixChecks).toEqual([]); // aucune mesure : pas de MixCheck inventé
    expect(serializeCrewLink(out)).not.toMatch(/apiKey|secret|token/i);
  });

  it('MixCheck exporté seulement si des scores d’écoute existent', () => {
    const project = newProject('Beat écouté');
    expect(mixCheckFromProject(project, new Date(NOW))).toBeNull();
    project.crew = {
      energy: 0.5, complexity: 0.5, seed: 1, structure: 'loop',
      review: { basse: 45, hats: 82, espace: 70 },
    };
    const check = mixCheckFromProject(project, new Date(NOW));
    expect(check?.score).toBe(66);
    expect(check?.issues).toEqual(['basse : 45/100 à retravailler']);
    const snapshot = snapshotFromProject(project, new Date(NOW));
    expect(snapshot.trackCount).toBe(project.tracks.length);
  });
});
