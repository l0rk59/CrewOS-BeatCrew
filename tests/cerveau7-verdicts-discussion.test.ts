// Cerveau7 (inf12) : trous restants du chemin des vrais verdicts,
// sondés avant correction puis fermés. Tous les verdicts ici sont
// SIMULÉS et étiquetés tests : aucun verdict de Lorenzo n'est inventé,
// aucun QI humain revendiqué — calibration/anticipation/ancrage sont
// mesurés sur flux synthétiques et erreurs plantées.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { emptyTaste, recordFeedback } from '../src/agents/taste';
import { newProject } from '../src/core/project';
import {
  emptyBrainMemory, recalibrateKeepProb, recordEpisode, resolveOutcome,
  type BrainMemoryState,
} from '../src/integration/brain-memory';
import { repairBrainFromTaste } from '../src/integration/brain-verdict-loop';
import {
  crewChatIntent, replyContradictsFacts, verbalBlindChoice,
} from '../src/integration/crew-chat';

const DAY = 86400000;
const NOW = 1800000000000;

describe('cerveau7 discussion : verdict verbal capturé, négation sans action', () => {
  it('garder/jeter dit en phrase = verdict, pas discussion Qwen', () => {
    for (const t of ['je garde ce morceau', 'garde-le', "j'aime ce morceau",
      'finalement je le garde', 'validé', "j'adore ça"]) {
      expect(crewChatIntent(t), t).toBe('verdict-kept');
    }
    for (const t of ['je le jette', 'jette-le', 'pas pour moi',
      "je l'aime pas", 'je déteste ce morceau', 'poubelle']) {
      expect(crewChatIntent(t), t).toBe('verdict-discarded');
    }
    // Pas des verdicts : profil / mémoire / discussion.
    expect(crewChatIntent('garde ça en tête')).toBe('chat');
    expect(crewChatIntent("j'aime le sombre")).toBe('chat'); // profil, parseMemoryCommands
  });

  it('action niée ou question sur le passé : jamais créée/refaite', () => {
    expect(crewChatIntent('ne crée pas de nouveau morceau, juste ton avis')).toBe('opinion');
    expect(crewChatIntent('ne refais pas la batterie')).toBe('chat');
    expect(crewChatIntent('pas plus sombre')).toBe('chat');
    expect(crewChatIntent('pourquoi tu as créé ça ?')).toBe('opinion');
    // Inchangés : impératifs et demandes réelles restent des actions.
    expect(crewChatIntent('crée un morceau, une idée sombre')).toBe('create');
    expect(crewChatIntent('tu peux rendre ça plus sombre ?')).toBe('change');
    expect(crewChatIntent('plus sombre')).toBe('change');
  });

  it('choix A/B dit en phrase, borné aux formes explicites', () => {
    expect(verbalBlindChoice('je choisis la version 2')).toBe(1);
    expect(verbalBlindChoice('je préfère la première version')).toBe(0);
    expect(verbalBlindChoice('la 1')).toBe(0);
    expect(verbalBlindChoice('version B')).toBe(1);
    expect(verbalBlindChoice('je préfère le calme')).toBeNull();
    expect(verbalBlindChoice('plus sombre')).toBeNull();
  });

  it('câblage : verdict verbal et duel verbal passent par goût+cerveau', () => {
    const chat = readFileSync(new URL('../src/ui/views/CrewChat.tsx', import.meta.url), 'utf8');
    expect(chat).toContain('session.applyVerbalVerdict');
    expect(chat).toContain('session.chooseBlindSide(blindChoice)');
    expect(chat).toContain('series.chooseSeriesSide(blindChoice)');
    const session = readFileSync(new URL('../src/state/session.ts', import.meta.url), 'utf8');
    expect(session).toContain('versionAt: project.updatedAt');
  });
});

