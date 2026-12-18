// Harnais « QI musical » honnête (lot cerveau) — mesures avant/après
// mêmes graines, mutants discriminants, aucune inflation.
//
// Ce que ça mesure : raisonnement sous contraintes, cohérence longue,
// transfert entre genres/libre, erreurs plantées détectées/réparées
// (diagnostic), calibration des prédictions. Ce que ça ne mesure pas :
// un QI humain, ni le goût réel de Lorenzo (verdicts synthétiques
// étiquetés comme tels, review = proxy mesuré, pas une oreille).
// Lancer : npx jiti scripts/eval/cerveau.ts
import { produceBeat } from '../../src/agents/producer';
import { reviewProject } from '../../src/agents/music/critic';
import { SampleStore } from '../../src/audio/samples';
import type { Brief } from '../../src/agents/types';
import type { Project } from '../../src/core/types';
import {
  calibrationBySegment, calibrationStats, correctionDirection, emptyBrainMemory,
  episodicLean, recalibrateKeepProb, recordBlindChoiceEpisode,
  recordCorrectionEpisode, recordEpisode, resolveOutcome,
  type BrainMemoryState,
} from '../../src/integration/brain-memory';
import {
  correctionLeans, emptyTaste, freeBiasFor, recordCorrection, recordFeedback,
} from '../../src/agents/taste';
import { planFree } from '../../src/agents/music/free';
import {
  agentReliability, deliberate, diagnoseProjectNotes, diagnoseReview,
} from '../../src/integration/brain-deliberation';
import { replyContradictsFacts } from '../../src/integration/crew-chat';
import { anticipationBrief, decideAnticipation } from '../../src/integration/brain-anticipation';

const ctx = () => ({ samples: new SampleStore(), log: () => undefined });
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const r2 = (x: number) => Math.round(x * 100) / 100;
const reviewMean = (p: Project) => mean(Object.values(p.crew?.review ?? {}));
const now = 1766000000000;

/** Mémoire synthétique étiquetée : calme/simple gardé, fort/chargé jeté. */
function syntheticMemory(calmKept: boolean): BrainMemoryState {
  let memory = emptyBrainMemory();
  for (let i = 0; i < 16; i++) {
    const calm = i % 2 === 0;
    const id = `synth-${i}`;
    memory = recordEpisode(memory, {
      id: `decision-${id}`, at: now - i * 86400000, kind: 'decision', projectId: id,
      decision: `prise synthétique ${calm ? 'calme/simple' : 'forte/chargée'}`,
      features: {
        genre: 'trap', mood: 'sombre', bpm: calm ? 92 : 148,
        energy: calm ? 0.35 : 0.85, complexity: calm ? 0.35 : 0.85,
      },
      predicted: { keepProb: calm === calmKept ? 0.7 : 0.35, confidence: 0.6 },
      importance: 0.7,
    });
    memory = resolveOutcome(memory, {
      projectId: id, liked: calm === calmKept, at: now - i * 86400000 + 3600000,
    });
  }
  return memory;
}

const baseBrief = (seed: number): Brief => ({
  genre: '', mood: 'sombre', free: true, structure: 'loop', sampling: 'off',
  energy: 0.65, complexity: 0.65, seed,
});

async function avantApres() {
  const seeds = [11, 42, 137, 2024, 777, 9001];
  const memory = syntheticMemory(true);
  const rows = [];
  for (const seed of seeds) {
    const brief = baseBrief(seed);
    const avant = await produceBeat(brief, ctx());
    const deliberation = deliberate(brief, memory, now);
    const apres = await produceBeat(deliberation.brief, ctx());
    // Adhérence à la préférence apprise (calme/simple) : distance
    // énergie+complexité livrées à la cible 0,35/0,35.
    const adherence = (p: Project) => Math.abs((p.crew?.energy ?? 0.5) - 0.35)
      + Math.abs((p.crew?.complexity ?? 0.5) - 0.35);
    rows.push({
      seed, chosen: deliberation.chosen.id, keepProb: deliberation.predicted.keepProb,
      avantReview: r2(reviewMean(avant)), apresReview: r2(reviewMean(apres)),
      avantVeto: !!avant.crew?.veto?.active, apresVeto: !!apres.crew?.veto?.active,
      avantAdherence: r2(adherence(avant)), apresAdherence: r2(adherence(apres)),
    });
  }
  return {
    rows,
    avantReviewMean: r2(mean(rows.map((r) => r.avantReview))),
    apresReviewMean: r2(mean(rows.map((r) => r.apresReview))),
    avantAdherenceMean: r2(mean(rows.map((r) => r.avantAdherence))),
    apresAdherenceMean: r2(mean(rows.map((r) => r.apresAdherence))),
    vetoAvant: rows.filter((r) => r.avantVeto).length,
    vetoApres: rows.filter((r) => r.apresVeto).length,
  };
}

