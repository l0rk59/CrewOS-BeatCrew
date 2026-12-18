// Vague 3 — Agents / THE Brain : complétude des 12 rôles sur briefs monde,
// critique adverse qui change le résultat, goût appris des corrections,
// routage hybride avec repli local, missions bornées. Aucun faux LLM :
// tout est mesuré sur les notes/événements réels des moteurs locaux.

import { describe, expect, it } from 'vitest';
import { produceBeat, reviseBeat } from '../src/agents/producer';
import { CREW, type AgentContext, type AgentEvent, type AgentId, type Brief } from '../src/agents/types';
import { SampleStore } from '../src/audio/samples';
import { reviewProject } from '../src/agents/music/critic';

function ctx(events: AgentEvent[] = []): AgentContext {
  let id = 0;
  return {
    samples: new SampleStore(),
    log: (agent, kind, text, detail, ai) => events.push({ id: id++, agent, kind, text, detail, ai, time: Date.now() }),
  };
}

const WORLD_BRIEFS: Array<{ label: string; brief: Brief }> = [
  { label: 'drill', brief: { genre: 'drill', mood: 'sombre', prompt: 'drill sombre piano', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 42 } },
  { label: 'amapiano', brief: { genre: 'amapiano', mood: 'énergique', prompt: 'amapiano log drum', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 42 } },
  { label: 'raga', brief: { genre: 'trap', mood: 'planant', prompt: 'raga du soir tala tabla sitar', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 42 } },
  { label: 'maqâm', brief: { genre: 'trap', mood: 'mélancolique', prompt: 'maqâm bayati oud darbuka', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 42 } },
  { label: 'flamenco', brief: { genre: 'trap', mood: 'énergique', prompt: 'flamenco compas palmas guitare', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 42 } },
  { label: 'jazz', brief: { genre: 'rnb', mood: 'chill', prompt: 'jazz feutré piano électrique', structure: 'song', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 42 } },
  { label: 'house boucle', brief: { genre: 'house', mood: 'énergique', prompt: 'house dansante', structure: 'loop', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 42 } },
];

describe('vague 3 — les 12 rôles produisent et rendent compte (briefs monde)', () => {
  for (const { label, brief } of WORLD_BRIEFS) {
    it(`${label} : chaque agent émet au moins un événement, les parties jouées ont des notes`, async () => {
      const events: AgentEvent[] = [];
      const p = await produceBeat(brief, ctx(events));
      const speaking = new Set(events.map((e) => e.agent));
      for (const id of Object.keys(CREW) as AgentId[]) {
        expect(speaking.has(id), `${label} : ${id} silencieux`).toBe(true);
      }
      // Subby et Kicko rendent compte avec des faits (done), pas du décor.
      expect(events.some((e) => e.agent === 'bass' && e.kind === 'done')).toBe(true);
      expect(events.some((e) => e.agent === 'drums' && e.kind === 'done')).toBe(true);
      expect(events.some((e) => e.agent === 'arranger' && e.kind === 'done')).toBe(true);
      // Le digger explique son absence de sample au lieu de disparaître.
      expect(events.some((e) => e.agent === 'digger' && /sampling désactivé/i.test(e.text))).toBe(true);
      // Notes réelles par rôle porteur.
      const notesOf = (role: string) => p.tracks.filter((t) => t.role === role)
        .reduce((n, t) => n + p.patterns.reduce((m, pt) => m + (pt.notes[t.id]?.length ?? 0), 0), 0);
      expect(notesOf('bass')).toBeGreaterThan(0);
      expect(notesOf('chords') + notesOf('pad')).toBeGreaterThan(0);
      const drumNotes = p.tracks.filter((t) => t.kind === 'drum')
        .reduce((n, t) => n + p.patterns.reduce((m, pt) => m + (pt.notes[t.id]?.length ?? 0), 0), 0);
      expect(drumNotes).toBeGreaterThan(0);
      // Moteur honnête dans le fil : local, 0 €, aucun faux LLM.
      const final = events.filter((e) => e.agent === 'producer' && e.kind === 'done').at(-1);
      expect(final?.detail).toMatch(/équipe locale déterministe/);
      expect(events.every((e) => !e.ai)).toBe(true);
    }, 30000);
  }

  it('jazz déclenche le blueprint monde jazz-classique (pas un rnb déguisé)', async () => {
    const p = await produceBeat(WORLD_BRIEFS[5].brief, ctx());
    expect(p.crew?.worldDeep?.blueprintId).toBe('jazz-classique');
  }, 30000);
});