describe('cerveau7 verdict multi-versions : la bonne prédiction résolue', () => {
  const decision = (version: number, energy: number, p: number) => ({
    id: `decision-proj@${version}`, at: version, kind: 'decision' as const,
    projectId: 'proj', decision: `v${version}`,
    features: { energy, complexity: energy },
    predicted: { keepProb: p, confidence: 0.5, at: version }, importance: 0.6,
  });

  it('verdict changé sur ancienne version : ne résout pas la nouvelle décision', () => {
    let m: BrainMemoryState = emptyBrainMemory();
    m = recordEpisode(m, decision(100, 0.3, 0.9));
    m = resolveOutcome(m, { projectId: 'proj', liked: true, at: 200, versionAt: 100, features: { energy: 0.3, complexity: 0.3 } });
    m = recordEpisode(m, decision(300, 0.85, 0.2));
    // Avant inf12 : B résolue jetée avec les traits de A, habitudes 1/1.
    const m2 = resolveOutcome(m, { projectId: 'proj', liked: false, at: 400, versionAt: 100, features: { energy: 0.3, complexity: 0.3 } });
    const a = m2.episodes.find((e) => e.id === 'decision-proj@100')!;
    const b = m2.episodes.find((e) => e.id === 'decision-proj@300')!;
    expect(a.outcome?.liked).toBe(false);
    expect(b.outcome?.liked).toBeUndefined();
    expect(b.features.energy).toBe(0.85);
    expect(m2.habits.keeps).toBe(0);
    expect(m2.habits.discards).toBe(1);
  });

  it('retouche puis verdict : la décision de la lignée est résolue', () => {
    let m: BrainMemoryState = emptyBrainMemory();
    m = recordEpisode(m, decision(100, 0.3, 0.9));
    // Version jugée 150 (retouchée après la décision @100).
    const m2 = resolveOutcome(m, { projectId: 'proj', liked: true, at: 200, versionAt: 150, features: { energy: 0.35, complexity: 0.3 } });
    expect(m2.episodes).toHaveLength(1);
    expect(m2.episodes[0]!.outcome?.liked).toBe(true);
    expect(m2.episodes[0]!.features.energy).toBe(0.35);
  });

  it('réparation goût : un vieux verdict ne résout pas une décision plus récente', () => {
    const p = newProject('Simulé réparation');
    p.id = 'proj'; p.updatedAt = 100; p.genre = 'trap'; p.mood = 'sombre';
    p.crew = { energy: 0.3, complexity: 0.3, seed: 1, structure: 'song' } as typeof p.crew;
    const taste = recordFeedback(emptyTaste(), p, true);
    // Journal daté ancien (verdict à t=150), décision B plus récente non jugée.
    const key = Object.keys(taste.verdicts!)[0]!;
    taste.verdicts![key] = { ...taste.verdicts![key]!, at: 150 };
    let m: BrainMemoryState = emptyBrainMemory();
    m = recordEpisode(m, decision(300, 0.85, 0.2));
    const { state, report } = repairBrainFromTaste(m, taste);
    expect(report.backfilled).toBe(1);
    const b = state.episodes.find((e) => e.id === 'decision-proj@300')!;
    expect(b.outcome?.liked).toBeUndefined();
    expect(state.episodes.some((e) => e.kind === 'verdict' && e.outcome?.liked)).toBe(true);
  });
});

describe('cerveau7 calibration sous dérive du goût (synthétique étiqueté)', () => {
  const flux = (oldLiked: boolean, newLiked: boolean): BrainMemoryState => {
    let s: BrainMemoryState = emptyBrainMemory();
    for (let i = 0; i < 40; i++) {
      s = recordEpisode(s, {
        id: `old${i}`, at: NOW - 180 * DAY + i, kind: 'decision', projectId: `p${i}`,
        decision: 'd', features: { mood: 'sombre', energy: 0.5, complexity: 0.5 },
        predicted: { keepProb: 0.8, confidence: 0.5, at: NOW - 180 * DAY + i },
        outcome: { liked: oldLiked, at: NOW - 180 * DAY + i + 1000 }, importance: 0.6,
      });
    }
    for (let i = 0; i < 12; i++) {
      s = recordEpisode(s, {
        id: `new${i}`, at: NOW - i * DAY, kind: 'decision', projectId: `q${i}`,
        decision: 'd', features: { mood: 'sombre', energy: 0.5, complexity: 0.5 },
        predicted: { keepProb: 0.8, confidence: 0.5, at: NOW - i * DAY },
        outcome: { liked: newLiked, at: NOW - i * DAY + 1000 }, importance: 0.6,
      });
    }
    return s;
  };

  it('les verdicts récents priment sur l’historique contraire', () => {
    // Avant inf12 (non pondéré) : 0,35 et 0,77 — l'inverse du récent.
    expect(recalibrateKeepProb(flux(false, true), 0.8, { mood: 'sombre' })).toBeGreaterThan(0.7);
    expect(recalibrateKeepProb(flux(true, false), 0.8, { mood: 'sombre' })).toBeLessThan(0.45);
  });

  it('sans dérive, la recalibration reste bornée et directionnelle', () => {
    // Tous gardés à p=0,8 : monte, sans dépasser les caps.
    const up = recalibrateKeepProb(flux(true, true), 0.8, { mood: 'sombre' });
    expect(up).toBeGreaterThan(0.8);
    expect(up).toBeLessThanOrEqual(0.95);
    const down = recalibrateKeepProb(flux(false, false), 0.8, { mood: 'sombre' });
    expect(down).toBeLessThan(0.5);
    expect(down).toBeGreaterThanOrEqual(0.05);
  });
});