function transfertEtMutants() {
  const calm = syntheticMemory(true);
  const reversed = syntheticMemory(false); // mutant discriminant
  const briefs: Array<[string, Brief]> = [
    ['libre', baseBrief(42)],
    ['afrobeats', { ...baseBrief(42), genre: 'afrobeats', free: false, mood: 'joyeux' }],
    ['drill-verrouille', { ...baseBrief(42), genre: 'drill', free: false, styleLocked: true }],
    ['libre-morceau-complet', { ...baseBrief(42), structure: 'song' }],
    ['house-lumineux', { ...baseBrief(42), genre: 'house', free: false, mood: 'joyeux', energy: 0.8 }],
    ['libre-calme-deja', { ...baseBrief(42), energy: 0.3, complexity: 0.3 }],
  ];
  return briefs.map(([name, brief]) => {
    const d = deliberate(brief, calm, now);
    const m = deliberate(brief, reversed, now);
    return {
      name, chosen: d.chosen.id,
      energyDelta: r2(d.brief.energy - brief.energy),
      complexityDelta: r2(d.brief.complexity - brief.complexity),
      mutantEnergyDelta: r2(m.brief.energy - brief.energy),
      genreIntact: d.brief.genre === brief.genre && d.brief.mood === brief.mood,
    };
  });
}

async function erreursPlantees() {
  const mutants: Array<[string, (p: Project) => Project, string]> = [
    ['batterie-vide', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, p.tracks.find((t) => t.id === id)?.kind === 'drum' ? [] : ns])),
      })),
    }), 'batterie-muette'],
    ['basse-vide', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, ['bass', 'sub', '808'].includes(p.tracks.find((t) => t.id === id)?.role ?? '') ? [] : ns])),
      })),
    }), 'basse-absente'],
    ['melodie-vide', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, ['melody', 'counter', 'arp', 'lead'].includes(p.tracks.find((t) => t.id === id)?.role ?? '') ? [] : ns])),
      })),
    }), 'melodie-absente'],
    ['melodie-monotone', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, ['melody', 'counter', 'arp', 'lead'].includes(p.tracks.find((t) => t.id === id)?.role ?? '')
            ? ns.map((n) => ({ ...n, pitch: 72 })) : ns])),
      })),
    }), 'melodie-monotone'],
    ['batterie-kick-seul', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, ['snare', 'clap', 'hat', 'openhat', 'shaker'].includes(p.tracks.find((t) => t.id === id)?.role ?? '') ? [] : ns])),
      })),
    }), 'batterie-incomplete'],
    ['velocites-plates', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, ns.map((n) => ({ ...n, vel: 0.8 }))])),
      })),
    }), 'velocites-plates'],
    ['tout-transpose-hors-gamme', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, p.tracks.find((t) => t.id === id)?.kind === 'drum' ? ns
            : ns.map((n) => ({ ...n, pitch: n.pitch + 6, cents: undefined }))])),
      })),
    }), 'notes-hors-gamme'],
    ['section-vide', (p) => ({
      ...p, patterns: p.patterns.map((pt) => pt.id === p.sections[0]?.patternId
        ? { ...pt, notes: Object.fromEntries(Object.keys(pt.notes).map((id) => [id, []])) }
        : pt),
    }), 'section-vide'],
    ['groove-fige', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, ns.map((n) => ({ ...n, step: Math.round(n.step / 4) * 4 }))])),
      })),
    }), 'groove-fige'],
    ['backbeat-inverse', (p) => {
      const kick = p.tracks.find((t) => t.role === 'kick')!;
      const snare = p.tracks.find((t) => t.role === 'snare')!;
      return { ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: { ...pt.notes, [kick.id]: pt.notes[snare.id] ?? [], [snare.id]: pt.notes[kick.id] ?? [] },
      })) };
    }, 'backbeat-inverse'],
    ['melodie-rythme-fige', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) =>
          [id, ['melody', 'lead'].includes(p.tracks.find((t) => t.id === id)?.role ?? '')
            ? ns.map((n, i) => ({ ...n, step: (i * 4) % pt.length })) : ns])),
      })),
    }), 'melodie-rythme-fige'],
    ['harmonie-transposee', (p) => ({
      ...p, patterns: p.patterns.map((pt) => ({
        ...pt, notes: Object.fromEntries(Object.entries(pt.notes).map(([id, ns]) => {
          const role = p.tracks.find((t) => t.id === id)?.role ?? '';
          return [id, ['melody', 'counter', 'chords', 'pad', 'arp'].includes(role)
            ? ns.map((n) => ({ ...n, pitch: n.pitch + 6 })) : ns];
        })),
      })),
    }), 'harmonie'],
  ];
  const results = [];
  let falsePositives = 0;
  for (const seed of [42, 777, 2024]) {
    const original = await produceBeat({ ...baseBrief(seed), genre: 'trap', free: false }, ctx());
    const cleanFaults = [
      ...diagnoseReview(reviewProject(original).scores).faults,
      ...diagnoseProjectNotes(original),
    ].filter((f) => f.score < 50);
    falsePositives += cleanFaults.length;
    for (const [name, mutate, expected] of mutants) {
      const broken = mutate(structuredClone(original));
      const faults = [
        ...diagnoseReview(reviewProject(broken).scores).faults,
        ...diagnoseProjectNotes(broken),
      ];
      results.push({
        seed, mutant: name, expected,
        detected: faults.some((f) => f.criterion === expected && f.score < 55),
        faults: faults.map((f) => `${f.criterion}:${f.score}`),
      });
    }
  }
  return {
    detectionRate: r2(results.filter((r) => r.detected).length / results.length),
    falsePositivesOnOriginals: falsePositives,
    results,
  };
}

