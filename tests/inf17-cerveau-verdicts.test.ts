// Inf17 lot E cerveau « vrais verdicts » — ruptures nouvelles sondées
// en adverse (négations composées, phrases composées verdict+action,
// rétractations orales, garde Qwen nominale, archive calibration,
// horloges/traits illisibles) et corrigées à la cause. Tous les
// verdicts ici sont SIMULÉS et étiquetés tests : aucun verdict de
// Lorenzo n'est inventé, aucun « QI » présenté comme un fait.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { correctionLeans } from '../src/agents/taste';
import { anticipationBrief, decideAnticipation } from '../src/integration/brain-anticipation';
import {
  applyMemoryCorrection, calibrationStats, emptyBrainMemory,
  episodicLean, normalizeBrainMemoryState, parseMemoryCommands,
  recalibrateKeepProb, recordEpisode, resolveOutcome,
  type BrainMemoryState,
} from '../src/integration/brain-memory';
import {
  crewChatIntent, replyContradictsFacts, splitTrailingAction,
  splitVerbalVerdict,
} from '../src/integration/crew-chat';
import type { Project } from '../src/core/types';

const NOW = 1766000000000;

describe('inf17 retouche : négations composées et refus sans ne…pas', () => {
  it('jamais plus / ne…plus de / plus jamais = direction inverse, pas « plus »', () => {
    for (const s of ['jamais plus de rolls', 'ne mets plus de rolls',
      'plus jamais de rolls', 'je ne veux plus de rolls']) {
      expect(correctionLeans(s), s)
        .toEqual({ energy: 0, complexity: -1, labels: ['moins de rolls'] });
    }
    expect(correctionLeans('mets plus de rolls').complexity).toBe(1);
    expect(correctionLeans('aucun roll').complexity).toBe(-1);
    expect(correctionLeans('enlève des notes').complexity).toBe(-1);
  });

  it('refus appris à l’envers corrigés : rien appris', () => {
    for (const s of ['évite de simplifier', 'arrête de densifier',
      'inutile de simplifier', 'simplifie surtout pas', 'pas moins simple']) {
      expect(correctionLeans(s), s).toEqual({ energy: 0, complexity: 0, labels: [] });
    }
  });

  it('labels alignés sur le net de l’axe, pas la leçon inverse', () => {
    expect(correctionLeans('plus sombre mais plus énergique'))
      .toEqual({ energy: 0.5, complexity: 0, labels: ['plus énergique'] });
    expect(correctionLeans('plus calme et plus sombre').labels)
      .toEqual(expect.arrayContaining(['plus calme', 'plus sombre']));
  });
});

describe('inf17 verdict verbal oral et phrase composée', () => {
  it('formes orales réelles reconnues, ambigu toujours discussion', () => {
    for (const s of ["je l'aime bien", 'je le kiffe', 'je valide ça',
      'je garde, merci', 'garde le', 'je le garde stp',
      'je garde ce morceau !', 'ça me plaît bien merci']) {
      expect(crewChatIntent(s), s).toBe('verdict-kept');
    }
    for (const s of ['ça me plaît pas trop', 'je valide pas ça']) {
      expect(crewChatIntent(s), s).toBe('verdict-discarded');
    }
    expect(crewChatIntent("j'aime bien")).toBe('chat');
    expect(crewChatIntent('je garde ça en tête')).toBe('chat');
    expect(crewChatIntent('je le jette pas')).toBe('chat');
  });

  it('verdict + retouche/création : les deux moitiés, dans l’ordre', () => {
    expect(splitVerbalVerdict('je le garde mais plus sombre'))
      .toEqual({ liked: true, action: 'plus sombre' });
    expect(splitVerbalVerdict('je le jette, refais plus sombre'))
      .toEqual({ liked: false, action: 'refais plus sombre' });
    expect(splitVerbalVerdict('je garde ça et crée un beat'))
      .toEqual({ liked: true, action: 'crée un beat' });
    // Queue niée ou non-action : aucun découpage inventé.
    expect(splitVerbalVerdict('je le garde mais pas plus sombre')).toBeNull();
    expect(splitTrailingAction('je préfère le calme mais plus jamais de cloches'))
      .toBeNull();
    expect(splitTrailingAction('plus jamais de cloches, refais le mix'))
      .toEqual({ head: 'plus jamais de cloches', action: 'refais le mix' });
    // Câblage CrewChat : verdict puis action, commande puis action.
    const chat = readFileSync(new URL('../src/ui/views/CrewChat.tsx', import.meta.url), 'utf8');
    expect(chat).toContain('splitVerbalVerdict(text)');
    expect(chat).toContain('splitTrailingAction(text)');
  });
});

