// Fermeture P2 vague 4 : cycles UI/MIDI, paramètres plugins étiquetés,
// latences, export honnête, cache IA, changement d'avis, défauts neutres.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { projectToMidi, timeSignatureForStepsPerBar } from '../src/audio/midi';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';
import { INTERNAL_PLUGINS, isPluginParamWired, unwiredPluginParams } from '../src/audio/plugins/internalSuite';
import { insertLatencySamples } from '../src/audio/plugins/realtime';
import { instantiatePlugin } from '../src/audio/plugins/internalSuite';
import { PATTERN_EXPORT_LABEL, STEMS_EXPORT_NOTE } from '../src/state/files';
import { aiCacheKey, type ResolvedRoute } from '../src/crewos/core/ai';
import { emptyTaste, recordFeedback, verdictFor } from '../src/agents/taste';
import { defaultAutonomousState, recordAttributedFeedback } from '../src/integration/autonomous';
import { appliedSeedTaste } from '../src/crewos/core/connectivity';
import { createInitialState } from '../src/crewos/core/workspace';

function projectWithCycle(stepsPerBar: number, cycleSteps: number, name: string): Project {
  const p = newProject('Cycle');
  p.patterns[0]!.cycle = {
    blueprintId: 'test', name, cycleSteps, stepsPerBar,
    accents: [0], layers: [],
  };
  p.patterns[0]!.length = cycleSteps;
  p.sections[0]!.cycles = 2;
  return p;
}

describe('signatures MIDI des cycles monde', () => {
  it('aksak 14 pas = 7/8, compás 12 pas = 3/4, 16 pas = 4/4', () => {
    expect(timeSignatureForStepsPerBar(14)).toEqual({ numerator: 7, denominatorPower: 3 });
    expect(timeSignatureForStepsPerBar(12)).toEqual({ numerator: 3, denominatorPower: 2 });
    expect(timeSignatureForStepsPerBar(16)).toEqual({ numerator: 4, denominatorPower: 2 });
    expect(timeSignatureForStepsPerBar(7)).toEqual({ numerator: 7, denominatorPower: 4 });
  });

  it('le fichier MIDI porte la signature du cycle et son marqueur', () => {
    const midi = projectToMidi(projectWithCycle(14, 14, 'aksak 7/8'), 'song');
    const bytes = [...midi];
    const sigAt = bytes.findIndex((b, i) => b === 0xff && bytes[i + 1] === 0x58);
    expect(sigAt).toBeGreaterThan(0);
    expect(bytes[sigAt + 3]).toBe(7); // numérateur
    expect(bytes[sigAt + 4]).toBe(3); // dénominateur 2^3 = 8
    expect(new TextDecoder().decode(midi)).toContain('aksak');
  });
});

describe('paramètres plugins branchés ou étiquetés', () => {
  it('chaque paramètre déclaré est soit branché, soit listé non branché', () => {
    for (const plugin of INTERNAL_PLUGINS) {
      const unwired = unwiredPluginParams(plugin.id).map((x) => x.id);
      for (const param of plugin.params) {
        expect(isPluginParamWired(plugin.id, param.id) !== unwired.includes(param.id)).toBe(true);
      }
    }
  });

  it('vague 4 banque/plugins : retours partagés, dynamic-EQ, monoBelow, loudness, RR branchés', () => {
    // decay/division/etc. pilotent le retour partagé (priorité journalisée)
    expect(unwiredPluginParams('reverb')).toEqual([]);
    expect(unwiredPluginParams('delay')).toEqual([]);
    expect(isPluginParamWired('reverb', 'mix')).toBe(true);
    expect(isPluginParamWired('mastering', 'loudness')).toBe(true);
    expect(isPluginParamWired('dynamic-eq', 'threshold')).toBe(true);
    expect(isPluginParamWired('spatial', 'monoBelow')).toBe(true);
    expect(isPluginParamWired('spatial', 'rotation')).toBe(true);
    expect(isPluginParamWired('sampler', 'rr')).toBe(true);
    expect(isPluginParamWired('exciter', 'mix')).toBe(true);
    expect(isPluginParamWired('modulation', 'feedback')).toBe(true);
    // plus aucun paramètre muet dans toute la suite
    for (const plugin of INTERNAL_PLUGINS) {
      expect(unwiredPluginParams(plugin.id), plugin.id).toEqual([]);
    }
  });

  it('latence des inserts actifs additionnée pour la compensation', () => {
    expect(insertLatencySamples([instantiatePlugin('gate'), instantiatePlugin('pitch-formant')])).toBe(1152);
    expect(insertLatencySamples([{ ...instantiatePlugin('gate'), bypass: true }])).toBe(0);
    expect(insertLatencySamples(undefined)).toBe(0);
  });
});