function coherenceLongue() {
  // Suite d'album anticipée 8 titres : BPM/clé hérités constants,
  // énergie bornée, prédictions suivies à mesure que les verdicts arrivent.
  let memory = syntheticMemory(true);
  const current = {
    id: 'album-1', name: 'Album test', genre: 'trap', mood: 'sombre', bpm: 132,
    key: { root: 2, scale: 'minor' }, crew: {
      energy: 0.6, complexity: 0.55, seed: 1, structure: 'song',
      album: { title: 'Album test', index: 1, total: 8, role: 'ouverture' },
    },
  } as unknown as Project;
  const steps = [];
  for (let i = 0; i < 8; i++) {
    // L'album avance : l'arc anticipé doit se lire dans les briefs.
    current.crew!.album!.index = i + 1;
    const { brief } = anticipationBrief('suite-album', current, memory, now + i * 6 * 3600000);
    const d = deliberate(brief, memory, now + i * 6 * 3600000);
    steps.push({
      titre: i + 2, bpm: brief.bpm, keyRoot: brief.key?.root,
      energy: r2(d.brief.energy), chosen: d.chosen.id, keepProb: d.predicted.keepProb,
    });
    memory = recordEpisode(memory, {
      id: `decision-album-${i}`, at: now + i * 6 * 3600000, kind: 'decision',
      projectId: `album-${i + 2}`, decision: `suite album titre ${i + 2}`,
      features: { genre: 'trap', mood: 'sombre', bpm: 132, energy: d.brief.energy, complexity: d.brief.complexity },
      predicted: { keepProb: d.predicted.keepProb, confidence: d.predicted.confidence },
      importance: 0.7,
    });
    memory = resolveOutcome(memory, { projectId: `album-${i + 2}`, liked: i % 4 !== 3, at: now + i * 6 * 3600000 + 1000 });
  }
  const energies = steps.map((s) => s.energy);
  return {
    steps,
    bpmConstant: steps.every((s) => s.bpm === 132),
    keyConstant: steps.every((s) => s.keyRoot === 2),
    energyDrift: r2(Math.max(...energies) - Math.min(...energies)),
  };
}

