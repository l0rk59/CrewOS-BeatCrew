// Cerveau : délibération (hypothèses, débat, prédiction), diagnostic
// erreurs plantées, anticipation bornée. Mêmes fonctions que le
// pipeline réel (session.produceProposal) et le harnais eval/cerveau.
import { describe, expect, it } from 'vitest';
import { produceBeat } from '../src/agents/producer';
import { reviewProject } from '../src/agents/music/critic';
import { SampleStore } from '../src/audio/samples';
import type { Brief } from '../src/agents/types';
import {
  emptyBrainMemory, recordEpisode, resolveOutcome, type BrainMemoryState,
} from '../src/integration/brain-memory';
import {
  agentReliability, BRAIN_VOTE_WEIGHT, deliberate, diagnoseProjectNotes,
  diagnoseReview, reflectOnTake,
} from '../src/integration/brain-deliberation';
import {
  anticipationBrief, decideAnticipation, type AnticipationContext,
} from '../src/integration/brain-anticipation';

const NOW = 1766000000000;
const brief = (over: Partial<Brief> = {}): Brief => ({
  genre: '', mood: 'sombre', free: true, structure: 'loop', sampling: 'off',
  energy: 0.65, complexity: 0.65, seed: 42, ...over,
});

function memoryWithVerdicts(calmKept = true): BrainMemoryState {
  let memory = emptyBrainMemory();
  for (let i = 0; i < 16; i++) {
    const calm = i % 2 === 0;
    memory = recordEpisode(memory, {
      id: `decision-p${i}`, at: NOW - i * 86400000, kind: 'decision', projectId: `p${i}`,
      decision: 'hypothèse', importance: 0.7,
      features: { genre: 'trap', mood: 'sombre', energy: calm ? 0.35 : 0.85, complexity: calm ? 0.35 : 0.85 },
      predicted: { keepProb: calm === calmKept ? 0.7 : 0.35, confidence: 0.6 },
    });
    memory = resolveOutcome(memory, { projectId: `p${i}`, liked: calm === calmKept, at: NOW - i * 86400000 + 1 });
  }
  return memory;
}

describe('délibération musicale', () => {
  it('hypothèses concurrentes, débat des rôles, scores recomputables, plan dépendances', () => {
    const d = deliberate(brief(), memoryWithVerdicts(), NOW);
    expect(d.hypotheses).toHaveLength(4);
    expect(new Set(d.debate.map((v) => v.agent)).size).toBeGreaterThanOrEqual(10);
    for (const h of d.hypotheses) {
      const recomputed = d.debate.filter((v) => v.hypothesisId === h.id)
        .reduce((a, v) => a + v.score * (BRAIN_VOTE_WEIGHT[v.agent] ?? 1), 0);
      // scores exactement recomputables depuis les votes pondérés
      expect(d.scores[h.id]).toBeCloseTo(recomputed, 2);
    }
    expect(d.plan.length).toBeGreaterThanOrEqual(5);
    expect(d.plan[1]!.dependsOn).toContain(d.plan[0]!.step);
    expect(d.predicted.keepProb).toBeGreaterThan(0.5); // vers la zone gardée
    expect(d.lines.join(' ')).toContain('Prédiction avant écoute');
  });

  it('mémoire calme gardée → brief penché calme/simple, genre/humeur intacts, mutant inverse', () => {
    const d = deliberate(brief(), memoryWithVerdicts(true), NOW);
    const mutant = deliberate(brief(), memoryWithVerdicts(false), NOW);
    expect(d.brief.energy).toBeLessThan(brief().energy);
    expect(d.brief.complexity).toBeLessThan(brief().complexity);
    expect(mutant.brief.energy).toBeGreaterThan(brief().energy);
    expect(d.brief.genre).toBe('');
    expect(d.brief.mood).toBe('sombre');
    expect(Math.abs(d.brief.energy - brief().energy)).toBeLessThanOrEqual(0.14);
  });

  it('sans mémoire : pas de goût inventé, confiance basse, fidélité ou contraste borné', () => {
    const d = deliberate(brief(), emptyBrainMemory(), NOW);
    expect(d.predicted.keepProb).toBe(0.5);
    expect(d.predicted.confidence).toBeLessThan(0.4);
    expect(Math.abs(d.brief.energy - brief().energy)).toBeLessThanOrEqual(0.09);
  });

  it('verrou de style : décalage fortement borné, transfert libre/genre même direction', () => {
    const memory = memoryWithVerdicts(true);
    const locked = deliberate(brief({ genre: 'drill', free: false, styleLocked: true }), memory, NOW);
    expect(Math.abs(locked.brief.energy - brief().energy)).toBeLessThanOrEqual(0.05);
    const afro = deliberate(brief({ genre: 'afrobeats', free: false, mood: 'joyeux' }), memory, NOW);
    expect(afro.brief.energy).toBeLessThan(brief().energy);
    expect(afro.brief.genre).toBe('afrobeats');
  });

  it('brief déjà dans la zone gardée : pas de dépassement du penchant', () => {
    const d = deliberate(brief({ energy: 0.3, complexity: 0.3 }), memoryWithVerdicts(true), NOW);
    expect(d.brief.energy).toBeGreaterThanOrEqual(0.28);
    expect(d.brief.complexity).toBeGreaterThanOrEqual(0.28);
  });

  it('budget eco : tournoi réduit sur toutes les hypothèses', () => {
    const d = deliberate(brief(), memoryWithVerdicts(), NOW, { resourceBudget: 'eco' });
    expect(d.hypotheses.every((h) => h.tournament.maxCandidates <= 2)).toBe(true);
    const off = deliberate(brief({ tournament: false }), memoryWithVerdicts(), NOW);
    expect(off.brief.tournament).toBe(false);
  });
});