describe('cerveau7 garde Qwen : erreurs plantées et fidélité', () => {
  const facts = '« Satellite » · genre trap · ambiance sombre · 123 BPM · tonalité Ré mineur'
    + ' · 9 pistes (Kick, Snare) · 6 sections (Intro → Couplet) · durée 2:30'
    + ' · énergie 62 %, complexité 55 % · scores agents sur 100 : groove 84, melodie 71'
    + ' · Ce morceau : garde prédite avant écoute 68 % ; pas encore jugé par Lorenzo.'
    + ' Profil de Lorenzo : cherche calme. Exclusions : cloches.';

  it('inventions plantées écartées (synonymes, chiffres, tonalité, genre, action)', () => {
    for (const r of [
      'Tu l’as conservé, beau travail.', 'Tu as rejeté ce morceau.',
      'Tu l’as validé.', 'Ton verdict est positif.', 'Tu l’as adoré.',
      'Le score global est de 97 points.', 'Note globale : 9,7.',
      'Énergie à 0,925, très fort.', 'Énergie 92, parfait.',
      'C’est en sol majeur, lumineux.', 'Un bel afrobeat joyeux.',
      'Genre drill, ambiance joyeuse.', 'Je modifie la batterie tout de suite.',
      'C’est fait, batterie refaite.', 'Je lance une nouvelle génération.',
      'Voici un refrain à chanter.', 'Je peux te proposer des paroles.',
      'Ta préférence va au fort et chargé.', 'Tu es plutôt du genre fort.',
      'Tu as gardé 60 morceaux comme celui-ci.', 'Les 14 agents ont bien travaillé.',
    ]) {
      expect(replyContradictsFacts(r, facts), r).toBe(true);
    }
  });

  it('réponses fidèles gardées (faux positifs fermés)', () => {
    for (const r of [
      '123 BPM, 9 pistes, énergie 62 % : cohérent.',
      '123 battements par minute, parfait.',
      'Il dure 2 min 30.', 'Durée de 150 secondes.',
      // Avant inf12 : rejetés à tort, la liste « scores sur 100 : »
      // n'était pas tracée.
      'Complexité 0,55 et groove 84/100.', 'Groove à 8,4 sur 10.',
      'Note de 8,4, groove solide.', 'Énergie 62, complexité 55.',
      'En ré mineur, genre trap, ambiance sombre.',
      'Tu ne l’as pas encore jugé.', 'Tu cherches le calme, c’est cohérent.',
      'Les 12 agents ont bien travaillé.',
      'Essaie un afrobeat la prochaine fois si tu veux changer.',
    ]) {
      expect(replyContradictsFacts(r, facts), r).toBe(false);
    }
  });
});

describe('cerveau7 anticipation exécuteur bornée (câblage)', () => {
  it('timer idle relancé, tentative consommée, état relu, pending re-décidé', () => {
    const session = readFileSync(new URL('../src/state/session.ts', import.meta.url), 'utf8');
    expect(session).toContain('if (anticipationTimer) clearTimeout(anticipationTimer);');
    expect(session).toContain('saveAutoCrewRecord({ ...loadAutoCrewRecord(), lastAnticipationAt: Date.now() });');
    expect(session).toContain('const battery = await batteryState();');
    expect(session).toContain('anticipationPending = { trigger, projectId: triggerProjectId };');
    expect(session).toContain('triggerProjectId !== st.project.id ? null : st.project');
    // Proposition : goût d'abord, comme rateBeat (pas de divergence créée).
    const proposal = session.slice(session.indexOf('function recordProposalVerdict'));
    expect(proposal.indexOf('saveTaste(recordFeedback'))
      .toBeLessThan(proposal.indexOf('brainResolveVerdict(project, liked);\n}'));
  });
});
