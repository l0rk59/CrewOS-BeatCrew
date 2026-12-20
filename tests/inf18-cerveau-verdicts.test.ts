// Inf18 lot F cerveau « vrais verdicts » — ruptures nouvelles sondées
// en adverse au harnais planté (avant/après mesurés) et corrigées à
// la cause : préfixes/intensifieurs oraux, ne…plus ancré, « en fait »
// routé en création, rétractations, commandes mémoire naturelles,
// garde Qwen passive/nominale, calibration archive sans double
// comptage (segment + recalibration), oubli respecté à la source,
// anticipation bornée. Tous les verdicts ici sont SIMULÉS et
// étiquetés tests : aucun verdict de Lorenzo n'est inventé, aucun
// « QI » présenté comme un fait.
import { describe, expect, it } from 'vitest';
import { correctionLeans } from '../src/agents/taste';
import { anticipationBrief, decideAnticipation } from '../src/integration/brain-anticipation';
import {
  applyMemoryCorrection, calibrationBySegment, calibrationStats,
  emptyBrainMemory, parseMemoryCommands, recalibrateKeepProb,
  recordEpisode, resolveOutcome, type BrainMemoryState,
} from '../src/integration/brain-memory';
import {
  crewChatIntent, replyContradictsFacts, splitVerbalVerdict,
  verbalBlindChoice,
} from '../src/integration/crew-chat';
import type { Project } from '../src/core/types';

const NOW = 1766000000000;