describe('diagnostic et auto-réflexion (erreurs plantées)', () => {
  it('critère effondré → rôle + réparation ciblée ; sain → abstention dite', () => {
    const sick = reflectOnTake({
      predictedKeepProb: 0.6, vetoActive: false,
      reviewScores: { harmonie: 30, arrangement: 80, groove: 75 },
    });
    expect(sick.repair?.criterion).toBe('harmonie');
    expect(sick.repair?.role).toBe('harmony');
    const healthy = reflectOnTake({
      predictedKeepProb: 0.6, vetoActive: false,
      reviewScores: { harmonie: 85, arrangement: 80 },
    });
    expect(healthy.repair).toBeNull();
    expect(healthy.lines.join(' ')).toContain('je ne retouche pas');
    expect(diagnoseReview({}).reviewMean).toBe(0);
  });

  it('mutants notes réelles détectés, original sans faux positif dur', async () => {
    const project = await produceBeat(brief({ genre: 'trap', free: false }), {
      samples: new SampleStore(), log: () => undefined,
    });
    const hardFaults = (p: typeof project) => [
      ...diagnoseReview(reviewProject(p).scores).faults,
      ...diagnoseProjectNotes(p),
    ].filter((f) => f.score < 50);
    expect(hardFaults(project)).toEqual([]);
    const noDrums = structuredClone(project);
    for (const pt of noDrums.patterns) {
      for (const t of noDrums.tracks) if (t.kind === 'drum') pt.notes[t.id] = [];
    }
    expect(diagnoseProjectNotes(noDrums).some((f) => f.criterion === 'batterie-muette')).toBe(true);
    const noMelody = structuredClone(project);
    for (const pt of noMelody.patterns) {
      for (const t of noMelody.tracks) {
        if (['melody', 'counter', 'arp', 'lead'].includes(t.role)) pt.notes[t.id] = [];
      }
    }
    expect(diagnoseProjectNotes(noMelody).some((f) => f.criterion === 'melodie-absente')).toBe(true);
  }, 60000);
});

