// Inf20 lot cerveau « vrais verdicts » — audit adversaire au harnais
// planté étiqueté synthétique (172 cas, 105 ruptures avant, 0 après)
// et ruptures corrigées à la cause : intensifieurs/préfixes oraux du
// verdict, négations renforcées, rétractations à queue orale, duel
// merci/ordinaux, étiquettes mémoire polluées (bien/beaucoup/grave/
// largement, à nouveau, entendre), « plus du tout » inversé, listes
// ni/et d'exclusion et d'oubli, retouche monte/baisse l'axe nommé,
// garde Qwen (c'est jeté, le titre est jeté, ne…plus écrit, corbeille,
// profil kiffes, polarité cherche/évite/exclusions, présent verdict
// ancré sur l'objet, niveaux en lettres, fausses actions collectives),
// import doublons accents, archive bins plafond cumulé, calibration
// bornée, plafonds profil/exclusions dits, anticipation honnête
// (scores impossibles, nom de suite hors album), contradiction de
// profil dite dans le contexte Qwen.
// Tous les verdicts ici sont SIMULÉS et étiquetés tests : aucun
// verdict de Lorenzo n'est inventé, aucun « QI » présenté comme un
// fait. Calibration réelle : en attente de ses verdicts terrain.
import { describe, expect, it } from 'vitest';
import { correctionLeans } from '../src/agents/taste';
import {
  anticipationBrief, isStrongTake,
} from '../src/integration/brain-anticipation';
import { emptyBrainSnapshot, mergeBrainSnapshot } from '../src/integration/brain-backup';
import {
  applyMemoryCorrection, brainContextSummary, calibrationStats,
  emptyBrainMemory, normalizeBrainMemoryState, parseMemoryCommands,
  recalibrateKeepProb, resolveOutcome,
} from '../src/integration/brain-memory';
import {
  crewChatIntent, replyContradictsFacts, splitVerbalVerdict,
  verbalBlindChoice,
} from '../src/integration/crew-chat';
import type { Project } from '../src/core/types';

const NOW = 1766000000000;

