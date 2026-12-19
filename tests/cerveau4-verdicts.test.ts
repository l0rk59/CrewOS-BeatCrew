// Cerveau4 : chemin complet garder/retoucher/jeter + A/B aveugle →
// mémoire → goût → génération suivante, prêt pour les VRAIS verdicts
// de Lorenzo. Tous les verdicts ici sont SIMULÉS et étiquetés tests :
// aucun verdict de Lorenzo n'est inventé ni calibré fictivement.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createBlindBattle, learnBlindChoice } from '../src/agents/blind-ab';
import {
  emptyTaste, freeBiasFor, mergeTaste, normalizeTaste, recordCorrection,
  recordFeedback, verdictFor, type Taste,
} from '../src/agents/taste';
import { anticipationBrief, decideAnticipation } from '../src/integration/brain-anticipation';
import { deliberate } from '../src/integration/brain-deliberation';
import {
  applyMemoryCorrection, brainRecapLines, emptyBrainMemory, episodicLean,
  normalizeBrainMemoryState, parseMemoryCommand, recordBlindChoiceEpisode,
  recordCorrectionEpisode, recordEpisode, resolveOutcome,
  type BrainMemoryState,
} from '../src/integration/brain-memory';
import { newProject } from '../src/core/project';
import type { Brief } from '../src/agents/types';
import type { Project } from '../src/core/types';

const NOW = 1766000000000;
const brief: Brief = {
  genre: '', mood: '', free: true, structure: 'song', sampling: 'auto',
  energy: 0.65, complexity: 0.65,
};

/** Projet simulé (test) avec densité de notes mesurable. */
function fake(id: string, energy: number, complexity: number, notes = 80, updatedAt = 1000): Project {
  const p = newProject(`Simulé ${id}`);
  p.id = id; p.genre = 'trap'; p.mood = 'sombre'; p.bpm = 140; p.swing = 55;
  p.updatedAt = updatedAt;
  p.crew = {
    energy, complexity, seed: 1, structure: 'song',
    vision: {
      lane: 'lane-test', color: [], signature: '', palette: { melody: 'piano' },
      feel: { family: 'hiphop', pocket: 0.1, loose: 0.1, dynamics: 0.5, realGrooves: 0, realFills: 0 },
      harmonicRhythm: 1, plan: [], notes: [],
    },
    free: { sources: [{ kind: 'genre', id: 'trap', share: 1 }], label: 'libre test', mood: 'sombre' },
  };
  p.patterns = [{
    id: 'p1', name: 'boucle', length: 64,
    notes: { t1: Array.from({ length: notes }, (_, i) => ({ step: i % 64, pitch: 60, vel: 0.8, len: 1 })) },
  }] as Project['patterns'];
  p.sections = [{ patternId: 'p1', name: 'boucle', bars: 4 }] as Project['sections'];
  return p;
}

