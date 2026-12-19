// Inf15 lot cerveau « vrais verdicts » — ruptures trouvées par sonde
// bout en bout et corrigées à la cause. Tous les verdicts ici sont
// SIMULÉS et étiquetés tests : aucun verdict de Lorenzo n'est
// inventé, rien n'est présenté comme son oreille réelle. Cap
// « excellent réaliste » : aucune nouvelle fonction, seulement la
// boucle garder/retoucher/jeter → goût/cerveau/calibration rendue
// fidèle quand les vrais verdicts arriveront.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createBlindBattle, learnBlindChoice } from '../src/agents/blind-ab';
import {
  emptyTaste, freeBiasFor, mergeTaste, normalizeTaste, recordCorrection,
  recordFeedback, tasteRecap, type Taste,
} from '../src/agents/taste';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';
import { decideAnticipation } from '../src/integration/brain-anticipation';
import {
  emptyBrainSnapshot, mergeBrainSnapshot,
} from '../src/integration/brain-backup';
import {
  applyMemoryCorrection, brainRecapLines, calibrationStats,
  emptyBrainMemory, recordEpisode, resolveOutcome,
  type BrainMemoryState,
} from '../src/integration/brain-memory';
import {
  auditVerdictCoherence, repairBrainFromTaste, verdictCoherenceLine,
} from '../src/integration/brain-verdict-loop';
import { replyContradictsFacts } from '../src/integration/crew-chat';

const NOW = 1766000000000;

function fake(id: string, energy: number, complexity: number, updatedAt = 1000, genre = 'trap'): Project {
  const p = newProject(`Simulé ${id}`);
  p.id = id; p.genre = genre; p.mood = 'sombre'; p.bpm = 140; p.swing = 55;
  p.updatedAt = updatedAt;
  p.crew = {
    energy, complexity, seed: 1, structure: 'song',
    vision: {
      lane: 'lane-test', color: [], signature: '', palette: { melody: 'piano' },
      feel: { family: 'hiphop', pocket: 0.1, loose: 0.1, dynamics: 0.5, realGrooves: 0, realFills: 0 },
      harmonicRhythm: 1, plan: [], notes: [],
    },
    free: { sources: [{ kind: 'genre', id: genre, share: 1 }], label: 'libre test', mood: 'sombre' },
  } as Project['crew'];
  p.patterns = [{
    id: 'p1', name: 'boucle', length: 64,
    notes: { t1: [{ step: 0, pitch: 60, vel: 0.8, len: 1 }] },
  }] as Project['patterns'];
  p.sections = [{ patternId: 'p1', name: 'boucle', bars: 4 }] as Project['sections'];
  return p;
}

function judgedBoth(n: number): { taste: Taste; memory: BrainMemoryState } {
  let taste = emptyTaste();
  let memory = emptyBrainMemory();
  for (let i = 0; i < n; i++) {
    taste = recordFeedback(taste, fake(`sim-${i}`, 0.4, 0.4, 1000 + i), true, NOW + i);
    memory = resolveOutcome(memory, {
      projectId: `sim-${i}`, liked: true, at: NOW + i,
      features: { energy: 0.4, complexity: 0.4 },
    });
  }
  return { taste, memory };
}