describe('anticipation bornée', () => {
  const base: AnticipationContext = {
    enabled: true, autonomyLevel: 2, killSwitch: false, paused: false, demo: false,
    busy: false, hasPendingProposal: false, lastAnticipationAt: 0, now: NOW,
    batteryLevel: 0.8, charging: false, trigger: 'kept', currentProject: null,
  };
  it('prépare après verdict, reporte sur kill/pause/batterie/attente/fenêtre', () => {
    expect(decideAnticipation(base).action).toBe('prepare');
    expect(decideAnticipation({ ...base, killSwitch: true }).action).toBe('skip');
    expect(decideAnticipation({ ...base, paused: true }).action).toBe('skip');
    expect(decideAnticipation({ ...base, batteryLevel: 0.1 }).action).toBe('skip');
    expect(decideAnticipation({ ...base, batteryLevel: 0.1, charging: true }).action).toBe('prepare');
    expect(decideAnticipation({ ...base, hasPendingProposal: true }).action).toBe('skip');
    expect(decideAnticipation({ ...base, lastAnticipationAt: NOW - 1000 }).action).toBe('skip');
    expect(decideAnticipation({ ...base, trigger: 'boot' }).action).toBe('skip');
  });

  it('brief prochain = libre par défaut eco ; suite album hérite BPM/clé', () => {
    const next = anticipationBrief('prochain', null, memoryWithVerdicts(), NOW);
    expect(next.brief.free).toBe(true);
    expect(next.brief.genre).toBe('');
    expect(typeof next.brief.tournament === 'object' && next.brief.tournament.maxCandidates).toBe(2);
    const current = {
      id: 'a1', name: 'Album — 1', genre: 'trap', mood: 'sombre', bpm: 132,
      key: { root: 2, scale: 'minor' },
      crew: { energy: 0.6, complexity: 0.55, seed: 1, structure: 'song', album: { title: 'Album', index: 1, total: 8, role: 'ouverture' } },
    } as never;
    const suite = anticipationBrief('suite-album', current, emptyBrainMemory(), NOW);
    expect(suite.brief.bpm).toBe(132);
    expect(suite.brief.key?.root).toBe(2);
    expect(suite.brief.name).toContain('Album — 2');
  });
});

describe('désaccord utile et séquence', () => {
  it('avocat du diable : vote adverse cité contre le leader, borné', () => {
    const d = deliberate(brief(), emptyBrainMemory(), NOW);
    const dissent = d.debate.filter((v) => v.criterion === 'avocat du diable');
    expect(dissent).toHaveLength(2);
    expect(dissent.some((v) => v.score < 0 && Math.abs(v.score) <= 0.8)).toBe(true);
    expect(dissent[0]!.argument).toContain('fragilité');
    expect(d.lines[0]).toContain('anticipé');
  });

  it('série de jetés : exploration pénalisée ; série de gardés : abordable', () => {
    const seq = (liked: boolean): BrainMemoryState => {
      let memory = emptyBrainMemory();
      for (let i = 0; i < 4; i++) {
        memory = recordEpisode(memory, {
          id: `decision-s${i}`, at: NOW - (4 - i) * 86400000, kind: 'decision',
          projectId: `s${i}`, decision: 'synthétique', importance: 0.7,
          features: { genre: 'trap', mood: 'sombre', energy: 0.4 + i * 0.15, complexity: 0.5 },
        });
        memory = resolveOutcome(memory, { projectId: `s${i}`, liked, at: NOW - (4 - i) * 86400000 + 1 });
      }
      return memory;
    };
    const arrangerVote = (m: BrainMemoryState) => deliberate(brief(), m, NOW).debate
      .find((v) => v.agent === 'arranger' && v.hypothesisId === 'exploration')!;
    expect(arrangerVote(seq(false)).score).toBeLessThan(arrangerVote(seq(true)).score);
    expect(arrangerVote(seq(false)).argument).toContain('jetés d’affilée');
  });

  it('mutants angles morts : monotone, batterie incomplète, hors-gamme, vélocités plates', async () => {
    const project = await produceBeat(brief({ genre: 'trap', free: false }), {
      samples: new SampleStore(), log: () => undefined,
    });
    const clone = () => structuredClone(project);
    const monotone = clone();
    for (const pt of monotone.patterns) for (const t of monotone.tracks) {
      if (['melody', 'counter', 'arp', 'lead'].includes(t.role)) {
        pt.notes[t.id] = (pt.notes[t.id] ?? []).map((n) => ({ ...n, pitch: 72 }));
      }
    }
    expect(diagnoseProjectNotes(monotone).some((f) => f.criterion === 'melodie-monotone')).toBe(true);
    const kickOnly = clone();
    for (const pt of kickOnly.patterns) for (const t of kickOnly.tracks) {
      if (['snare', 'clap', 'hat', 'openhat', 'shaker'].includes(t.role)) pt.notes[t.id] = [];
    }
    expect(diagnoseProjectNotes(kickOnly).some((f) => f.criterion === 'batterie-incomplete')).toBe(true);
    const offKey = clone();
    for (const pt of offKey.patterns) for (const t of offKey.tracks) {
      if (t.kind !== 'drum') pt.notes[t.id] = (pt.notes[t.id] ?? []).map((n) => ({ ...n, pitch: n.pitch + 6, cents: undefined }));
    }
    expect(diagnoseProjectNotes(offKey).some((f) => f.criterion === 'notes-hors-gamme')).toBe(true);
    const flat = clone();
    for (const pt of flat.patterns) for (const id of Object.keys(pt.notes)) {
      pt.notes[id] = pt.notes[id]!.map((n) => ({ ...n, vel: 0.8 }));
    }
    expect(diagnoseProjectNotes(flat).some((f) => f.criterion === 'velocites-plates')).toBe(true);
    // Original : aucun de ces angles morts en faux positif dur.
    const hard = diagnoseProjectNotes(project).filter((f) => f.score < 50);
    expect(hard).toEqual([]);
  }, 60000);
});