describe('cerveau4 bout en bout (verdicts simulés étiquetés tests)', () => {
  it('garder/jeter → goût + mémoire persistés → délibération et goût libre penchés', () => {
    let taste: Taste = emptyTaste();
    let memory: BrainMemoryState = emptyBrainMemory();
    // Règle simulée : calme/simple gardé, fort/chargé jeté (pas Lorenzo).
    for (let i = 0; i < 12; i++) {
      const calm = i % 2 === 0;
      const project = fake(`sim-${i}`, calm ? 0.32 : 0.85, calm ? 0.32 : 0.85, 80, 1000 + i);
      memory = recordEpisode(memory, {
        id: `decision-${project.id}@${project.updatedAt}`, at: NOW + i, kind: 'decision',
        projectId: project.id, decision: 'hypothèse simulée',
        features: { genre: 'trap', mood: 'sombre', energy: project.crew!.energy, complexity: project.crew!.complexity },
        predicted: { keepProb: 0.5, confidence: 0.3, at: NOW + i }, importance: 0.65,
      });
      taste = recordFeedback(taste, project, calm);
      memory = resolveOutcome(memory, {
        projectId: project.id, liked: calm, at: NOW + 100 + i,
        features: { genre: 'trap', mood: 'sombre', energy: project.crew!.energy, complexity: project.crew!.complexity },
      });
    }
    // Persistance : aller-retour stockage des deux stocks.
    taste = normalizeTaste(JSON.parse(JSON.stringify(taste)));
    memory = normalizeBrainMemoryState(JSON.parse(JSON.stringify(memory)));
    expect(memory.habits).toMatchObject({ keeps: 6, discards: 6 });
    expect(Object.keys(taste.verdicts ?? {})).toHaveLength(12);
    // Génération suivante : délibération + goût libre dans le même sens.
    const d = deliberate(brief, memory, NOW + 1000);
    expect(d.brief.energy).toBeLessThan(brief.energy);
    expect(d.brief.complexity).toBeLessThan(brief.complexity);
    const free = freeBiasFor(taste);
    expect(free?.energyLean).toBeLessThan(0);
    expect(free?.complexityLean).toBeLessThan(0);
    expect(free?.free?.exemplars?.liked.length).toBe(6);
  });

  it('retoucher en phrase → goût libre ET mémoire penchés (avant : libre aveugle)', () => {
    const { taste, labels } = recordCorrection(emptyTaste(), 'trap', 'plus simple et plus calme');
    expect(labels).toEqual(expect.arrayContaining(['plus simple', 'plus calme']));
    const free = freeBiasFor(taste);
    expect(free?.energyLean).toBeLessThan(0);
    expect(free?.complexityLean).toBeLessThan(0);
    // Sans genre : bucket libre, pas de perte.
    const noGenre = recordCorrection(emptyTaste(), '', 'plus simple');
    expect(freeBiasFor(noGenre.taste)?.complexityLean).toBeLessThan(0);
    let memory = recordCorrectionEpisode(emptyBrainMemory(), {
      projectId: 'sim-retouche', instruction: 'plus simple et plus calme', at: NOW,
    });
    memory = normalizeBrainMemoryState(JSON.parse(JSON.stringify(memory)));
    expect(episodicLean(memory).energy).toBeLessThan(0);
    expect(episodicLean(memory).complexity).toBeLessThan(0);
  });

  it('A/B densité seule : comparatif appris partout, aucun garder/jeter inventé, idempotent', () => {
    const champion = fake('champ', 0.6, 0.55, 80, 1000);
    const challenger = fake('chall', 0.6, 0.55, 200, 2000); // plus dense, même brief
    // Garder explicite du champion AVANT le duel : ne doit pas être retourné.
    let taste = recordFeedback(emptyTaste(), champion, true);
    const battle = createBlindBattle(champion, challenger, 42);
    const winner = battle.sides.findIndex((s) => s.project.id === 'chall') as 0 | 1;
    const learned = learnBlindChoice(taste, battle, winner);
    taste = learned.taste;
    expect(verdictFor(taste, champion)).toBe(true);
    expect(verdictFor(taste, challenger)).toBeUndefined();
    expect(taste.genres.trap).toMatchObject({ likes: 1, dislikes: 0 });
    expect(taste.blind?.battles).toBe(1);
    expect(taste.blind?.density).toBeGreaterThan(0);
    expect(freeBiasFor(taste)?.complexityLean).toBeGreaterThan(0);
    // Même paire re-choisie : rien recompté.
    const again = learnBlindChoice(taste, battle, winner);
    expect(again.alreadyCounted).toBe(true);
    expect(again.taste.blind?.battles).toBe(1);
    expect(again.taste.blind?.density).toBe(taste.blind?.density);
    // Changement d'avis même paire : pas défaits, compteur de duels stable.
    const flipped = learnBlindChoice(taste, battle, (1 - winner) as 0 | 1);
    expect(flipped.taste.blind?.battles).toBe(1);
    expect(flipped.taste.blind?.density).toBeLessThan(0);
    // Cerveau : densité seule suffit désormais, paire idempotente.
    const pairId = ['champ@1000', 'chall@2000'].sort().join('|');
    let memory = recordBlindChoiceEpisode(emptyBrainMemory(), {
      id: pairId, at: NOW,
      winner: { energy: 0.6, complexity: 0.55, density: 50 },
      loser: { energy: 0.6, complexity: 0.55, density: 20 },
    });
    expect(memory.episodes).toHaveLength(1);
    expect(episodicLean(memory).complexity).toBeGreaterThan(0);
    memory = recordBlindChoiceEpisode(memory, {
      id: pairId, at: NOW + 1,
      winner: { energy: 0.6, complexity: 0.55, density: 20 },
      loser: { energy: 0.6, complexity: 0.55, density: 50 },
    });
    expect(memory.episodes).toHaveLength(1);
    expect(memory.habits.corrections['choix aveugle']).toBe(1);
    expect(episodicLean(memory).complexity).toBeLessThan(0);
    // Oublie le dernier : habitude choix aveugle décomptée.
    const forgotten = applyMemoryCorrection(memory, { op: 'forget-last' }, NOW + 2);
    expect(forgotten.state.habits.corrections['choix aveugle']).toBe(0);
  });

  it('correction en phrase : préférence déclarée appliquée, hors mots-clés dite honnêtement', () => {
    expect(parseMemoryCommand('souviens-toi que je déteste les cloches'))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(parseMemoryCommand('je ne veux plus de cloches'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    expect(parseMemoryCommand('plus jamais les cloches'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    // inf16 : « dernier verdict » cible le dernier épisode jugé,
    // pas une retouche/choix aveugle plus récent.
    expect(parseMemoryCommand('oublie mon dernier verdict'))
      .toEqual({ op: 'forget-last', verdictOnly: true });
    const calm = applyMemoryCorrection(emptyBrainMemory(),
      parseMemoryCommand('je préfère le Calme')!, NOW);
    expect(calm.line).toContain('pencheront');
    const d = deliberate(brief, calm.state, NOW);
    expect(d.chosen.id).toBe('gout');
    expect(d.brief.energy).toBeLessThan(brief.energy);
    const bells = applyMemoryCorrection(emptyBrainMemory(),
      parseMemoryCommand('je préfère les cloches')!, NOW);
    expect(bells.line).toContain('sans réglage automatique');
    expect(bells.line).toContain('ne retouche pas le morceau ouvert');
  });

  it('régénération même graine et verdict après retouche : rien écrasé, traits jugés', () => {
    let memory = recordEpisode(emptyBrainMemory(), {
      id: 'decision-prj_sim@1000', at: NOW, kind: 'decision', projectId: 'prj_sim',
      decision: 'hypothèse simulée', features: { bpm: 140, energy: 0.8, complexity: 0.8 },
      predicted: { keepProb: 0.7, confidence: 0.5, at: NOW }, importance: 0.65,
    });
    // Verdict après retouche « plus lent, plus simple » : traits jugés.
    memory = resolveOutcome(memory, {
      projectId: 'prj_sim', liked: true, at: NOW + 10,
      features: { bpm: 100, energy: 0.4, complexity: 0.4 },
    });
    expect(memory.episodes[0]?.features).toMatchObject({ bpm: 100, energy: 0.4 });
    expect(memory.episodes[0]?.lesson).toContain('100 BPM');
    // Même graine régénérée (id projet déterministe) : nouvel épisode,
    // l'ancien jugé et sa calibration survivent.
    memory = recordEpisode(memory, {
      id: 'decision-prj_sim@2000', at: NOW + 20, kind: 'decision', projectId: 'prj_sim',
      decision: 'hypothèse régénérée simulée', features: { bpm: 140, energy: 0.8, complexity: 0.8 },
      predicted: { keepProb: 0.6, confidence: 0.5, at: NOW + 20 }, importance: 0.65,
    });
    expect(memory.episodes.filter((e) => e.outcome?.liked !== undefined)).toHaveLength(1);
    expect(memory.habits.keeps).toBe(1);
    memory = resolveOutcome(memory, { projectId: 'prj_sim', liked: false, at: NOW + 30 });
    expect(memory.habits).toMatchObject({ keeps: 1, discards: 1 });
    // Le câblage session utilise bien un id de décision unique et
    // Écouter (bannière) n'enregistre pas de verdict garder.
    const session = readFileSync(new URL('../src/state/session.ts', import.meta.url), 'utf8');
    expect(session).toContain('decision-${produced.id}@${produced.updatedAt}');
    const banner = readFileSync(new URL('../src/ui/views/AutoCrewBanner.tsx', import.meta.url), 'utf8');
    expect(banner).not.toContain('keepAutoProposal(true)');
  });

  it('import goût : journal des verdicts fusionné, goût libre apprend', () => {
    const imported = recordFeedback(emptyTaste(), fake('imp', 0.3, 0.3, 80, 5000), true);
    const merged = mergeTaste(emptyTaste(), imported);
    expect(Object.keys(merged.verdicts ?? {})).toHaveLength(1);
    expect(freeBiasFor(merged)?.free?.exemplars?.liked).toHaveLength(1);
  });

  it('anticipation vérifiable : jeté sans gardé = direction opposée, horloge future ignorée', () => {
    const current = fake('jete', 0.85, 0.85);
    const { brief: next, label } = anticipationBrief(
      'prochain', current, emptyBrainMemory(), NOW, 'discarded');
    expect(next.energy).toBeLessThan(0.85);
    expect(next.complexity).toBeLessThan(0.85);
    expect(label).toContain('direction opposée');
    const decision = decideAnticipation({
      enabled: true, autonomyLevel: 2, killSwitch: false, paused: false, demo: false,
      busy: false, hasPendingProposal: false,
      lastAnticipationAt: NOW + 3600000, now: NOW,
      batteryLevel: null, charging: null, trigger: 'kept', currentProject: null,
    });
    expect(decision.action).toBe('prepare');
  });

  it('récap fidèle : comptes conservés vs historique, sources lisibles', () => {
    let memory = emptyBrainMemory();
    for (let i = 0; i < 3; i++) {
      memory = resolveOutcome(memory, {
        projectId: `src-${i}`, liked: true, at: NOW + i,
        features: { energy: 0.3, complexity: 0.3, density: 15, sources: ['genre:trap', 'world:inde'] },
      });
    }
    const recap = brainRecapLines(memory).join('\n');
    expect(recap).toContain('source trap (genre)');
    expect(recap).not.toContain('source genre:trap');
    // Divergence habitudes/épisodes (plafond/import) dite, pas mélangée.
    const diverged: BrainMemoryState = {
      ...memory, habits: { ...memory.habits, keeps: 40, discards: 10 },
    };
    expect(brainRecapLines(diverged).join('\n')).toContain('total historique');
  });
});