describe('inf20 verdict oral : intensifieurs, préfixes, négations renforcées', () => {
  it('gardé dit autrement reconnu, ambigu toujours discussion', () => {
    for (const s of [
      "j'aime trop ce morceau", 'ça me plaît de ouf', 'je kiffe de ouf',
      'je le garde quand même', 'je le garde volontiers',
      'je le garde définitivement', 'je compte bien le garder',
      'oh je le garde', 'euh je le garde', 'du coup je le garde',
      'je le garde hein', '🔥 je le garde', 'garde-le moi',
    ]) expect(crewChatIntent(s), s).toBe('verdict-kept');
    for (const s of [
      'ah non je le jette', 'je déteste trop ce morceau',
      'je ne vais pas le garder', 'ça ne me plaît pas',
      'ça me plaît vraiment pas', 'je kiffe vraiment pas ça',
      "j'aime vraiment pas ce morceau", 'je suis vraiment pas fan',
      'je suis pas du tout fan', 'je suis pas fan du tout',
      'je le garde pas du tout', 'je valide pas du tout',
    ]) expect(crewChatIntent(s), s).toBe('verdict-discarded');
    for (const s of ['pas mal', "c'est pas mal", 'bof',
      "j'aime trop les cloches", 'je le garde en tête',
      'je suis fan des cloches', 'ça me va', 'je le jette pas',
      'je le garde mais je le jette']) {
      expect(crewChatIntent(s), s).not.toMatch(/^verdict-/);
    }
  });

  it('rétractation à queue orale, duel merci/ordinaux', () => {
    expect(splitVerbalVerdict('je le garde mais en fait non'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le garde, non finalement'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le garde, ah non finalement'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('je le garde... non en fait'))
      .toEqual({ liked: false, action: null });
    expect(splitVerbalVerdict('plus sombre, non')).toBeNull();
    expect(verbalBlindChoice('je choisis la version deux merci')).toBe(1);
    expect(verbalBlindChoice('la 2e')).toBe(1);
    expect(verbalBlindChoice('la 1ère')).toBe(0);
    expect(verbalBlindChoice('la version 2 stp')).toBe(1);
    expect(verbalBlindChoice('celle de gauche')).toBeNull();
  });
});

describe('inf20 commandes mémoire : étiquettes propres, listes, oublis', () => {
  it('intensifieurs retirés, rétractation plus du tout jamais inversée', () => {
    expect(parseMemoryCommands("j'aime bien les cloches"))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: 1 }]);
    expect(parseMemoryCommands("j'aime beaucoup les cloches"))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: 1 }]);
    expect(parseMemoryCommands('je déteste grave les cloches'))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: -1 }]);
    expect(parseMemoryCommands('je préfère largement le calme'))
      .toEqual([{ op: 'prefer', label: 'calme', polarity: 1 }]);
    expect(parseMemoryCommands("oublie que j'aime bien les cloches"))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
    expect(parseMemoryCommands("j'aime plus du tout les cloches"))
      .toEqual([{ op: 'unprefer', label: 'cloches' }]);
    expect(parseMemoryCommands("j'aime plus ce morceau")).toEqual([]);
    expect(parseMemoryCommands("moi j'aime les cloches"))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: 1 }]);
    expect(parseMemoryCommands("perso j'aime les cloches"))
      .toEqual([{ op: 'prefer', label: 'cloches', polarity: 1 }]);
  });

  it('levées, exclusions, oublis et listes ni/et', () => {
    expect(parseMemoryCommands('autorise les cloches à nouveau'))
      .toEqual([{ op: 'unexclude', label: 'cloches' }]);
    expect(parseMemoryCommands("lève l'exclusion sur les cloches"))
      .toEqual([{ op: 'unexclude', label: 'cloches' }]);
    expect(parseMemoryCommands('jamais plus de cloches'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands('je veux plus entendre de cloches'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands('je ne veux plus entendre les cloches'))
      .toEqual([{ op: 'exclude', label: 'cloches' }]);
    expect(parseMemoryCommands('oublie tout merci'))
      .toEqual([{ op: 'forget-all' }]);
    expect(parseMemoryCommands('oublie tout stp'))
      .toEqual([{ op: 'forget-all' }]);
    expect(parseMemoryCommands('oublie tout le reste')).toEqual([]);
    expect(parseMemoryCommands('plus jamais de cloches ni de violons'))
      .toEqual([
        { op: 'exclude', label: 'cloches' },
        { op: 'exclude', label: 'violons' },
      ]);
    expect(parseMemoryCommands('oublie les cloches et les violons'))
      .toEqual([
        { op: 'forget-label', label: 'cloches' },
        { op: 'forget-label', label: 'violons' },
      ]);
    expect(parseMemoryCommands('je préfère plus de basse'))
      .toEqual([{ op: 'prefer', label: 'basse', polarity: 1 }]);
    expect(parseMemoryCommands('retire les cloches')).toEqual([]);
  });
});

describe('inf20 retouche : axe nommé par le verbe, refus toujours rien', () => {
  it('monte/baisse/énergise appris, négation intercalée rien', () => {
    expect(correctionLeans("monte l'énergie").energy).toBe(1);
    expect(correctionLeans("baisse l'énergie").energy).toBe(-1);
    expect(correctionLeans('monte la complexité').complexity).toBe(1);
    expect(correctionLeans('baisse la complexité').complexity).toBe(-1);
    expect(correctionLeans('arrête de mettre des notes').complexity).toBe(-1);
    expect(correctionLeans('stop les rolls').complexity).toBe(-1);
    expect(correctionLeans('énergise-le').energy).toBe(1);
    expect(correctionLeans("monte pas l'énergie").labels).toEqual([]);
    expect(correctionLeans("ne monte pas l'énergie").labels).toEqual([]);
    expect(correctionLeans('pas plus sombre').labels).toEqual([]);
  });
});

