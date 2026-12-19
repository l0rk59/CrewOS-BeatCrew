// Inf16 lot E cerveau « vrais verdicts » — ruptures trouvées par
// sonde adverse (négations, double comptage, retouche libre, A/B) et
// corrigées à la cause. Tous les verdicts ici sont SIMULÉS et
// étiquetés tests : aucun verdict de Lorenzo n'est inventé, aucun
// « QI » présenté comme un fait. Harnais synthétique planté mesuré
// avant/après : 15/65 → 65/65 (cas de ce fichier, base a745d72).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createBlindBattle, learnBlindChoice } from '../src/agents/blind-ab';
import {
  correctionLeans, emptyTaste, mergeTaste, recordCorrection,
  recordFeedback, tasteRecap, type Taste,
} from '../src/agents/taste';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';
import { decideAnticipation } from '../src/integration/brain-anticipation';
import {
  applyMemoryCorrection, brainContextSummary, brainRecapLines,
  calibrationStats, correctionDirection, emptyBrainMemory,
  parseMemoryCommands, recordEpisode, resolveOutcome,
  type BrainMemoryState,
} from '../src/integration/brain-memory';
import { auditVerdictCoherence } from '../src/integration/brain-verdict-loop';
import { crewChatIntent, replyContradictsFacts } from '../src/integration/crew-chat';

const NOW = 1766000000000;

function fake(id: string, energy = 0.4, complexity = 0.4, updatedAt = 1000): Project {
  const p = newProject(`Simulé ${id}`);
  p.id = id; p.genre = 'trap'; p.mood = 'sombre'; p.bpm = 140;
  p.updatedAt = updatedAt;
  p.crew = {
    energy, complexity, seed: 1, structure: 'song',
    vision: {
      lane: 'lane-test', color: [], signature: '', palette: { melody: 'piano' },
      feel: { family: 'hiphop', pocket: 0.1, loose: 0.1, dynamics: 0.5, realGrooves: 0, realFills: 0 },
      harmonicRhythm: 1, plan: [], notes: [],
    },
    free: { sources: [{ kind: 'genre', id: 'trap', share: 1 }], label: 'libre test', mood: 'sombre' },
  } as Project['crew'];
  p.patterns = [{
    id: 'p1', name: 'boucle', length: 64,
    notes: { t1: [{ step: 0, pitch: 60, vel: 0.8, len: 1 }] },
  }] as Project['patterns'];
  p.sections = [{ patternId: 'p1', name: 'boucle', bars: 4 }] as Project['sections'];
  return p;
}

describe('inf16 retouche libre : négations et dose unique', () => {
  it('verbe nié = rien appris (avant : direction refusée apprise)', () => {
    for (const s of ['ne simplifie pas', "n'apaise pas", 'ne densifie pas',
      'pas simplifier', 'simplifie pas trop']) {
      expect(correctionLeans(s), s).toEqual({ energy: 0, complexity: 0, labels: [] });
      expect(correctionDirection(s), s).toBeNull();
    }
    expect(recordCorrection(emptyTaste(), 'trap', 'ne simplifie pas').labels).toEqual([]);
  });

  it('une phrase = un pas par axe, goût et cerveau à la même dose', () => {
    expect(correctionLeans('plus simple et moins chargé').complexity).toBe(-1);
    expect(correctionLeans('plus calme et moins énergique').energy).toBe(-1);
    const { taste } = recordCorrection(emptyTaste(), 'trap', 'plus simple et moins chargé');
    expect(taste.genres.trap!.leans!.complexity).toBe(-1);
    expect(correctionDirection('plus simple et moins chargé')!.complexity).toBe(-1);
  });

  it('contradiction même axe = rien, aucun épisode correction 0/0', () => {
    expect(correctionLeans('plus chargé mais plus simple'))
      .toEqual({ energy: 0, complexity: 0, labels: [] });
    expect(correctionDirection('plus chargé mais plus simple')).toBeNull();
  });

  it('formes orales réelles apprises, bornées', () => {
    expect(correctionLeans("plus d'énergie").energy).toBe(1);
    expect(correctionLeans("moins d'énergie").energy).toBe(-1);
    expect(correctionLeans('enlève les rolls').complexity).toBe(-1);
    expect(correctionLeans('ajoute des rolls').complexity).toBe(1);
    expect(correctionLeans('plus simple').complexity).toBe(-1);
    expect(correctionLeans('plus calme mais pas plus simple'))
      .toEqual({ energy: -1, complexity: 0, labels: ['plus calme'] });
  });
});