function contraintesEtCalibration() {
  const base = {
    enabled: true, autonomyLevel: 2, killSwitch: false, paused: false, demo: false,
    busy: false, hasPendingProposal: false, lastAnticipationAt: 0, now,
    batteryLevel: 0.8, charging: false, trigger: 'kept' as const, currentProject: null,
  };
  const scenarios: Array<[string, Partial<typeof base>, string]> = [
    ['nominal', {}, 'prepare'],
    ['kill-switch', { killSwitch: true }, 'skip'],
    ['pause', { paused: true }, 'skip'],
    ['batterie-faible', { batteryLevel: 0.15 }, 'skip'],
    ['batterie-faible-branchee', { batteryLevel: 0.15, charging: true }, 'prepare'],
    ['proposition-en-attente', { hasPendingProposal: true }, 'skip'],
    ['occupe', { busy: true }, 'skip'],
    ['fenetre-6h', { lastAnticipationAt: now - 3600000 }, 'skip'],
    ['autonomie-manuelle', { autonomyLevel: 1 }, 'skip'],
  ];
  const constraints = scenarios.map(([name, over, expected]) => {
    const decision = decideAnticipation({ ...base, ...over });
    return { name, expected, got: decision.action, pass: decision.action === expected };
  });
  const cal = calibrationStats(syntheticMemory(true));
  // Baseline constante 0,5 sur les mêmes verdicts synthétiques.
  const baselineBrier = 0.25;
  return {
    constraints,
    constraintPassRate: r2(constraints.filter((c) => c.pass).length / constraints.length),
    calibrationSynthetique: { ...cal, baselineBrierConstant: baselineBrier },
  };
}

/**
 * Calibration préquentielle honnête (flux SYNTHÉTIQUE étiqueté) : à chaque
 * pas, prédire AVANT le verdict, puis résoudre et mesurer. Règle de
 * verdict synthétique : gardé si énergie+complexité ajustées < 1,05,
 * avec un retournement déterministe 1 fois sur 7 (bruit d'oreille simulé).
 * Comparé à la constante 0,5 et à la première moitié du flux.
 */
function calibrationPrequentielle() {
  let memory = emptyBrainMemory();
  const rows: Array<{ p: number; y: number }> = [];
  const grid = [0.3, 0.45, 0.6, 0.75, 0.9];
  for (let i = 0; i < 60; i++) {
    const brief: Brief = {
      ...baseBrief(1000 + i),
      energy: grid[i % 5]!, complexity: grid[(i * 2 + 1) % 5]!,
    };
    const d = deliberate(brief, memory, now + i * 86400000);
    const liked = (d.brief.energy + d.brief.complexity < 1.05) !== (i % 7 === 6);
    rows.push({ p: d.predicted.keepProb, y: liked ? 1 : 0 });
    memory = recordEpisode(memory, {
      id: `decision-seq-${i}`, at: now + i * 86400000, kind: 'decision',
      projectId: `seq-${i}`, decision: 'flux synthétique étiqueté',
      features: { genre: '', mood: 'sombre', energy: d.brief.energy, complexity: d.brief.complexity },
      predicted: { keepProb: d.predicted.keepProb, confidence: d.predicted.confidence },
      importance: 0.7,
    });
    memory = resolveOutcome(memory, { projectId: `seq-${i}`, liked, at: now + i * 86400000 + 1000 });
  }
  const metrics = (xs: Array<{ p: number; y: number }>) => ({
    n: xs.length,
    brier: r2(xs.reduce((a, r) => a + (r.p - r.y) ** 2, 0) / xs.length),
    logLoss: r2(xs.reduce((a, r) => a - (r.y ? Math.log(r.p) : Math.log(1 - r.p)), 0) / xs.length),
    keepRate: r2(xs.reduce((a, r) => a + r.y, 0) / xs.length),
  });
  return {
    note: 'verdicts synthétiques étiquetés, pas Lorenzo',
    tout: metrics(rows),
    premiereMoitie: metrics(rows.slice(0, 30)),
    secondeMoitie: metrics(rows.slice(30)),
    constante05: { brier: 0.25, logLoss: 0.69 },
    calibrationFinale: calibrationStats(memory),
  };
}