describe('inf15 oubli explicite respecté (rupture : réparation au boot le ressuscitait)', () => {
  it('oublie le dernier : la réparation ne réinjecte pas, audit et récap le disent', () => {
    const { taste, memory } = judgedBoth(3);
    const forgotten = applyMemoryCorrection(memory, { op: 'forget-last' }, NOW + 10).state;
    expect(forgotten.episodes).toHaveLength(2);
    const audit = auditVerdictCoherence(taste, forgotten);
    expect(audit.tasteOnly).toEqual([]);
    expect(audit.forgotten).toEqual(['sim-2']);
    const repaired = repairBrainFromTaste(forgotten, taste);
    expect(repaired.report.backfilled).toBe(0);
    expect(repaired.state.episodes).toHaveLength(2);
    expect(repaired.state.habits.keeps).toBe(2);
    expect(verdictCoherenceLine(audit)).toContain('volontairement oublié');
    expect(brainRecapLines(forgotten).join('\n')).toContain('Oubli explicite respecté');
  });

  it('oublie tout : rien ne revient au démarrage, un nouveau verdict repasse', () => {
    const { taste, memory } = judgedBoth(3);
    const wiped = applyMemoryCorrection(memory, { op: 'forget-all' }, NOW + 10).state;
    expect(repairBrainFromTaste(wiped, taste).report.backfilled).toBe(0);
    // Nouveau verdict réel après l'oubli, perdu côté cerveau (quota
    // simulé) : il est réparable, l'oubli ne bloque pas l'avenir.
    const taste2 = recordFeedback(taste, fake('sim-nouveau', 0.4, 0.4, 2000), false, NOW + 100);
    const repaired = repairBrainFromTaste(wiped, taste2);
    expect(repaired.report.backfilled).toBe(1);
    expect(repaired.state.episodes.map((e) => e.projectId)).toEqual(['sim-nouveau']);
  });

  it('re-taper le même verdict après oubli le réapprend et lève le tombstone ciblé', () => {
    const { memory } = judgedBoth(2);
    const forgotten = applyMemoryCorrection(memory, { op: 'forget-last' }, NOW + 10).state;
    const relearned = resolveOutcome(forgotten, {
      projectId: 'sim-1', liked: true, at: NOW + 20, features: { energy: 0.4, complexity: 0.4 },
    });
    expect(relearned.episodes).toHaveLength(2);
    expect(relearned.forgotten ?? []).toEqual([]);
    expect(relearned.habits.keeps).toBe(2);
  });

  it('restauration : une vieille sauvegarde ne ressuscite pas l’oublié, l’oubli se propage', () => {
    const { memory } = judgedBoth(2);
    const forgotten = applyMemoryCorrection(memory, { op: 'forget-last' }, NOW + 10).state;
    const local = { ...emptyBrainSnapshot(NOW), memory: forgotten };
    const oldBackup = { ...emptyBrainSnapshot(NOW), memory };
    const merged = mergeBrainSnapshot(local, oldBackup, NOW + 20).snapshot;
    expect(merged.memory.episodes.map((e) => e.projectId)).toEqual(['sim-0']);
    expect(merged.memory.habits.keeps).toBe(1);
    // Sens inverse : l'oubli venu de l'autre appareil retire le local.
    const merged2 = mergeBrainSnapshot(oldBackup, local, NOW + 20).snapshot;
    expect(merged2.memory.episodes.map((e) => e.projectId)).toEqual(['sim-0']);
  });
});

describe('inf15 récence du journal de goût (changement d’avis, import, fusion)', () => {
  it('changer d’avis sur une vieille version en fait le verdict le plus récent', () => {
    let taste = recordFeedback(emptyTaste(), fake('vieux', 0.3, 0.3, 1000, 'trap'), true, NOW);
    const genres = ['drill', 'house', 'dnb', 'lofi', 'phonk', 'rage'];
    genres.forEach((genre, i) => {
      taste = recordFeedback(taste, fake(`jete-${i}`, 0.8, 0.8, 1001 + i, genre), false, NOW + 1000 * (i + 1));
    });
    taste = recordFeedback(taste, fake('vieux', 0.3, 0.3, 1000, 'trap'), false, NOW + 999999);
    expect(Object.keys(taste.verdicts!).at(-1)).toBe('vieux@1000');
    // Le jeté tout frais est dans l'évitement fort du goût libre.
    expect(freeBiasFor(taste)?.free?.avoid).toContain('genre:trap');
  });

  it('plafond du journal : les plus récents datés survivent (normalisation + fusion)', () => {
    const verdicts: Record<string, unknown> = {};
    for (let i = 0; i < 600; i++) {
      verdicts[`p${i}@${1000 + i}`] = { genre: 'trap', presets: [], bpm: 120, liked: true, at: NOW + i };
    }
    const normalized = normalizeTaste({ version: 1, genres: {}, verdicts });
    const keys = Object.keys(normalized.verdicts!);
    expect(keys).toHaveLength(500);
    expect(keys[0]).toBe('p100@1100');
    expect(keys.at(-1)).toBe('p599@1599');

    let local = emptyTaste();
    let imported = emptyTaste();
    for (let i = 0; i < 300; i++) {
      local = recordFeedback(local, fake(`a${i}`, 0.5, 0.5, 1000 + i), true, NOW + i);
      imported = recordFeedback(imported, fake(`b${i}`, 0.5, 0.5, 1000 + i), true, NOW + 10000 + i);
    }
    const mergedKeys = Object.keys(mergeTaste(local, imported).verdicts!);
    expect(mergedKeys.filter((k) => k.startsWith('b'))).toHaveLength(300);
    expect(mergedKeys.filter((k) => k.startsWith('a'))).toHaveLength(200);
  });
});