describe('vague 3 — écoute → retouche : Critik mesure avant/après', () => {
  it('la retouche journalise les scores réels avant et après, sans fausse validation', async () => {
    const p = await produceBeat(WORLD_BRIEFS[0].brief, ctx());
    const events: AgentEvent[] = [];
    const r = await reviseBeat(p, 'nouvelle mélodie plus simple', ctx(events), 7);
    const critic = events.filter((e) => e.agent === 'critic');
    expect(critic.length).toBeGreaterThanOrEqual(2);
    expect(critic[0].text).toMatch(/avant retouche/);
    expect(critic.at(-1)!.text).toMatch(/après retouche|Relance retenue/);
    // Les scores annoncés après sont ceux mesurés sur le projet livré.
    const measured = reviewProject(r.project, { lockExpected: false });
    expect(r.project.crew?.review?.harmonie).toBe(measured.scores.harmonie);
    expect(events.some((e) => /validée par Critik/.test(e.text))).toBe(false);
    // Le rééquilibrage du mix consécutif est dit, pas silencieux.
    expect(events.some((e) => e.agent === 'mix')).toBe(true);
  }, 30000);

  it('sample demandé sans moteur audio : refus honnête, pas de variation déguisée', async () => {
    const p = await produceBeat(WORLD_BRIEFS[6].brief, ctx());
    const events: AgentEvent[] = [];
    const r = await reviseBeat(p, 'digge un nouveau sample', ctx(events), 7);
    expect(r.summary).toMatch(/sample impossible/);
    expect(events.some((e) => e.agent === 'digger' && e.kind === 'warn' && /pas de moteur audio/i.test(e.text))).toBe(true);
    const melodyBefore = p.tracks.find((t) => t.role === 'melody');
    if (melodyBefore) {
      expect(r.project.patterns[0].notes[melodyBefore.id]).toEqual(p.patterns[0].notes[melodyBefore.id]);
    }
  }, 30000);
});

import {
  biasFor, correctionLeans, crewTastePrompt, emptyTaste, normalizeTaste,
  recordCorrection, recordManualLocks,
} from '../src/agents/taste';
import { defaultEffectsRackState, learnManualCorrection, suggestEffects } from '../src/integration/effects-rack';

