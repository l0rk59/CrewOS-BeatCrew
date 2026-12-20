// Cerveau6 : boucle verdicts réels bout en bout durcie — capture,
// persistance, sauvegarde totale, récap fidèle, correction en phrase,
// anticipation bornée, garde Qwen anti-invention. Harnais d'erreurs
// plantées étendu : chaque garde est éprouvée par un mutant qui
// passerait sans elle. Tous les verdicts ici sont SIMULÉS et
// étiquetés tests : aucun verdict de Lorenzo n'est inventé, rien
// n'est présenté comme son oreille réelle.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { emptyTaste, recordFeedback, type Taste } from '../src/agents/taste';
import { newProject } from '../src/core/project';
import type { Project } from '../src/core/types';
import {
  brainCounts, brainMergeLine, brainSummary, emptyBrainSnapshot,
  mergeBrainSnapshot, parseBrainSnapshot, readBrainSnapshot,
  restoreBrainSnapshot, type BrainSnapshot, type BrainStorage,
} from '../src/integration/brain-backup';
import { decideAnticipation } from '../src/integration/brain-anticipation';
import {
  applyMemoryCorrection, brainRecapLines, emptyBrainMemory,
  normalizeBrainMemoryState, parseMemoryCommand, parseMemoryCommands,
  recordEpisode, resolveOutcome, type BrainMemoryState,
} from '../src/integration/brain-memory';
import {
  auditVerdictCoherence, repairBrainFromTaste, verdictCoherenceLine,
} from '../src/integration/brain-verdict-loop';
import { replyContradictsFacts } from '../src/integration/crew-chat';
import {
  EFFECTS_RACK_KEY, TASTE_KEY, THE_BRAIN_KEY,
} from '../src/integration/taste-keys';
import { BRAIN_MEMORY_KEY } from '../src/integration/brain-memory';

const NOW = 1766000000000;

function fake(id: string, energy: number, complexity: number, updatedAt = 1000): Project {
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
    notes: { t1: Array.from({ length: 80 }, (_, i) => ({ step: i % 64, pitch: 60, vel: 0.8, len: 1 })) },
  }] as Project['patterns'];
  p.sections = [{ patternId: 'p1', name: 'boucle', bars: 4 }] as Project['sections'];
  return p;
}

class FakeStorage implements BrainStorage {
  map = new Map<string, string>();
  failOnKey: string | null = null;
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) {
    if (k === this.failOnKey) throw new Error('QuotaExceededError simulé');
    this.map.set(k, v);
  }
  removeItem(k: string) { this.map.delete(k); }
}