describe('inf15 saturation des scores + changement d’avis (dérive corrigée)', () => {
  it('lane/mood plafonnés : 9 gardés 1 jeté reste au plafond, pas en dessous', () => {
    let taste = emptyTaste();
    for (let i = 0; i < 15; i++) {
      taste = recordFeedback(taste, fake(`sat-${i}`, 0.5, 0.5, 1000 + i), true, NOW + i);
    }
    expect(taste.genres.trap!.lanes['lane-test']).toBe(6);
    expect(taste.genres.trap!.moods!.sombre).toBe(12);
    taste = recordFeedback(taste, fake('sat-0', 0.5, 0.5, 1000), false, NOW + 100);
    expect(taste.genres.trap!.likes).toBe(14);
    expect(taste.genres.trap!.lanes['lane-test']).toBe(6); // net +13 plafonné
    expect(taste.genres.trap!.moods!.sombre).toBe(12);
  });

  it('A/B aveugle saturé : changer d’avis sur une paire ne dérive pas', () => {
    let taste = emptyTaste();
    for (let i = 0; i < 10; i++) {
      const battle = createBlindBattle(
        fake(`fort-${i}`, 0.9, 0.5, 1000 + i), fake(`calme-${i}`, 0.1, 0.5, 2000 + i), 7);
      const winner = battle.sides.findIndex((s) => s.project.id === `fort-${i}`) as 0 | 1;
      taste = learnBlindChoice(taste, battle, winner).taste;
    }
    expect(taste.blind!.energy).toBe(6);
    const battle = createBlindBattle(fake('fort-0', 0.9, 0.5, 1000), fake('calme-0', 0.1, 0.5, 2000), 7);
    const loser = battle.sides.findIndex((s) => s.project.id === 'calme-0') as 0 | 1;
    taste = learnBlindChoice(taste, battle, loser).taste;
    expect(taste.blind!.battles).toBe(10);
    expect(taste.blind!.energy).toBe(6); // net +8 plafonné, pas 4
  });
});