describe('vague 3 — goût : retouches et verrous influencent la suite (avant/après)', () => {
  const brief: Brief = { genre: 'trap', mood: 'sombre', structure: 'loop', sampling: 'off', complexity: 0.6, energy: 0.6, seed: 11 };

  it('« plus simple / plus calme » répété baisse mesurablement complexité et énergie', async () => {
    const before = await produceBeat(brief, ctx());
    let taste = emptyTaste();
    for (let i = 0; i < 4; i++) {
      taste = recordCorrection(taste, 'trap', 'plus simple et plus calme').taste;
    }
    const bias = biasFor(taste, 'trap')!;
    expect(bias.complexityLean).toBeLessThan(0);
    expect(bias.energyLean).toBeLessThan(0);
    const events: AgentEvent[] = [];
    const after = await produceBeat({ ...brief, taste: bias }, ctx(events));
    expect(after.crew!.complexity).toBeLessThan(before.crew!.complexity - 0.1);
    expect(after.crew!.energy).toBeLessThan(before.crew!.energy - 0.1);
    expect(events.some((e) => e.agent === 'director' && /retouches précédentes/.test(e.text))).toBe(true);
    // Un autre style n'est pas contaminé.
    expect(biasFor(taste, 'house')).toBeUndefined();
    // Le goût survit à la relecture stockage (frontière normalizeTaste).
    expect(biasFor(normalizeTaste(JSON.parse(JSON.stringify(taste))), 'trap')?.complexityLean)
      .toBe(bias.complexityLean);
  }, 30000);

  it('correctionLeans ne devine rien hors vocabulaire directionnel', () => {
    expect(correctionLeans('refais la batterie').labels).toEqual([]);
    expect(correctionLeans('plus chargé et plus énergique').complexity).toBe(1);
    // Suite 3 : antonymes/négations appris dans le bon sens, jamais à l'envers.
    expect(correctionLeans('moins de rolls').complexity).toBe(-1);
    expect(correctionLeans('pas de rolls').complexity).toBe(-1);
    expect(correctionLeans('pas plus simple').labels).toEqual([]);
    expect(correctionLeans('moins énergique').energy).toBe(-1);
    expect(correctionLeans('trop chargé').complexity).toBe(-1);
  });

  it('verrous manuels reverb/delay : le mix du prochain beat tend vers les valeurs verrouillées', async () => {
    const base = await produceBeat(brief, ctx());
    const locked = {
      ...base,
      tracks: base.tracks.map((t) => t.role === 'melody'
        ? { ...t, mixer: { ...t.mixer, reverb: 0.9, delay: 0.8, lockedFxParams: ['reverb', 'delay'] } }
        : t),
    };
    const { taste, learned } = recordManualLocks(emptyTaste(), locked);
    expect(learned.length).toBe(2);
    const bias = biasFor(taste, 'trap')!;
    expect(bias.fx?.reverb).toBeCloseTo(0.9);
    const meanSend = (p: Awaited<ReturnType<typeof produceBeat>>, key: 'reverb' | 'delay') => {
      const melodic = p.tracks.filter((t) => ['melody', 'chords', 'counter', 'pad', 'arp'].includes(t.role));
      return melodic.reduce((a, t) => a + t.mixer[key], 0) / Math.max(1, melodic.length);
    };
    const after = await produceBeat({ ...brief, taste: bias }, ctx());
    expect(meanSend(after, 'reverb')).toBeGreaterThan(meanSend(base, 'reverb') + 0.1);
    expect(meanSend(after, 'delay')).toBeGreaterThan(meanSend(base, 'delay') + 0.1);
  }, 30000);

  it('corrections manuelles du rack : les suggestions auto se déplacent (avant/après)', async () => {
    const p = await produceBeat(brief, ctx());
    const melody = p.tracks.find((t) => t.role === 'melody')!;
    const reverbOf = (state: ReturnType<typeof defaultEffectsRackState>) =>
      suggestEffects(p, state).find((s) => s.trackId === melody.id && s.effect === 'reverb')!;
    const before = reverbOf(defaultEffectsRackState());
    let state = defaultEffectsRackState();
    for (let i = 0; i < 3; i++) {
      state = learnManualCorrection(state, { track: melody, effect: 'reverb', param: 'reverb', before: 0.3, after: 0.55 });
    }
    const after = reverbOf(state);
    expect(after.params.reverb!).toBeGreaterThan(before.params.reverb! + 0.15);
    expect(after.reason).toMatch(/corrections/);
  }, 30000);

  it('prompt de goût : musique du monde, Spotify une référence parmi d’autres, aucune parole', () => {
    const empty = crewTastePrompt(emptyTaste(), 'trap');
    expect(empty).toMatch(/musique du monde/);
    expect(empty).toMatch(/parmi d’autres/);
    expect(empty).toMatch(/Aucune fonction liée aux paroles/);
    expect(empty).not.toMatch(/So La Lune/);
  });
});

import { routeAiTask } from '../src/integration/ai-gateway';
import { runAiToolLoop } from '../src/integration/ai-tool-loop';
import {
  actionNeedsApproval, defaultAutonomousState, planAutonomousCycle,
  recordAttributedFeedback, runAutonomousCycle,
} from '../src/integration/autonomous';