describe('cerveau6 correction en phrase (mutants plantés)', () => {
  it('négation orale sans « ne » : jamais apprise à l’envers', () => {
    // Mutant : avant cerveau6, « je préfère pas les cloches » = prefer +1.
    expect(parseMemoryCommand('je préfère pas les cloches'))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(parseMemoryCommand("j'aime pas les cloches"))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(parseMemoryCommand('je veux pas de cloches'))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: -1 });
    expect(parseMemoryCommand('je veux plus de cloches du tout'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    expect(parseMemoryCommand('je veux plus jamais de cloches'))
      .toEqual({ op: 'exclude', label: 'cloches' });
    // Ambiguïté tranchée : « plus de » sans « du tout » = davantage.
    expect(parseMemoryCommand('je veux plus de basse'))
      .toEqual({ op: 'prefer', label: 'basse', polarity: 1 });
    expect(parseMemoryCommand('je préfère plus de basse'))
      .toEqual({ op: 'prefer', label: 'basse', polarity: 1 });
  });

  it('formes naturelles génériques, avis sur le titre ouvert laissé au routage', () => {
    expect(parseMemoryCommand("j'aime le sombre"))
      .toEqual({ op: 'prefer', label: 'sombre', polarity: 1 });
    expect(parseMemoryCommand("j'adore les 808"))
      .toEqual({ op: 'prefer', label: '808', polarity: 1 });
    expect(parseMemoryCommand("souviens-toi que j'aime le sombre"))
      .toEqual({ op: 'prefer', label: 'sombre', polarity: 1 });
    expect(parseMemoryCommand("finalement j'aime les cloches"))
      .toEqual({ op: 'prefer', label: 'cloches', polarity: 1 });
    expect(parseMemoryCommand("j'aime ce morceau")).toBeNull();
    expect(parseMemoryCommand("j'aime pas ce beat")).toBeNull();
    expect(parseMemoryCommand('moins de basse')).toBeNull(); // retouche, pas profil
  });

  it('rétractation : retire la préférence sans créer l’inverse', () => {
    let st = applyMemoryCorrection(emptyBrainMemory(),
      parseMemoryCommand('je préfère le calme')!, NOW).state;
    expect(st.preferences).toHaveLength(1);
    const out = applyMemoryCorrection(st,
      parseMemoryCommand('oublie que je préfère le calme')!, NOW + 1);
    expect(out.state.preferences).toHaveLength(0);
    expect(out.line).toContain('sans créer la préférence inverse');
    expect(parseMemoryCommand('je ne préfère plus le calme'))
      .toEqual({ op: 'unprefer', label: 'calme' });
    const absent = applyMemoryCorrection(out.state,
      parseMemoryCommand('oublie que je préfère le fort')!, NOW + 2);
    expect(absent.line).toContain('n’était pas dans ton profil');
    st = out.state;
    expect(st.episodes).toHaveLength(0); // aucun verdict touché
  });

  it('phrase composée : deux commandes, aucune étiquette polluée, tout ou rien', () => {
    const commands = parseMemoryCommands('je préfère le calme mais plus jamais de cloches');
    expect(commands).toEqual([
      { op: 'prefer', label: 'calme', polarity: 1 },
      { op: 'exclude', label: 'cloches' },
    ]);
    // Un morceau non-commande = phrase entière au routage normal.
    // Seconde clause non-mémoire : étiquette tronquée au « mais »,
    // jamais polluée (la retouche reste à redemander).
    expect(parseMemoryCommands('je préfère le calme mais refais la batterie')).toEqual([
      { op: 'prefer', label: 'calme', polarity: 1 },
    ]);
    // Inf17 : l'étiquette composée est dédoublée en deux préférences
    // matchables, au lieu d'une étiquette unique qui ne matchait rien.
    expect(parseMemoryCommands('je préfère le calme et le sombre')).toEqual([
      { op: 'prefer', label: 'calme', polarity: 1 },
      { op: 'prefer', label: 'sombre', polarity: 1 },
    ]);
  });

  it('contradiction profil/exclusion : dernière instruction gagne, dite', () => {
    let st = applyMemoryCorrection(emptyBrainMemory(),
      parseMemoryCommand('plus jamais de cloches')!, NOW).state;
    const lifted = applyMemoryCorrection(st,
      parseMemoryCommand("j'aime les cloches")!, NOW + 1);
    expect(lifted.state.exclusions).toEqual([]);
    expect(lifted.line).toContain('exclusion levée');
    st = lifted.state;
    const excluded = applyMemoryCorrection(st,
      parseMemoryCommand('plus jamais de cloches')!, NOW + 2);
    expect(excluded.state.preferences.filter((p) => p.polarity > 0)).toEqual([]);
    expect(excluded.line).toContain('Préférence contradictoire retirée');
    // Contradiction héritée d'un import : récap la dit.
    const inherited: BrainMemoryState = {
      ...emptyBrainMemory(),
      preferences: [{ id: 'cloches', label: 'cloches', polarity: 1, strength: 0.9, source: 'declaree', updatedAt: NOW }],
      exclusions: ['cloches'],
    };
    expect(brainRecapLines(inherited).join('\n')).toContain('Contradiction dans ton profil');
  });

  it('oublie le dernier : le plus récent daté, pas le dernier du tableau (post-fusion)', () => {
    let st = resolveOutcome(emptyBrainMemory(),
      { projectId: 'recent', liked: true, at: NOW + 9000, decision: 'Verdict récent simulé' });
    st = recordEpisode(st, {
      id: 'old-import', at: NOW, kind: 'verdict', projectId: 'old',
      decision: 'Vieux verdict importé simulé', features: {},
      outcome: { liked: false, at: NOW }, importance: 0.7,
    });
    const out = applyMemoryCorrection(st, { op: 'forget-last' }, NOW + 10000);
    expect(out.line).toContain('Verdict récent simulé');
    expect(out.state.episodes.map((e) => e.id)).toEqual(['old-import']);
    expect(out.state.habits.keeps).toBe(0);
    // recordEpisode brut ne compte pas les habitudes (la fusion, elle,
    // prend le max des deux côtés) : pas de fantôme créé ici.
    expect(out.state.habits.discards).toBe(0);
  });
});