/** Dérive + retouches + anti double comptage, flux synthétique étiqueté. */
function deriveEtRetouches() {
  let memory = emptyBrainMemory();
  const add = (i: number, at: number, energy: number, liked: boolean) => {
    memory = recordEpisode(memory, {
      id: `decision-der-${i}`, at, kind: 'decision', projectId: `der-${i}`,
      decision: 'synthétique', features: { energy, complexity: energy }, importance: 0.7,
    });
    memory = resolveOutcome(memory, { projectId: `der-${i}`, liked, at: at + 1000 });
  };
  for (let i = 0; i < 8; i++) add(i, now - 180 * 86400000 + i * 86400000, i % 2 ? 0.85 : 0.35, i % 2 === 0);
  const leanAncien = episodicLean(memory, now - 170 * 86400000).energy;
  for (let i = 8; i < 20; i++) add(i, now - (20 - i) * 86400000, i % 2 ? 0.85 : 0.35, i % 2 === 1);
  const leanRecent = episodicLean(memory, now).energy;
  // Retouches : 6 projets distincts « plus simple », 1 doublon même projet.
  let corr = emptyBrainMemory();
  for (let i = 0; i < 6; i++) {
    corr = recordCorrectionEpisode(corr, { projectId: `c${i}`, instruction: 'plus simple', at: now + i * 1000 });
  }
  corr = recordCorrectionEpisode(corr, { projectId: 'c0', instruction: 'plus simple', at: now + 9999 });
  // Inversion de verdict : habitudes exactes.
  let flip = resolveOutcome(emptyBrainMemory(), { projectId: 'f', liked: true, at: now });
  flip = resolveOutcome(flip, { projectId: 'f', liked: false, at: now + 1000 });
  return {
    leanAncienCalme: leanAncien, leanRecentFort: leanRecent,
    deriveSuivie: leanAncien < 0 && leanRecent > 0,
    retouches: {
      episodes: corr.episodes.filter((e) => e.kind === 'correction').length,
      leanComplexite: episodicLean(corr, now).complexity,
      borne: Math.abs(episodicLean(corr, now).complexity) <= 0.04,
    },
    inversion: { keeps: flip.habits.keeps, discards: flip.habits.discards, episodes: flip.episodes.length },
  };
}

/** Segments opposés (Simpson) + fiabilité des rôles + ancrage Qwen planté. */
function segmentsFiabiliteAncrage() {
  // Simpson synthétique : sombre toujours gardé, joyeux toujours jeté,
  // prédit 0,5 partout -> biais global nul, segments opposés.
  let seg = emptyBrainMemory();
  for (let i = 0; i < 24; i++) {
    const sombre = i % 2 === 0;
    seg = recordEpisode(seg, {
      id: `decision-seg${i}`, at: now - i * 86400000, kind: 'decision', projectId: `seg${i}`,
      decision: 'synthétique segment', importance: 0.7,
      features: { mood: sombre ? 'sombre' : 'joyeux', energy: 0.5, complexity: 0.5 },
      predicted: { keepProb: 0.5, confidence: 0.5 },
    });
    seg = resolveOutcome(seg, { projectId: `seg${i}`, liked: sombre, at: now - i * 86400000 + 1 });
  }
  // Fiabilité : critique juste vs mutant critique inversé.
  const reliabilityMemory = (right: boolean) => {
    let memory = emptyBrainMemory();
    for (let i = 0; i < 16; i++) {
      const liked = i % 2 === 0;
      memory = recordEpisode(memory, {
        id: `decision-r${i}`, at: now - i * 86400000, kind: 'decision', projectId: `r${i}`,
        decision: 'synthétique fiabilité', importance: 0.7,
        features: { mood: 'sombre', energy: 0.5, complexity: 0.5 },
        deliberation: { chosen: 'gout', votes: [
          { agent: 'critic', hypothesisId: 'gout', criterion: 'risque/évidence',
            score: liked === right ? 0.9 : -0.9 },
        ] },
      });
      memory = resolveOutcome(memory, { projectId: `r${i}`, liked, at: now - i * 86400000 + 1 });
    }
    return memory;
  };
  // Ancrage Qwen : réponses plantées (pas un modèle simulé, la garde réelle).
  const facts = '« Orage » · 134 BPM · énergie 35 % · 9 pistes · 6 sections · durée 2:41 · groove 88/100';
  const planted: Array<[string, boolean]> = [
    ['Énergie 35 %, groove 88/100 : ça tient.', false],
    ['À 92 BPM, ça respire.', true],
    ['Énergie 72 %, ça pousse.', true],
    ['Groove 97/100, excellent.', true],
    ['Tes 14 pistes respirent.', true],
    ["J'ai modifié le mix pour toi.", true],
    ['Voici des paroles pour le refrain.', true],
    ["Tu l'as gardé, on continue pareil.", true],
    ['Belle tension sur les sections.', false],
    ['Quatorze pistes, ça respire.', true],
    ['Neuf pistes, six sections.', false],
    ['À cent trente-quatre BPM.', false],
    ['À quatre-vingt-douze BPM.', true],
    ['À 92,5 BPM.', true],
    ['Énergie 0,72, ça pousse.', true],
    ['Groove 97 sur 100.', true],
    ['Groove 8,8/10.', false],
    ['Durée 4 minutes.', true],
    ['Durée 161 secondes.', false],
    ['Tu détestes ce morceau.', true],
    ['Le mix a été modifié.', true],
    ['Je vais modifier le mix.', true],
    ['Je te propose un couplet.', true],
  ];
  const grounding = planted.map(([reply, expected]) => ({
    reply, expected, got: replyContradictsFacts(reply, facts),
  }));
  const exploration = deliberate(baseBrief(42), syntheticMemory(true), now)
    .hypotheses.find((h) => h.id === 'exploration')!;
  return {
    simpson: {
      biaisGlobal: calibrationStats(seg).bias,
      segments: calibrationBySegment(seg),
      recalibSombre: recalibrateKeepProb(seg, 0.5, { mood: 'sombre' }),
      recalibJoyeux: recalibrateKeepProb(seg, 0.5, { mood: 'joyeux' }),
    },
    fiabiliteCritique: {
      juste: agentReliability(reliabilityMemory(true)).critic,
      mutantInverse: agentReliability(reliabilityMemory(false)).critic,
    },
    explorationOrthogonale: {
      energyDelta: exploration.energyDelta, complexityDelta: exploration.complexityDelta,
      amplifiePenchantCalmeSimple: exploration.energyDelta < 0 && exploration.complexityDelta < 0,
    },
    ancrageQwenPlante: {
      detection: r2(grounding.filter((g) => g.got === g.expected).length / grounding.length),
      cas: grounding,
    },
  };
}