describe('délibération suite : fiabilité apprise, UCB, exploration, intervalle', () => {
  const snapshotMemory = (criticRight: boolean): BrainMemoryState => {
    let memory = emptyBrainMemory();
    for (let i = 0; i < 16; i++) {
      const liked = i % 2 === 0;
      memory = recordEpisode(memory, {
        id: `decision-r${i}`, at: NOW - i * 86400000, kind: 'decision', projectId: `r${i}`,
        decision: 'synthétique fiabilité', importance: 0.7,
        features: { mood: 'sombre', energy: 0.5, complexity: 0.5 },
        predicted: { keepProb: 0.5, confidence: 0.5 },
        deliberation: {
          chosen: 'gout',
          votes: [
            { agent: 'critic', hypothesisId: 'gout', criterion: 'risque/évidence',
              score: (liked === criticRight) ? 0.9 : -0.9 },
            { agent: 'drums', hypothesisId: 'gout', criterion: 'énergie gardée', score: 0 },
          ],
        },
      });
      memory = resolveOutcome(memory, { projectId: `r${i}`, liked, at: NOW - i * 86400000 + 1 });
    }
    return memory;
  };

  it('rôle juste sur verdicts réels = poids renforcé borné ; rôle faux = réduit', () => {
    const right = agentReliability(snapshotMemory(true));
    const wrong = agentReliability(snapshotMemory(false));
    expect(right.critic!.multiplier).toBeGreaterThan(1.05);
    expect(right.critic!.multiplier).toBeLessThanOrEqual(1.25);
    expect(wrong.critic!.multiplier).toBeLessThan(0.95);
    expect(wrong.critic!.multiplier).toBeGreaterThanOrEqual(0.75);
    expect(right.drums!.multiplier).toBeCloseTo(1, 2); // vote nul = hasard
    const d = deliberate(brief(), snapshotMemory(true), NOW);
    expect(d.voteWeights.critic!).toBeGreaterThan(BRAIN_VOTE_WEIGHT.critic!);
    // Scores toujours recomputables avec les poids effectifs exposés.
    for (const h of d.hypotheses) {
      const recomputed = d.debate.filter((v) => v.hypothesisId === h.id)
        .reduce((a, v) => a + v.score * (d.voteWeights[v.agent] ?? 1), 0);
      expect(d.scores[h.id]).toBeCloseTo(recomputed, 2);
    }
  });

  it('UCB : hypothèse jamais retenue reçoit un bonus cité, borné', () => {
    const d = deliberate(brief(), snapshotMemory(true), NOW); // gout jugée 16 fois
    const ucb = d.debate.filter((v) => v.criterion === 'incertitude UCB');
    expect(ucb.length).toBeGreaterThan(0);
    const exploration = ucb.find((v) => v.hypothesisId === 'exploration')!;
    const gout = ucb.find((v) => v.hypothesisId === 'gout')!;
    expect(exploration.score).toBeGreaterThan(gout.score);
    expect(exploration.score).toBeLessThanOrEqual(0.35);
    // Sans historique de snapshots : aucun bonus, aucun effet.
    expect(deliberate(brief(), emptyBrainMemory(), NOW).debate
      .some((v) => v.criterion === 'incertitude UCB')).toBe(false);
  });

  it('exploration orthogonale au penchant et quadrant peu couvert', () => {
    const d = deliberate(brief(), memoryWithVerdicts(true), NOW); // penchant calme/simple
    const exploration = d.hypotheses.find((h) => h.id === 'exploration')!;
    // Ne doit pas amplifier calme+simple (les deux deltas négatifs).
    expect(exploration.energyDelta < 0 && exploration.complexityDelta < 0).toBe(false);
    expect(exploration.rationale).toContain('peu jugé');
  });

  it('intervalle de prédiction : large sans évidence, resserré avec', () => {
    const cold = deliberate(brief(), emptyBrainMemory(), NOW);
    expect(cold.predicted.interval[1] - cold.predicted.interval[0]).toBeGreaterThan(0.7);
    const warm = deliberate(brief(), memoryWithVerdicts(true), NOW);
    expect(warm.predicted.interval[0]).toBeLessThan(warm.predicted.keepProb);
    expect(warm.predicted.interval[1]).toBeGreaterThan(warm.predicted.keepProb);
    expect(warm.lines.join(' ')).toContain('fourchette');
  });

  it('anticipation : arc album borné, variante contrastée, prochain sur cible gardée', () => {
    const current = {
      id: 'a1', name: 'Album — 1', genre: 'trap', mood: 'sombre', bpm: 132,
      key: { root: 2, scale: 'minor' },
      crew: { energy: 0.6, complexity: 0.55, seed: 1, structure: 'song', album: { title: 'Album', index: 1, total: 8, role: 'ouverture' } },
    } as never;
    const suite = anticipationBrief('suite-album', current, emptyBrainMemory(), NOW);
    expect(Math.abs(suite.brief.energy - 0.6)).toBeLessThanOrEqual(0.08);
    const variante = anticipationBrief('variante', current, emptyBrainMemory(), NOW);
    expect(Math.abs(variante.brief.complexity - 0.55)).toBeCloseTo(0.08, 2);
    expect(variante.brief.bpm).toBe(132);
    const next = anticipationBrief('prochain', null, memoryWithVerdicts(true), NOW);
    expect(next.brief.free).toBe(true);
    expect(next.brief.energy).toBeLessThan(0.5); // centroïde gardé calme
    expect(next.brief.complexity).toBeLessThan(0.5);
  });

  it('mutants diagnostic suite : section vide, groove figé', async () => {
    const project = await produceBeat(brief({ genre: 'trap', free: false }), {
      samples: new SampleStore(), log: () => undefined,
    });
    const empty = structuredClone(project);
    const usedId = empty.sections[0]!.patternId;
    const pt = empty.patterns.find((x) => x.id === usedId)!;
    for (const id of Object.keys(pt.notes)) pt.notes[id] = [];
    expect(diagnoseProjectNotes(empty).some((f) => f.criterion === 'section-vide')).toBe(true);
    const frozen = structuredClone(project);
    for (const pattern of frozen.patterns) {
      for (const id of Object.keys(pattern.notes)) {
        pattern.notes[id] = pattern.notes[id]!.map((n) => ({ ...n, step: Math.round(n.step / 4) * 4 }));
      }
    }
    expect(diagnoseProjectNotes(frozen).some((f) => f.criterion === 'groove-fige')).toBe(true);
    expect(diagnoseProjectNotes(project).filter((f) => f.score < 50)).toEqual([]);
  }, 60000);
});