describe('cerveau6 cohérence goût ↔ cerveau (capture/persistance)', () => {
  function tasteWithVerdicts(): { taste: Taste; memory: BrainMemoryState } {
    let taste = emptyTaste();
    let memory = emptyBrainMemory();
    // 4 projets simulés jugés des deux côtés, 1 goût seul (quota simulé),
    // 1 projet en 2 versions jugées opposées (divergence expliquée).
    for (let i = 0; i < 4; i++) {
      const project = fake(`sim-${i}`, 0.4, 0.4, 1000 + i);
      taste = recordFeedback(taste, project, i % 2 === 0, NOW + i);
      memory = resolveOutcome(memory, {
        projectId: project.id, liked: i % 2 === 0, at: NOW + i,
        features: { energy: 0.4, complexity: 0.4 },
      });
    }
    taste = recordFeedback(taste, fake('sim-perdu', 0.3, 0.3, 2000), true, NOW + 10);
    taste = recordFeedback(taste, fake('sim-versions', 0.3, 0.3, 3000), true, NOW + 11);
    taste = recordFeedback(taste, fake('sim-versions', 0.8, 0.8, 3001), false, NOW + 12);
    memory = resolveOutcome(memory, {
      projectId: 'sim-versions', liked: false, at: NOW + 12,
      features: { energy: 0.8, complexity: 0.8 },
    });
    return { taste, memory };
  }

  it('audit fidèle : comptes des deux stocks, divergences nommées', () => {
    const { taste, memory } = tasteWithVerdicts();
    const audit = auditVerdictCoherence(taste, memory);
    expect(audit.tasteVerdicts).toBe(7);
    expect(audit.tasteProjects).toBe(6);
    expect(audit.brainJudged).toBe(5);
    expect(audit.matched).toBe(5);
    expect(audit.tasteOnly).toEqual(['sim-perdu']);
    expect(audit.conflicts).toEqual([]);
    expect(audit.multiVersionProjects).toBe(1);
    expect(verdictCoherenceLine(audit)).toContain('1 verdict(s) au journal de goût');
  });

  it('réparation idempotente : épisode récupéré sans prédiction inventée', () => {
    const { taste, memory } = tasteWithVerdicts();
    const first = repairBrainFromTaste(memory, taste);
    expect(first.report).toEqual({ backfilled: 1, conflictsResolved: 0, conflictsKept: 0 });
    const recovered = first.state.episodes.find((e) => e.projectId === 'sim-perdu')!;
    expect(recovered.outcome?.liked).toBe(true);
    expect(recovered.predicted).toBeUndefined();
    expect(recovered.features.energy).toBeCloseTo(0.3);
    expect(first.state.habits.keeps).toBe(memory.habits.keeps + 1);
    const second = repairBrainFromTaste(first.state, taste);
    expect(second.report.backfilled).toBe(0);
    expect(JSON.stringify(second.state)).toBe(JSON.stringify(first.state));
    expect(verdictCoherenceLine(auditVerdictCoherence(taste, first.state))).toBeNull();
  });

  it('conflit de polarité : daté le plus récent gagne, sinon cerveau conservé et compté', () => {
    const { taste, memory } = tasteWithVerdicts();
    // Mutant planté : cerveau dit gardé après le goût jeté (plus récent).
    const brainNewer = resolveOutcome(memory, {
      projectId: 'sim-versions', liked: true, at: NOW + 99,
      features: { energy: 0.8, complexity: 0.8 },
    });
    const kept = repairBrainFromTaste(brainNewer, taste);
    expect(kept.report.conflictsKept).toBe(1);
    expect(kept.report.conflictsResolved).toBe(0);
    // Goût redaté plus récent que le cerveau : il gagne.
    const tasteNewer = recordFeedback(taste, fake('sim-versions', 0.8, 0.8, 3002), false, NOW + 200);
    const resolved = repairBrainFromTaste(brainNewer, tasteNewer);
    expect(resolved.report.conflictsResolved).toBe(1);
    const ep = resolved.state.episodes.find((e) => e.projectId === 'sim-versions')!;
    expect(ep.outcome?.liked).toBe(false);
  });

  it('récap : dernier verdict capturé daté, vérifiable d’un coup d’œil', () => {
    const { memory } = tasteWithVerdicts();
    const lines = brainRecapLines(memory).join('\n');
    expect(lines).toContain('Dernier verdict capturé : jeté le ');
  });

  it('persistance JSON aller-retour : audit inchangé après relecture', () => {
    const { taste, memory } = tasteWithVerdicts();
    const reread = normalizeBrainMemoryState(JSON.parse(JSON.stringify(memory)));
    expect(auditVerdictCoherence(taste, reread)).toEqual(auditVerdictCoherence(taste, memory));
  });
});