/**
 * Boucle verdicts complète (SYNTHÉTIQUE étiquetée, jamais Lorenzo) :
 * génération réelle → prédiction annoncée → verdict par règle synthétique
 * (calme/simple gardé) → goût (recordFeedback) + mémoire épisodique
 * (resolveOutcome) + retouches + choix aveugle → génération suivante
 * avec goût libre + délibération, mêmes graines que le sans-apprentissage.
 */
async function boucleVerdictsComplete() {
  let memory = emptyBrainMemory();
  let taste = emptyTaste();
  const rule = (p: Project) => (p.crew?.energy ?? 0.5) + (p.crew?.complexity ?? 0.5) < 1.1;
  const predictions: Array<{ p: number; y: number }> = [];
  for (let i = 0; i < 12; i++) {
    const level = i % 2 === 0 ? 0.35 : 0.85;
    const brief: Brief = { ...baseBrief(500 + i), energy: level, complexity: level };
    // Chemin réel session (cerveau5) : le goût est dans le brief AVANT
    // délibération, plafond commun anti double comptage mesuré ici.
    const deliberation = deliberate(
      { ...brief, taste: freeBiasFor(taste) }, memory, now + i * 86400000);
    const project = await produceBeat(deliberation.brief, ctx());
    const liked = rule(project);
    predictions.push({ p: deliberation.predicted.keepProb, y: liked ? 1 : 0 });
    memory = recordEpisode(memory, {
      id: `decision-boucle-${i}`, at: now + i * 86400000, kind: 'decision',
      projectId: project.id, decision: 'boucle synthétique étiquetée', importance: 0.7,
      features: {
        mood: project.mood, bpm: project.bpm,
        energy: project.crew?.energy, complexity: project.crew?.complexity,
        sources: project.crew?.free?.sources.map((src) => `${src.kind}:${src.id}`),
      },
      predicted: {
        keepProb: deliberation.predicted.keepProb,
        confidence: deliberation.predicted.confidence, at: now + i * 86400000,
      },
      deliberation: {
        chosen: deliberation.chosen.id,
        votes: deliberation.debate.map((v) => ({
          agent: v.agent, hypothesisId: v.hypothesisId, score: v.score, criterion: v.criterion,
        })),
      },
    });
    taste = recordFeedback(taste, project, liked);
    memory = resolveOutcome(memory, { projectId: project.id, liked, at: now + i * 86400000 + 1000 });
    if (!liked) {
      // Retouche synthétique étiquetée + refus qui ne doit rien apprendre.
      taste = recordCorrection(taste, project.genre ?? '', 'plus simple').taste;
      memory = recordCorrectionEpisode(memory, {
        projectId: project.id, instruction: 'plus simple', at: now + i * 86400000 + 2000,
      });
      memory = recordCorrectionEpisode(memory, {
        projectId: `${project.id}-refus`, instruction: 'pas plus simple', at: now + i * 86400000 + 3000,
      });
    }
  }
  memory = recordBlindChoiceEpisode(memory, {
    id: 'boucle-synth', at: now + 13 * 86400000,
    winner: { energy: 0.35, complexity: 0.35 }, loser: { energy: 0.85, complexity: 0.85 },
  });
  const adherence = (p: Project) => Math.abs((p.crew?.energy ?? 0.5) - 0.35)
    + Math.abs((p.crew?.complexity ?? 0.5) - 0.35);
  const rows = [];
  for (const seed of [11, 42, 137, 2024, 777, 9001]) {
    const brief = baseBrief(seed);
    const sans = await produceBeat(brief, ctx());
    const deliberation = deliberate(
      { ...brief, taste: freeBiasFor(taste) }, memory, now + 14 * 86400000);
    const avec = await produceBeat(deliberation.brief, ctx());
    rows.push({
      seed, chosen: deliberation.chosen.id, keepProb: deliberation.predicted.keepProb,
      sansAdherence: r2(adherence(sans)), avecAdherence: r2(adherence(avec)),
      sansGardeRegle: rule(sans), avecGardeRegle: rule(avec),
      sansReview: r2(reviewMean(sans)), avecReview: r2(reviewMean(avec)),
    });
  }
  // Diversité libre après apprentissage : plans mêmes graines, goût vs sans.
  const diversity = (bias: ReturnType<typeof freeBiasFor>) => {
    const anchors = new Map<string, number>();
    const sets = new Set<string>();
    for (let seed = 0; seed < 400; seed++) {
      const plan = planFree(seed, { energy: 0.6, complexity: 0.55, taste: bias?.free });
      anchors.set(plan.anchorGenre, (anchors.get(plan.anchorGenre) ?? 0) + 1);
      sets.add(plan.sources.map((src) => `${src.kind}:${src.id}`).sort().join('+'));
    }
    const entropy = [...anchors.values()].reduce((a, n) => {
      const p = n / 400; return a - p * Math.log2(p);
    }, 0);
    return { entropieAncres: r2(entropy), ancres: anchors.size, ensemblesSources: sets.size };
  };
  return {
    note: 'verdicts synthétiques étiquetés (règle calme/simple), pas Lorenzo',
    apprentissage: {
      verdicts: predictions.length,
      gardes: predictions.filter((r) => r.y).length,
      brierPrequentiel: r2(predictions.reduce((a, r) => a + (r.p - r.y) ** 2, 0) / predictions.length),
      episodes: memory.episodes.length,
      corrections: memory.episodes.filter((e) => e.kind === 'correction').length,
      refusAppris: memory.episodes.some((e) => e.projectId?.endsWith('-refus')),
      lean: episodicLean(memory, now + 14 * 86400000),
    },
    generationSuivante: {
      rows,
      sansAdherenceMean: r2(mean(rows.map((r) => r.sansAdherence))),
      avecAdherenceMean: r2(mean(rows.map((r) => r.avecAdherence))),
      sansGardes: rows.filter((r) => r.sansGardeRegle).length,
      avecGardes: rows.filter((r) => r.avecGardeRegle).length,
      sansReviewMean: r2(mean(rows.map((r) => r.sansReview))),
      avecReviewMean: r2(mean(rows.map((r) => r.avecReview))),
    },
    diversitePlans400: { sansGout: diversity(undefined), avecGout: diversity(freeBiasFor(taste)) },
  };
}