describe('export honnête', () => {
  it('le pattern exporté dit ×2 + queue, pas boucle seamless', () => {
    expect(PATTERN_EXPORT_LABEL).toContain('x2');
    expect(PATTERN_EXPORT_LABEL).toContain('non bouclable');
    expect(STEMS_EXPORT_NOTE).toContain('SANS traitement master');
  });
});

describe('cache IA : clé endpoint/sensibilité/rôles, hash fort', () => {
  const route = (baseUrl: string): ResolvedRoute => ({
    provider: { id: 'custom', label: 'Custom' } as ResolvedRoute['provider'],
    baseUrl, model: 'm', mode: 'cloud',
  });
  const msgs = [{ role: 'user' as const, content: 'bonjour' }];

  it('même provider/modèle, autre endpoint = autre clé', async () => {
    const a = await aiCacheKey(route('https://a.example/v1'), 'texte', 'non-sensible', msgs);
    const b = await aiCacheKey(route('https://b.example/v1'), 'texte', 'non-sensible', msgs);
    expect(a).not.toBe(b);
    expect(a.startsWith('sha256:')).toBe(true);
    expect(a.length).toBeGreaterThan(40);
  });

  it('sensibilité et rôles font partie de la clé', async () => {
    const base = await aiCacheKey(route('https://a.example/v1'), 'texte', 'non-sensible', msgs);
    const sensitive = await aiCacheKey(route('https://a.example/v1'), 'texte', 'sensible', msgs);
    const system = await aiCacheKey(route('https://a.example/v1'), 'texte', 'non-sensible',
      [{ role: 'system', content: 'bonjour' }]);
    expect(sensitive).not.toBe(base);
    expect(system).not.toBe(base);
  });
});

describe('changer d’avis : goût et scores cohérents', () => {
  it('like puis dislike sur le même beat remplace, sans cumuler', () => {
    const p = newProject('Avis');
    p.genre = 'trap';
    p.crew = { vision: { lane: 'sombre', palette: { melody: 'piano' } } } as Project['crew'];
    let taste = recordFeedback(emptyTaste(), p, true);
    taste = recordFeedback(taste, p, true); // même avis : pas de double
    expect(taste.genres.trap!.likes).toBe(1);
    taste = recordFeedback(taste, p, false); // changement d'avis
    expect(taste.genres.trap!.likes).toBe(0);
    expect(taste.genres.trap!.dislikes).toBe(1);
    expect(taste.genres.trap!.lanes.sombre).toBe(-1);
    expect(verdictFor(taste, p)).toBe(false);
  });

  it('scores agents : l’ancien vote est défait exactement', () => {
    const state = defaultAutonomousState();
    const contributions = [{ agent: 'drums' as const, share: 2 }, { agent: 'bass' as const, share: 1 }];
    const liked = recordAttributedFeedback(state, {
      source: 'user', eventId: 'beat:1', liked: true, contributions,
    });
    expect(liked.counted).toBe(true);
    const same = recordAttributedFeedback(liked.state, {
      source: 'user', eventId: 'beat:1', liked: true, contributions,
    });
    expect(same.counted).toBe(false);
    const changed = recordAttributedFeedback(liked.state, {
      source: 'user', eventId: 'beat:1', liked: false, contributions,
    });
    expect(changed.counted).toBe(true);
    expect(changed.reason).toContain('remplacé');
    expect(changed.state.agentScores.drums!.wins).toBe(0);
    expect(changed.state.agentScores.drums!.losses).toBeCloseTo(2 / 3, 2);
  });
});

describe('défauts neutres restants', () => {
  it('goals sans genre imposé', () => {
    for (const goal of defaultAutonomousState().goals) expect(goal.genre).toBe('');
  });

  it('seed Spotify non appliqué sur un état neuf', () => {
    expect(appliedSeedTaste(createInitialState())).toEqual({});
  });

  it('.gitignore couvre env et keystores, budget couvre graphe initial + total', () => {
    const gitignore = readFileSync('.gitignore', 'utf8');
    for (const needle of ['.env', '*.keystore', '*.jks', 'key.properties']) {
      expect(gitignore).toContain(needle);
    }
    const budget = readFileSync('scripts/bundle-budget.mjs', 'utf8');
    expect(budget).toContain('INITIAL_MAX');
    expect(budget).toContain('TOTAL_MAX');
  });
});