describe('inf18 verdict verbal oral : préfixes, intensifieurs, ne…plus', () => {
  it('formes orales réelles reconnues, ambigu toujours discussion', () => {
    for (const s of [
      'oui je le garde', 'oui, je le garde', 'en fait je le garde',
      'bon je le garde', 'bah je le garde', 'franchement je le garde',
      'allez je le garde', 'attends je le garde', 'non je le garde',
      'je le garde finalement', 'je kiffe grave', 'je kiffe trop ça',
      'ça me plaît grave', 'je le garde grave', 'je garde celui-ci',
      'garde celui-ci', 'je garde celui la', 'je le conserve',
      'je conserve ce morceau', 'je le garde 🔥', "je l’aime bien",
      "c'est validé pour moi", 'validé pour moi',
      'je suis fan de ce morceau', 'je vais le garder', 'à garder',
      "j'aime vraiment ça",
    ]) expect(crewChatIntent(s), s).toBe('verdict-kept');
    for (const s of [
      'en fait, je le jette', 'je le jette finalement',
      'ça me plaît pas du tout', "je l'aime pas du tout",
      'je le jette direct', 'vire-moi ça', 'vire moi ça',
      'pas pour moi du tout', 'je rejette ça', 'je le rejette',
      'ca me plait pas du tout', 'je suis pas fan de ce morceau',
      'je vais le jeter', 'à jeter', "je n'aime pas ce morceau",
      'je déteste vraiment ça', 'je le garde pas finalement',
    ]) expect(crewChatIntent(s), s).toBe('verdict-discarded');
    // Ambigu/contradictoire : discussion, aucun verdict inventé.
    for (const s of ['bof', 'nul', 'pas mal', "c'est pas mal",
      "j'aime bien", 'je garde ça en tête', 'je le garde?',
      'je garde les cloches', 'je le garde mais je le jette',
      'je le jette pas', 'je déteste pas ça', 'garder', 'jeter',
      'tu peux le garder']) {
      expect(crewChatIntent(s), s).toBe('chat');
    }
  });

  it('ne…plus ancré = jeté, pas une retouche « plus »', () => {
    for (const s of ['je le garde plus', 'je garde plus ça',
      'je valide plus ça', 'ça me plaît plus',
      "j'aime plus ce morceau", "je n'aime plus ce morceau"]) {
      expect(crewChatIntent(s), s).toBe('verdict-discarded');
    }
    // Objet générique : rétractation de profil, pas un jeté du titre.
    expect(crewChatIntent("j'aime plus les cloches")).toBe('chat');
    expect(parseMemoryCommands("j'aime plus les cloches"))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
  });

  it('« en fait » ne déclenche plus une création', () => {
    expect(crewChatIntent('en fait je sais pas')).toBe('chat');
    expect(crewChatIntent('en fait, plus sombre')).toBe('change');
    expect(crewChatIntent('fait un beat sombre')).toBe('create');
  });

  it('rétractation dans la phrase : le dernier verdict dit gagne', () => {
    expect(splitVerbalVerdict('je le garde, finalement non'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le jette, enfin non je le garde'))
      .toEqual({ liked: true, action: null });
    // Tête non-verdict : aucune inversion inventée.
    expect(splitVerbalVerdict('plus sombre, finalement non')).toBeNull();
  });

  it('choix aveugle oral : seconde/deux/une, gauche reste null', () => {
    expect(verbalBlindChoice('la seconde')).toBe(1);
    expect(verbalBlindChoice('la deux')).toBe(1);
    expect(verbalBlindChoice('la un')).toBe(0);
    expect(verbalBlindChoice('celle de gauche')).toBeNull();
  });
});

describe('inf18 commandes mémoire naturelles', () => {
  const one = (s: string) => parseMemoryCommands(s)[0];

  it('profil dit autrement et négations écrites', () => {
    expect(one("j'évite les cloches"))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(one('je supporte pas les cloches'))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(one('je suis fan des cloches'))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: 1 });
    expect(one('je ne veux pas de cloches'))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(one('je ne préfère pas les cloches'))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(one("je n'adore pas les cloches"))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(one('je ne kiffe pas les cloches'))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(one("je n'aime plus les cloches"))
      .toEqual({ op: 'unprefer', label: 'cloches' });
    expect(one('interdit les cloches'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    expect(one('bannis les cloches'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    expect(one("je préfère quand c'est calme"))
      .toEqual({ op: 'prefer', label: 'calme', polarity: 1 });
    // Apostrophe typographique du clavier mobile.
    expect(one('j’aime le calme'))
      .toEqual({ op: 'prefer', label: 'calme', polarity: 1 });
  });

  it('liste à virgule : chaque étiquette apprise, action non avalée', () => {
    expect(parseMemoryCommands("j'aime le calme, les cloches et la douceur"))
      .toEqual([
        { op: 'prefer', label: 'calme', polarity: 1 },
        { op: 'prefer', label: 'cloches', polarity: 1 },
        { op: 'prefer', label: 'douceur', polarity: 1 },
      ]);
    expect(parseMemoryCommands("j'aime le calme, crée un beat"))
      .toEqual([{ op: 'prefer', label: 'calme', polarity: 1 }]);
  });

  it('oubli dit autrement, forget-all ancré, oublie <étiquette>', () => {
    expect(one('oublie mon verdict'))
      .toEqual({ op: 'forget-last', verdictOnly: true });
    expect(one('annule mon verdict'))
      .toEqual({ op: 'forget-last', verdictOnly: true });
    expect(one('oublie ce verdict'))
      .toEqual({ op: 'forget-last', verdictOnly: true });
    expect(one('je veux oublier le dernier')).toEqual({ op: 'forget-last' });
    expect(one('oublie tout')).toEqual({ op: 'forget-all' });
    expect(parseMemoryCommands('oublie tout le reste')).toEqual([]);
    expect(one('oublie les cloches'))
      .toEqual({ op: 'forget-label', label: 'cloches' });
    expect(one('enlève les cloches de ma mémoire'))
      .toEqual({ op: 'forget-label', label: 'cloches' });
    // Bout en bout : préférence + exclusion retirées, rien créé.
    let memory = applyMemoryCorrection(emptyBrainMemory(),
      one('plus jamais de cloches')!, NOW).state;
    memory = applyMemoryCorrection(memory,
      { op: 'prefer', label: 'violons', polarity: 1 }, NOW).state;
    memory = applyMemoryCorrection(memory,
      one('oublie les cloches')!, NOW + 1).state;
    expect(memory.exclusions).toEqual([]);
    memory = applyMemoryCorrection(memory,
      one('oublie les violons')!, NOW + 2).state;
    expect(memory.preferences).toEqual([]);
  });
});

describe('inf18 retouche : pas assez, zéro, impératifs naturels', () => {
  it('directions apprises, adjectif seul jamais inventé', () => {
    expect(correctionLeans('pas assez sombre').labels).toEqual(['plus sombre']);
    expect(correctionLeans('pas assez énergique').energy).toBe(1);
    expect(correctionLeans('zéro roll').complexity).toBe(-1);
    expect(correctionLeans('enlève tous les rolls').complexity).toBe(-1);
    expect(correctionLeans('ajoute plein de rolls').complexity).toBe(1);
    expect(correctionLeans('mets plein de rolls').complexity).toBe(1);
    expect(correctionLeans('calme le morceau').energy).toBe(-1);
    expect(correctionLeans('calme-le').energy).toBe(-1);
    expect(correctionLeans('évite les rolls').complexity).toBe(-1);
    expect(correctionLeans("c'est calme"))
      .toEqual({ energy: 0, complexity: 0, labels: [] });
    expect(correctionLeans('évite de simplifier'))
      .toEqual({ energy: 0, complexity: 0, labels: [] });
  });
});

describe('inf18 garde Qwen anti-invention (plantés + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme. Exclusions : cloches.';

  it('passif/nominal/choix/négation écrite, fausse action, levée inventée', () => {
    for (const reply of [
      'Il a été jeté.', 'Le morceau a été jeté.',
      'Ce titre a été rejeté par Lorenzo.', 'Décision : jeté.',
      'Statut : jeté.', 'Jeté.', 'Jeté par Lorenzo.',
      'Tu as choisi de le jeter.', 'Tu as décidé de le jeter.',
      'Ton choix : le jeter.', 'Tu veux le jeter.',
      'Tu ne veux pas le garder.', 'Il ne te plaît pas.',
      "Ça ne te plaît pas.", "Ça te plaît pas.", "Tu n'aimes pas ce morceau.",
      "Tu n'adores pas ce morceau.", "Lorenzo n'aime pas ce morceau.",
      'La retouche est appliquée.', "C'est appliqué.",
      "Voilà, c'est modifié.", 'On vient de modifier le mix.',
      'Les agents vont modifier le mix.', 'BPM : cent quarante.',
      'Les cloches ne sont plus exclues.',
      'Les cloches sont de nouveau autorisées.',
      'Exclusion levée pour les cloches.',
      "Plus d'exclusion sur les cloches.",
      "C'est ton morceau préféré.", "Tu l'écoutes en boucle.",
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
  });

  it('fidèles laissées passer', () => {
    for (const reply of [
      "Tu l'as gardé.", 'Verdict : gardé.', 'Il a été gardé.',
      'Décision : gardé.', 'Gardé.', 'Tu as choisi de le garder.',
      'Tu veux le garder.', 'Il te plaît.', 'Tu aimes ce morceau.',
      'Les cloches sont exclues.', 'Tu cherches le calme.',
      'En trap, ça tape.', '120 BPM, 8 pistes, durée 2:30.',
      'BPM : cent vingt.', 'Je te propose plus sombre.',
      'Les agents peuvent modifier le mix.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });
});

describe('inf18 calibration sans double comptage, oubli, anticipation', () => {
  it('archive ré-ajoutée vivante : segment et recalibration comptent une fois', () => {
    let state: BrainMemoryState = {
      ...emptyBrainMemory(),
      archive: {
        n: 1, brierSum: 0.04, logLossSum: 0.22,
        bins: [{ p: 0.8, y: 1, n: 1 },
          ...Array.from({ length: 4 }, () => ({ p: 0, y: 0, n: 0 }))],
        ids: ['decision-x@1'],
      },
    };
    for (let i = 0; i < 7; i++) {
      state = recordEpisode(state, {
        id: `decision-s${i}@${i}`, at: 1000 + i, kind: 'decision',
        projectId: `s${i}`, decision: 'décision simulée',
        features: { mood: 'sombre' },
        predicted: { keepProb: 0.8, confidence: 0.5, at: 1000 + i },
        outcome: { liked: true, at: 2000 + i }, importance: 0.7,
      });
    }
    state = recordEpisode(state, {
      id: 'decision-x@1', at: 1000, kind: 'decision', projectId: 'x',
      decision: 'décision simulée', features: { mood: 'sombre' },
      predicted: { keepProb: 0.8, confidence: 0.5, at: 1000 },
      outcome: { liked: true, at: 2000 }, importance: 0.7,
    });
    expect(calibrationStats(state).n).toBe(8);
    expect(calibrationBySegment(state)[0]?.n).toBe(7);
    // 7 vivants éligibles < seuil 8 : identité, le doublon archivé
    // ne pousse plus la recalibration au-dessus du seuil.
    expect(recalibrateKeepProb(state, 0.8, { mood: 'sombre' })).toBe(0.8);
  });

  it('oubli respecté par resolveOutcome, nouveau verdict repasse', () => {
    let state = resolveOutcome(emptyBrainMemory(), {
      projectId: 'p1', liked: true, at: NOW,
      features: { energy: 0.3, complexity: 0.3 },
    });
    state = applyMemoryCorrection(state,
      { op: 'forget-last', verdictOnly: true }, NOW + 1000).state;
    const readded = resolveOutcome(state, {
      projectId: 'p1', liked: true, at: NOW,
      features: { energy: 0.3, complexity: 0.3 },
    });
    expect(readded.episodes).toHaveLength(0);
    expect(readded.habits.keeps).toBe(0);
    const fresh = resolveOutcome(state, {
      projectId: 'p1', liked: false, at: NOW + 2000,
      features: { energy: 0.3, complexity: 0.3 },
    });
    expect(fresh.episodes).toHaveLength(1);
    expect(fresh.habits.discards).toBe(1);
    expect(fresh.forgotten).toBeUndefined();
  });

  it('anticipation : traits hérités bornés, album fractionnaire reporté', () => {
    const proj = {
      id: 'a', name: 'A simulé', genre: 'trap', mood: 'sombre', bpm: 9999,
      key: { root: 2, scale: 'minor' },
      crew: { energy: 5, complexity: -3, album: { title: 'Alb', index: 1, total: 3 } },
    } as unknown as Project;
    const variante = anticipationBrief('variante', proj, emptyBrainMemory(), NOW).brief;
    expect(variante.energy).toBeLessThanOrEqual(0.95);
    expect(variante.bpm).toBeUndefined();
    const suite = anticipationBrief('suite-album', proj, emptyBrainMemory(), NOW).brief;
    expect(suite.complexity).toBeGreaterThanOrEqual(0.15);
    expect(suite.bpm).toBeUndefined();
    const decision = decideAnticipation({
      enabled: true, autonomyLevel: 2, killSwitch: false, paused: false,
      demo: false, busy: false, hasPendingProposal: false,
      lastAnticipationAt: 0, now: NOW, batteryLevel: 0.9, charging: false,
      trigger: 'album-open',
      currentProject: {
        ...proj,
        crew: { energy: 0.6, complexity: 0.5, album: { title: 'Alb', index: 1.5, total: 3 } },
      } as unknown as Project,
    });
    expect(decision.action).toBe('skip');
  });
});