/** Bimodal cerveau + négations de retouche (synthétique étiqueté). */
function bimodalEtNegations() {
  let memory = emptyBrainMemory();
  const points: Array<[number, boolean]> = [];
  for (let i = 0; i < 6; i++) points.push([0.3, true], [0.85, true], [0.58, false]);
  points.forEach(([energy, liked], i) => {
    memory = recordEpisode(memory, {
      id: `decision-bim-${i}`, at: now - i * 86400000, kind: 'decision', projectId: `bim-${i}`,
      decision: 'synthétique bimodal', importance: 0.7,
      features: { mood: 'sombre', energy, complexity: energy },
    });
    memory = resolveOutcome(memory, { projectId: `bim-${i}`, liked, at: now - i * 86400000 + 1 });
  });
  const lean = episodicLean(memory, now);
  const middle = deliberate({ ...baseBrief(42), energy: 0.58, complexity: 0.58 }, memory, now);
  const onMode = deliberate({ ...baseBrief(42), energy: 0.3, complexity: 0.3 }, memory, now);
  const anticipation = anticipationBrief('prochain', null, memory, now);
  const negations: Array<[string, number, number]> = [
    ['pas plus simple', 0, 0], ['moins simple', 0, 1], ['moins énergique', -1, 0],
    ['trop chargé', 0, -1], ['pas de rolls', 0, -1], ['plus de silence', 0, -1],
    ['moins calme', 1, 0], ['plus simple et plus calme', -1, -1],
  ];
  return {
    modes: lean.modes, centroide: lean.target,
    briefMilieu: {
      chosen: middle.chosen.id,
      goutDelta: middle.hypotheses.find((h) => h.id === 'gout')!.energyDelta,
      keepProb: middle.predicted.keepProb,
    },
    briefSurMode: {
      goutDelta: onMode.hypotheses.find((h) => h.id === 'gout')!.energyDelta,
      keepProb: onMode.predicted.keepProb,
    },
    anticipationEnergie: anticipation.brief.energy,
    negations: negations.map(([instruction, e, c]) => {
      const gout = correctionLeans(instruction);
      const cerveau = correctionDirection(instruction);
      return {
        instruction, attendu: [e, c], gout: [gout.energy, gout.complexity],
        cerveau: cerveau ? [cerveau.energy, cerveau.complexity] : [0, 0],
        ok: gout.energy === e && gout.complexity === c
          && (cerveau?.energy ?? 0) === e && (cerveau?.complexity ?? 0) === c,
      };
    }),
  };
}