describe('cerveau suite 3 : délibération bimodale + diagnostic', () => {
  const bimodalMemory = () => {
    let memory = emptyBrainMemory();
    const points: Array<[number, boolean]> = [];
    for (let i = 0; i < 6; i++) points.push([0.3, true], [0.85, true], [0.58, false]);
    points.forEach(([energy, liked], i) => {
      memory = recordEpisode(memory, {
        id: `decision-b${i}`, at: NOW - i * 86400000, kind: 'decision', projectId: `b${i}`,
        decision: 'synthétique bimodal', importance: 0.7,
        features: { mood: 'sombre', energy, complexity: energy },
      });
      memory = resolveOutcome(memory, { projectId: `b${i}`, liked, at: NOW - i * 86400000 + 1 });
    });
    return memory;
  };

  it('brief au milieu rejeté : penché vers un mode gardé ; brief sur un mode : pas poussé au milieu', () => {
    const memory = bimodalMemory();
    const middle = deliberate(brief({ energy: 0.58, complexity: 0.58 }), memory, NOW);
    const goutMiddle = middle.hypotheses.find((h) => h.id === 'gout')!;
    expect(Math.abs(goutMiddle.energyDelta)).toBeGreaterThanOrEqual(0.08);
    expect(middle.predicted.keepProb).toBeGreaterThan(0.45);
    const onMode = deliberate(brief({ energy: 0.3, complexity: 0.3 }), memory, NOW);
    const goutMode = onMode.hypotheses.find((h) => h.id === 'gout')!;
    expect(goutMode.energyDelta).toBe(0);
    // Anticipation prochain libre : une zone gardée, jamais le milieu.
    const next = anticipationBrief('prochain', null, memory, NOW);
    expect(Math.min(Math.abs(next.brief.energy - 0.3), Math.abs(next.brief.energy - 0.85)))
      .toBeLessThan(0.05);
  });

  it('mutants diagnostic suite 3 : backbeat inversé, mélodie rythme figé', async () => {
    const project = await produceBeat(brief({ genre: 'trap', free: false, structure: 'song' }), {
      samples: new SampleStore(), log: () => undefined,
    });
    expect(diagnoseProjectNotes(project)
      .filter((f) => ['backbeat-inverse', 'melodie-rythme-fige'].includes(f.criterion))).toEqual([]);
    const swapped = structuredClone(project);
    const kick = swapped.tracks.find((t) => t.role === 'kick')!;
    const snare = swapped.tracks.find((t) => t.role === 'snare')!;
    for (const pattern of swapped.patterns) {
      const kickNotes = pattern.notes[kick.id];
      pattern.notes[kick.id] = pattern.notes[snare.id] ?? [];
      pattern.notes[snare.id] = kickNotes ?? [];
    }
    expect(diagnoseProjectNotes(swapped)
      .some((f) => f.criterion === 'backbeat-inverse' && f.score >= 50)).toBe(true);
    const frozenRhythm = structuredClone(project);
    for (const pattern of frozenRhythm.patterns) {
      for (const track of frozenRhythm.tracks) {
        if (['melody', 'lead'].includes(track.role)) {
          pattern.notes[track.id] = (pattern.notes[track.id] ?? [])
            .map((n, i) => ({ ...n, step: (i * 4) % pattern.length }));
        }
      }
    }
    expect(diagnoseProjectNotes(frozenRhythm)
      .some((f) => f.criterion === 'melodie-rythme-fige' && f.score >= 50)).toBe(true);
  }, 60000);
});