describe('cerveau6 sauvegarde totale rack + THE Brain', () => {
  const rackFixture = {
    projectMode: 'manual',
    trackModes: { t1: 'manual' },
    effectModes: {},
    lockedParams: { t1: ['reverbMix'] },
    roleLocks: { 'trap:melody': { params: { reverbMix: 0.22 }, mode: 'manual', at: '2026-12-18T10:00:00.000Z' } },
    bypassed: { delay: true },
    snapshots: [{ id: 'snap-local', label: 'A/B local', at: 'x', project: { id: 'p' } }],
    learnedCorrections: [
      { trackRole: 'melody', effect: 'reverb', param: 'mix', delta: -0.05, at: '2026-12-18T10:00:00.000Z' },
      { trackRole: '', effect: 'reverb', param: 'mix', delta: 1, at: 'x' }, // corrompu écarté
    ],
  };
  const theBrainFixture = {
    episodic: [{ id: 'ep-1', at: '2026-12-18T10:00:00.000Z', event: 'feedback simulé', outcome: 'aimé' }],
    semantic: [{ id: 'sem-1', concept: 'signature', facts: ['motif'], confidence: 0.7 }],
    procedural: [],
    taste: { artists: [], genres: ['trap'], moods: ['sombre'], likedTags: ['piano'], dislikedTags: [] },
    signature: { label: 'Signature simulée', descriptors: ['motif'], avoid: [] },
    agents: { director: { wins: 3, losses: 1, missions: 4, specialty: 'direction' } },
    preferences: { weights: { sombre: 1.5 }, observations: 7 },
  };

  function snapshotWithExtras(): BrainSnapshot {
    const parsed = parseBrainSnapshot({
      ...emptyBrainSnapshot(NOW), effectsRack: rackFixture, theBrain: theBrainFixture,
    });
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.snapshot;
  }

  it('parse : rack/THE Brain normalisés, corruption comptée, snapshots A/B hors fichier', () => {
    const parsed = parseBrainSnapshot({
      ...emptyBrainSnapshot(NOW), effectsRack: rackFixture, theBrain: theBrainFixture,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.salvage.droppedRackCorrections).toBe(1);
    expect(parsed.snapshot.effectsRack?.learnedCorrections).toHaveLength(1);
    expect(JSON.stringify(parsed.snapshot.effectsRack)).not.toContain('snap-local');
    expect(brainCounts(parsed.snapshot).rackLocks).toBe(1);
    expect(brainCounts(parsed.snapshot).theBrainEpisodes).toBe(1);
    expect(brainSummary(parsed.snapshot)).toContain('verrou(s) d’effets');
  });

  it('aller-retour stockage : restauration sur appareil neuf exacte, idempotente', () => {
    const source = new FakeStorage();
    source.map.set(TASTE_KEY, JSON.stringify(emptyTaste()));
    source.map.set(BRAIN_MEMORY_KEY, JSON.stringify(emptyBrainMemory()));
    source.map.set(EFFECTS_RACK_KEY, JSON.stringify(rackFixture));
    source.map.set(THE_BRAIN_KEY, JSON.stringify(theBrainFixture));
    const { snapshot, corruptKeys } = readBrainSnapshot(source, NOW);
    expect(corruptKeys).toEqual([]);
    expect(snapshot.effectsRack?.roleLocks['trap:melody']?.params.reverbMix).toBe(0.22);

    const target = new FakeStorage();
    const restored = restoreBrainSnapshot(target, snapshot, NOW + 1);
    expect(restored.ok).toBe(true);
    const rack = JSON.parse(target.map.get(EFFECTS_RACK_KEY)!);
    expect(rack.roleLocks['trap:melody'].params.reverbMix).toBe(0.22);
    expect(rack.learnedCorrections).toHaveLength(1);
    expect(JSON.parse(target.map.get(THE_BRAIN_KEY)!).episodic).toHaveLength(1);
    // Seconde restauration du même fichier : rapport à zéro.
    const again = restoreBrainSnapshot(target, snapshot, NOW + 2);
    expect(again.ok && again.report.addedRackLocks).toBe(0);
    expect(again.ok && again.report.addedRackCorrections).toBe(0);
    expect(again.ok && again.report.addedTheBrainEpisodes).toBe(0);
  });

  it('fusion deux appareils : union, verrou daté le plus récent, snapshots locaux préservés', () => {
    const local = snapshotWithExtras();
    const importedRaw = {
      ...emptyBrainSnapshot(NOW + 10),
      effectsRack: {
        ...rackFixture,
        roleLocks: { 'trap:melody': { params: { reverbMix: 0.4 }, mode: 'manual', at: '2026-12-19T10:00:00.000Z' } },
        learnedCorrections: [
          { trackRole: 'bass', effect: 'eq', param: 'gain', delta: 2, at: '2026-12-19T10:00:00.000Z' },
        ],
      },
      theBrain: {
        ...theBrainFixture,
        episodic: [{ id: 'ep-2', at: '2026-12-19T10:00:00.000Z', event: 'autre simulé', outcome: 'jeté' }],
        taste: { ...theBrainFixture.taste, likedTags: [], dislikedTags: ['piano'] },
      },
    };
    const imported = parseBrainSnapshot(importedRaw);
    if (!imported.ok) throw new Error(imported.error);
    const { snapshot, report } = mergeBrainSnapshot(local, imported.snapshot, NOW + 20);
    expect(snapshot.effectsRack?.roleLocks['trap:melody']?.params.reverbMix).toBe(0.4);
    expect(snapshot.effectsRack?.learnedCorrections).toHaveLength(2);
    expect(report.addedRackCorrections).toBe(1);
    expect(snapshot.theBrain?.episodic).toHaveLength(2);
    // Tag aimé local / évité importé : conflit compté, local gagne.
    expect(snapshot.theBrain?.taste.likedTags).toContain('piano');
    expect(snapshot.theBrain?.taste.dislikedTags).not.toContain('piano');
    expect(report.conflicts).toBeGreaterThanOrEqual(2);
    expect(brainMergeLine(report)).toContain('verrou(s) d’effets');
    // Restauration par-dessus un rack local avec snapshots : préservés.
    const storage = new FakeStorage();
    storage.map.set(EFFECTS_RACK_KEY, JSON.stringify(rackFixture));
    const restored = restoreBrainSnapshot(storage, imported.snapshot, NOW + 30);
    expect(restored.ok).toBe(true);
    const rack = JSON.parse(storage.map.get(EFFECTS_RACK_KEY)!);
    expect(rack.snapshots).toHaveLength(1);
    expect(rack.roleLocks['trap:melody'].params.reverbMix).toBe(0.4);
  });

  it('ancien snapshot sans rack/THE Brain : local intact, rien écrasé', () => {
    const storage = new FakeStorage();
    storage.map.set(EFFECTS_RACK_KEY, JSON.stringify(rackFixture));
    storage.map.set(THE_BRAIN_KEY, JSON.stringify(theBrainFixture));
    const old = parseBrainSnapshot(emptyBrainSnapshot(NOW));
    if (!old.ok) throw new Error(old.error);
    const restored = restoreBrainSnapshot(storage, old.snapshot, NOW + 1);
    expect(restored.ok).toBe(true);
    expect(JSON.parse(storage.map.get(EFFECTS_RACK_KEY)!).roleLocks['trap:melody']).toBeDefined();
    expect(JSON.parse(storage.map.get(THE_BRAIN_KEY)!).episodic).toHaveLength(1);
  });

  it('quota à la restauration rack : rollback complet des 7 clés', () => {
    const storage = new FakeStorage();
    storage.map.set(EFFECTS_RACK_KEY, JSON.stringify(rackFixture));
    storage.failOnKey = THE_BRAIN_KEY;
    const restored = restoreBrainSnapshot(storage, snapshotWithExtras(), NOW);
    expect(restored.ok).toBe(false);
    expect(storage.map.get(EFFECTS_RACK_KEY)).toBe(JSON.stringify(rackFixture));
    expect(storage.map.has(THE_BRAIN_KEY)).toBe(false);
  });
});

describe('cerveau6 garde Qwen anti-invention (erreurs plantées)', () => {
  const facts = '« X » · 120 BPM · 8 pistes · énergie 60 %, complexité 55 % · '
    + 'Ce morceau : hypothèse ; garde prédite avant écoute 62 % ; verdict de Lorenzo : gardé. '
    + 'Profil de Lorenzo : cherche calme. Exclusions : cloches. '
    + 'Penchant appris de ses verdicts (borné) : énergie -5 pts (n=3)';

  it('verdict inversé sous toutes ses formes plantées', () => {
    for (const reply of [
      "Tu l'as jeté, dommage.",
      "Tu l'avais jeté avant.",
      'Ton verdict : jeté.',
      'Ce morceau est jeté.',
      "Tu l'as pas gardé.",
      'Tu détestes ce morceau.',
      "Tu l'as gardé… enfin tu l'as jeté.",
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
    for (const reply of [
      "Tu l'as gardé, énergie 60 %, 120 BPM.",
      'Ton verdict : gardé.',
      "D'après ta mémoire, tu cherches le calme et tu as exclu les cloches.",
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(false);
  });

  it('profil/exclusions/comptes inventés plantés, en chiffres et en lettres', () => {
    for (const reply of [
      'Tu préfères le fort et le chargé.',
      'Tu as exclu les violons.',
      'Tu as donné douze verdicts.',
      'Tu as donné 12 verdicts.',
      'Tu évites le sombre.',
    ]) expect(replyContradictsFacts(reply, facts), reply).toBe(true);
    // Sans profil dans les faits, toute préférence affirmée est inventée.
    const bareFacts = '« X » · 120 BPM · pas encore jugé par Lorenzo';
    expect(replyContradictsFacts('Tu préfères le calme.', bareFacts)).toBe(true);
    expect(replyContradictsFacts("Tu l'as gardé.", bareFacts)).toBe(true);
  });
});

describe('cerveau6 anticipation bornée (changement de projet)', () => {
  const base = {
    enabled: true, autonomyLevel: 2, killSwitch: false, paused: false,
    demo: false, busy: false, hasPendingProposal: false,
    lastAnticipationAt: 0, now: NOW, batteryLevel: 0.9, charging: false,
  };

  it('suite d’album/variante sur un autre projet que le déclencheur : reportée', () => {
    const other = fake('autre-projet', 0.6, 0.5);
    other.crew = { ...other.crew!, album: { title: 'Album simulé', index: 1, total: 4, role: 'milieu' } };
    expect(decideAnticipation({
      ...base, trigger: 'album-open', currentProject: other, triggerProjectId: 'projet-verdict',
    }).action).toBe('skip');
    expect(decideAnticipation({
      ...base, trigger: 'strong-take', currentProject: other, triggerProjectId: 'projet-verdict',
    }).action).toBe('skip');
    // Même projet : inchangé.
    expect(decideAnticipation({
      ...base, trigger: 'album-open', currentProject: other, triggerProjectId: 'autre-projet',
    }).action).toBe('prepare');
    // Verdict sur titre sauvegardé (autre projet ouvert) : prochain
    // libre préparé quand même, sans contraste sur le mauvais morceau
    // (brief current=null côté session, câblage vérifié ci-dessous).
    expect(decideAnticipation({
      ...base, trigger: 'discarded', currentProject: other, triggerProjectId: 'projet-verdict',
    }).action).toBe('prepare');
  });

  it('câblage session : réparation boot, commandes composées, brief sans mauvais contraste', () => {
    const session = readFileSync(new URL('../src/state/session.ts', import.meta.url), 'utf8');
    expect(session).toContain('repairVerdictLoopOnBoot();');
    expect(session).toContain('parseMemoryCommands(text)');
    expect(session).toContain("scheduleAnticipation(liked ? 'kept' : 'discarded', project.id)");
    expect(session).toContain('triggerProjectId !== st.project.id ? null : st.project');
    expect(session).toContain('verdictCoherenceLine(auditVerdictCoherence(loadTaste(), memory))');
  });
});

describe('cerveau6 boucle complète synthétique étiquetée (60 verdicts simulés)', () => {
  it('capture → persistance → sauvegarde → restauration → récap : comptes exacts', () => {
    let taste = emptyTaste();
    let memory = emptyBrainMemory();
    for (let i = 0; i < 60; i++) {
      const calm = i % 3 !== 0;
      const project = fake(`boucle-${i}`, calm ? 0.35 : 0.85, calm ? 0.35 : 0.85, 1000 + i);
      taste = recordFeedback(taste, project, calm, NOW + i * 1000);
      memory = resolveOutcome(memory, {
        projectId: project.id, liked: calm, at: NOW + i * 1000,
        features: { genre: 'trap', mood: 'sombre', energy: project.crew!.energy, complexity: project.crew!.complexity },
      });
    }
    // Persistance JSON des deux stocks.
    const storage = new FakeStorage();
    storage.map.set(TASTE_KEY, JSON.stringify(taste));
    storage.map.set(BRAIN_MEMORY_KEY, JSON.stringify(memory));
    const { snapshot } = readBrainSnapshot(storage, NOW + 100000);
    expect(brainCounts(snapshot).verdicts).toBe(60);
    expect(brainCounts(snapshot).judgedEpisodes).toBe(60);
    // Restauration appareil neuf + récap fidèle.
    const target = new FakeStorage();
    expect(restoreBrainSnapshot(target, snapshot, NOW + 100001).ok).toBe(true);
    const reread = readBrainSnapshot(target, NOW + 100002).snapshot;
    const audit = auditVerdictCoherence(reread.taste, reread.memory);
    expect(audit.matched).toBe(60);
    expect(audit.tasteOnly).toEqual([]);
    expect(audit.conflicts).toEqual([]);
    expect(brainRecapLines(reread.memory)[0]).toContain('60 jugé(s) par toi (40 gardé(s), 20 jeté(s))');
  });
});