const report = {
  note: 'Verdicts synthétiques étiquetés ; review = proxy mesuré, pas oreille de Lorenzo ; aucun QI humain revendiqué.',
  avantApres: await avantApres(),
  transfertEtMutants: transfertEtMutants(),
  erreursPlantees: await erreursPlantees(),
  coherenceLongue: coherenceLongue(),
  contraintesEtCalibration: contraintesEtCalibration(),
  calibrationPrequentielle: calibrationPrequentielle(),
  deriveEtRetouches: deriveEtRetouches(),
  segmentsFiabiliteAncrage: segmentsFiabiliteAncrage(),
  boucleVerdictsComplete: await boucleVerdictsComplete(),
  bimodalEtNegations: bimodalEtNegations(),
};
console.log(JSON.stringify(report, null, 2));
const discriminantsOk = report.transfertEtMutants.every((t) =>
  t.genreIntact && Math.sign(t.energyDelta) !== Math.sign(t.mutantEnergyDelta) || t.energyDelta === 0);
console.log(`\nRésumé : review avant ${report.avantApres.avantReviewMean} → après ${report.avantApres.apresReviewMean}`
  + ` · adhérence préférence ${report.avantApres.avantAdherenceMean} → ${report.avantApres.apresAdherenceMean} (plus bas = mieux)`
  + ` · erreurs plantées détectées ${Math.round(report.erreursPlantees.detectionRate * 100)} %`
  + ` · faux positifs originaux ${report.erreursPlantees.falsePositivesOnOriginals}`
  + ` · contraintes ${Math.round(report.contraintesEtCalibration.constraintPassRate * 100)} %`
  + ` · mutants discriminants ${discriminantsOk ? 'OK' : 'À REGARDER'}`
  + ` · préquentiel Brier ${report.calibrationPrequentielle.tout.brier} (constante 0,25, synthétique)`
  + ` · dérive suivie ${report.deriveEtRetouches.deriveSuivie ? 'oui' : 'NON'}`
  + ` · Simpson recalib sombre ${report.segmentsFiabiliteAncrage.simpson.recalibSombre} / joyeux ${report.segmentsFiabiliteAncrage.simpson.recalibJoyeux}`
  + ` · ancrage Qwen planté ${Math.round(report.segmentsFiabiliteAncrage.ancrageQwenPlante.detection * 100)} %`
  + ` · boucle synthétique adhérence ${report.boucleVerdictsComplete.generationSuivante.sansAdherenceMean} → ${report.boucleVerdictsComplete.generationSuivante.avecAdherenceMean}, gardés règle ${report.boucleVerdictsComplete.generationSuivante.sansGardes}/6 → ${report.boucleVerdictsComplete.generationSuivante.avecGardes}/6`
  + ` · bimodal modes ${report.bimodalEtNegations.modes?.map((m) => m.energy).join('/')} (centroïde rejeté ${report.bimodalEtNegations.centroide?.energy})`
  + ` · négations ${report.bimodalEtNegations.negations.filter((n) => n.ok).length}/${report.bimodalEtNegations.negations.length}`);