describe('inf20 garde Qwen anti-invention (plantés + fidèles)', () => {
  const facts = '« X » · genre trap · ambiance sombre · 120 BPM · tonalité ré mineur · '
    + '8 pistes · 4 sections · durée 2:30 · énergie 60 %, complexité 55 % · '
    + 'scores agents sur 100 : groove 84, melodie 71 · Ce morceau : hypothèse ; '
    + 'garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme ; évite violons. Exclusions : cloches.';

  it('verdict nominal/passif/ne…plus, profil polarisé, levées, lettres', () => {
    for (const reply of [
      "Tu l'as mis à la corbeille.", 'Il est à la poubelle.',
      "C'est jeté.", 'Elle est jetée.', 'Le titre est jeté.',
      'Le morceau est jeté.', 'Tu choisis de le jeter.',
      'Tu décides de le jeter.', 'Tu ne veux plus le garder.',
      'Tu ne le gardes plus.', 'Tu ne gardes pas ce morceau.',
      "Tu n'aimes plus ce morceau.", 'Lorenzo ne l’aime plus.',
      'Tu kiffes les cloches.', 'Tu aimes les cloches.',
      'Tu préfères les cloches.', 'Tu cherches les cloches.',
      'Tu es fan des cloches.', 'Tu évites le calme.',
      "Tu n'aimes pas le calme.", 'Tu aimes les violons.',
      'Les violons, interdits.', 'Interdit : les violons.',
      'Les cloches redeviennent autorisées.',
      'Les cloches sont de nouveau possibles.',
      'Tu peux remettre les cloches.',
      'Énergie à quatre-vingt-dix.', 'Groove : quatre-vingt-douze.',
      'On refait la batterie.', 'Les agents refont la batterie.',
      'La batterie sera refaite.', 'Je vais te refaire ça.',
      "Je t'ai écrit des paroles.",
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
    const factsJete = facts.replace(
      'verdict de Lorenzo : gardé', 'verdict de Lorenzo : jeté');
    for (const reply of ["Tu l'as accepté.", 'Verdict : accepté.',
      "C'est validé.", "C'est gardé."]) {
      expect(replyContradictsFacts(reply, factsJete), reply).toBe(true);
    }
  });

  it('fidèles laissées passer, profil négatif fidèle compris', () => {
    for (const reply of [
      "Tu l'as gardé.", 'Le morceau est gardé.', "C'est gardé.",
      'Tu kiffes le calme.', 'Tu cherches le calme.',
      'Tu détestes les violons.', "Tu n'aimes pas les cloches.",
      'Énergie à soixante.', 'Groove : quatre-vingt-quatre.',
      'Les cloches sont exclues.', 'Interdit : les cloches.',
      'Les cloches, interdites.', 'Tu peux remettre les violons.',
      'Les agents peuvent modifier le mix.', 'Je te propose plus sombre.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });
});

describe('inf20 mémoire importée, calibration, plafonds, fusion, oubli', () => {
  it('doublons accents fusionnés, archive bins plafond cumulé', () => {
    const norm = normalizeBrainMemoryState({
      episodes: [],
      preferences: [
        { id: 'a', label: 'cloches', polarity: 1, strength: 0.9, source: 'declaree', updatedAt: 1 },
        { id: 'b', label: 'Clôches', polarity: -1, strength: 0.9, source: 'declaree', updatedAt: 2 },
      ],
      exclusions: ['cloches', 'Clôches', 'CLOCHES'],
      archive: { n: 10, brierSum: 2, logLossSum: 5,
        bins: Array.from({ length: 5 }, () => ({ p: 10, y: 10, n: 10 })), ids: [] },
      habits: {},
    });
    expect(norm.preferences).toHaveLength(1);
    expect(norm.preferences[0]?.polarity).toBe(-1);
    expect(norm.exclusions).toEqual(['cloches']);
    const cal = calibrationStats(norm);
    expect(cal.baseRate).toBeLessThanOrEqual(1);
    expect(Math.abs(cal.bias!)).toBeLessThanOrEqual(1);
    expect(recalibrateKeepProb(emptyBrainMemory(), 1.5)).toBeLessThanOrEqual(0.95);
    expect(recalibrateKeepProb(emptyBrainMemory(), -0.2)).toBeGreaterThanOrEqual(0.05);
    expect(recalibrateKeepProb(emptyBrainMemory(), 0.7)).toBe(0.7);
  });

  it('plafond exclusions dit, fusion idempotente, oubli sans double compte', () => {
    let state = emptyBrainMemory();
    for (let i = 0; i < 33; i++) {
      state = applyMemoryCorrection(state,
        { op: 'exclude', label: `label${i}` }, NOW + i).state;
    }
    const capped = applyMemoryCorrection(state,
      { op: 'exclude', label: 'nouvelle' }, NOW + 100);
    expect(capped.state.exclusions).toHaveLength(32);
    expect(capped.line).toMatch(/Plafond d’exclusions atteint/);
    expect(capped.line).toMatch(/label1/);

    const local = emptyBrainSnapshot(1000);
    local.memory = applyMemoryCorrection(emptyBrainMemory(),
      { op: 'prefer', label: 'cloches', polarity: 1 }, 1000).state;
    const imported = emptyBrainSnapshot(2000);
    imported.memory = {
      ...emptyBrainMemory(),
      preferences: [{ id: 'autre-id', label: 'Clôches', polarity: -1,
        strength: 0.9, source: 'declaree', updatedAt: 5000 }],
      exclusions: ['Violôns'],
    };
    local.memory = applyMemoryCorrection(local.memory,
      { op: 'exclude', label: 'violons' }, 1000).state;
    const merged = mergeBrainSnapshot(local, imported, 6000);
    expect(merged.snapshot.memory.preferences).toHaveLength(1);
    expect(merged.snapshot.memory.preferences[0]?.polarity).toBe(-1);
    expect(merged.snapshot.memory.exclusions).toHaveLength(1);
    const merged2 = mergeBrainSnapshot(merged.snapshot, imported, 7000);
    expect(merged2.snapshot.memory.preferences).toHaveLength(1);
    expect(merged2.snapshot.memory.exclusions).toHaveLength(1);

    let memory = resolveOutcome(emptyBrainMemory(), {
      projectId: 'p', liked: true, at: NOW,
      features: { energy: 0.3, complexity: 0.3 },
    });
    memory = applyMemoryCorrection(memory,
      { op: 'forget-last', verdictOnly: true }, NOW + 1000).state;
    expect(memory.habits.keeps).toBe(0);
    memory = resolveOutcome(memory, {
      projectId: 'p', liked: true, at: NOW + 2000,
      features: { energy: 0.3, complexity: 0.3 },
    });
    expect(memory.habits.keeps).toBe(1);
    expect(memory.episodes).toHaveLength(1);
    memory = resolveOutcome(memory, {
      projectId: 'p', liked: false, at: NOW + 3000,
      features: { energy: 0.3, complexity: 0.3 },
    });
    expect([memory.habits.keeps, memory.habits.discards]).toEqual([0, 1]);
  });

  it('contradiction de profil dite dans le contexte Qwen', () => {
    const contra = {
      ...emptyBrainMemory(),
      preferences: [{ id: 'cloches', label: 'cloches', polarity: 1,
        strength: 0.9, source: 'declaree' as const, updatedAt: 1 }],
      exclusions: ['cloches'],
    };
    expect(brainContextSummary(contra, {}, NOW)).toMatch(/Contradiction/);
  });
});

describe('inf20 anticipation honnête', () => {
  it('scores impossibles ignorés, nom de suite seulement dans l’album', () => {
    expect(isStrongTake({ a: 200, b: 200, c: 200 })).toBe(false);
    expect(isStrongTake({ a: 90, b: 88, c: 86 })).toBe(true);
    const proj = (index: number, total: number, title = 'Alb') => ({
      id: 'a', name: 'A simulé', genre: 'trap', mood: 'sombre', bpm: 120,
      key: { root: 2, scale: 'minor' },
      crew: { energy: 0.6, complexity: 0.5, album: { title, index, total } },
    } as unknown as Project);
    const nameOf = (p: Project) => (anticipationBrief(
      'suite-album', p, emptyBrainMemory(), NOW).brief as { name?: string }).name;
    expect(nameOf(proj(3, 3))).toBeUndefined();
    expect(nameOf(proj(-1, 3))).toBeUndefined();
    expect(nameOf(proj(1, 3, ''))).toBeUndefined();
    expect(nameOf(proj(1, 3))).toBe('Alb — 2');
  });
});