describe('inf17 commandes mémoire : rétractations et levées orales', () => {
  const one = (s: string) => parseMemoryCommands(s)[0];

  it('« j’aime plus X » rétracte, ne préfère pas à l’envers', () => {
    for (const s of ["j'aime plus les cloches", 'je kiffe plus les cloches',
      'je déteste plus les cloches', "souviens-toi que j'aime plus les cloches"]) {
      expect(one(s), s).toEqual({ op: 'unprefer', label: 'cloches' });
    }
    // Bout en bout : préférence négative retirée par la rétractation dite.
    let memory = applyMemoryCorrection(emptyBrainMemory(),
      one("j'aime pas les cloches")!, NOW).state;
    memory = applyMemoryCorrection(memory,
      one("oublie que j'aime pas les cloches")!, NOW + 1).state;
    expect(memory.preferences).toEqual([]);
  });

  it('levées dites autrement et levée niée = exclusion', () => {
    expect(one('retire les cloches de mes exclusions'))
      .toEqual({ op: 'unexclude', label: 'cloches' });
    expect(one("supprime l'exclusion des cloches"))
      .toEqual({ op: 'unexclude', label: 'cloches' });
    expect(one('autorise pas les cloches'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    expect(one('remets pas les cloches'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    let memory = applyMemoryCorrection(emptyBrainMemory(),
      one('plus jamais de cloches')!, NOW).state;
    memory = applyMemoryCorrection(memory,
      one('retire les cloches de mes exclusions')!, NOW + 1).state;
    expect(memory.exclusions).toEqual([]);
  });

  it('composées à virgule et étiquette « et » dédoublée', () => {
    expect(parseMemoryCommands("j'aime le calme, je déteste les cloches"))
      .toEqual([
        { op: 'prefer', label: 'calme', polarity: 1 },
        { op: 'prefer', label: 'cloches', polarity: -1 },
      ]);
    expect(parseMemoryCommands('je préfère le calme et les cloches'))
      .toEqual([
        { op: 'prefer', label: 'calme', polarity: 1 },
        { op: 'prefer', label: 'cloches', polarity: 1 },
      ]);
  });
});

describe('inf17 garde Qwen anti-invention (plantés + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme. Exclusions : cloches.';

  it('verdict nominal/présent nu/futur, fausse action, paroles, profil', () => {
    for (const reply of [
      'Verdict : jeté.', 'Résultat : jeté.', "C'est un morceau jeté.",
      'Morceau jeté par toi.', 'Tu vas le jeter.',
      'Tu as dit non à ce morceau.', 'Tu jettes.',
      'Je te modifie ça.', 'Je vais te le modifier.',
      'On a modifié la batterie.', 'Les agents ont modifié le mix.',
      'Modification appliquée.', "Je te l'ai refait.",
      'Voici un texte à chanter.', "Je t'écris un refrain.",
      'Les violons, tu les as exclus.', 'Exclusion des violons.',
      'Violons : exclus.', 'Tu es fan du fort.',
      'En drill, ça tape.', 'Son drill assumé.',
      'Groove à huit sur dix.', 'Note : quatre-vingt-douze.',
      'Quatre minutes de durée.', 'Cent secondes.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
  });

  it('fidèles laissées passer', () => {
    for (const reply of [
      'Tu aimes ce morceau.', "Tu l'adores.", 'Tu valides.',
      'Verdict : gardé.', "C'est un morceau gardé.",
      'Deux minutes et trente secondes.', 'Cent cinquante secondes.',
      'En trap, ça tape.', 'Son trap assumé.',
      'Exclusion des cloches.', 'Cloches : exclues.',
      'Les cloches, tu les as exclues.', 'Tu es fan du calme.',
      'Tu vas le garder.', 'Tu as dit oui à ce morceau.',
      'Je te propose plus sombre.',
      'Les agents peuvent modifier le mix.',
      'Modification possible si tu veux.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });
});

describe('inf17 calibration, résolution, illisibles bornés', () => {
  it('archive ré-ajoutée vivante : comptée une fois', () => {
    let state: BrainMemoryState = {
      ...emptyBrainMemory(),
      archive: {
        n: 1, brierSum: 0.04, logLossSum: 0.22,
        bins: [{ p: 0.8, y: 1, n: 1 },
          ...Array.from({ length: 4 }, () => ({ p: 0, y: 0, n: 0 }))],
        ids: ['decision-x@1'],
      },
    };
    state = recordEpisode(state, {
      id: 'decision-x@1', at: 1000, kind: 'decision', projectId: 'x',
      decision: 'décision simulée', features: {},
      predicted: { keepProb: 0.8, confidence: 0.5, at: 1000 },
      outcome: { liked: true, at: 2000 }, importance: 0.7,
    });
    expect(calibrationStats(state).n).toBe(1);
  });

  it('archive importée incohérente bornée par n', () => {
    const norm = normalizeBrainMemoryState({
      episodes: [], preferences: [], exclusions: [], habits: {},
      archive: { n: 1, brierSum: 0, logLossSum: 0, bins: [{ p: 100, y: 0, n: 1000 }], ids: [] },
    });
    const cal = calibrationStats(norm);
    expect(Math.abs(cal.ece!)).toBeLessThanOrEqual(1);
    expect(Math.abs(cal.bias!)).toBeLessThanOrEqual(1);
  });

  it('décision future non résolue par un vieux verdict', () => {
    let state = recordEpisode(emptyBrainMemory(), {
      id: 'decision-y@5000', at: NOW + 9000, kind: 'decision', projectId: 'y',
      decision: 'décision future simulée', features: { energy: 0.9, complexity: 0.9 },
      predicted: { keepProb: 0.9, confidence: 0.5, at: NOW + 9000 }, importance: 0.6,
    });
    state = resolveOutcome(state, {
      projectId: 'y', liked: false, at: NOW, versionAt: 5000,
      features: { energy: 0.2, complexity: 0.2 },
    });
    const decision = state.episodes.find((e) => e.id === 'decision-y@5000')!;
    expect(decision.outcome?.liked).toBeUndefined();
    expect(state.habits.discards).toBe(1);
    expect(calibrationStats(state).n).toBe(0);
  });

  it('même avis re-tapé : traits rafraîchis, comptes inchangés', () => {
    let state = resolveOutcome(emptyBrainMemory(), {
      projectId: 'z', liked: true, at: NOW, features: { energy: 0.3, complexity: 0.3 },
    });
    state = resolveOutcome(state, {
      projectId: 'z', liked: true, at: NOW + 5000, features: { energy: 0.9, complexity: 0.9 },
    });
    expect(state.episodes).toHaveLength(1);
    expect(state.episodes[0]!.features.energy).toBe(0.9);
    expect(state.habits.keeps).toBe(1);
    // Session : le rafraîchissement ne relance pas l'anticipation.
    const session = readFileSync(new URL('../src/state/session.ts', import.meta.url), 'utf8');
    expect(session).toContain('previousLiked !== liked');
  });

  it('NaN borné : recalibration, penchant, anticipation, brief', () => {
    expect(recalibrateKeepProb(emptyBrainMemory(), NaN)).toBe(0.5);
    let state = emptyBrainMemory();
    for (let i = 0; i < 4; i++) {
      state = resolveOutcome(state, {
        projectId: `p${i}`, liked: i < 2, at: NOW + i,
        features: { energy: 0.3, complexity: 0.3 },
      });
    }
    const lean = episodicLean(state, NaN);
    expect(Number.isFinite(lean.energy)).toBe(true);
    expect(Number.isFinite(lean.target!.energy)).toBe(true);
    const base = {
      enabled: true, autonomyLevel: 2, killSwitch: false, paused: false,
      demo: false, busy: false, hasPendingProposal: false,
      lastAnticipationAt: 0, now: NaN, batteryLevel: 0.9, charging: false,
      trigger: 'kept' as const, currentProject: null,
    };
    expect(decideAnticipation(base).action).toBe('skip');
    const proj = {
      id: 'a', name: 'A simulé', genre: 'trap', mood: 'sombre', bpm: NaN,
      crew: { energy: NaN, complexity: 0.5 },
    } as unknown as Project;
    const brief = anticipationBrief('variante', proj, emptyBrainMemory(), NaN).brief;
    expect(Number.isFinite(brief.energy)).toBe(true);
    expect(brief.bpm).toBeUndefined();
    const libre = anticipationBrief('prochain', proj, emptyBrainMemory(), NOW, 'discarded').brief;
    expect(Number.isFinite(libre.energy)).toBe(true);
    expect(Number.isFinite(libre.complexity)).toBe(true);
  });
});