describe('inf15 récap fidèle', () => {
  it('retouche seule / affinité seule : pas de faux « rien appris »', () => {
    const { taste } = recordCorrection(emptyTaste(), 'trap', 'plus simple');
    const lines = tasteRecap(taste);
    expect(lines.join('\n')).not.toContain('Rien appris');
    expect(lines.join('\n')).toContain('plus simple');
    const affinityOnly = normalizeTaste({
      version: 1, genres: {}, affinities: { trap: 5 }, affinitySource: 'seed test',
    });
    expect(tasteRecap(affinityOnly).join('\n')).not.toContain('Rien appris');
    expect(tasteRecap(emptyTaste())[0]).toContain('Rien appris');
  });

  it('dernière leçon : la plus récente datée, pas la dernière du tableau', () => {
    let memory = resolveOutcome(emptyBrainMemory(), {
      projectId: 'recent', liked: true, at: NOW + 9000,
      decision: 'Récent simulé', features: { energy: 0.4, complexity: 0.4 },
    });
    memory = recordEpisode(memory, {
      id: 'old-import', at: NOW, kind: 'verdict', projectId: 'old',
      decision: 'Vieux importé simulé', features: {},
      outcome: { liked: false, at: NOW }, lesson: 'Vieille leçon importée.', importance: 0.7,
    });
    const lines = brainRecapLines(memory).join('\n');
    expect(lines).toContain('Dernière leçon : Gardé');
    expect(lines).not.toContain('Vieille leçon importée');
  });

  it('cerveau-seul : divergence dite au récap, pas seulement comptée', () => {
    const memory = resolveOutcome(emptyBrainMemory(), {
      projectId: 'brain-only', liked: true, at: NOW, features: {},
    });
    const audit = auditVerdictCoherence(emptyTaste(), memory);
    expect(audit.brainOnly).toEqual(['brain-only']);
    expect(verdictCoherenceLine(audit)).toContain('sans entrée au journal de goût');
  });
});