describe('inf16 verdict verbal nié', () => {
  it('« je le garde pas » et formes voisines = jeté appris', () => {
    for (const s of ['je le garde pas', 'je garde pas ce morceau',
      'je ne garde pas ce morceau', 'je valide pas', "c'est pas validé",
      "j'aime pas trop ce morceau"]) {
      expect(crewChatIntent(s), s).toBe('verdict-discarded');
    }
    expect(crewChatIntent('ça me plaît bien')).toBe('verdict-kept');
  });

  it('ambigu = discussion, aucun verdict inventé', () => {
    expect(crewChatIntent('je le jette pas')).toBe('chat');
    expect(crewChatIntent('je garde ça en tête')).toBe('chat');
  });
});

describe('inf16 commandes mémoire : négations et levées', () => {
  const one = (s: string) => parseMemoryCommands(s)[0];

  it('double négation et étiquettes polluées corrigées', () => {
    expect(parseMemoryCommands('je déteste pas les cloches')).toEqual([]);
    expect(one('je préfère pas trop le fort'))
      .toEqual({ op: 'prefer', label: 'fort', polarity: -1 });
    expect(one("je n'aime pas du tout les cloches"))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(one('plus jamais de cloches, promis'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    expect(one("j'adore pas les cloches"))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
  });

  it('exclusions et levées dites en phrase', () => {
    expect(one('je veux pas plus de cloches'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    expect(one('je veux jamais de cloches')!.op).toBe('exclude');
    expect(one('autorise les cloches'))
      .toEqual({ op: 'unexclude', label: 'cloches' });
    expect(one('remets les cloches')!.op).toBe('unexclude');
    expect(one("lève l'exclusion des cloches"))
      .toEqual({ op: 'unexclude', label: 'cloches' });
    // Bout en bout : exclure puis autoriser lève réellement.
    let memory = applyMemoryCorrection(emptyBrainMemory(),
      one('plus jamais de cloches')!, NOW).state;
    memory = applyMemoryCorrection(memory, one('autorise les cloches')!, NOW + 1).state;
    expect(memory.exclusions).toEqual([]);
  });

  it('oublie le dernier verdict cible le verdict, pas la retouche', () => {
    let memory = resolveOutcome(emptyBrainMemory(), {
      projectId: 'a', liked: true, at: NOW, features: {},
    });
    memory = recordEpisode(memory, {
      id: 'correction-a-plus simple', at: NOW + 1000, kind: 'correction',
      projectId: 'a', decision: 'Retouche demandée : plus simple', features: {},
      correction: { energy: 0, complexity: -1 }, importance: 0.75,
    });
    const forgotten = applyMemoryCorrection(memory,
      parseMemoryCommands('oublie mon dernier verdict')[0]!, NOW + 2000).state;
    expect(forgotten.episodes.map((e) => e.kind)).toEqual(['correction']);
    expect(forgotten.habits.keeps).toBe(0);
    expect(forgotten.forgotten).toEqual([{ projectId: 'a', at: NOW + 2000 }]);
  });
});

describe('inf16 garde Qwen anti-invention (plantés + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme. Exclusions : cloches. '
    + 'Penchant appris de ses verdicts (borné) : énergie -5 pts (n=3)';

  it('verdict nié, chiffres étiquetés, fausse action, paroles, profil', () => {
    for (const reply of [
      "Tu ne l'as pas gardé.", "Tu n'as pas gardé ce morceau.",
      "Lorenzo ne l'a pas gardé.", "Ce morceau n'a pas été gardé.",
      "Il n'est pas gardé.", "Ton verdict n'est pas positif.",
      'Tu gardes pas ce morceau.', 'Tu le gardes pas.',
      'BPM : 140.', 'Énergie : 92.',
      "Je l'ai modifié pour toi.", "J'ai bien modifié la batterie.",
      'Je peux écrire des paroles.', 'Les violons restent exclus.',
      'Violons interdits, donc.', 'Tes préférences vont au fort.',
      'En mode drill, ça tape.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
  });

  it('fidèles laissées passer, négation comprise', () => {
    for (const reply of [
      "Tu ne l'as pas jeté.", 'BPM : 120, énergie : 60.',
      'Les cloches sont exclues.', 'Les cloches restent exclues.',
      'Cloches interdites, donc.', 'Tu cherches le calme.',
      'Groove 84/100, 120 BPM.', 'Tu gardes ce morceau.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
    // Même phrase fidèle à un verdict jeté : la négation est lue.
    const thrown = facts.replace('verdict de Lorenzo : gardé', 'verdict de Lorenzo : jeté');
    expect(replyContradictsFacts('Tu le gardes pas.', thrown)).toBe(false);
    expect(replyContradictsFacts("Tu ne l'as pas gardé.", thrown)).toBe(false);
  });
});

describe('inf16 fusion goût sans double comptage', () => {
  it('même journal des deux côtés : comptes inchangés, disjoint additionné', () => {
    let taste: Taste = emptyTaste();
    for (let i = 0; i < 10; i++) {
      taste = recordFeedback(taste, fake(`m${i}`, 0.4, 0.4, 1000 + i), true, NOW + i);
    }
    const mergedSelf = mergeTaste(taste, taste);
    expect(mergedSelf.genres.trap!.likes).toBe(10);
    expect(Object.keys(mergedSelf.verdicts!)).toHaveLength(10);
    expect(tasteRecap(mergedSelf)[0]).toContain('10 gardés');
    let other: Taste = emptyTaste();
    for (let i = 0; i < 5; i++) {
      other = recordFeedback(other, fake(`n${i}`, 0.4, 0.4, 2000 + i), true, NOW + 100 + i);
    }
    expect(mergeTaste(taste, other).genres.trap!.likes).toBe(15);
  });

  it('mêmes duels A/B des deux côtés : compteur et pas non doublés', () => {
    let taste: Taste = emptyTaste();
    for (let i = 0; i < 3; i++) {
      const battle = createBlindBattle(
        fake(`fort-${i}`, 0.9, 0.5, 1000 + i), fake(`calme-${i}`, 0.1, 0.5, 2000 + i), 7);
      const winner = battle.sides.findIndex((s) => s.project.id === `fort-${i}`) as 0 | 1;
      taste = learnBlindChoice(taste, battle, winner).taste;
    }
    const merged = mergeTaste(taste, taste);
    expect(merged.blind!.battles).toBe(3);
    expect(merged.blind!.energy).toBe(taste.blind!.energy);
  });
});

describe('inf16 contexte daté + anticipation bornée', () => {
  it('contexte Qwen : épisode du morceau le plus récent daté', () => {
    let memory: BrainMemoryState = resolveOutcome(emptyBrainMemory(), {
      projectId: 'x', liked: true, at: NOW + 9000, features: {},
    });
    memory = recordEpisode(memory, {
      id: 'old-import', at: NOW, kind: 'verdict', projectId: 'x',
      decision: 'Vieux import simulé', features: {},
      outcome: { liked: false, at: NOW }, importance: 0.7,
    });
    expect(brainContextSummary(memory, {}, NOW + 10000, 900, 'x'))
      .toContain('verdict de Lorenzo : gardé');
    // Câblage session : les 3 réparations lisent l'épisode daté.
    const session = readFileSync(new URL('../src/state/session.ts', import.meta.url), 'utf8');
    expect(session.match(/latestBrainEpisodeFor\(/g)).toHaveLength(4);
    expect(session).not.toContain('[...brain.episodes].reverse()');
  });

  it('NaN ne contourne ni autonomie ni batterie, album incohérent reporté', () => {
    const base = {
      enabled: true, autonomyLevel: 2, killSwitch: false, paused: false,
      demo: false, busy: false, hasPendingProposal: false,
      lastAnticipationAt: 0, now: NOW, batteryLevel: 0.9, charging: false,
      trigger: 'kept' as const, currentProject: null,
    };
    expect(decideAnticipation({ ...base, autonomyLevel: NaN }).action).toBe('skip');
    expect(decideAnticipation({ ...base, batteryLevel: NaN }).action).toBe('prepare');
    expect(decideAnticipation({ ...base, batteryLevel: 0.2 }).action).toBe('skip');
    const album = fake('alb', 0.6, 0.5);
    album.crew = { ...album.crew!, album: { title: 'A simulé', index: 0, total: 4, role: 'début' } } as Project['crew'];
    expect(decideAnticipation({
      ...base, trigger: 'album-open', currentProject: album, triggerProjectId: 'alb',
    }).action).toBe('skip');
  });
});

describe('inf16 boucle complète synthétique étiquetée', () => {
  it('prédiction avant écoute → verdict → changement d’avis → A/B → récap exact', () => {
    let taste: Taste = emptyTaste();
    let memory: BrainMemoryState = emptyBrainMemory();
    // 12 prises simulées : prédiction annoncée AVANT le verdict.
    for (let i = 0; i < 12; i++) {
      const calm = i % 3 !== 0;
      const project = fake(`boucle-${i}`, calm ? 0.35 : 0.85, calm ? 0.35 : 0.85, 1000 + i);
      memory = recordEpisode(memory, {
        id: `decision-${project.id}@${project.updatedAt}`, at: NOW + i * 1000,
        kind: 'decision', projectId: project.id,
        decision: `Hypothèse simulée ${i}`,
        features: { genre: 'trap', mood: 'sombre', energy: project.crew!.energy, complexity: project.crew!.complexity },
        predicted: { keepProb: calm ? 0.7 : 0.3, confidence: 0.5, at: NOW + i * 1000 },
        importance: 0.65,
      });
      taste = recordFeedback(taste, project, calm, NOW + i * 1000 + 500);
      memory = resolveOutcome(memory, {
        projectId: project.id, liked: calm, at: NOW + i * 1000 + 500,
        versionAt: project.updatedAt,
        features: { genre: 'trap', mood: 'sombre', energy: project.crew!.energy, complexity: project.crew!.complexity },
      });
    }
    expect(calibrationStats(memory).n).toBe(12);
    // Changement d'avis sur une version : comptes remplacés, pas doublés.
    const flipped = fake('boucle-1', 0.35, 0.35, 1001);
    taste = recordFeedback(taste, flipped, false, NOW + 100000);
    memory = resolveOutcome(memory, {
      projectId: 'boucle-1', liked: false, at: NOW + 100000, versionAt: 1001,
      features: { energy: 0.35, complexity: 0.35 },
    });
    expect(memory.habits.keeps + memory.habits.discards).toBe(12);
    expect(calibrationStats(memory).n).toBe(12);
    // A/B : même paire re-tranchée dans le même sens = rien recompté.
    const battle = createBlindBattle(fake('fort', 0.9, 0.5, 3000), fake('calme', 0.1, 0.5, 4000), 7);
    const winner = battle.sides.findIndex((s) => s.project.id === 'calme') as 0 | 1;
    const first = learnBlindChoice(taste, battle, winner);
    const again = learnBlindChoice(first.taste, battle, winner);
    expect(again.alreadyCounted).toBe(true);
    expect(again.taste.blind!.battles).toBe(1);
    // Retouche niée : aucun signal des deux côtés.
    expect(recordCorrection(first.taste, 'trap', 'ne simplifie pas').labels).toEqual([]);
    // Récap fidèle : comptes exacts des deux stocks, cohérents.
    const audit = auditVerdictCoherence(first.taste, memory);
    expect(audit.matched).toBe(12);
    expect(audit.conflicts).toEqual([]);
    expect(brainRecapLines(memory)[0]).toContain('12 jugé(s) par toi');
    expect(tasteRecap(first.taste).join('\n')).not.toContain('Rien appris');
  });
});