describe('vague 3 — routage hybride honnête (local défaut, cloud gratuit consenti, 0 €)', () => {
  it('sensible/personnel : jamais cloud sans approbation explicite, repli règles', () => {
    expect(routeAiTask({ policy: 'hybrid', sensitivity: 'personal', heavy: true, localAvailable: false, cloudAvailable: true }).target).toBe('rules');
    expect(routeAiTask({ policy: 'cloud', sensitivity: 'private-notes', localAvailable: false, cloudAvailable: true, userApprovedCloud: true }).target).toBe('rules');
    expect(routeAiTask({ policy: 'hybrid', sensitivity: 'public', heavy: true, localAvailable: true, cloudAvailable: true }).target).toBe('cloud');
    expect(routeAiTask({ policy: 'hybrid', sensitivity: 'public', heavy: false, localAvailable: true, cloudAvailable: true }).target).toBe('local');
    expect(routeAiTask({ policy: 'ask', sensitivity: 'public', heavy: true, localAvailable: true, cloudAvailable: true }).target).toBe('ask');
  });

  it('gateway cloud + demande personnelle : refus de routage explicite (le repli local prend le relais côté session)', async () => {
    await expect(runAiToolLoop({
      config: { enabled: true, policy: 'hybrid', provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-test' },
      apiKey: 'test-key-not-real',
      system: 'test', prompt: 'refais la batterie', sensitivity: 'personal', heavy: true,
      executor: { definitions: [], run: async () => 'ok' },
      fetchFn: async () => { throw new Error('ne doit jamais partir'); },
    })).rejects.toThrow(/Aucun moteur IA autorisé|Routage local/);
  });
});

describe('vague 3 — missions autonomes bornées', () => {
  it('qualité faible : Sona et Harmo sont missionnées comme les autres rôles', async () => {
    const project = await produceBeat(WORLD_BRIEFS[0].brief, ctx());
    const state = { ...defaultAutonomousState(), budget: { maxMissionsPerCycle: 12, maxIterations: 3, maxAiCalls: 12, maxMinutes: 20 } };
    const missions = planAutonomousCycle(state, { project, qualityScore: 40, sampleCount: 20 });
    const agents = new Set(missions.map((m) => m.agent));
    for (const id of ['director', 'drums', 'bass', 'harmony', 'melody', 'sound', 'arranger', 'mix', 'master', 'critic'] as AgentId[]) {
      expect(agents.has(id), `mission manquante: ${id}`).toBe(true);
    }
  }, 30000);

  it('les votes de Lorenzo déplacent les priorités (borné, sans exclusion)', async () => {
    const project = await produceBeat(WORLD_BRIEFS[0].brief, ctx());
    const base = { ...defaultAutonomousState(), budget: { maxMissionsPerCycle: 12, maxIterations: 3, maxAiCalls: 12, maxMinutes: 20 } };
    const priorityOf = (state: typeof base, agent: AgentId) =>
      planAutonomousCycle(state, { project, qualityScore: 40, sampleCount: 20 }).find((m) => m.agent === agent)!.priority;
    let state = base;
    for (let i = 0; i < 6; i++) {
      state = recordAttributedFeedback(state, {
        source: 'user', eventId: `beat-${i}`, liked: true,
        contributions: [{ agent: 'sound', share: 1 }],
      }).state;
      state = recordAttributedFeedback(state, {
        source: 'user', eventId: `beat-bad-${i}`, liked: false,
        contributions: [{ agent: 'drums', share: 1 }],
      }).state;
    }
    expect(priorityOf(state, 'sound')).toBeGreaterThan(priorityOf(base, 'sound'));
    expect(priorityOf(state, 'drums')).toBeLessThan(priorityOf(base, 'drums'));
    expect(priorityOf(base, 'sound') - priorityOf(state, 'sound')).toBeGreaterThanOrEqual(-5);
  }, 30000);

  it('kill switch et actions protégées : rien ne s’exécute sans validation', async () => {
    const project = await produceBeat(WORLD_BRIEFS[0].brief, ctx());
    const state = defaultAutonomousState();
    const missions = planAutonomousCycle(state, { project, qualityScore: 40, rightsAlerts: 1, sampleCount: 0 });
    let executed = 0;
    const killed = await runAutonomousCycle({
      state: { ...state, killSwitch: true }, missions,
      execute: async () => { executed++; return 'fait'; },
    });
    expect(executed).toBe(0);
    expect(killed.journal.every((j) => j.outcome === 'blocked')).toBe(true);
    for (const action of ['publish', 'spend', 'delete', 'share-sensitive', 'sell', 'contact'] as const) {
      expect(actionNeedsApproval(action)).toBe(true);
    }
    const guarded = missions.filter((m) => m.needsApproval);
    expect(guarded.length).toBeGreaterThan(0);
    const result = await runAutonomousCycle({
      state: { ...state, level: 4 }, missions: guarded,
      execute: async () => { executed++; return 'fait'; },
      approve: async () => false,
    });
    expect(executed).toBe(0);
    expect(result.journal.every((j) => j.outcome === 'needs-approval')).toBe(true);
  }, 30000);

  it('retouche palette de Sona : timbres changés, notes intactes', async () => {
    const p = await produceBeat(WORLD_BRIEFS[0].brief, ctx());
    const events: AgentEvent[] = [];
    const r = await reviseBeat(p, 'renouvelle la palette de sons et les timbres', ctx(events), 3);
    expect(r.summary).toMatch(/palette/);
    expect(events.some((e) => e.agent === 'sound' && e.kind === 'done')).toBe(true);
    const notesOf = (proj: typeof p) => proj.patterns.map((pt) => Object.values(pt.notes).flat().length);
    expect(notesOf(r.project)).toEqual(notesOf(p));
    const presetOf = (proj: typeof p, role: string) => proj.tracks.find((t) => t.role === role)?.synth?.preset;
    expect(presetOf(r.project, 'melody')).not.toBe(presetOf(p, 'melody'));
  }, 30000);
});