describe('inf15 garde Qwen anti-invention (erreurs plantées + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme. Exclusions : cloches. '
    + 'Penchant appris de ses verdicts (borné) : énergie -5 pts (n=3)';

  it('verdict inversé sous les formes plantées inf15', () => {
    for (const reply of [
      "Lorenzo l'a jeté, dommage.",
      "Tu l'aimes pas, ce titre.",
      'Il te plaît pas du tout.',
      'Ton avis est négatif sur ce titre.',
      'Tu jettes ce morceau, donc.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
    for (const reply of [
      'Tu gardes ce morceau, bravo.',
      "Lorenzo l'a gardé, énergie 60 %, 120 BPM, groove 84/100.",
      'Il te plaît, ce titre.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
    // Sans verdict dans les faits, le présent affirmatif est inventé.
    const bare = '« X » · 120 BPM · pas encore jugé par Lorenzo';
    expect(replyContradictsFacts('Tu gardes ce morceau.', bare)).toBe(true);
  });

  it('chiffres nus, genre, profil/exclusions nominaux, comptes inventés', () => {
    for (const reply of [
      'Le tempo est de 140.',
      'Il tourne à 140 battements.',
      'Le groove est à 92.',
      'Note de groove : 92.',
      "C'est un morceau afrobeat.",
      'Les cloches sont autorisées.',
      'Les violons sont exclus.',
      'Tes préférences : le fort et le chargé.',
      'Tu as gardé 3 fois ce style.',
      'Tu as gardé 8 morceaux.', // 8 = pistes des faits, pas des gardés
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
    for (const reply of [
      'Le tempo est de 120, groove à 84.',
      'Tu cherches le calme, les cloches sont exclues.',
      'Tes préférences : le calme.',
      'Penchant mesuré sur 3 verdicts.',
      'La basse 808 est présente, 8 pistes au total.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });
});

describe('inf15 anticipation bornée + calibration sans double comptage', () => {
  const base = {
    enabled: true, autonomyLevel: 2, killSwitch: false, paused: false,
    demo: false, busy: false, hasPendingProposal: false,
    lastAnticipationAt: 0, now: NOW, batteryLevel: 0.9, charging: false,
  };

  it('variante sans morceau / album complet : report dit comme tel', () => {
    expect(decideAnticipation({ ...base, trigger: 'strong-take', currentProject: null }))
      .toMatchObject({ action: 'skip' });
    const album = fake('alb', 0.6, 0.5);
    album.crew = { ...album.crew!, album: { title: 'A simulé', index: 4, total: 4, role: 'fin' } } as Project['crew'];
    const done = decideAnticipation({
      ...base, trigger: 'album-open', currentProject: album, triggerProjectId: 'alb',
    });
    expect(done.action).toBe('skip');
    expect(done.reason).toContain('complet');
  });

  it('archive de calibration : restaurer les épisodes archivés ne les recompte pas', () => {
    let memory = emptyBrainMemory();
    const firstFive: BrainMemoryState['episodes'] = [];
    for (let i = 0; i < 405; i++) {
      const episode = {
        id: `d${i}@${1000 + i}`, at: NOW + i, kind: 'decision' as const,
        projectId: `d${i}`, decision: `D${i} simulé`, features: {},
        predicted: { keepProb: 0.8, confidence: 0.5, at: NOW + i },
        outcome: { liked: true, at: NOW + i + 1 }, importance: 0.5,
      };
      if (i < 5) firstFive.push(episode);
      memory = recordEpisode(memory, episode);
    }
    expect(memory.archive?.n).toBe(5);
    expect(calibrationStats(memory).n).toBe(405);
    const local = { ...emptyBrainSnapshot(NOW), memory };
    const oldBackup = {
      ...emptyBrainSnapshot(NOW),
      memory: { ...emptyBrainMemory(), episodes: firstFive },
    };
    const merged = mergeBrainSnapshot(local, oldBackup, NOW + 1000).snapshot;
    expect(calibrationStats(merged.memory).n).toBe(405);
  });

  it('câblage session : promesse de suite éligible, réparation annoncée si réelle, goût d’abord', () => {
    const session = readFileSync(new URL('../src/state/session.ts', import.meta.url), 'utf8');
    expect(session).toContain('ANTICIPATION_MIN_INTERVAL_MS');
    expect(session).toContain("anticipationStatus().status === 'scheduled'");
    expect(session).toContain('function brainResolveVerdict(project: Project, liked: boolean): boolean');
    const correction = session.slice(session.indexOf('export function learnFromCorrection'));
    expect(correction.indexOf('saveTaste(taste)'))
      .toBeLessThan(correction.indexOf('brainNoteCorrection(instruction)'));
  });
});

describe('inf15 boucle complète synthétique étiquetée (40 verdicts simulés)', () => {
  it('capture → changements d’avis → oubli → réparation → récap : comptes exacts', () => {
    let taste = emptyTaste();
    let memory = emptyBrainMemory();
    for (let i = 0; i < 40; i++) {
      const calm = i % 3 !== 0;
      const project = fake(`boucle-${i}`, calm ? 0.35 : 0.85, calm ? 0.35 : 0.85, 1000 + i);
      taste = recordFeedback(taste, project, calm, NOW + i * 1000);
      memory = resolveOutcome(memory, {
        projectId: project.id, liked: calm, at: NOW + i * 1000,
        features: { genre: 'trap', mood: 'sombre', energy: project.crew!.energy, complexity: project.crew!.complexity },
      });
    }
    // 5 changements d'avis sur les mêmes versions, des deux côtés.
    for (let i = 0; i < 5; i++) {
      const project = fake(`boucle-${i}`, 0.35, 0.35, 1000 + i);
      const liked = i % 3 === 0; // inverse du verdict initial
      taste = recordFeedback(taste, project, liked, NOW + 100000 + i);
      memory = resolveOutcome(memory, {
        projectId: project.id, liked, at: NOW + 100000 + i,
        features: { energy: 0.35, complexity: 0.35 },
      });
    }
    const audit = auditVerdictCoherence(taste, memory);
    expect(audit.matched).toBe(40);
    expect(audit.conflicts).toEqual([]);
    expect(memory.habits.keeps + memory.habits.discards).toBe(40);
    // Oubli du dernier, puis « redémarrage » : rien ne ressuscite.
    const forgotten = applyMemoryCorrection(memory, { op: 'forget-last' }, NOW + 200000).state;
    const repaired = repairBrainFromTaste(forgotten, taste);
    expect(repaired.report.backfilled).toBe(0);
    expect(repaired.state.episodes.filter((e) => e.outcome?.liked !== undefined)).toHaveLength(39);
    expect(brainRecapLines(repaired.state)[0]).toContain('39 jugé(s) par toi');
  });
});
